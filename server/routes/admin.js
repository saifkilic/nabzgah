import express from 'express';
import { withContext, withService } from '../db.js';
import { requireAuth } from '../auth.js';
import { config } from '../config.js';

export const adminRouter = express.Router();

adminRouter.get('/audit/verify', requireAuth('platform_admin'), async (req, res) => {
  try {
    const row = await withContext(req.user, async (client) => {
      const r = await client.query('SELECT * FROM verify_audit_chain()');
      return r.rows[0];
    });
    res.json({ is_valid: row.is_valid, broken_id: row.broken_id, checked_rows: Number(row.checked_rows) });
  } catch (err) {
    console.error('[admin] verify failed', err);
    res.status(500).json({ error: 'verify failed' });
  }
});

adminRouter.get('/audit', requireAuth('platform_admin'), async (req, res) => {
  try {
    const rows = await withContext(req.user, async (client) => {
      const r = await client.query(
        `SELECT id, at, actor, action, target,
                encode(prev_hash, 'hex') AS prev_hash,
                encode(hash, 'hex') AS hash
           FROM audit_log
          ORDER BY id DESC
          LIMIT 100`
      );
      return r.rows;
    });
    res.json({ rows });
  } catch (err) {
    console.error('[admin] audit list failed', err);
    res.status(500).json({ error: 'could not load audit log' });
  }
});

adminRouter.get('/metrics', requireAuth('platform_admin'), async (req, res) => {
  try {
    const metrics = await withService(async (client) => {
      const ingest = await client.query(
        `SELECT
           round(count(*) FILTER (WHERE ingested_at > now() - interval '10 seconds') / 10.0, 1) AS rows_per_sec,
           count(*) AS total_rows,
           count(*) FILTER (WHERE quality = 'invalid') AS invalid_rows,
           count(*) FILTER (WHERE ingested_at > now() - interval '60 seconds') AS rows_last_minute,
           max(ts) AS latest_event_time,
           max(ingested_at) AS latest_ingest_time
         FROM vitals`
      );
      const alertCounts = await client.query(
        `SELECT status, count(*)::int AS n FROM alerts GROUP BY status ORDER BY status`
      );

      const latency = await client.query(
        `WITH a AS (
           SELECT al.id, al.created_at,
                  COALESCE(al.trigger_ts, (
                    SELECT max(v.ts) FROM vitals v
                     WHERE v.device_id = al.device_id AND v.ts <= al.created_at
                  )) AS trigger_ts
             FROM alerts al
            WHERE al.created_at > now() - interval '30 minutes'
         ), j AS (
           SELECT a.id,
                  extract(epoch FROM (a.created_at - a.trigger_ts)) AS detection_s,
                  extract(epoch FROM (o.published_at - a.created_at)) AS delivery_s,
                  extract(epoch FROM (o.published_at - a.trigger_ts)) AS end_to_end_s,
                  (o.published_at IS NOT NULL) AS delivered,
                  a.trigger_ts
             FROM a
             LEFT JOIN outbox o ON o.event_type = 'alert_new'
               AND (o.payload->'data'->>'alert_id')::bigint = a.id
         )
         SELECT
           count(*) FILTER (WHERE trigger_ts IS NOT NULL)::int AS n,
           round(avg(detection_s) FILTER (WHERE trigger_ts IS NOT NULL)::numeric, 3) AS detection_avg_s,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY detection_s)
                 FILTER (WHERE trigger_ts IS NOT NULL)::numeric, 3) AS detection_p95_s,
           round(percentile_cont(0.99) WITHIN GROUP (ORDER BY detection_s)
                 FILTER (WHERE trigger_ts IS NOT NULL)::numeric, 3) AS detection_p99_s,
           round(avg(delivery_s) FILTER (WHERE delivered)::numeric, 3) AS delivery_avg_s,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY delivery_s)
                 FILTER (WHERE delivered)::numeric, 3) AS delivery_p95_s,
           round(avg(end_to_end_s) FILTER (WHERE delivered)::numeric, 3) AS end_to_end_avg_s,
           round(percentile_cont(0.95) WITHIN GROUP (ORDER BY end_to_end_s)
                 FILTER (WHERE delivered)::numeric, 3) AS end_to_end_p95_s,
           round(percentile_cont(0.99) WITHIN GROUP (ORDER BY end_to_end_s)
                 FILTER (WHERE delivered)::numeric, 3) AS end_to_end_p99_s
           FROM j`
      );
      const outbox = await client.query(
        `SELECT count(*) FILTER (WHERE published_at IS NULL)::int AS pending,
                count(*) FILTER (WHERE published_at IS NOT NULL)::int AS published
           FROM outbox`
      );
      return {
        uptime_s: Math.round(process.uptime()),
        ingest: ingest.rows[0],
        alerts_by_status: Object.fromEntries(alertCounts.rows.map((r) => [r.status, r.n])),
        alert_latency: latency.rows[0],
        outbox: outbox.rows[0],
      };
    });
    res.json(metrics);
  } catch (err) {
    console.error('[admin] metrics failed', err);
    res.status(500).json({ error: 'metrics failed' });
  }
});

