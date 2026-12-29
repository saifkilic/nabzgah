import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { useSocket } from '../ws';
import ConsentView from './ConsentView.jsx';
import { Icon } from './icons.jsx';

function pct(part, total) {
  if (!total) return 0;
  return Math.round((part / total) * 100);

}

export default function OrgView({ user }) {
  const [summary, setSummary] = useState(null);
  const [employees, setEmployees] = useState([]);
  const [orgName, setOrgName] = useState('');
  const [error, setError] = useState('');
  const [tab, setTab] = useState('overview');
  const [addEmp, setAddEmp] = useState({ full_name: '', birth_year: '', username: '', password: '' });
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState('');
  const [addDone, setAddDone] = useState('');
  const timer = useRef(null);

  const load = useCallback(async () => {
    try {
      const [s, e] = await Promise.all([api('/org/summary'), api('/org/employees')]);
      setSummary(s);
      setEmployees(e.employees);
      setOrgName(e.org_name || '');
      setError('');
    } catch (err) {
      setError(err.message);
    }
  }, []);

  const orgSlug =
    (orgName || 'org')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 16) || 'org';

  const addEmployee = async (ev) => {
    ev.preventDefault();
    setAddBusy(true);
    setAddError('');
    setAddDone('');
    try {
      const data = await api('/org/employees', {
        method: 'POST',
        body: JSON.stringify(addEmp),
      });
      setAddDone(`Employee added. Username: ${data.employee.username}. They can sign in now.`);
      setAddEmp({ full_name: '', birth_year: '', username: '', password: '' });
      await load();
    } catch (err) {
      setAddError(err.message);
    } finally {
      setAddBusy(false);
    }
  };

  useEffect(() => { load(); }, [load]);

  useSocket((msg) => {
    if (!msg?.type) return;
    if (msg.type.startsWith('vitals_update') || msg.type.startsWith('alert_') || msg.type === 'vitals_update') {
      if (timer.current) return;
      timer.current = setTimeout(() => {
        timer.current = null;
        load();
      }, 700);
    }
  });

  const total = summary ? (summary.normal || 0) + (summary.warning || 0) + (summary.critical || 0) : 0;
  const normalPct = summary ? pct(summary.normal, total) : 0;
  const warningPct = summary ? pct(summary.warning, total) : 0;
  const criticalPct = summary ? pct(summary.critical, total) : 0;

  return (
    <div className="org">
      <section className="org-hero">
        <div>
          <div className="org-hello">Hi, {user?.username || 'there'}!</div>

          <h1>{summary?.org_name || orgName || 'Your organization'}</h1>

          <p className="sub">Team health in groups. Individual vitals stay hidden until an employee gives consent.</p>

        </div>

        <div className="org-tabs">
          <button className={tab === 'overview' ? 'active' : ''} onClick={() => setTab('overview')}>
            <Icon name="grid" size={15} /> Overview

          </button>

          <button className={tab === 'consent' ? 'active' : ''} onClick={() => setTab('consent')}>
            <Icon name="users" size={15} /> Employees & consent

          </button>

        </div>

      </section>

      {error && <div className="error">{error}</div>}

      {tab === 'overview' && (
        summary?.suppressed ? (
          <div className="card org-suppressed">
            <div>
              <h2>Group hidden for privacy</h2>

              <p className="sub">{summary.reason || 'The group is smaller than the privacy minimum of 5.'}</p>

            </div>

          </div>

        ) : summary ? (
          <div className="org-bento">
            <section className="card org-score">
              <div className="row-between">
                <span className="eyebrow">Right now</span>

                <span className="status-meta"><span className="pulse-dot" /> Live</span>

              </div>

              <div className="score-big">{normalPct}<span>%</span></div>
              <div className="score-label">normal readings</div>

              <div className="score-sub">{summary.normal} of {total} watches are in the normal range.</div>

              <div className="score-track">
                <span className="fill green" style={{ width: normalPct + '%' }} />

                <span className="fill amber" style={{ width: warningPct + '%' }} />

                <span className="fill red" style={{ width: criticalPct + '%' }} />

              </div>

              <div className="score-legend">
                <span><i className="dot green" /> Normal {summary.normal}</span>

                <span><i className="dot amber" /> Warning {summary.warning}</span>

                <span><i className="dot red" /> Critical {summary.critical}</span>

              </div>

              <div className="org-note">
                <Icon name="shield" size={15} />

                <span>Latest reading per watch in the last 15 minutes. The database hides any group smaller than 5. No individual data is returned here.</span>

              </div>

            </section>

            <section className="card org-activity yellow">
              <div className="yellow-eyebrow">Team snapshot</div>

              <div className="activity-grid">
                <div>
                  <b>{summary.reporting_devices}<small>/{summary.device_count}</small></b>

                  <span>Reporting watches</span>

                </div>

                <div>
                  <b>{summary.open_alerts}</b>

                  <span>Open alerts</span>

                </div>

                <div>
                  <b>{summary.avg_hr ?? '—'}</b>

                  <span>Avg HR bpm</span>

                </div>

              </div>

              <div className="yellow-note">
                {summary.reporting_devices} of {summary.device_count} watches sent a reading in the last 15 minutes.
              </div>

            </section>

            <section className="card org-vitals">
              <div className="row-between">
                <h2>Team averages</h2>

                <span className="muted small">Last 15 minutes</span>

              </div>

              <div className="org-metrics">
                <div>
                  <span className="metric-label">Heart rate</span>

                  <b>{summary.avg_hr ?? '—'}<small>bpm</small></b>
                </div>

                <div>
                  <span className="metric-label">Oxygen SpO2</span>

                  <b>{summary.avg_spo2 ?? '—'}<small>%</small></b>
                </div>

                <div>
                  <span className="metric-label">Temperature</span>

                  <b>{summary.avg_temp ?? '—'}<small>C</small></b>
                </div>

              </div>

            </section>

          </div>

        ) : (
          <div className="card empty">Loading live aggregates...</div>

        )
      )}

      {tab === 'consent' && (
        <>
        <section className="card org-consent">
          <div className="section-head">
            <div>
              <h2>Employees, consent and individual data</h2>

              <p className="sub small">Individual vitals appear only while an employee grants consent. Revoking consent hides them at once.</p>

            </div>

            <span className="chip soft"><Icon name="shield" size={14} /> RLS enforced</span>
          </div>

          <ConsentView employees={employees} onChanged={load} />

        </section>

        <section className="card org-add" id="add-employee">
          <div className="section-head">
            <div>
              <h2>Add an employee</h2>

              <p className="sub small">Create a login for a new employee. Give them their own username and password. Each employee also gets one device.</p>

            </div>
          </div>

          <form className="emp-form" onSubmit={addEmployee}>
            <div className="field">
              <label htmlFor="emp-name">Full name</label>
              <input
                id="emp-name"
                value={addEmp.full_name}
                onChange={(e) => setAddEmp({ ...addEmp, full_name: e.target.value })}
                autoComplete="off"
                placeholder="e.g. Sara Khan"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="emp-year">Birth year (optional)</label>
              <input
                id="emp-year"
                type="number"
                min="1900"
                max={new Date().getFullYear()}
                value={addEmp.birth_year}
                onChange={(e) => setAddEmp({ ...addEmp, birth_year: e.target.value })}
                placeholder="e.g. 1990"
              />
            </div>
            <div className="field">
              <label htmlFor="emp-user">Username</label>
              <input
                id="emp-user"
                value={addEmp.username}
                onChange={(e) => setAddEmp({ ...addEmp, username: e.target.value.toLowerCase() })}
                autoComplete="off"
                placeholder={orgSlug + '.sara'}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="emp-pass">Password</label>
              <input
                id="emp-pass"
                type="password"
                value={addEmp.password}
                onChange={(e) => setAddEmp({ ...addEmp, password: e.target.value })}
                autoComplete="new-password"
                placeholder="At least 6 characters"
                required
              />
            </div>
            <div className="form-actions">
              <button className="btn" disabled={addBusy}>
                {addBusy ? 'Adding...' : 'Add employee'}
              </button>
            </div>
          </form>

          {addError && <div className="error">{addError}</div>}
          {addDone && <div className="emp-form-done">{addDone}</div>}

          <div className="emp-form-note">
            Usernames are unique. No two accounts can share a username. Use lowercase letters, numbers, dots, dashes, or underscores. A prefix like <b>{orgSlug}.</b> keeps usernames unique.
          </div>
        </section>
        </>

      )}
    </div>

  );
}
