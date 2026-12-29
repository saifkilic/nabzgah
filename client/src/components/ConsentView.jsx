import { useState } from 'react';
import { api } from '../api';
import { Icon } from './icons.jsx';

function fmtTime(v) {
  if (!v) return '—';
  return new Date(v).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function initials(alias) {
  const s = String(alias || '?').replace(/[^a-zA-Z0-9]/g, '');
  return (s.slice(0, 2) || '?').toUpperCase();
}

export default function ConsentView({ employees, onChanged }) {
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState('');

  const grant = async (emp) => {
    setBusyId(emp.employee_id);
    setError('');
    try {
      await api('/consents', {
        method: 'POST',
        body: JSON.stringify({ employee_id: emp.employee_id, scope: 'individual', valid_days: 90 }),
      });
      await onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  const revoke = async (consentId) => {
    setBusyId(consentId);
    setError('');
    try {
      await api(`/consents/${consentId}/revoke`, { method: 'POST' });
      await onChanged?.();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}

      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Employee</th>

              <th>Device</th>

              <th>Consent</th>

              <th>HR</th>

              <th>SpO2</th>

              <th>Temp</th>

              <th>Last reading</th>

              <th></th>

            </tr>

          </thead>

          <tbody>
            {employees.map((e) => (
              <tr key={e.employee_id} className={e.consented ? 'consented' : ''}>
                <td>
                  <div className="person-cell">
                    <span className={'avatar sm ' + (e.consented ? 'green' : 'neutral')}>{initials(e.alias)}</span>

                    <span>{e.alias}</span>
                    {e.username && <small className="emp-username">@{e.username}</small>}

                  </div>

                </td>

                <td>Device {e.device_id}</td>

                <td>
                  {e.consented
                    ? <span className="badge resolved">consented</span>

                    : <span className="badge">no consent</span>}

                </td>

                <td>{e.consented && e.latest ? Math.round(e.latest.hr) : '—'}</td>

                <td>{e.consented && e.latest ? Math.round(e.latest.spo2) + '%' : '—'}</td>

                <td>{e.consented && e.latest ? Number(e.latest.temp).toFixed(1) + ' C' : '—'}</td>

                <td className="muted">{e.consented && e.latest ? fmtTime(e.latest.ts) : '—'}</td>

                <td className="cell-action">
                  {e.consented ? (
                    <button className="btn danger small" disabled={busyId === e.consent_id} onClick={() => revoke(e.consent_id)}>
                      Revoke
                    </button>

                  ) : (
                    <button className="btn small" disabled={busyId === e.employee_id} onClick={() => grant(e)}>
                      Grant consent
                    </button>

                  )}
                </td>

              </tr>

            ))}
            {!employees.length && (
              <tr><td colSpan={8} className="muted">No employees.</td></tr>
            )}
          </tbody>

        </table>

      </div>

      <div className="table-note">
        <Icon name="shield" size={15} />

        <span>Vitals are shown only for employees with an active individual consent. Revoking consent hides them immediately; the database enforces this with Row-Level Security.</span>

      </div>

    </div>

  );
}
