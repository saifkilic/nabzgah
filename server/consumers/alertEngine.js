import { withService } from '../db.js';
import { config } from '../config.js';
import { summarizeAlert } from '../ai.js';
import { normalizeReading, qualityOf } from '../quality.js';

const states = new Map();
const cooldown = new Map();

const claimedByDevice = new Map();
const consentedOrgByDevice = new Map();

const STALE_MS = 2000;
const TACHY_SUSTAIN_MS = 20000;
const HYPOXIA_SUSTAIN_MS = 15000;
const FEVER_SUSTAIN_MS = 60000;
const FALL_SUSTAIN_MS = 20000;
const COOLDOWN_MS = 15000;

function getState(deviceId) {
  let s = states.get(deviceId);
  if (!s) {
    s = {
      hrMean: null,
      hrVar: 36,
      spo2Mean: null,
      spo2Var: 4,
      tempMean: null,
      samples: 0,
      lastTs: 0,
      lastSteps: 0,
      stepsWin: [],
      spo2Win: [],
      cond: { tachycardia: null, hypoxia: null, fever: null, fall: null },
      lastPersist: 0,
    };
    states.set(deviceId, s);
  }
  return s;
}

function stepsAt(s, cutoffMs) {
  for (const e of s.stepsWin) {
    if (e.ts >= cutoffMs) return e.steps;
  }

  return s.stepsWin.length ? s.stepsWin[0].steps : s.lastSteps;
}

function prune(s, now) {
  const keepAfter = now - 240000;
  while (s.stepsWin.length && s.stepsWin[0].ts < keepAfter) s.stepsWin.shift();
  while (s.spo2Win.length && s.spo2Win[0].ts < keepAfter) s.spo2Win.shift();
}

function canAttempt(deviceId, condition, now) {
  const key = deviceId + ':' + condition;
  const last = cooldown.get(key) || 0;
  if (now - last < COOLDOWN_MS) return false;
  cooldown.set(key, now);
  return true;
}

function evaluate(reading) {
  if (qualityOf(reading) !== 'ok') return [];
  if (reading.hr == null || reading.spo2 == null || reading.temp == null) return [];

  const deviceId = reading.device_id;
  const now = new Date(reading.ts).getTime();
  const s = getState(deviceId);

  if (s.lastTs && now < s.lastTs - STALE_MS) return [];
  const dtSec = s.lastTs ? Math.min(Math.max((now - s.lastTs) / 1000, 0.1), 120) : 1;
  if (now > s.lastTs) s.lastTs = now;

  let z = 0;
  if (s.samples >= 3 && s.hrMean != null) {
    const hrStd = Math.max(Math.sqrt(s.hrVar), 5);
    z = (reading.hr - s.hrMean) / hrStd;
  }

  const alpha = 1 - Math.exp(-dtSec / 600);

  if (s.samples === 0) {
    s.hrMean = reading.hr;
    s.spo2Mean = reading.spo2;
    s.tempMean = reading.temp;
    s.hrVar = 36;
    s.spo2Var = 4;
  } else {
    const hrStdNow = Math.max(Math.sqrt(s.hrVar), 5);
    const spo2StdNow = Math.max(Math.sqrt(s.spo2Var), 1.5);
    const clampDelta = (x, lim) => Math.max(-lim, Math.min(lim, x));
    const dHr = clampDelta(reading.hr - s.hrMean, 2 * hrStdNow);
    s.hrMean += alpha * dHr;
    s.hrVar = (1 - alpha) * (s.hrVar + alpha * dHr * dHr);
    const dSpo2 = clampDelta(reading.spo2 - s.spo2Mean, 2 * spo2StdNow);
    s.spo2Mean += alpha * dSpo2;
    s.spo2Var = (1 - alpha) * (s.spo2Var + alpha * dSpo2 * dSpo2);
    const dTemp = clampDelta(reading.temp - s.tempMean, 1.0);
    s.tempMean += alpha * dTemp;
  }
  s.samples += 1;

  let steps = reading.steps == null ? s.lastSteps : reading.steps;

  if (s.stepsWin.length && steps < s.lastSteps - 5) {
    s.stepsWin = [];
    s.lastSteps = steps;
  }
  s.lastSteps = steps;
  s.stepsWin.push({ ts: now, steps });
  s.spo2Win.push({ ts: now, spo2: reading.spo2 });
  prune(s, now);

  if (s.samples < 4) return [];

  const steps60 = Math.max(0, steps - stepsAt(s, now - 60000));
  const steps180 = Math.max(0, steps - stepsAt(s, now - 180000));
  let maxSpo2 = reading.spo2;
  for (const e of s.spo2Win) {
    if (e.ts >= now - 120000 && e.spo2 > maxSpo2) maxSpo2 = e.spo2;
  }

  const fired = [];
  const cond = s.cond;

  const tachyNow = z > 3 && steps60 < 10;
  if (tachyNow) {
    if (cond.tachycardia == null) cond.tachycardia = now;
  } else cond.tachycardia = null;
  if (tachyNow && now - cond.tachycardia >= TACHY_SUSTAIN_MS) {
    if (canAttempt(deviceId, 'tachycardia', now)) fired.push(['tachycardia', 'warning']);
  }

  const lowSpo2 = reading.spo2 < 90;
  if (lowSpo2) {
    if (cond.hypoxia == null) cond.hypoxia = now;
  } else cond.hypoxia = null;
  const hypoSustained = lowSpo2 && now - cond.hypoxia >= HYPOXIA_SUSTAIN_MS;
  const rapidFall = maxSpo2 - reading.spo2 >= 6;
  if (hypoSustained || rapidFall) {
    if (canAttempt(deviceId, 'hypoxia', now)) fired.push(['hypoxia', 'critical']);
  }

  const feverNow = reading.temp > 38.5;
  if (feverNow) {
    if (cond.fever == null) cond.fever = now;
  } else cond.fever = null;
  if (feverNow && now - cond.fever >= FEVER_SUSTAIN_MS) {
    if (canAttempt(deviceId, 'fever', now)) fired.push(['fever', 'warning']);
  }

  const fallNow = z > 3 && steps60 < 5 && steps180 > 15;
  if (fallNow) {
    if (cond.fall == null) cond.fall = now;
  } else cond.fall = null;
  if (fallNow && now - cond.fall >= FALL_SUSTAIN_MS) {
    if (canAttempt(deviceId, 'composite_critical', now)) fired.push(['composite_critical', 'critical']);
  }

  if (tachyNow && (lowSpo2 || rapidFall)) {
    if (canAttempt(deviceId, 'composite_critical', now)) fired.push(['composite_critical', 'critical']);
  }

  return fired.map(([condition, severity]) => [condition, severity, reading]);
}

