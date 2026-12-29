import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from 'recharts';
import { api } from '../api';
import { Icon } from './icons.jsx';

const SCENARIO_GROUPS = [
  {
    title: 'Normal and non-alert cases (no alert expected)',
    items: [
      ['normal_rest', 'Normal rest', 'Normal HR, SpO2, and temp. No movement. No alert.'],
      ['normal_walk', 'Normal walk', 'HR rises about 25 bpm and steps increase. No alert.'],
      ['sleep', 'Sleep', 'HR a little below baseline. No movement. No alert.'],
      ['benign_exercise', 'Exercise (running)', 'HR 150 while running. Must NOT alert.'],
      ['garbage', 'Sensor garbage', 'HR or SpO2 = 0. Stored as invalid. No alert.'],
    ],
  },
  {
    title: 'Health issues (alert expected)',
    items: [
      ['tachycardia', 'Tachycardia', 'HR 150-175 at rest. Expect a warning alert.'],
      ['hypoxia', 'Hypoxia', 'SpO2 97 -> 86 over 60 s. Expect a critical alert.'],
      ['fever', 'Fever', 'Temp climbs to 39.5 C. Expect a warning alert.'],
      ['fall', 'Fall', 'Steps stop and HR spikes. Expect a critical alert.'],
      ['combined_critical', 'Critical: HR + SpO2', 'Tachycardia and hypoxia together. Expect a critical alert.'],
    ],
  },
];

