import { useEffect, useState } from 'react';
import { api, clearSession, getToken, getUser, saveSession } from './api';
import HospitalView from './components/HospitalView.jsx';
import OrgView from './components/OrgView.jsx';
import EmployeeView from './components/EmployeeView.jsx';
import AdminView, { ApprovalsView } from './components/AdminView.jsx';
import SimulationView from './components/SimulationView.jsx';
import Landing from './components/Landing.jsx';
import { Icon } from './components/icons.jsx';

const DEMO_ACCOUNTS = [
  { label: 'Hospital admin', user: 'hosp1', pass: 'hosp123', tone: 'green' },
  { label: 'Organization admin', user: 'orgadmin1', pass: 'org123', tone: 'yellow' },
  { label: 'Employee', user: 'emp1', pass: 'emp123', tone: 'blue' },
  { label: 'Platform admin', user: 'admin', pass: 'admin123', tone: 'dark' },
];

function todayLabel() {
  return new Date().toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
}

function Brand({ tone = '', small = false }) {
  const light = tone === 'on-image';
  return (
    <div className={'brand ' + tone}>
      <img
        className={'brand-wordmark' + (small ? ' small' : '')}
        src={light ? '/logo-wordmark-light.png' : '/logo-wordmark-dark.png'}
        alt="nabzgah"
      />
    </div>
  );
}