adminRouter.get('/sim/state', requireAuth('platform_admin'), async (req, res) => {
  try {
    const resp = await fetch(`${config.simControlUrl}/state`);
    const data = await resp.json().catch(() => ({}));
    res.status(resp.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'simulator control unreachable: ' + err.message });
  }
});

adminRouter.get('/sim/alerts', requireAuth('platform_admin'), async (req, res) => {
  try {
    const rows = await withContext(req.user, async (client) => {
      const r = await client.query(
        `SELECT a.id, a.device_id, a.condition, a.severity, a.status, a.hospital_id,
                a.ai_report, a.trigger_ts, a.created_at, a.claimed_at,
                d.org_id, h.name AS hospital_name
           FROM alerts a
           JOIN devices d ON d.id = a.device_id
           LEFT JOIN hospitals h ON h.id = a.hospital_id
          ORDER BY a.created_at DESC
          LIMIT 50`
      );
      return r.rows;
    });
    res.json({ alerts: rows });
  } catch (err) {
    console.error('[admin] sim alerts failed', err);
    res.status(500).json({ error: 'could not load alerts' });
  }
});

adminRouter.post('/sim/scenario', requireAuth('platform_admin'), async (req, res) => {
  try {
    const resp = await fetch(`${config.simControlUrl}/scenario`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(req.body || {}),
    });
    const data = await resp.json().catch(() => ({}));
    res.status(resp.status).json(data);
  } catch (err) {
    res.status(502).json({ error: 'simulator control unreachable: ' + err.message });
  }
});

adminRouter.get('/hospitals', requireAuth('hospital', 'platform_admin', 'org_admin'), async (req, res) => {
  try {
    const rows = await withContext(req.user, async (client) => {
      const r = await client.query(
        `SELECT id, name, capacity, in_use,
                ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lon
           FROM hospitals ORDER BY id`
      );
      return r.rows;
    });
    res.json({ hospitals: rows });
  } catch (err) {
    res.status(500).json({ error: 'could not load hospitals' });
  }
});

adminRouter.get('/admin/approvals', requireAuth('platform_admin'), async (req, res) => {
  try {
    const rows = await withContext(req.user, async (client) => {
      const r = await client.query(
        `SELECT id, username, role, status, created_at,
                signup_meta->>'name' AS name,
                signup_meta->>'address' AS address,
                (signup_meta->>'capacity')::int AS capacity,
                (signup_meta->>'lat')::float AS lat,
                (signup_meta->>'lon')::float AS lon
           FROM users
          WHERE role IN ('hospital', 'org_admin')
            AND status <> 'approved'
          ORDER BY (status = 'pending') DESC, created_at DESC`
      );
      return r.rows;
    });
    res.json({ requests: rows });
  } catch (err) {
    console.error('[admin] approvals failed', err);
    res.status(500).json({ error: 'could not load signup requests' });
  }
});

adminRouter.post('/admin/approvals/:id/:action', requireAuth('platform_admin'), async (req, res) => {
  const id = Number(req.params.id);
  const action = req.params.action;
  if (!Number.isInteger(id) || id < 1) return res.status(400).json({ error: 'invalid request id' });
  if (!['approve', 'reject'].includes(action)) {
    return res.status(400).json({ error: 'action must be approve or reject' });
  }

  try {
    const decided = await withService(async (client) => {
      const nextStatus = action === 'approve' ? 'approved' : 'rejected';
      // Claim the pending row first. A second request finds it already decided.
      const u = await client.query(
        `UPDATE users SET status = $1
          WHERE id = $2 AND status = 'pending' AND role IN ('hospital', 'org_admin')
          RETURNING id, username, role, signup_meta`,
        [nextStatus, id]
      );
      if (!u.rows.length) return null;
      const user = u.rows[0];
      let target = 'user:' + id;

      if (action === 'approve') {
        const meta = user.signup_meta || {};
        if (user.role === 'hospital') {
          const h = await client.query(
            `INSERT INTO hospitals (name, location, capacity, in_use)
             VALUES ($1, ST_SetSRID(ST_MakePoint($2, $3), 4326)::geography, $4, 0)
             RETURNING id`,
            [meta.name, meta.lon, meta.lat, meta.capacity]
          );
          await client.query('UPDATE users SET hospital_id = $1 WHERE id = $2', [h.rows[0].id, id]);
          target = 'hospital:' + h.rows[0].id;
        } else {
          const o = await client.query(
            'INSERT INTO organizations (name, address) VALUES ($1, $2) RETURNING id',
            [meta.name, meta.address || null]
          );
          await client.query('UPDATE users SET org_id = $1 WHERE id = $2', [o.rows[0].id, id]);
          target = 'organization:' + o.rows[0].id;
        }
      }

      await client.query(
        'INSERT INTO audit_log (actor, action, target) VALUES ($1, $2, $3)',
        [req.user.username, action === 'approve' ? 'approve_signup' : 'reject_signup', target]
      );
      return { id, username: user.username, role: user.role, status: nextStatus };
    });
    if (!decided) return res.status(404).json({ error: 'pending signup request not found' });
    res.json({ request: decided });
  } catch (err) {
    console.error('[admin] signup decision failed', err);
    res.status(500).json({ error: 'could not update signup request' });
  }
});