const fmtTime = (v) => new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function SimulationView() {
  const [state, setState] = useState(null);
  const [alerts, setAlerts] = useState([]);
  const [monitorId, setMonitorId] = useState('');
  const [deviceInput, setDeviceInput] = useState('1');
  const [vitals, setVitals] = useState([]);
  const [selectedAlertId, setSelectedAlertId] = useState(null);
  const [onlyMonitored, setOnlyMonitored] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const loadState = useCallback(async () => {
    try {
      const s = await api('/sim/state');
      setState(s);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const loadAlerts = useCallback(async () => {
    try {
      const data = await api('/sim/alerts');
      setAlerts(data.alerts || []);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const loadVitals = useCallback(async (deviceId) => {
    if (!deviceId) return;
    try {
      const from = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      const data = await api(`/devices/${deviceId}/vitals?from=${encodeURIComponent(from)}`);
      setVitals((data.rows || []).map((r) => ({
        t: fmtTime(r.ts), ts: r.ts, hr: r.hr, spo2: r.spo2, temp: r.temp, steps: r.steps, quality: r.quality,
      })));
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    loadState();
    loadAlerts();
    const t = setInterval(() => { loadState(); loadAlerts(); }, 2000);
    return () => clearInterval(t);
  }, [loadState, loadAlerts]);

  useEffect(() => {
    if (!monitorId) { setVitals([]); return undefined; }
    loadVitals(monitorId);
    const t = setInterval(() => loadVitals(monitorId), 2000);
    return () => clearInterval(t);
  }, [monitorId, loadVitals]);

  const trigger = async (name) => {
    setBusy(true);
    setMessage('');
    setError('');
    try {
      const body = { name };
      if (deviceInput !== 'auto') body.device_id = Number(deviceInput);
      const r = await api('/sim/scenario', { method: 'POST', body: JSON.stringify(body) });
      setMonitorId(String(r.device_id));
      setDeviceInput(String(r.device_id));
      setMessage(`${r.label} started on device ${r.device_id} for ${r.duration_s} s.`);
      await loadState();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setError('');
    await Promise.all([loadState(), loadAlerts()]);
    if (monitorId) await loadVitals(monitorId);
  };

  const visibleAlerts = useMemo(() => {
    if (!onlyMonitored || !monitorId) return alerts;
    return alerts.filter((a) => Number(a.device_id) === Number(monitorId));
  }, [alerts, onlyMonitored, monitorId]);

  const selected = useMemo(() => {
    if (!visibleAlerts.length) return null;
    return visibleAlerts.find((a) => a.id === selectedAlertId) || visibleAlerts[0];
  }, [visibleAlerts, selectedAlertId]);

  const latest = vitals[vitals.length - 1] || null;
  const activeScenarios = state?.active_scenarios || [];
  const stats = state?.stats || {};

  return (
    <div className="sim">
      {error && <div className="error">{error}</div>}

      <section className="card">
        <div className="section-head">
          <div>
            <h2>Simulator status</h2>

            <p className="sub small">Each virtual watch sends readings to the server every few seconds.</p>

          </div>

          <div className="btn-row" style={{ margin: 0 }}>
            <span className="sim-meta"><span className="pulse-dot lime" /> {state?.rate_hz ?? '—'} Hz stream</span>

            <button className="btn secondary small" onClick={refresh}>Refresh now</button>

          </div>

        </div>

        <div className="sim-stats">
          <div className="sim-stat">
            <span className="sim-label">Virtual watches</span>

            <b>{state?.devices ?? '—'}</b>

            <span className="sim-sub">devices online</span>

          </div>

          <div className="sim-stat">
            <span className="sim-label">Readings sent</span>

            <b>{stats.readingsSent ?? '—'}</b>

            <span className="sim-sub">since start</span>

          </div>

          <div className="sim-stat">
            <span className="sim-label">Batches sent</span>

            <b>{stats.batchesSent ?? '—'}</b>

            <span className="sim-sub">HTTP requests</span>

          </div>

          <div className="sim-stat good">
            <span className="sim-label">Batches accepted</span>

            <b>{stats.httpOk ?? '—'}</b>

            <span className="sim-sub">stored in Redpanda</span>

          </div>

          <div className="sim-stat bad">
            <span className="sim-label">Batches failed</span>

            <b>{stats.httpErr ?? '—'}</b>

            <span className="sim-sub">retried or dropped</span>

          </div>

          <div className="sim-stat warn">
            <span className="sim-label">Offline devices</span>

            <b>{state?.offline_devices ?? '—'}</b>

            <span className="sim-sub">fault injection</span>

          </div>

          <div className="sim-stat">
            <span className="sim-label">Active scenarios</span>

            <b>{activeScenarios.length}</b>

            <span className="sim-sub">running now</span>

          </div>

        </div>

        {stats.lastError && <div className="error">Last simulator error: {stats.lastError}</div>}

        <div className="sim-note">
          Flow: watch → server → Redpanda → PostgreSQL → alert rules.
        </div>

      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h2>Test a scenario manually</h2>

            <p className="sub small">Pick a watch, then click a scenario. Auto picks a free resting device.</p>

          </div>

          <div className="sim-picker">
            <label className="small muted" htmlFor="sim-device">Watch device</label>

            <select id="sim-device" value={deviceInput} onChange={(e) => setDeviceInput(e.target.value)}>
              <option value="auto">Auto (pick a resting device)</option>

              {Array.from({ length: state?.devices || 100 }, (_, i) => (
                <option key={i + 1} value={String(i + 1)}>Device {i + 1}</option>

              ))}
            </select>

          </div>

        </div>

        {SCENARIO_GROUPS.map((group) => (
          <div key={group.title} className="scenario-group">
            <div className="scenario-group-title">{group.title}</div>

            <div className="scenario-grid">
              {group.items.map(([name, label, expect]) => (
                <div key={name} className="scenario-card">
                  <button className="btn secondary" disabled={busy} onClick={() => trigger(name)}>
                    {label}
                  </button>

                  <div className="scenario-expect">{expect}</div>

                </div>

              ))}
            </div>

          </div>

        ))}

        <div className="sim-note">
          A device with an open alert for the same condition will not create a second alert. Use a free device or Auto.
        </div>

        {message && <div className="sim-message">{message}</div>}

        {activeScenarios.length > 0 && (
          <div style={{ marginTop: 12 }}>
            <div className="scenario-group-title">Active scenarios (click to watch the device)</div>

            <div className="btn-row" style={{ margin: 0 }}>
              {activeScenarios.map((s) => (
                <button
                  key={s.device_id}
                  className={'btn small ' + (String(monitorId) === String(s.device_id) ? '' : 'secondary')}
                  onClick={() => { setMonitorId(String(s.device_id)); setDeviceInput(String(s.device_id)); }}
                >
                  Device {s.device_id}: {s.scenario} (ends {new Date(s.until).toLocaleTimeString()})
                </button>

              ))}
            </div>

          </div>

        )}
      </section>

      <div className="sim-columns">
        <section className="card">
          <div className="section-head">
            <div>
              <h2>Live watch monitor {monitorId ? `— device ${monitorId}` : ''}</h2>

              <p className="sub small">Stored readings from the last 5 minutes.</p>

            </div>

            <div className="btn-row" style={{ margin: 0 }}>
              <input
                className="sim-device-input"
                type="number"
                min="1"
                value={deviceInput === 'auto' ? '' : deviceInput}
                onChange={(e) => setDeviceInput(e.target.value)}
                placeholder="Device"
              />
              <button
                className="btn small"
                onClick={() => { if (deviceInput && deviceInput !== 'auto') setMonitorId(String(deviceInput)); }}
              >
                Watch
              </button>

            </div>

          </div>

          {!monitorId && (
            <div className="empty">Trigger a scenario or enter a device id to see its live readings.</div>

          )}

          {monitorId && (
            <>
              <div className="vital-grid">
                <div className="vital-card">
                  <span>HR</span>

                  <b>{latest?.hr ?? '—'}</b>

                  <em>bpm</em>

                </div>

                <div className="vital-card">
                  <span>SpO2</span>

                  <b>{latest?.spo2 ?? '—'}</b>

                  <em>%</em>

                </div>

                <div className="vital-card">
                  <span>Temp</span>

                  <b>{latest?.temp ?? '—'}</b>

                  <em>C</em>

                </div>

                <div className="vital-card">
                  <span>Steps</span>

                  <b>{latest?.steps ?? '—'}</b>

                  <em>count</em>

                </div>

              </div>

              {latest && (
                <div className="small muted" style={{ marginTop: 8 }}>
                  Latest stored reading at {new Date(latest.ts).toLocaleTimeString()} · quality {latest.quality}
                </div>

              )}
              {!vitals.length && <div className="empty">Waiting for stored vitals...</div>}

              <div className="chart-wrap">
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={vitals} margin={{ top: 8, right: 10, bottom: 0, left: -12 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e6f0f1" vertical={false} />

                    <XAxis dataKey="t" tick={{ fontSize: 11, fill: '#7e949b' }} minTickGap={40} axisLine={false} tickLine={false} />

                    <YAxis yAxisId="hr" domain={[30, 200]} tick={{ fontSize: 11, fill: '#7e949b' }} axisLine={false} tickLine={false} />

                    <YAxis yAxisId="spo2" orientation="right" domain={[80, 100]} tick={{ fontSize: 11, fill: '#7e949b' }} axisLine={false} tickLine={false} />

                    <Tooltip
                      contentStyle={{ background: '#ffffff', border: '1px solid #dcebee', borderRadius: 12, color: '#1c2d35' }}
                      labelStyle={{ color: '#6f868f' }}
                    />

                    <Legend />

                    <Line yAxisId="hr" type="monotone" dataKey="hr" stroke="#7b6cf6" strokeWidth={2.4} dot={false} name="HR (bpm)" isAnimationActive={false} />

                    <Line yAxisId="spo2" type="monotone" dataKey="spo2" stroke="#16b8b0" strokeWidth={2.4} dot={false} name="SpO2 (%)" isAnimationActive={false} />

                  </LineChart>

                </ResponsiveContainer>

              </div>

              <div className="small muted" style={{ marginTop: 6 }}>Chart refreshes every 2 s.</div>

            </>

          )}
        </section>

        <section className="card">
          <div className="section-head">
            <div>
              <h2>Alerts and AI summaries</h2>

              <p className="sub small">Latest alerts with the Gemini report.</p>

            </div>

            <label className="small muted check-label">
              <input type="checkbox" checked={onlyMonitored} onChange={(e) => setOnlyMonitored(e.target.checked)} />

              Only device {monitorId || '—'}
            </label>

          </div>

          {!visibleAlerts.length && (
            <div className="empty">No alerts match. Trigger a scenario and wait for the sustained condition window.</div>

          )}

          <div className="alert-list" style={{ maxHeight: 240, marginTop: 4 }}>
            {visibleAlerts.slice(0, 15).map((a) => (
              <div
                key={a.id}
                className={`alert-card ${a.severity} ${a.status} ${selected?.id === a.id ? 'sel' : ''}`}
                onClick={() => setSelectedAlertId(a.id)}
              >
                <div className="row1">
                  <span className="cond">{String(a.condition).replace('_', ' ')} · device {a.device_id}</span>

                  <span className={`badge ${a.status}`}>{a.status}</span>

                </div>

                <div className="meta">
                  <span>#{a.id}</span>

                  <span>{a.hospital_name || 'no hospital'}</span>

                  <span>{new Date(a.created_at).toLocaleTimeString()}</span>

                  {a.ai_report?.source && <span>AI: {a.ai_report.source}</span>}

                </div>

              </div>

            ))}
          </div>

          {selected && (
            <div className="ai-box">
              <div className="ai-title">
                <Icon name="pulse" size={16} />

                Alert #{selected.id} · {String(selected.condition).replace('_', ' ')} · device {selected.device_id}
              </div>

              <div className="small muted" style={{ marginTop: 4 }}>
                {selected.severity} · {selected.status} · {selected.hospital_name || 'no hospital'} ·{' '}
                {new Date(selected.created_at).toLocaleString()}
              </div>

              {!selected.ai_report && (
                <div className="small" style={{ marginTop: 8 }}>Waiting for the AI summary...</div>

              )}
              {selected.ai_report && (
                <>
                  <div className="small" style={{ marginTop: 8 }}>
                    <b>Possible conditions:</b>

                    <ul>
                      {(selected.ai_report.possible_conditions || []).map((c, i) => <li key={i}>{c}</li>)}

                    </ul>

                  </div>

                  <div className="small"><b>Recommended:</b> {selected.ai_report.recommended_action}</div>
                  <div className="muted small" style={{ marginTop: 4 }}>{selected.ai_report.confidence_note}</div>

                  <div className="disclaimer">
                    AI-assisted risk indication, not a diagnosis. Source: {selected.ai_report.source}
                    {selected.ai_report.source === 'template' ? ' (template fallback)' : ''}.
                  </div>

                </>

              )}
            </div>

          )}
        </section>

      </div>

    </div>

  );
}
