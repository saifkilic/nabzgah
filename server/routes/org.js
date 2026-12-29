import express from 'express';
import { withContext, withService } from '../db.js';
import { requireAuth, USERNAME_RE, USERNAME_RULE } from '../auth.js';

export const orgRouter = express.Router();

orgRouter.get('/org/summary', requireAuth('org_admin'), async (req, res) => {
  try {
    const row = await withContext(req.user, async (client) => {
      const r = await client.query('SELECT * FROM org_summary()');
      return r.rows[0] || null;
    });
    if (!row) {
      return res.json({
        suppressed: true,
        reason: 'minimum group size (5 active devices) not met',
      });
    }
    res.json({
      suppressed: false,
      org_name: row.org_name,
      device_count: row.device_count,
      reporting_devices: row.reporting_devices,
      normal: row.normal,
      warning: row.warning,
      critical: row.critical,
      avg_hr: row.avg_hr,
      avg_spo2: row.avg_spo2,
      avg_temp: row.avg_temp,
      open_alerts: row.open_alerts,
      generated_at: row.generated_at,
    });
  } catch (err) {
    console.error('[org] summary failed', err);
    res.status(500).json({ error: 'could not load summary' });
  }
});

orgRouter.get('/org/employees', requireAuth('org_admin'), async (req, res) => {
  try {
    const data = await withContext(req.user, async (client) => {
      const org = await client.query('SELECT name FROM organizations WHERE id = $1', [req.user.org_id]);
      const emps = await client.query(
        `SELECT e.id AS employee_id,
                'Employee #' || e.id AS alias,
                u.username,
                e.birth_year,
                d.id AS device_id,
                c.id AS consent_id,
                c.valid_from,
                c.valid_until,
                (c.id IS NOT NULL) AS consented
           FROM employees e
           JOIN devices d ON d.employee_id = e.id
           LEFT JOIN users u ON u.employee_id = e.id AND u.role = 'employee'
           LEFT JOIN LATERAL (
             SELECT cc.id, cc.valid_from, cc.valid_until
               FROM consents cc
              WHERE cc.employee_id = e.id
                AND cc.scope = 'individual'
                AND cc.revoked_at IS NULL
                AND (cc.valid_until IS NULL OR cc.valid_until > now())
                AND cc.valid_from <= now()
              ORDER BY cc.id DESC
              LIMIT 1
           ) c ON true
          WHERE e.org_id = $1
          ORDER BY e.id`,
        [req.user.org_id]
      );
      const consentedDevices = emps.rows.filter((e) => e.consented).map((e) => e.device_id);
      const vitals = new Map();
      if (consentedDevices.length) {
        const v = await client.query(
          `SELECT DISTINCT ON (device_id) device_id, ts, hr, spo2, temp, steps
             FROM vitals
            WHERE device_id = ANY($1::int[]) AND quality = 'ok'
            ORDER BY device_id, ts DESC`,
          [consentedDevices]
        );
        for (const r of v.rows) vitals.set(r.device_id, r);
      }
      return {
        org_name: org.rows[0]?.name || '',
        employees: emps.rows.map((e) => ({
          ...e,
          latest: e.consented ? vitals.get(e.device_id) || null : null,
        })),
      };
    });
    res.json(data);
  } catch (err) {
    console.error('[org] employees failed', err);
    res.status(500).json({ error: 'could not load employees' });
  }
});

orgRouter.post('/org/employees', requireAuth('org_admin'), async (req, res) => {
  const body = req.body || {};
  const fullName = String(body.full_name || '').trim();
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');
  const birthRaw = body.birth_year;
  const thisYear = new Date().getFullYear();
  let birthYear = null;

  if (fullName.length < 2 || fullName.length > 120) {
    return res.status(400).json({ error: 'Enter the employee full name.' });
  }
  if (birthRaw !== undefined && birthRaw !== null && String(birthRaw).trim() !== '') {
    birthYear = Number(birthRaw);
    if (!Number.isInteger(birthYear) || birthYear < 1900 || birthYear > thisYear) {
      return res.status(400).json({ error: `Birth year must be between 1900 and ${thisYear}.` });
    }
  }
  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ error: USERNAME_RULE });
  }
  if (password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  try {
    const created = await withService(async (client) => {
      const existing = await client.query(
        'SELECT org_id FROM users WHERE lower(username) = lower($1) LIMIT 1',
        [username]
      );
      if (existing.rows.length) {
        const sameOrg = existing.rows[0].org_id === req.user.org_id;
        const e = new Error(
          sameOrg
            ? 'This username is already used in your organization. Add a unique identifier, such as your organization prefix.'
            : 'That username is already taken. Add a unique identifier, such as your organization prefix.'
        );
        e.status = 409;
        throw e;
      }

      const emp = await client.query(
        `INSERT INTO employees (org_id, full_name_enc, birth_year)
         VALUES ($1, pgp_sym_encrypt($2, 'pulsegrid-demo-key'), $3)
         RETURNING id`,
        [req.user.org_id, fullName, birthYear]
      );
      const employeeId = emp.rows[0].id;
      const dev = await client.query(
        'INSERT INTO devices (employee_id, org_id, active) VALUES ($1, $2, true) RETURNING id',
        [employeeId, req.user.org_id]
      );
      const usr = await client.query(
        `INSERT INTO users (username, password_hash, role, org_id, employee_id, status)
         VALUES ($1, crypt($2, gen_salt('bf', 8)), 'employee', $3, $4, 'approved')
         RETURNING id, username`,
        [username, password, req.user.org_id, employeeId]
      );
      await client.query(
        'INSERT INTO audit_log (actor, action, target) VALUES ($1, $2, $3)',
        [req.user.username, 'create_employee', 'employee:' + employeeId]
      );
      return {
        employee_id: employeeId,
        device_id: dev.rows[0].id,
        username: usr.rows[0].username,
      };
    });
    res.status(201).json({ employee: created });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.code === '23505') {
      return res.status(409).json({ error: 'That username is already taken. Add a unique identifier, such as your organization prefix.' });
    }
    console.error('[org] add employee failed', err);
    res.status(500).json({ error: 'could not add employee' });
  }
});