async function createAlert(deviceId, condition, severity, triggerTs) {
  const alert = await withService(async (client) => {

    const hosp = await client.query(
      `SELECT h.id, h.name,
              ST_Distance(h.location, (SELECT last_location FROM devices WHERE id = $1)) AS meters
         FROM hospitals h
        WHERE h.in_use < h.capacity
          AND (SELECT last_location FROM devices WHERE id = $1) IS NOT NULL
        ORDER BY h.location <-> (SELECT last_location FROM devices WHERE id = $1)
        LIMIT 1`,
      [deviceId]
    );
    const nearest = hosp.rows[0] || null;

    const ins = await client.query(
      `INSERT INTO alerts (device_id, condition, severity, status, hospital_id, trigger_ts)
       VALUES ($1, $2, $3, 'open', $4, $5)
       ON CONFLICT (device_id, condition)
         WHERE status IN ('open', 'escalated', 'acknowledged', 'claimed', 'dispatched')
         DO NOTHING
       RETURNING *`,
      [deviceId, condition, severity, nearest?.id ?? null, triggerTs || null]
    );
    if (!ins.rows.length) return null;

    const row = ins.rows[0];
    const dev = await client.query('SELECT org_id FROM devices WHERE id = $1', [deviceId]);
    const orgId = dev.rows[0]?.org_id ?? null;
    const rooms = [];
    if (nearest) rooms.push('hospital:' + nearest.id);
    if (orgId) rooms.push('org:' + orgId);

    await client.query(
      'INSERT INTO outbox (event_type, payload) VALUES ($1, $2)',
      [
        'alert_new',
        JSON.stringify({
          rooms,
          data: {
            type: 'alert_new',
            alert_id: Number(row.id),
            device_id: deviceId,
            condition,
            severity,
            hospital_id: nearest?.id ?? null,
            distance_m: nearest ? Math.round(Number(nearest.meters)) : null,
            created_at: row.created_at,
          },
        }),
      ]
    );
    return row;
  });
  if (!alert) return;

  runAiSummary(alert).catch((e) => console.error('[ai] summary failed:', e.message));
}

