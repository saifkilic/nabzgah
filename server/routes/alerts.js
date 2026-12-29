import express from 'express';
import { withContext } from '../db.js';
import { config } from '../config.js';
import { requireAuth } from '../auth.js';

export const alertsRouter = express.Router();

const STATUSES = ['open', 'acknowledged', 'escalated', 'claimed', 'dispatched', 'resolved', 'false_alarm'];

alertsRouter.get('/alerts', requireAuth('hospital'), async (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  if (status && !STATUSES.includes(status)) return res.status(400).json({ error: 'bad status filter' });
  try {
    const rows = await withContext(req.user, async (client) => {
      const r = await client.query(
        `SELECT a.id, a.device_id, a.condition, a.severity, a.status, a.hospital_id,
                a.ai_report, a.trigger_ts, a.created_at, a.claimed_at,
                d.org_id,
                ST_Y(d.last_location::geometry) AS lat,
                ST_X(d.last_location::geometry) AS lon,
                CASE WHEN h.id IS NULL THEN NULL
                     ELSE round(ST_Distance(h.location, d.last_location))::int END AS distance_m
           FROM alerts a
           JOIN devices d ON d.id = a.device_id
           LEFT JOIN hospitals h ON h.id = $2
          WHERE ($1::text IS NULL OR a.status = $1)
          ORDER BY a.created_at DESC
          LIMIT 200`,
        [status, req.user.hospital_id]
      );
      return r.rows;
    });
    res.json({ alerts: rows });
  } catch (err) {
    console.error('[alerts] list failed', err);
    res.status(500).json({ error: 'could not load alerts' });
  }
});

alertsRouter.post('/alerts/:id/claim', requireAuth('hospital'), async (req, res) => {
  const id = Number(req.params.id);
  const hospitalId = req.user.hospital_id;
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'bad alert id' });
  try {
    const result = await withContext(req.user, async (client) => {
      const upd = await client.query(
        `UPDATE alerts
            SET status = 'claimed', hospital_id = $2, claimed_at = now()
          WHERE id = $1 AND status IN ('open', 'acknowledged', 'escalated')
        RETURNING id, device_id, condition, severity`,
        [id, hospitalId]
      );
      if (!upd.rows.length) {
        const e = new Error('alert is not claimable (already claimed or closed)');
        e.status = 409;
        throw e;
      }
      const alert = upd.rows[0];

      const cap = await client.query(
        `UPDATE hospitals SET in_use = in_use + 1
          WHERE id = $1 AND in_use < capacity
        RETURNING id, in_use, capacity`,
        [hospitalId]
      );
      if (!cap.rows.length) {
        const e = new Error('hospital is at capacity');
        e.status = 409;
        throw e;
      }

      await client.query(
        `INSERT INTO break_glass_grants (alert_id, hospital_id, device_id, expires_at)
         VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
        [id, hospitalId, alert.device_id, config.breakGlassMinutes]
      );
      await client.query(
        `INSERT INTO audit_log (actor, action, target) VALUES ($1, 'break_glass_grant', $2)`,
        [req.user.username, `alert:${id} device:${alert.device_id} hospital:${hospitalId}`]
      );
      await client.query(
        `INSERT INTO audit_log (actor, action, target) VALUES ($1, 'claim_alert', $2)`,
        [req.user.username, `alert:${id} device:${alert.device_id}`]
      );
      await client.query(
        `INSERT INTO outbox (event_type, payload) VALUES ($1, $2)`,
        [
          'alert_claimed',
          JSON.stringify({
            rooms: ['hospital:' + hospitalId],
            data: {
              type: 'alert_claimed',
              alert_id: id,
              device_id: alert.device_id,
              hospital_id: hospitalId,
              claimed_by: req.user.username,
              condition: alert.condition,
              severity: alert.severity,
            },
          }),
        ]
      );
      return alert;
    });
    res.json({ ok: true, alert_id: Number(result.id), device_id: result.device_id });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[alerts] claim failed', err);
    res.status(500).json({ error: 'claim failed' });
  }
});

alertsRouter.post('/alerts/:id/transition', requireAuth('hospital'), async (req, res) => {
  const id = Number(req.params.id);
  const to = String(req.body?.to || '');
  if (!Number.isInteger(id) || !STATUSES.includes(to)) {
    return res.status(400).json({ error: 'bad alert id or target status' });
  }
  try {
    const updated = await withContext(req.user, async (client) => {
      const cur = await client.query(
        'SELECT id, status, hospital_id, device_id, condition, severity FROM alerts WHERE id = $1',
        [id]
      );
      if (!cur.rows.length) {
        const e = new Error('alert not found');
        e.status = 404;
        throw e;
      }
      if (cur.rows[0].status === to) {
        const e = new Error('alert is already ' + to);
        e.status = 409;
        throw e;
      }
      if (['resolved', 'false_alarm'].includes(cur.rows[0].status)) {
        const e = new Error('alert is already closed');
        e.status = 409;
        throw e;
      }
      const upd = await client.query(
        `UPDATE alerts SET status = $2 WHERE id = $1
         RETURNING id, status, hospital_id, device_id, condition, severity`,
        [id, to]
      );
      const alert = upd.rows[0];

      if (to === 'resolved' || to === 'false_alarm') {
        if (alert.hospital_id) {
          await client.query(
            `UPDATE hospitals SET in_use = GREATEST(in_use - 1, 0) WHERE id = $1`,
            [alert.hospital_id]
          );
        }

        await client.query(`UPDATE break_glass_grants SET expires_at = now() WHERE alert_id = $1`, [id]);
        await client.query(
          `INSERT INTO audit_log (actor, action, target) VALUES ($1, $2, $3)`,
          [req.user.username, to === 'resolved' ? 'resolve_alert' : 'false_alarm_alert', `alert:${id} device:${alert.device_id}`]
        );
      }

      const rooms = alert.hospital_id ? ['hospital:' + alert.hospital_id] : [];
      if (rooms.length) {
        await client.query(
          `INSERT INTO outbox (event_type, payload) VALUES ($1, $2)`,
          [
            'alert_transition',
            JSON.stringify({
              rooms,
              data: {
                type: 'alert_transition',
                alert_id: id,
                from_status: cur.rows[0].status,
                to_status: to,
                hospital_id: alert.hospital_id,
                device_id: alert.device_id,
              },
            }),
          ]
        );
      }
      return alert;
    });
    res.json({ ok: true, alert_id: Number(updated.id), status: updated.status });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.code === '23514' || /illegal alert transition/i.test(err.message || '')) {
      return res.status(409).json({ error: err.message.split('\n')[0] });
    }
    if (err.code === '42501') return res.status(403).json({ error: 'not allowed for this hospital' });
    console.error('[alerts] transition failed', err);
    res.status(500).json({ error: 'transition failed' });
  }
});