function Login({ mode = 'login', onMode, onLogin, onHome }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const signup = mode === 'signup';
  const [accountType, setAccountType] = useState('hospital');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [capacity, setCapacity] = useState('');
  const [lat, setLat] = useState('');
  const [lon, setLon] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    setError('');
    setDone('');
  }, [mode]);

  const signupSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (password !== confirm) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const body = { account_type: accountType, name, username, password };
      if (accountType === 'hospital') {
        body.capacity = capacity;
        body.lat = lat;
        body.lon = lon;
      } else {
        body.address = address;
      }
      const data = await api('/auth/signup', {
        method: 'POST',
        body: JSON.stringify(body),
      });
      setDone(data.message || 'Signup request sent. The platform admin must approve your account before you can sign in.');
      setPassword('');
      setConfirm('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const data = await api('/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username, password }),
      });
      saveSession(data.token, data.user);
      onLogin(data.user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const fill = (acct) => {
    setUsername(acct.user);
    setPassword(acct.pass);
    setError('');
  };

  return (
    <div className="login-page">
      <video className="login-bg" autoPlay muted loop playsInline poster="/login-bg.jpg" aria-hidden="true">
        <source src="/login-bg.mp4" type="video/mp4" />
      </video>

      <div className="login-shade" aria-hidden="true" />
      <header className="login-top">
        <Brand tone="on-image" />
        <button className="login-back" onClick={onHome}>
          <Icon name="arrow" size={14} className="flip-x" /> Back to home
        </button>
      </header>

      {signup ? (
        done ? (
          <div className="login-card">
            <div className="login-head">
              <h1>Request sent</h1>
              <p>Your account is waiting for approval.</p>
            </div>
            <div className="signup-success">{done}</div>
            <button type="button" className="btn wide login-submit signup-done-btn" onClick={() => onMode('login')}>
              Go to sign in <Icon name="arrow" size={16} />
            </button>
          </div>
        ) : (
        <form className="login-card login-card-wide" onSubmit={signupSubmit}>
          <div className="login-head">
            <h1>Create your account</h1>
            <p>Only hospitals and organizations can sign up. The platform admin must approve your account before you can sign in.</p>
          </div>

          <div className="signup-type" role="group" aria-label="Account type">
            <button
              type="button"
              className={accountType === 'hospital' ? 'active' : ''}
              aria-pressed={accountType === 'hospital'}
              onClick={() => setAccountType('hospital')}
            >
              <Icon name="building" size={15} /> Hospital
            </button>
            <button
              type="button"
              className={accountType === 'organization' ? 'active' : ''}
              aria-pressed={accountType === 'organization'}
              onClick={() => setAccountType('organization')}
            >
              <Icon name="users" size={15} /> Organization
            </button>
          </div>

          <div className="field">
            <label htmlFor="su-name">{accountType === 'hospital' ? 'Hospital name' : 'Organization name'}</label>
            <input
              id="su-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="organization"
              placeholder={accountType === 'hospital' ? 'e.g. PIMS Hospital, Islamabad' : 'e.g. Northwind Manufacturing'}
              required
            />
          </div>

          {accountType === 'hospital' ? (
            <div className="signup-row">
              <div className="field">
                <label htmlFor="su-cap">Bed capacity</label>
                <input
                  id="su-cap"
                  type="number"
                  min="1"
                  value={capacity}
                  onChange={(e) => setCapacity(e.target.value)}
                  placeholder="e.g. 20"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="su-lat">Latitude</label>
                <input
                  id="su-lat"
                  inputMode="decimal"
                  value={lat}
                  onChange={(e) => setLat(e.target.value)}
                  placeholder="33.6938"
                  required
                />
              </div>
              <div className="field">
                <label htmlFor="su-lon">Longitude</label>
                <input
                  id="su-lon"
                  inputMode="decimal"
                  value={lon}
                  onChange={(e) => setLon(e.target.value)}
                  placeholder="73.0455"
                  required
                />
              </div>
            </div>
          ) : (
            <div className="field">
              <label htmlFor="su-addr">Address</label>
              <input
                id="su-addr"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                autoComplete="street-address"
                placeholder="e.g. Blue Area, Islamabad"
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="su-user">Username</label>
            <input
              id="su-user"
              value={username}
              onChange={(e) => setUsername(e.target.value.toLowerCase())}
              autoComplete="username"
              placeholder="e.g. pims.admin"
              required
            />
            <span className="field-hint">3-40 characters: lowercase letters, numbers, dots, dashes, or underscores. Must be unique.</span>
          </div>

          <div className="signup-row two">
            <div className="field">
              <label htmlFor="su-pass">Password</label>
              <input
                id="su-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="At least 6 characters"
                required
              />
            </div>
            <div className="field">
              <label htmlFor="su-confirm">Confirm password</label>
              <input
                id="su-confirm"
                type="password"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                placeholder="Repeat password"
                required
              />
            </div>
          </div>

          <button className="btn wide login-submit" disabled={busy}>
            {busy ? 'Sending request...' : 'Request account'}
            {!busy && <Icon name="arrow" size={16} />}
          </button>

          {error && <div className="error">{error}</div>}

          <div className="login-switch">
            Already have an account?{' '}
            <button type="button" onClick={() => onMode('login')}>Sign in</button>
          </div>
        </form>
        )
      ) : (
      <form className="login-card" onSubmit={submit}>
        <div className="login-head">
          <h1>Welcome to nabzgah</h1>

          <p>Remote patient monitoring console</p>

        </div>

        <div className="field">
          <label htmlFor="login-user">Username</label>

          <input
            id="login-user"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoComplete="username"
            placeholder="e.g. hosp1"
          />
        </div>

        <div className="field">
          <label htmlFor="login-pass">Password</label>

          <input
            id="login-pass"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            placeholder="Your password"
          />
        </div>

        <button className="btn wide login-submit" disabled={busy}>
          {busy ? 'Signing in...' : 'Sign in'}
          {!busy && <Icon name="arrow" size={16} />}

        </button>

        {error && <div className="error">{error}</div>}

        <div className="login-demo">
          <div className="login-demo-title">Demo accounts · click to fill</div>

          <div className="demo-grid">
            {DEMO_ACCOUNTS.map((a) => (
              <button
                type="button"
                key={a.user}
                className={'demo-chip ' + a.tone}
                onClick={() => fill(a)}
              >
                <b>{a.label}</b>

                <span>{a.user} / {a.pass}</span>
              </button>

            ))}
          </div>

          <div className="login-hint">More: hosp2–hosp5, orgadmin2–3, emp2–3. Same password pattern.</div>

        </div>

        <div className="login-switch">
          New to nabzgah?{' '}
          <button type="button" onClick={() => onMode('signup')}>Sign up</button>
        </div>
      </form>
      )}

      <footer className="login-foot">
        <span>Advanced Database Systems · nabzgah</span>

        <span>Alerts only. Not a medical diagnosis.</span>

      </footer>

    </div>

  );
}

function HospitalShell({ user, onLogout, children }) {
  return (
    <div className="app theme-hospital">
      <aside className="side">
        <div className="side-brand">
          <Brand small />

          <span className="role-tag green">Hospital</span>

        </div>

        <div className="side-label">Workspace</div>

        <nav className="side-nav">
          <a className="side-item active" href="#alerts"><Icon name="bell" size={17} /> Alert feed</a>
          <a className="side-item" href="#workspace"><Icon name="heart" size={17} /> Triage workspace</a>
        </nav>

        <div className="side-card">
          <div className="side-card-title"><Icon name="shield" size={15} /> Break-glass access</div>
          <p>Vitals and location unlock only after you claim an alert. Every view goes to the audit log.</p>

        </div>

        <div className="side-foot">
          <div className="user-chip">
            <span className="avatar green">{String(user.username).slice(0, 2).toUpperCase()}</span>

            <div>
              <b>{user.username}</b>

              <span>Hospital #{user.hospital_id}</span>

            </div>

          </div>

          <button className="icon-btn" onClick={onLogout} title="Log out" aria-label="Log out">
            <Icon name="logout" size={17} />

          </button>

        </div>

      </aside>

      <main className="main">{children}</main>

    </div>

  );
}

function OrgShell({ user, onLogout, children }) {
  return (
    <div className="app theme-org">
      <main className="main org-main">
        <header className="org-top">
          <div className="org-brand-wrap">
            <Brand tone="green" />
            <span className="role-tag yellow">Organization</span>

          </div>

          <div className="org-top-right">
            <div className="user-chip">
              <span className="avatar yellow">{String(user.username).slice(0, 2).toUpperCase()}</span>

              <div>
                <b>{user.username}</b>

                <span>Org admin</span>

              </div>

            </div>

            <button className="btn ghost small" onClick={onLogout}>
              <Icon name="logout" size={15} /> Log out

            </button>

          </div>

        </header>

        {children}
      </main>

    </div>

  );
}

function AdminShell({ user, onLogout, tab, setTab, children }) {
  return (
    <div className="app theme-admin">
      <aside className="rail">
        <div className="rail-logo" title="nabzgah"><img src="/logo-mark-dark.png" alt="nabzgah" /></div>
        <nav className="rail-nav">
          <button
            className={'rail-btn ' + (tab === 'simulation' ? 'active' : '')}
            onClick={() => setTab('simulation')}
            title="Simulation"
          >
            <Icon name="play" size={18} /><span>Simulation</span>
          </button>

          <button
            className={'rail-btn ' + (tab === 'approvals' ? 'active' : '')}
            onClick={() => setTab('approvals')}
            title="Signup approvals"
          >
            <Icon name="shield" size={18} /><span>Approvals</span>
          </button>

          <button
            className={'rail-btn ' + (tab === 'admin' ? 'active' : '')}
            onClick={() => setTab('admin')}
            title="Metrics and audit"
          >
            <Icon name="chart" size={18} /><span>Metrics</span>
          </button>

        </nav>

        <div className="rail-foot">
          <span className="avatar dark" title={user.username}>{String(user.username).slice(0, 2).toUpperCase()}</span>

          <button className="rail-btn" onClick={onLogout} title="Log out">
            <Icon name="logout" size={18} /><span>Log out</span>
          </button>

        </div>

      </aside>

      <main className="main admin-main">
        <header className="page-head">
          <div>
            <div className="eyebrow">Platform admin</div>

            <h1>{tab === 'simulation' ? 'Simulation lab' : tab === 'approvals' ? 'Signup approvals' : 'Metrics and audit'}</h1>

            <p className="sub">
              {tab === 'simulation'
                ? 'Run scenarios, watch readings arrive, and read the alerts and AI summaries.'
                : tab === 'approvals'
                  ? 'Approve or reject new hospital and organization accounts. Users cannot sign in until you approve them.'
                  : 'Ingest rate, alert latency, outbox health, and the audit hash chain.'}
            </p>

          </div>

          <span className="status-meta"><span className="pulse-dot lime" /> Live · {todayLabel()}</span>

        </header>

        {children}
      </main>

    </div>

  );
}

function EmployeeShell({ user, onLogout, children }) {
  return (
    <div className="app theme-employee">
      <header className="emp-top">
        <div className="emp-brand-wrap">
          <Brand tone="blue" />
          <span className="role-tag blue">Employee</span>

        </div>

        <div className="emp-top-right">
          <div className="user-chip">
            <span className="avatar blue">{String(user.username).slice(0, 2).toUpperCase()}</span>

            <div>
              <b>{user.username}</b>

              <span>Employee #{user.employee_id}</span>

            </div>

          </div>

          <button className="btn ghost small" onClick={onLogout}>
            <Icon name="logout" size={15} /> Log out

          </button>

        </div>

      </header>

      <main className="emp-main">{children}</main>

    </div>

  );
}

export default function App() {
  const [user, setUser] = useState(getUser());
  const [adminTab, setAdminTab] = useState('simulation');
  const [authView, setAuthView] = useState('landing');

  if (!getToken() || !user) {
    if (authView === 'landing') {
      return (
        <Landing
          onLogin={() => setAuthView('login')}
          onSignup={() => setAuthView('signup')}
        />
      );
    }

    return (
      <Login
        mode={authView}
        onMode={setAuthView}
        onLogin={setUser}
        onHome={() => setAuthView('landing')}
      />
    );
  }

  const logout = () => {
    clearSession();
    setUser(null);
    setAuthView('landing');
  };

  if (user.role === 'hospital') {
    return (
      <HospitalShell user={user} onLogout={logout}>
        <HospitalView user={user} />

      </HospitalShell>

    );
  }

  if (user.role === 'org_admin') {
    return (
      <OrgShell user={user} onLogout={logout}>
        <OrgView user={user} />

      </OrgShell>

    );
  }

  if (user.role === 'employee') {
    return (
      <EmployeeShell user={user} onLogout={logout}>
        <EmployeeView user={user} />

      </EmployeeShell>

    );
  }

  if (user.role === 'platform_admin') {
    return (
      <AdminShell user={user} onLogout={logout} tab={adminTab} setTab={setAdminTab}>
        {adminTab === 'simulation' ? <SimulationView /> : adminTab === 'approvals' ? <ApprovalsView /> : <AdminView user={user} />}
      </AdminShell>

    );
  }

  return (
    <div className="login-page">
      <div className="login-bg" />
      <div className="login-card">
        <h1>Unknown role</h1>

        <p>This account has a role the UI does not know.</p>

        <button className="btn" onClick={logout}>Log out</button>

      </div>

    </div>

  );
}
