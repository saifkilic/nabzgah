import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { pool, withService } from './db.js';
import { getLog, closeLog } from './log.js';
import { requireAuth, signToken, USERNAME_RE, USERNAME_RULE } from './auth.js';
import { initWs } from './ws.js';
import { startOutboxRelay } from './outboxRelay.js';
import { startDbWriter } from './consumers/dbWriter.js';
import { startAlertEngine } from './consumers/alertEngine.js';
import { ingestRouter } from './routes/ingest.js';
import { alertsRouter } from './routes/alerts.js';
import { vitalsRouter } from './routes/vitals.js';
import { orgRouter } from './routes/org.js';
import { consentsRouter } from './routes/consents.js';
import { adminRouter } from './routes/admin.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: '2mb' }));

app.use((req, res, next) => {
  const t0 = Date.now();
  res.on('finish', () => {
    if (req.path !== '/health') {
      console.log(`${req.method} ${req.path} -> ${res.statusCode} (${Date.now() - t0}ms)`);
    }
  });
  next();
});

app.post('/auth/login', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password required' });
  try {
    const { rows } = await pool.query('SELECT * FROM authenticate($1, $2)', [username, password]);
    if (!rows.length) return res.status(401).json({ error: 'invalid username or password' });
    const u = rows[0];
    if (u.status !== 'approved') {
      return res.status(403).json({
        error: u.status === 'rejected'
          ? 'Your signup request was rejected. Contact the platform admin.'
          : 'Your account is waiting for platform admin approval. You can sign in after it is approved.',
      });
    }
    res.json({
      token: signToken(u),
      user: {
        username: u.username,
        role: u.role,
        org_id: u.org_id,
        hospital_id: u.hospital_id,
        employee_id: u.employee_id,
      },
    });
  } catch (err) {
    console.error('[auth] login failed', err);
    res.status(500).json({ error: 'login failed' });
  }
});

app.post('/auth/signup', async (req, res) => {
  const body = req.body || {};
  const accountType = body.account_type;
  const name = String(body.name || '').trim();
  const username = String(body.username || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!['hospital', 'organization'].includes(accountType)) {
    return res.status(400).json({ error: 'Choose hospital or organization as the account type.' });
  }
  if (name.length < 2 || name.length > 120) {
    return res.status(400).json({ error: 'Enter a name for the hospital or organization.' });
  }
  if (!USERNAME_RE.test(username)) {
    return res.status(400).json({ error: USERNAME_RULE });
  }
  if (password.length < 6 || password.length > 100) {
    return res.status(400).json({ error: 'Password must be at least 6 characters.' });
  }

  let capacity = null;
  let lat = null;
  let lon = null;
  let address = null;
  if (accountType === 'hospital') {
    capacity = Number(body.capacity);
    lat = Number(body.lat);
    lon = Number(body.lon);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 100000) {
      return res.status(400).json({ error: 'Enter a valid bed capacity (1 or more).' });
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      return res.status(400).json({ error: 'Enter a valid latitude between -90 and 90.' });
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      return res.status(400).json({ error: 'Enter a valid longitude between -180 and 180.' });
    }
  } else {
    address = String(body.address || '').trim().slice(0, 200) || null;
  }

  try {
    const created = await withService(async (client) => {
      const dup = await client.query('SELECT 1 FROM users WHERE lower(username) = lower($1)', [username]);
      if (dup.rows.length) {
        const e = new Error('That username is already taken. Choose a different username.');
        e.status = 409;
        throw e;
      }

      const meta = accountType === 'hospital'
        ? { name, capacity, lat, lon }
        : { name, address };

      const u = await client.query(
        `INSERT INTO users (username, password_hash, role, status, signup_meta)
         VALUES ($1, crypt($2, gen_salt('bf', 8)), $3, 'pending', $4)
         RETURNING id`,
        [username, password, accountType === 'hospital' ? 'hospital' : 'org_admin', meta]
      );

      await client.query(
        'INSERT INTO audit_log (actor, action, target) VALUES ($1, $2, $3)',
        [username, 'signup_request', 'user:' + u.rows[0].id]
      );

      return { userId: u.rows[0].id };
    });
    res.status(201).json({
      pending: true,
      user_id: created.userId,
      message: 'Signup request sent. The platform admin must approve your account before you can sign in.',
    });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    if (err.code === '23505') return res.status(409).json({ error: 'That username is already taken. Choose a different username.' });
    console.error('[auth] signup failed', err);
    res.status(500).json({ error: 'signup failed' });
  }
});

app.get('/me', requireAuth(), (req, res) => res.json({ user: req.user }));
app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true });
  } catch {
    res.status(503).json({ ok: false });
  }
});

app.use('/', ingestRouter);
app.use('/', alertsRouter);
app.use('/', vitalsRouter);
app.use('/', orgRouter);
app.use('/', consentsRouter);
app.use('/', adminRouter);

const dist = path.resolve(__dirname, '../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^\/(?!auth|vitals|alerts|devices|org|consents|audit|metrics|sim|hospitals|health|me).*/, (req, res) => {
    res.sendFile(path.join(dist, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid JSON body' });
  console.error('[server] unhandled error', err);
  res.status(500).json({ error: 'internal error' });
});

const server = http.createServer(app);
const wsHub = initWs(server);

async function main() {
  const log = await getLog();
  const relay = startOutboxRelay();
  const dbWriter = startDbWriter(log);
  await dbWriter.start();
  const alertEngine = await startAlertEngine(log);

  server.listen(config.port, config.host, () => {
    console.log(`[server] nabzgah API + WS on http://${config.host}:${config.port}`);
  });

  const shutdown = async () => {
    console.log('\n[server] shutting down');
    relay.stop();
    await alertEngine.stop().catch(() => {});
    await dbWriter.stop().catch(() => {});
    wsHub.close();
    await closeLog();
    await pool.end().catch(() => {});
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[server] fatal startup error', err);
  process.exit(1);
});