async function runAiSummary(alert) {
  try {
    const deviceId = alert.device_id;
    const { vitals, orgId, birthYear } = await withService(async (client) => {
      const v = await client.query(
        `SELECT ts, hr, spo2, temp, steps
           FROM vitals
          WHERE device_id = $1 AND ts > now() - interval '5 minutes'
          ORDER BY ts`,
        [deviceId]
      );
      const meta = await client.query(
        `SELECT d.org_id, e.birth_year
           FROM devices d JOIN employees e ON e.id = d.employee_id
          WHERE d.id = $1`,
        [deviceId]
      );
      return {
        vitals: v.rows,
        orgId: meta.rows[0]?.org_id ?? null,
        birthYear: meta.rows[0]?.birth_year ?? null,
      };
    });

    const report = await summarizeAlert({
      condition: alert.condition,
      severity: alert.severity,
      vitals,
      birthYear,
      deviceId,
    });

    await withService(async (client) => {
      await client.query('UPDATE alerts SET ai_report = $1 WHERE id = $2', [JSON.stringify(report), alert.id]);
      const rooms = [];
      if (alert.hospital_id) rooms.push('hospital:' + alert.hospital_id);
      if (orgId) rooms.push('org:' + orgId);
      await client.query(
        'INSERT INTO outbox (event_type, payload) VALUES ($1, $2)',
        [
          'ai_update',
          JSON.stringify({
            rooms,
            data: { type: 'ai_update', alert_id: Number(alert.id), ai_report: report },
          }),
        ]
      );
    });
  } catch (err) {
    console.error('[alertEngine] ai update error:', err.message);
  }
}

async function refreshLiveMaps() {
  try {
    await withService(async (client) => {
      const claimed = await client.query(
        `SELECT id, device_id, hospital_id FROM alerts WHERE status = 'claimed'`
      );
      claimedByDevice.clear();
      for (const r of claimed.rows) {
        claimedByDevice.set(r.device_id, { alert_id: Number(r.id), hospital_id: r.hospital_id });
      }
      const consented = await client.query(
        `SELECT DISTINCT d.id AS device_id, d.org_id
           FROM devices d
           JOIN consents c ON c.employee_id = d.employee_id
          WHERE c.scope = 'individual'
            AND c.revoked_at IS NULL
            AND (c.valid_until IS NULL OR c.valid_until > now())
            AND c.valid_from <= now()`
      );
      consentedOrgByDevice.clear();
      for (const r of consented.rows) consentedOrgByDevice.set(r.device_id, r.org_id);
    });
  } catch (err) {
    console.error('[alertEngine] map refresh failed:', err.message);
  }
}

async function escalateStaleAlerts() {
  try {
    const stale = await withService((client) =>
      client.query(
        `SELECT id, device_id, hospital_id, condition, severity
           FROM alerts
          WHERE status = 'open' AND created_at < now() - make_interval(secs => $1)`,
        [config.escalateAfterSeconds]
      )
    );
    for (const row of stale.rows) {
      await withService(async (client) => {
        const upd = await client.query(
          `UPDATE alerts SET status = 'escalated'
            WHERE id = $1 AND status = 'open'
            RETURNING id, device_id, hospital_id, condition, severity`,
          [row.id]
        );
        if (!upd.rows.length) return;
        const a = upd.rows[0];
        const next = await client.query(
          `SELECT h.id
             FROM hospitals h
            WHERE h.in_use < h.capacity
              AND ($2::int IS NULL OR h.id <> $2)
              AND (SELECT last_location FROM devices WHERE id = $1) IS NOT NULL
            ORDER BY h.location <-> (SELECT last_location FROM devices WHERE id = $1)
            LIMIT 1`,
          [a.device_id, a.hospital_id]
        );
        const nextHospital = next.rows[0]?.id ?? a.hospital_id;
        if (nextHospital && nextHospital !== a.hospital_id) {
          await client.query('UPDATE alerts SET hospital_id = $1 WHERE id = $2', [nextHospital, a.id]);
        }
        const rooms = nextHospital ? ['hospital:' + nextHospital] : [];
        if (rooms.length) {
          await client.query(
            'INSERT INTO outbox (event_type, payload) VALUES ($1, $2)',
            [
              'alert_escalated',
              JSON.stringify({
                rooms,
                data: {
                  type: 'alert_escalated',
                  alert_id: Number(a.id),
                  device_id: a.device_id,
                  hospital_id: nextHospital,
                  previous_hospital_id: a.hospital_id,
                  condition: a.condition,
                  severity: a.severity,
                },
              }),
            ]
          );
        }
      });
    }
  } catch (err) {
    console.error('[alertEngine] escalation failed:', err.message);
  }
}

