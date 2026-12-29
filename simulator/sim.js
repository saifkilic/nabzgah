import http from 'node:http';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';
import { SCENARIOS, nextReading } from './scenarios.js';
import { faults, chance, randInt, shuffle } from './faults.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../.env') });
dotenv.config();

const API_URL = process.env.API_URL || 'http://localhost:4000';
const INGEST_KEY = process.env.INGEST_API_KEY || 'pulsegrid-device-key';
const N_DEVICES = Number(process.env.N_DEVICES || 100);
const RATE_HZ = Number(process.env.SIM_RATE_HZ || 1);
const CONTROL_PORT = Number(process.env.CONTROL_PORT || 4001);
const CONTROL_HOST = process.env.HOST || '127.0.0.1';

const stats = {
  startedAt: new Date().toISOString(),
  batchesSent: 0,
  readingsSent: 0,
  httpOk: 0,
  httpErr: 0,
  lastError: null,
};

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--scenario') out.scenario = argv[i + 1];
    if (a === '--device') out.device = Number(argv[i + 1]);
    if (a === '--duration') out.duration = Number(argv[i + 1]);
  }
  return out;
}
const args = parseArgs(process.argv.slice(2));

const devices = [];
for (let id = 1; id <= N_DEVICES; id += 1) {
  const baseHr = 55 + Math.random() * 30;
  const baseSpo2 = 96 + Math.random() * 3;
  const baseTemp = 36.4 + Math.random() * 0.5;
  devices.push({
    id,
    baseHr,
    baseSpo2,
    baseTemp,
    hr: baseHr,
    spo2: baseSpo2,
    temp: baseTemp,
    steps: Math.floor(Math.random() * 300),
    activity: 'rest',
    activityUntil: 0,
    driftSec: chance(faults.clockDrift) ? (Math.random() * 6 - 3) : 0,
    scenario: null,
    offlineUntil: 0,
    buffer: [],
    lastBatch: null,
  });
}

async function sendBatch(batch) {
  stats.batchesSent += 1;
  stats.readingsSent += batch.readings.length;
  try {
    const resp = await fetch(`${API_URL}/vitals`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-ingest-key': INGEST_KEY,
      },
      body: JSON.stringify(batch),
    });
    if (resp.ok) {
      stats.httpOk += 1;
    } else {
      stats.httpErr += 1;
      stats.lastError = `${resp.status} ${await resp.text().catch(() => '')}`.slice(0, 200);
    }
  } catch (err) {
    stats.httpErr += 1;
    stats.lastError = err.message;
  }
}

async function tickDevice(dev, nowMs) {

  if (dev.scenario && nowMs >= dev.scenario.until) {
    dev.scenario = null;
    dev.activity = 'rest';
    dev.activityUntil = 0;
  }

  const r = nextReading(dev, nowMs);

  if (chance(faults.garbage) || dev.scenario?.name === 'garbage') {
    if (Math.random() < 0.5) r.hr = 0;
    else r.spo2 = 0;
  }

  const tsMs = nowMs + dev.driftSec * 1000;
  const reading = {
    device_id: dev.id,
    ts: new Date(tsMs).toISOString(),
    hr: r.hr,
    spo2: r.spo2,
    temp: r.temp,
    steps: r.steps,
  };

  if (dev.offlineUntil > nowMs) {
    if (dev.buffer.length < 5000) dev.buffer.push(reading);
    return;
  }

  if (dev.offlineUntil !== 0 && dev.offlineUntil <= nowMs) {
    dev.offlineUntil = 0;
    dev.buffer.push(reading);
    const late = dev.buffer.splice(0);
    if (chance(faults.outOfOrder)) shuffle(late);
    const batch = { batch_id: randomUUID(), readings: late };
    dev.lastBatch = batch;
    await sendBatch(batch);
    return;
  }

  if (chance(faults.late)) {
    dev.offlineUntil = nowMs + randInt(faults.offlineMinS, faults.offlineMaxS) * 1000;
    dev.buffer.push(reading);
    return;
  }

  const batch = { batch_id: randomUUID(), readings: [reading] };
  dev.lastBatch = batch;
  await sendBatch(batch);

  if (dev.lastBatch && chance(faults.duplicate)) {
    await sendBatch(dev.lastBatch);
  }
}

let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    const nowMs = Date.now();
    await Promise.allSettled(devices.map((d) => tickDevice(d, nowMs)));
  } finally {
    ticking = false;
  }
}

function triggerScenario({ name, device_id, duration }) {
  if (!SCENARIOS[name]) {
    return { status: 400, body: { error: 'unknown scenario', available: Object.keys(SCENARIOS) } };
  }
  let dev = null;
  if (device_id != null) {
    dev = devices.find((d) => d.id === Number(device_id));
    if (!dev) return { status: 404, body: { error: 'device not found in simulator range 1..' + N_DEVICES } };
  } else {

    const idleRest = devices.filter((d) => !d.scenario && d.activity === 'rest' && d.offlineUntil <= Date.now());
    const idle = devices.filter((d) => !d.scenario);
    const pool = idleRest.length ? idleRest : idle.length ? idle : devices;
    dev = pool[Math.floor(Math.random() * pool.length)];
  }
  const dur = Number(duration) > 0 ? Number(duration) : SCENARIOS[name].duration;
  const now = Date.now();
  dev.scenario = { name, startedAt: now, until: now + dur * 1000 };
  dev.offlineUntil = 0;
  dev.buffer = [];
  dev.activityUntil = 0;
  return {
    status: 200,
    body: {
      device_id: dev.id,
      scenario: name,
      label: SCENARIOS[name].label,
      duration_s: dur,
      until: new Date(dev.scenario.until).toISOString(),
    },
  };
}

const control = http.createServer((req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { 'content-type': 'application/json' });
    res.end(JSON.stringify(obj));
  };
  if (req.method === 'GET' && req.url === '/state') {
    return send(200, {
      devices: devices.length,
      rate_hz: RATE_HZ,
      api_url: API_URL,
      stats,
      active_scenarios: devices
        .filter((d) => d.scenario)
        .map((d) => ({
          device_id: d.id,
          scenario: d.scenario.name,
          until: new Date(d.scenario.until).toISOString(),
        })),
      offline_devices: devices.filter((d) => d.offlineUntil > Date.now()).length,
    });
  }
  if (req.method === 'POST' && req.url === '/scenario') {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      try {
        const result = triggerScenario(JSON.parse(body || '{}'));
        send(result.status, result.body);
      } catch {
        send(400, { error: 'invalid JSON' });
      }
    });
    return;
  }
  send(404, { error: 'not found' });
});

control.listen(CONTROL_PORT, CONTROL_HOST, () => {
  console.log(`[sim] control endpoint on http://${CONTROL_HOST}:${CONTROL_PORT}`);
  console.log(`[sim] ${N_DEVICES} virtual devices -> ${API_URL}/vitals at ${RATE_HZ} Hz`);
  console.log(`[sim] faults: duplicates ${(faults.duplicate * 100).toFixed(1)}%, garbage ${(faults.garbage * 100).toFixed(1)}%, late ${faults.late}, ooo ${(faults.outOfOrder * 100).toFixed(1)}%`);
});

setInterval(tick, Math.round(1000 / RATE_HZ));

if (args.scenario) {
  setTimeout(() => {
    const result = triggerScenario({ name: args.scenario, device_id: args.device, duration: args.duration });
    console.log('[sim] CLI scenario:', JSON.stringify(result.body));
  }, 2000);
}
