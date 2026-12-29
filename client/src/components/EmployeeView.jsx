import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';

export default function EmployeeView({ user }) {
  const [consents, setConsents] = useState([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await api('/consents');
      setConsents(data.consents);
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const grant = async (scope) => {
    setBusy(true);
    setError('');
    try {
      await api('/consents', { method: 'POST', body: JSON.stringify({ scope, valid_days: 90 }) });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (id) => {
    setBusy(true);
    setError('');
    try {
      await api(`/consents/${id}/revoke`, { method: 'POST' });
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const active = consents.filter((c) => c.active).length;

  return (
    <div className="emp-page">
      <header className="emp-head">
        <div>
          <div className="eyebrow">Employee privacy</div>

          <h1>Consent and privacy</h1>

          <p className="sub">
            Your organization sees team averages. It sees your individual vitals only while you grant consent.
            Revoking takes effect at once in the database.
          </p>

        </div>

        <div className="emp-count">
          <span className="emp-count-label">Active consents</span>

          <b>{active}</b>

          <span className="emp-count-sub">
            {active ? 'Your individual vitals are visible to your org.' : 'Your individual vitals are hidden.'}
          </span>

        </div>

      </header>

      <section className="card">
        <div className="row-between">
          <div>
            <h2>Grant consent</h2>

            <p className="sub small">Valid for 90 days. You can revoke it at any time.</p>

          </div>

          <div className="btn-row" style={{ margin: 0 }}>
            <button className="btn" disabled={busy} onClick={() => grant('individual')}>
              Grant individual consent
            </button>

            <button className="btn secondary" disabled={busy} onClick={() => grant('aggregate')}>
              Grant aggregate consent
            </button>

          </div>

        </div>

        {error && <div className="error">{error}</div>}

      </section>

      <section className="card">
        <div className="section-head">
          <div>
            <h2>Consent history</h2>

            <p className="sub small">Employee #{user.employee_id}</p>

          </div>

          <span className="chip soft">{consents.length} records</span>

        </div>

        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>

                <th>Scope</th>

                <th>Valid from</th>

                <th>Valid until</th>

                <th>Status</th>

                <th></th>

              </tr>

            </thead>

            <tbody>
              {consents.map((c) => (
                <tr key={c.id}>
                  <td>#{c.id}</td>

                  <td><span className="chip soft">{c.scope}</span></td>
                  <td>{new Date(c.valid_from).toLocaleString()}</td>

                  <td>{c.valid_until ? new Date(c.valid_until).toLocaleString() : 'no limit'}</td>

                  <td>{c.active ? <span className="badge resolved">active</span> : <span className="badge">inactive</span>}</td>

                  <td className="cell-action">
                    {c.active && (
                      <button className="btn danger small" disabled={busy} onClick={() => revoke(c.id)}>Revoke</button>

                    )}
                  </td>

                </tr>

              ))}
              {!consents.length && (
                <tr><td colSpan={6} className="muted">No consent records yet.</td></tr>
              )}
            </tbody>

          </table>

        </div>

      </section>

    </div>

  );
}
