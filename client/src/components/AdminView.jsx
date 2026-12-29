import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import { Icon } from './icons.jsx';

export default function AdminView() {
  const [metrics, setMetrics] = useState(null);
  const [verify, setVerify] = useState(null);
  const [audit, setAudit] = useState([]);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const [m, v, a] = await Promise.all([
        api('/metrics'),
        api('/audit/verify'),
        api('/audit'),
      ]);
      setMetrics(m);
      setVerify(v);
      setAudit(a.rows);
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);

  const latency = metrics?.alert_latency;

  return (
    <div className="sim">
      {error && <div className="error">{error}</div>}

      <section className="card">
        <div className="section-head">
          <div>
            <h2>System metrics</h2>

            <p className="sub small">Ingest, alert latency, and outbox health. Refreshes every 5 seconds.</p>

          </div>

          <span className="sim-meta"><span className="pulse-dot lime" /> Live</span>

        </div>

        {metrics && (
          <>
            <div className="sim-stats">
              <div className="sim-stat">
                <span className="sim-label">Rows / sec</span>
                <b>{metrics.ingest.rows_per_sec}</b>

                <span className="sim-sub">10s window</span>

              </div>

              <div className="sim-stat">
                <span className="sim-label">Vitals rows</span>

                <b>{metrics.ingest.total_rows}</b>

                <span className="sim-sub">stored total</span>

              </div>

              <div className="sim-stat warn">
                <span className="sim-label">Invalid rows</span>

                <b>{metrics.ingest.invalid_rows}</b>

                <span className="sim-sub">quality rejected</span>

              </div>

              <div className="sim-stat">
                <span className="sim-label">Open alerts</span>

                <b>{metrics.alerts_by_status.open || 0}</b>

                <span className="sim-sub">needing action</span>

              </div>

              <div className="sim-stat">
                <span className="sim-label">Detection p95</span>

                <b>{metrics.alert_latency.detection_p95_s ?? '—'}<small>s</small></b>
                <span className="sim-sub">reading to alert row</span>

              </div>

              <div className="sim-stat">
                <span className="sim-label">Delivery p95</span>

                <b>{metrics.alert_latency.delivery_p95_s ?? '—'}<small>s</small></b>
                <span className="sim-sub">row to WebSocket</span>

              </div>

              <div className="sim-stat good">
                <span className="sim-label">End-to-end p95</span>

                <b>{metrics.alert_latency.end_to_end_p95_s ?? '—'}<small>s</small></b>
                <span className="sim-sub">reading to push</span>

              </div>

              <div className="sim-stat">
                <span className="sim-label">End-to-end p99</span>

                <b>{metrics.alert_latency.end_to_end_p99_s ?? '—'}<small>s</small></b>
                <span className="sim-sub">tail latency</span>

              </div>

              <div className="sim-stat">
                <span className="sim-label">Outbox pending</span>

                <b>{metrics.outbox.pending}</b>

                <span className="sim-sub">waiting to publish</span>

              </div>

              <div className="sim-stat">
                <span className="sim-label">Uptime</span>

                <b>{metrics.uptime_s}<small>s</small></b>
                <span className="sim-sub">server process</span>

              </div>

            </div>

            <div className="sim-note">
              Latency window (last 30 min, n={metrics.alert_latency.n}): detection = trigger reading → alert row;
              delivery = alert row → outbox publish (Redis/WebSocket); end-to-end = trigger reading → outbox publish.

              Avg detection {metrics.alert_latency.detection_avg_s ?? '—'} s, avg delivery {metrics.alert_latency.delivery_avg_s ?? '—'} s,
              avg end-to-end {metrics.alert_latency.end_to_end_avg_s ?? '—'} s.
            </div>

            <div className="mono small muted" style={{ marginTop: 8 }}>
              Alerts by status: {JSON.stringify(metrics.alerts_by_status)}
            </div>

          </>

        )}
      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h2>Audit log hash chain</h2>

            <p className="sub small">Every sensitive action is chained with a hash. The verifier checks for tampering.</p>

          </div>

          {verify && (
            <span className={'verify-chip ' + (verify.is_valid ? 'ok' : 'bad')}>
              <Icon name={verify.is_valid ? 'shield' : 'bell'} size={15} />

              {verify.is_valid ? `Chain valid · ${verify.checked_rows} rows` : `Broken at row ${verify.broken_id}`}
            </span>

          )}
        </div>

        {verify && !verify.is_valid && (
          <div className="error">CHAIN BROKEN at row {verify.broken_id} (checked {verify.checked_rows} rows).</div>

        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr><th>ID</th><th>At</th><th>Actor</th><th>Action</th><th>Target</th><th>Hash</th></tr>

            </thead>

            <tbody>
              {audit.slice(0, 25).map((r) => (
                <tr key={r.id}>
                  <td>#{r.id}</td>

                  <td>{new Date(r.at).toLocaleTimeString()}</td>

                  <td>{r.actor}</td>

                  <td>{r.action}</td>

                  <td className="muted">{r.target}</td>

                  <td className="mono">{String(r.hash).slice(0, 12)}...</td>

                </tr>

              ))}
              {!audit.length && <tr><td colSpan={6} className="muted">No audit rows yet.</td></tr>}
            </tbody>

          </table>

        </div>

      </section>

    </div>

  );
}

export function ApprovalsView() {
  const [requests, setRequests] = useState([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api('/admin/approvals');
      setRequests(data.requests || []);
      setError('');
    } catch (err) {
      setError(err.message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const decide = async (id, action) => {
    setBusyId(id);
    setError('');
    try {
      await api(`/admin/approvals/${id}/${action}`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const pending = requests.filter((r) => r.status === 'pending');
  const rejected = requests.filter((r) => r.status !== 'pending');

  return (
    <div className="sim">
      {error && <div className="error">{error}</div>}

      <section className="card">
        <div className="section-head">
          <div>
            <h2>Pending requests</h2>
            <p className="sub small">New hospital and organization accounts wait here until you approve them.</p>
          </div>
          <span className="chip">{pending.length} pending</span>
        </div>

        {pending.length ? (
          <div className="approval-list">
            {pending.map((r) => {
              const isHospital = r.role === 'hospital';
              const details = isHospital
                ? `${r.capacity} beds · ${Number(r.lat).toFixed(4)}, ${Number(r.lon).toFixed(4)}`
                : (r.address || 'No address');
              return (
                <div className="approval-item" key={r.id}>
                  <div className="approval-info">
                    <div className="approval-title">
                      <span className={'role-tag ' + (isHospital ? 'green' : 'yellow')}>
                        {isHospital ? 'Hospital' : 'Organization'}
                      </span>
                      {r.name || 'Unnamed'}
                    </div>
                    <div className="approval-meta">
                      Username: <b>{r.username}</b> · {details}
                    </div>
                    <div className="approval-meta">
                      Requested {new Date(r.created_at).toLocaleString()}
                    </div>
                  </div>
                  <div className="approval-actions">
                    <button
                      className="btn small"
                      disabled={busyId === r.id}
                      onClick={() => decide(r.id, 'approve')}
                    >
                      {busyId === r.id ? 'Working...' : 'Approve'}
                    </button>
                    <button
                      className="btn secondary small"
                      disabled={busyId === r.id}
                      onClick={() => decide(r.id, 'reject')}
                    >
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="empty">{loaded ? 'No pending signup requests.' : 'Loading signup requests...'}</div>
        )}

        {rejected.length > 0 && (
          <div className="approval-history">
            <b>Rejected requests:</b>{' '}
            {rejected.map((r) => r.username).join(', ')}
          </div>
        )}
      </section>
    </div>
  );
}