const snapshotDevice = new WeakMap();

async function publishVitalsUpdates(latestByDevice) {
  if (!latestByDevice.size) return;
  await withService(async (client) => {
      for (const [deviceId, r] of latestByDevice) {
        const rooms = [];
        let alertId = null;
        const claimed = claimedByDevice.get(deviceId);
        if (claimed) {
          rooms.push('hospital:' + claimed.hospital_id);
          alertId = claimed.alert_id;
        }
        const orgId = consentedOrgByDevice.get(deviceId);
        if (orgId) rooms.push('org:' + orgId);
        if (!rooms.length) continue;
        await client.query(
          'INSERT INTO outbox (event_type, payload) VALUES ($1, $2)',
          [
            'vitals_update',
            JSON.stringify({
              rooms,
              data: {
                type: 'vitals_update',
                alert_id: alertId,
                device_id: deviceId,
                ts: r.ts,
                hr: r.hr,
                spo2: r.spo2,
                temp: r.temp,
                steps: r.steps,
              },
            }),
          ]
        );
      }
    });
}

export async function startAlertEngine(log) {

  try {
    const { rows } = await withService((client) =>
      client.query(
        `SELECT DISTINCT ON (device_id) device_id, hr_mean, hr_std, spo2_mean, spo2_std, temp_mean, samples
           FROM baselines
          ORDER BY device_id, ts DESC`
      )
    );
    for (const r of rows) {
      const s = getState(r.device_id);
      s.hrMean = r.hr_mean;
      s.hrVar = Math.pow(r.hr_std || 6, 2);
      s.spo2Mean = r.spo2_mean;
      s.spo2Var = Math.pow(r.spo2_std || 2, 2);
      s.tempMean = r.temp_mean;
      s.samples = Math.max(3, r.samples || 0);
    }
    console.log(`[alertEngine] loaded ${rows.length} baseline snapshots`);
  } catch (err) {
    console.warn('[alertEngine] baseline preload failed:', err.message);
  }

  await refreshLiveMaps();
  const housekeeping = setInterval(async () => {
    await refreshLiveMaps();
    await escalateStaleAlerts();
  }, 5000);
  housekeeping.unref?.();

  const consumer = log.createBatchConsumer({
    topic: 'vitals.raw',
    groupId: 'alert-engine',
    async onBatch(messages) {
      const latestByDevice = new Map();
      const touched = new Set();
      for (const m of messages) {
        let raw;
        try {
          raw = JSON.parse(m.value);
        } catch {
          continue;
        }
        const list = Array.isArray(raw?.readings) ? raw.readings : [raw];
        for (const item of list) {
          const { reading, error } = normalizeReading(item);
          if (error) continue;
          if (qualityOf(reading) !== 'ok') continue;
          const fired = evaluate(reading);
          if (fired.length) {
            for (const [condition, severity] of fired) {
              try {
                await createAlert(reading.device_id, condition, severity, reading.ts);
              } catch (err) {

                console.error(`[alertEngine] createAlert ${condition} failed:`, err.message);
                throw err;
              }
            }
          }
          latestByDevice.set(reading.device_id, reading);
          touched.add(reading.device_id);
        }
      }
      await publishVitalsUpdates(latestByDevice);

      const now = Date.now();
      const due = [];
      for (const id of touched) {
        const s = states.get(id);
        if (s && s.samples > 0 && now - s.lastPersist >= 30000) {
          s.lastPersist = now;
          snapshotDevice.set(s, id);
          due.push(s);
        }
      }
      if (due.length) {
        try {
          await withService(async (client) => {
            for (const s of due) {
              await client.query(
                `INSERT INTO baselines (device_id, ts, hr_mean, hr_std, spo2_mean, spo2_std, temp_mean, samples)
                 VALUES ($1, now(), $2, $3, $4, $5, $6, $7)
                 ON CONFLICT (device_id, ts) DO NOTHING`,
                [
                  snapshotDevice.get(s),
                  s.hrMean,
                  Math.sqrt(s.hrVar),
                  s.spo2Mean,
                  Math.sqrt(s.spo2Var),
                  s.tempMean,
                  s.samples,
                ]
              );
            }
          });
        } catch (err) {
          console.error('[alertEngine] baseline persist failed:', err.message);
        }
      }
    },
  });
  await consumer.start();
  console.log('[alertEngine] started');
  return {
    async stop() {
      clearInterval(housekeeping);
      await consumer.stop();
    },
  };
}
