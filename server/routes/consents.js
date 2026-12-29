import express from 'express';
import { withContext } from '../db.js';
import { requireAuth } from '../auth.js';

export const consentsRouter = express.Router();

consentsRouter.get('/consents', requireAuth('org_admin', 'employee'), async (req, res) => {
  try {
    const rows = await withContext(req.user, async (client) => {
      const r = await client.query(
        `SELECT id, employee_id, org_id, scope, valid_from, valid_until, revoked_at,
                (revoked_at IS NULL AND (valid_until IS NULL OR valid_until > now())
                 AND valid_from <= now()) AS active
           FROM consents
          ORDER BY id DESC
          LIMIT 200`
      );
      return r.rows;
    });
    res.json({ consents: rows });
  } catch (err) {
    console.error('[consents] list failed', err);
    res.status(500).json({ error: 'could not load consents' });
  }
});

consentsRouter.post('/consents', requireAuth('org_admin', 'employee'), async (req, res) => {
  const scope = req.body?.scope === 'aggregate' ? 'aggregate' : 'individual';
  let employeeId = Number(req.body?.employee_id);
  const validDays = Number(req.body?.valid_days || 90);

  if (req.user.role === 'employee') {
    employeeId = req.user.employee_id;
  }
  if (!Number.isInteger(employeeId)) return res.status(400).json({ error: 'employee_id required' });

  try {
    const created = await withContext(req.user, async (client) => {
      if (req.user.role === 'org_admin') {
        const ok = await client.query('SELECT 1 FROM employees WHERE id = $1', [employeeId]);
        if (!ok.rows.length) {
          const e = new Error('employee is not in your organization');
          e.status = 403;
          throw e;
        }
      }
      const r = await client.query(
        `INSERT INTO consents (employee_id, org_id, scope, valid_from, valid_until)
         VALUES ($1, $2, $3, now(), now() + make_interval(days => $4))
         RETURNING id, employee_id, org_id, scope, valid_from, valid_until, revoked_at`,
        [employeeId, req.user.org_id, scope, validDays]
      );
      await client.query(
        `INSERT INTO audit_log (actor, action, target) VALUES ($1, 'consent_grant', $2)`,
        [req.user.username, `employee:${employeeId} scope:${scope}`]
      );
      return r.rows[0];
    });
    res.status(201).json({ consent: created });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[consents] create failed', err);
    res.status(500).json({ error: 'could not create consent' });
  }
});

consentsRouter.post('/consents/:id/revoke', requireAuth('org_admin', 'employee'), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'bad consent id' });
  try {
    const row = await withContext(req.user, async (client) => {
      const r = await client.query(
        `UPDATE consents SET revoked_at = now()
          WHERE id = $1 AND revoked_at IS NULL
        RETURNING id, employee_id, revoked_at`,
        [id]
      );
      if (!r.rows.length) {
        const e = new Error('active consent not found');
        e.status = 404;
        throw e;
      }
      await client.query(
        `INSERT INTO audit_log (actor, action, target) VALUES ($1, 'consent_revoke', $2)`,
        [req.user.username, `employee:${r.rows[0].employee_id} consent:${id}`]
      );
      return r.rows[0];
    });
    res.json({ ok: true, consent: row });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[consents] revoke failed', err);
    res.status(500).json({ error: 'could not revoke consent' });
  }
});
