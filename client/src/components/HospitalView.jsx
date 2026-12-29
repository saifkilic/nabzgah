import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, Legend,
} from 'recharts';
import { api } from '../api';
import { useSocket } from '../ws';
import { Icon } from './icons.jsx';

const ACTIVE = ['open', 'acknowledged', 'escalated'];
const IN_PROGRESS = ['open', 'acknowledged', 'escalated', 'claimed', 'dispatched'];

function fmtTime(v) {
  return new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export default function HospitalView({ user }) {
  const [alerts, setAlerts] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [vitals, setVitals] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState('active');
  const mapRef = useRef(null);
  const mapObj = useRef(null);
  const markerRef = useRef(null);
  const refreshTimer = useRef(null);

  const loadAlerts = useCallback(async () => {
    try {
      const data = await api('/alerts');
      setAlerts(data.alerts);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { loadAlerts(); }, [loadAlerts]);

  const selected = useMemo(() => alerts.find((a) => a.id === selectedId) || null, [alerts, selectedId]);
  const isMine = selected && selected.hospital_id === user.hospital_id;
  const iClaimed = selected && selected.status === 'claimed' && isMine;

  useSocket((msg) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'ai_update') {
      setAlerts((list) => list.map((a) => (a.id === msg.alert_id ? { ...a, ai_report: msg.ai_report } : a)));
      return;
    }
    if (msg.type === 'vitals_update') {
      if (selectedId && selected && msg.device_id === selected.device_id && iClaimed) {
        setVitals((rows) => [...rows.slice(-600), {
          t: fmtTime(msg.ts), ts: msg.ts, hr: msg.hr, spo2: msg.spo2, temp: msg.temp, steps: msg.steps,
        }]);
      }
      return;
    }
    if (msg.type === 'alert_new' || msg.type === 'alert_claimed' || msg.type === 'alert_escalated' || msg.type === 'alert_transition') {
      if (refreshTimer.current) return;
      refreshTimer.current = setTimeout(() => {
        refreshTimer.current = null;
        loadAlerts();
      }, 300);
    }
  });

  useEffect(() => {
    let cancelled = false;
    setVitals([]);
    if (!selected || selected.status !== 'claimed' || selected.hospital_id !== user.hospital_id) return undefined;
    const from = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    api(`/devices/${selected.device_id}/vitals?from=${encodeURIComponent(from)}`)
      .then((data) => {
        if (cancelled) return;
        setVitals(data.rows.map((r) => ({
          t: fmtTime(r.ts), ts: r.ts, hr: r.hr, spo2: r.spo2, temp: r.temp, steps: r.steps,
        })));
      })
      .catch((err) => setError(err.message));
    return () => { cancelled = true; };
  }, [selectedId, selected?.status, selected?.hospital_id, selected?.device_id, user.hospital_id]);

  useEffect(() => {
    if (!iClaimed) {
      if (mapObj.current) { mapObj.current.remove(); mapObj.current = null; }
      markerRef.current = null;
      return;
    }
    if (!mapRef.current || mapObj.current) return;
    mapObj.current = L.map(mapRef.current, { zoomControl: true, attributionControl: false }).setView([33.62, 73.04], 11);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(mapObj.current);
  }, [iClaimed, selectedId]);

  useEffect(() => {
    if (!mapObj.current) return;
    if (markerRef.current) {
      markerRef.current.remove();
      markerRef.current = null;
    }
    if (selected && selected.lat != null && selected.lon != null) {
      const icon = L.divIcon({ className: 'device-marker', html: '<div></div>', iconSize: [16, 16] });
      markerRef.current = L.marker([selected.lat, selected.lon], { icon }).addTo(mapObj.current);
      markerRef.current.bindTooltip(`Device ${selected.device_id}`).openTooltip();
      mapObj.current.setView([selected.lat, selected.lon], 13);
    }
  }, [selected?.lat, selected?.lon, selected?.device_id, iClaimed]);

  useEffect(() => () => {
    if (mapObj.current) { mapObj.current.remove(); mapObj.current = null; markerRef.current = null; }
  }, []);

  const claim = async () => {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      await api(`/alerts/${selected.id}/claim`, { method: 'POST' });
      await loadAlerts();
    } catch (err) {
      setError(err.message);
      await loadAlerts();
    } finally {
      setBusy(false);
    }
  };

  const transition = async (to) => {
    if (!selected) return;
    setBusy(true);
    setError('');
    try {
      await api(`/alerts/${selected.id}/transition`, { method: 'POST', body: JSON.stringify({ to }) });
      await loadAlerts();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const filtered = alerts.filter((a) => {
    if (filter === 'all') return true;
    if (filter === 'active') return IN_PROGRESS.includes(a.status);
    if (filter === 'mine') return a.hospital_id === user.hospital_id;
    return true;
  });

  const activeCount = alerts.filter((a) => IN_PROGRESS.includes(a.status)).length;
  const criticalActive = alerts.filter((a) => IN_PROGRESS.includes(a.status) && a.severity === 'critical').length;
  const mineActive = alerts.filter((a) => IN_PROGRESS.includes(a.status) && a.hospital_id === user.hospital_id).length;
  const resolvedCount = alerts.filter((a) => a.status === 'resolved').length;

  return (
    <div className="hosp">
      <header className="page-head">
        <div>
          <div className="eyebrow">Hospital dashboard</div>

          <h1>Triage desk</h1>

          <p className="sub">
            Hospital #{user.hospital_id} · signed in as {user.username}. Claim an alert to unlock vitals and location.
          </p>

        </div>

        <span className="status-meta"><span className="pulse-dot" /> Live feed</span>

      </header>

      <div className="triage-strip">
        <div className="triage-item">
          <span className="triage-label">Active alerts</span>

          <b>{activeCount}</b>

        </div>

        <div className="triage-item crit">
          <span className="triage-label">Critical active</span>

          <b>{criticalActive}</b>

        </div>

        <div className="triage-item">
          <span className="triage-label">Your queue</span>

          <b>{mineActive}</b>

        </div>

        <div className="triage-item">
          <span className="triage-label">Resolved</span>

          <b>{resolvedCount}</b>

        </div>

      </div>

      <div className="hosp-workspace">
        <section className="card alert-pane" id="alerts">
          <div className="section-head">
            <div>
              <h2>Alert feed</h2>

              <p className="sub small">Live over WebSocket.</p>

            </div>

            <div className="seg">
              {['active', 'mine', 'all'].map((f) => (
                <button key={f} className={filter === f ? 'active' : ''} onClick={() => setFilter(f)}>
                  {f}
                </button>

              ))}
            </div>

          </div>

          {!filtered.length && (
            <div className="empty">No alerts. Start the simulator or trigger a scenario from the admin view.</div>

          )}
          <div className="alert-list">
            {filtered.map((a) => (
              <div
                key={a.id}
                className={`alert-card ${a.severity} ${a.status} ${a.id === selectedId ? 'sel' : ''}`}
                onClick={() => setSelectedId(a.id)}
              >
                <div className="row1">
                  <span className="cond">{String(a.condition).replace('_', ' ')}</span>

                  <span className={`badge ${a.status}`}>{a.status}</span>

                </div>

                <div className="meta">
                  <span>#{a.id} · device {a.device_id}</span>

                  {a.distance_m != null && <span>{a.distance_m} m away</span>}

                  <span>{new Date(a.created_at).toLocaleTimeString()}</span>

                  {a.hospital_id === user.hospital_id && <span>· your hospital</span>}

                </div>

              </div>

            ))}
          </div>

        </section>

        <section className="card detail-pane" id="workspace">
          {!selected && (
            <div className="empty">
              Select an alert to see details, claim it, and view vitals after claiming.
            </div>

          )}
          {selected && (
            <div>
              <div className="detail-head">
                <div className="eyebrow">Alert #{selected.id}</div>

                <h2 className="detail-title">
                  {String(selected.condition).replace('_', ' ')}
                  <span className={`badge sev-${selected.severity}`}>{selected.severity}</span>

                  <span className={`badge ${selected.status}`}>{selected.status}</span>

                </h2>

                <div className="muted small">
                  Device {selected.device_id} · created {new Date(selected.created_at).toLocaleString()} · org {selected.org_id}
                  {selected.distance_m != null ? ` · ${selected.distance_m} m from your hospital` : ''}
                </div>

              </div>

              <div className="btn-row">
                {ACTIVE.includes(selected.status) && (
                  <button className="btn" disabled={busy} onClick={claim}>Claim alert</button>

                )}
                {selected.status === 'open' && isMine && (
                  <button className="btn secondary" disabled={busy} onClick={() => transition('acknowledged')}>Acknowledge</button>

                )}
                {selected.status === 'acknowledged' && isMine && (
                  <button className="btn" disabled={busy} onClick={claim}>Claim alert</button>

                )}
                {selected.status === 'claimed' && isMine && (
                  <>
                    <button className="btn" disabled={busy} onClick={() => transition('dispatched')}>Dispatch</button>

                    <button className="btn danger" disabled={busy} onClick={() => transition('false_alarm')}>False alarm</button>

                  </>

                )}
                {selected.status === 'dispatched' && isMine && (
                  <button className="btn" disabled={busy} onClick={() => transition('resolved')}>Resolve</button>

                )}
              </div>

              {error && <div className="error">{error}</div>}

              {selected.ai_report && (
                <div className="ai-box">
                  <div className="ai-title"><Icon name="pulse" size={16} /> AI alert summary</div>
                  <ul>
                    {(selected.ai_report.possible_conditions || []).map((c, i) => <li key={i}>{c}</li>)}

                  </ul>

                  <div className="small"><b>Recommended:</b> {selected.ai_report.recommended_action}</div>
                  <div className="muted small" style={{ marginTop: 4 }}>{selected.ai_report.confidence_note}</div>

                  <div className="disclaimer">
                    AI-assisted risk indication, not a diagnosis. {selected.ai_report.source === 'template' ? '(template fallback)' : ''}
                  </div>

                </div>

              )}

              {selected.status === 'claimed' && isMine ? (
                <>
                  <div className="chart-wrap">
                    <h3 className="chart-title">Vitals — device {selected.device_id} <span className="muted small">last 10 min</span></h3>
                    {!vitals.length && <div className="muted small">Waiting for vitals...</div>}

                    <ResponsiveContainer width="100%" height={230}>
                      <LineChart data={vitals} margin={{ top: 6, right: 10, bottom: 0, left: -12 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e5ece6" vertical={false} />

                        <XAxis dataKey="t" tick={{ fontSize: 11, fill: '#7c8b81' }} minTickGap={40} axisLine={false} tickLine={false} />

                        <YAxis yAxisId="hr" domain={[40, 200]} tick={{ fontSize: 11, fill: '#7c8b81' }} axisLine={false} tickLine={false} />

                        <YAxis yAxisId="spo2" orientation="right" domain={[80, 100]} tick={{ fontSize: 11, fill: '#7c8b81' }} axisLine={false} tickLine={false} />

                        <Tooltip
                          contentStyle={{ background: '#fff', border: '1px solid #e4ebe5', borderRadius: 12, boxShadow: '0 8px 24px rgba(20,40,30,.08)' }}
                        />

                        <Legend />

                        <Line yAxisId="hr" type="monotone" dataKey="hr" stroke="#d96155" strokeWidth={2} dot={false} name="HR (bpm)" isAnimationActive={false} />

                        <Line yAxisId="spo2" type="monotone" dataKey="spo2" stroke="#2f8f82" strokeWidth={2} dot={false} name="SpO2 (%)" isAnimationActive={false} />

                      </LineChart>

                    </ResponsiveContainer>

                  </div>

                  <div className="map-wrap" ref={mapRef} />

                </>

              ) : (
                <div className="lock-note">
                  <Icon name="shield" size={16} />

                  <span>Vitals and location become available for your hospital only after you claim this alert (break-glass access, 60 minutes, audit logged).</span>

                </div>

              )}
            </div>

          )}
        </section>

      </div>

    </div>

  );
}
