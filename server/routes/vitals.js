import express from 'express';
import { withContext } from '../db.js';
import { requireAuth } from '../auth.js';

export const vitalsRouter = express.Router();

vitalsRouter.get(
  '/devices/:id/vitals',
  requireAuth('hospital', 'org_admin', 'employee', 'platform_admin'),
  async (req, res) => {
    const deviceId = Number(req.params.id);
    if (!Number.isInteger(deviceId)) return res.status(400).json({ error: 'bad device id' });
    const from = req.query.from ? String(req.query.from) : null;
    const to = req.query.to ? String(req.query.to) : null;
    try {
      const result = await withContext(req.user, async (client) => {
        const r = await client.query(
          `SELECT ts, hr, spo2, temp, steps, quality
             FROM vitals
            WHERE device_id = $1
              AND ts >= COALESCE($2::timestamptz, now() - interval '10 minutes')
              AND ts <= COALESCE($3::timestamptz, now())
            ORDER BY ts`,
          [deviceId, from, to]
        );
        await client.query(
          `INSERT INTO audit_log (actor, action, target) VALUES ($1, 'read_vitals', $2)`,
          [req.user.username, `device:${deviceId} rows:${r.rows.length}`]
        );
        return r.rows;
      });
      res.json({ device_id: deviceId, count: result.length, rows: result });
    } catch (err) {
      console.error('[vitals] history failed', err);
      res.status(500).json({ error: 'could not load vitals' });
    }
  }
);
