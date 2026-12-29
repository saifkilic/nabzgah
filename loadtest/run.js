const args = process.argv.slice(2);
function arg(name, def) {
  const i = args.indexOf('--' + name);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
}

const BASE = arg('base', 'http://localhost:4000');
const KEY = arg('key', 'pulsegrid-device-key');
const RATE = Number(arg('rate', 200));
const DURATION = Number(arg('duration', 20));
const DEVICES = Number(arg('devices', 100));
const SCENARIO_DEVICE = Number(arg('device', 1));
const SCENARIO = arg('scenario', '');
const MAX_INFLIGHT = Number(arg('max-inflight', 600));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const percentile = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

async function login(username, password) {
  const r = await fetch(BASE + '/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  if (!r.ok) throw new Error('login failed for ' + username + ': ' + r.status);
  return (await r.json()).token;
}

async function main() {
  const adminToken = await login('admin', 'admin123');
  let hospitalToken = null;
  try { hospitalToken = await login('hosp1', 'hosp123'); } catch {  }
  const authHeaders = { authorization: 'Bearer ' + adminToken };

  console.log(`Load test (open-loop): ${RATE} readings/s for ${DURATION}s across ${DEVICES} devices -> ${BASE}`);
  const writeLat = [];
  const readLat = [];
  const total = RATE * DURATION;
  let attempted = 0;
  let launched = 0;
  let ok = 0;
  let failed = 0;
  let skipped = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  let stopped = false;

  const sendReading = (deviceId) => {
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    const t0 = performance.now();
    const reading = {
      device_id: deviceId,
      ts: new Date().toISOString(),
      hr: 70 + Math.floor(Math.random() * 15),
      spo2: 96 + Math.floor(Math.random() * 3),
      temp: 36.5 + Math.random() * 0.3,
      steps: 100,
    };
    fetch(BASE + '/vitals', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-ingest-key': KEY },
      body: JSON.stringify({ batch_id: crypto.randomUUID(), readings: [reading] }),
      signal: AbortSignal.timeout(30000),
    })
      .then((r) => {
        writeLat.push(performance.now() - t0);
        if (r.ok) ok += 1; else failed += 1;
      })
      .catch(() => {
        writeLat.push(performance.now() - t0);
        failed += 1;
      })
      .finally(() => { inFlight -= 1; });
  };

  const readerLoop = (async () => {
    while (!stopped) {
      const t0 = performance.now();
      try {
        await fetch(`${BASE}/devices/${1 + Math.floor(Math.random() * DEVICES)}/vitals`, { headers: authHeaders });
        readLat.push(performance.now() - t0);
      } catch {  }
      await sleep(100);
    }
  })();

  const startMs = performance.now();
  const intervalMs = 1000 / RATE;
  let nextAt = startMs;
  let scenarioPromise = null;
  const scenarioOffsetMs = (DURATION / 2) * 1000;

  const pump = setInterval(() => {
    const now = performance.now();
    while (attempted < total && nextAt <= now) {
      nextAt += intervalMs;
      attempted += 1;
      if (inFlight >= MAX_INFLIGHT) { skipped += 1; continue; }
      const deviceId = 1 + (launched % DEVICES);
      launched += 1;
      sendReading(deviceId);
    }
    if (SCENARIO && !scenarioPromise && now - startMs >= scenarioOffsetMs) {
      scenarioPromise = fetch(BASE + '/sim/scenario', {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...authHeaders },
        body: JSON.stringify({ name: SCENARIO, device_id: SCENARIO_DEVICE }),
      })
        .then((r) => r.json())
        .then((j) => ({ triggerMs: Date.now(), body: j }))
        .catch((e) => ({ triggerMs: Date.now(), error: e.message }));
    }
  }, 2);

  const hardStop = performance.now() + (DURATION + 20) * 1000;
  while (attempted < total && performance.now() < hardStop) await sleep(20);
  clearInterval(pump);
  const drainDeadline = Date.now() + 35000;
  while (inFlight > 0 && Date.now() < drainDeadline) await sleep(10);
  stopped = true;
  await readerLoop;
  const loadElapsed = Math.max(0.001, (performance.now() - startMs) / 1000);

  let alertLatencyTrigger = null;
  let alertLatencyDetection = null;
  let alertDelivery = null;
  let scenarioInfo = null;
  if (scenarioPromise) {
    const trig = await scenarioPromise;
    scenarioInfo = trig.body || trig;
    if (trig.triggerMs && scenarioInfo && scenarioInfo.device_id) {
      const deadline = Date.now() + 100000;
      while (Date.now() < deadline) {
        try {
          const r = await fetch(BASE + '/alerts', {
            headers: { authorization: 'Bearer ' + (hospitalToken || adminToken) },
          });
          if (r.ok) {
            const data = await r.json();
            const a = (data.alerts || []).find(
              (x) => Number(x.device_id) === SCENARIO_DEVICE && new Date(x.created_at).getTime() >= trig.triggerMs - 2000
            );
            if (a) {
              alertLatencyTrigger = (new Date(a.created_at).getTime() - trig.triggerMs) / 1000;
              if (a.trigger_ts) {
                alertLatencyDetection = (new Date(a.created_at).getTime() - new Date(a.trigger_ts).getTime()) / 1000;
              }
              break;
            }
          }
        } catch {  }
        await sleep(1000);
      }
    }
  }

  try {
    const m = await (await fetch(BASE + '/metrics', { headers: authHeaders })).json();
    alertDelivery = m.alert_latency || null;
  } catch {  }

  const summary = {
    rate_target: RATE,
    pacing: 'open-loop (background requests, not awaited per tick)',
    duration_s: loadElapsed.toFixed(1),
    target_s: DURATION,
    launched,
    sent: ok + failed,
    ok,
    failed,
    skipped_over_cap: skipped,
    max_inflight: maxInFlight,
    inserts_per_sec: (ok / loadElapsed).toFixed(1),

    write_p50_ms: percentile(writeLat, 0.5).toFixed(1),
    write_p95_ms: percentile(writeLat, 0.95).toFixed(1),
    read_p50_ms: percentile(readLat, 0.5).toFixed(1),
    read_p95_ms: percentile(readLat, 0.95).toFixed(1),
    scenario: scenarioInfo,
    alert_latency_from_trigger_s: alertLatencyTrigger != null ? alertLatencyTrigger.toFixed(1) : 'n/a',
    alert_latency_detection_s: alertLatencyDetection != null ? alertLatencyDetection.toFixed(1) : 'n/a',
    alert_latency_metrics: alertDelivery,
    note: skipped > 0 ? `${skipped} slots were skipped because ${MAX_INFLIGHT} requests were already in flight` : undefined,
  };
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
