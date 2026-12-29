import { useEffect, useRef, useState } from 'react';
import { Icon } from './icons.jsx';
import '../landing.css';

const NAV_LINKS = [
  { label: 'Overview', href: '#overview' },
  { label: 'How it works', href: '#how' },
  { label: 'Features', href: '#features' },
  { label: 'Get started', href: '#get-started' },
];

const STEPS = [
  { title: 'The watch reports', text: 'Each wearable sends heart rate, oxygen, temperature, and steps every second.' },
  { title: 'Nothing gets lost', text: 'Readings wait safely in the event log on Redpanda, with Redis Streams as a backup path.' },
  { title: 'Stored once, stored well', text: 'A dedicated writer saves each reading once in PostgreSQL with PostGIS and skips duplicates.' },
  { title: 'Help reaches the right door', text: 'A rule opens an alert, AI writes a short summary, and the nearest hospital with space is told.' },
];

const POSTERS = [
  {
    variant: 'dusty',
    label: 'Monitoring',
    title: 'Live vitals, as they happen',
    line1: 'Heart rate, oxygen, temperature, and steps arrive from 100 wearables every second.',
    line2: 'All in one calm view.',
    cta: 'Open the console',
    action: 'login',
  },
  {
    variant: 'sage',
    label: 'Alerts',
    title: 'Alerts you can trust',
    line1: 'Tachycardia, low oxygen, fever, and falls raise a flag only when the pattern is real and lasts.',
    line2: 'So staff do not chase noise.',
    cta: 'See how alerts work',
    href: '#how',
  },
  {
    variant: 'sand',
    label: 'AI summaries',
    title: 'A short note, not a wall of text',
    line1: 'Every alert comes with a few clear lines.',
    line2: 'What it may be and what to do next.',
    cta: 'Open the console',
    action: 'login',
  },
  {
    variant: 'slate',
    label: 'Routing',
    title: 'Help finds the closest hospital',
    line1: 'PostGIS picks the nearest hospital with a free bed.',
    line2: 'If an alert sits too long, it moves on to the next one.',
    cta: 'See how routing works',
    href: '#how',
  },
  {
    variant: 'dusty',
    label: 'Privacy',
    title: 'Privacy comes first',
    line1: 'Row-level security, patient consent, and break-glass access.',
    line2: 'People see only what they need to see.',
    cta: 'Open the console',
    action: 'login',
  },
  {
    variant: 'sage',
    label: 'Audit',
    title: 'Every view leaves a trace',
    line1: 'Sensitive records go into a hash-chained audit log.',
    line2: 'One query shows the whole chain is still intact.',
    cta: 'Open the console',
    action: 'login',
  },
];

export default function Landing({ onLogin, onSignup }) {
  const [navTheme, setNavTheme] = useState('dark');
  const [navHidden, setNavHidden] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [filledStep, setFilledStep] = useState(null);
  const [summaryOpen, setSummaryOpen] = useState(false);
  const navWrapRef = useRef(null);

  // Pick the section under the bar with IntersectionObserver.
  useEffect(() => {
    const sections = Array.from(
      document.querySelectorAll('.landing section[data-theme], .landing footer[data-theme]')
    );
    if (!sections.length) return undefined;

    let io = null;
    const visible = new Set();

    // The section behind the bottom edge of the pill sets the nav theme.
    const pickByPosition = () => {
      const probe = 70;
      const current = sections.find((s) => {
        const r = s.getBoundingClientRect();
        return r.top <= probe && r.bottom > probe;
      });
      if (current) setNavTheme(current.dataset.theme);
    };

    const connect = () => {
      if (io) io.disconnect();
      visible.clear();
      if (!('IntersectionObserver' in window)) return;
      const bottom = Math.max(0, window.innerHeight - 108);
      io = new IntersectionObserver(
        (entries) => {
          entries.forEach((entry) => {
            if (entry.isIntersecting) visible.add(entry.target);
            else visible.delete(entry.target);
          });
          pickByPosition();
        },
        { rootMargin: `-64px 0px -${bottom}px 0px`, threshold: 0 }
      );
      sections.forEach((s) => io.observe(s));
    };

    connect();
    pickByPosition();

    let resizeTimer;
    const onResize = () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        connect();
        pickByPosition();
      }, 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      if (io) io.disconnect();
      clearTimeout(resizeTimer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Hide on scroll down, show on scroll up (threshold 9px).
  useEffect(() => {
    let lastY = window.scrollY;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(() => {
        const y = window.scrollY;
        const diff = y - lastY;
        if (Math.abs(diff) > 9) {
          if (diff > 0 && y > 120) setNavHidden(true);
          else if (diff < 0) setNavHidden(false);
          lastY = y;
        }
        if (y < 40) setNavHidden(false);
        ticking = false;
      });
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Close the mobile menu on Escape or on a click outside the pill.
  useEffect(() => {
    if (!menuOpen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    const onDown = (e) => {
      if (navWrapRef.current && !navWrapRef.current.contains(e.target)) setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [menuOpen]);

  // Clear a tapped-open step fill when the user taps outside the cards.
  useEffect(() => {
    if (filledStep === null) return undefined;
    const clear = (e) => {
      const card = e.target && e.target.closest ? e.target.closest('.how-step') : null;
      if (!card) setFilledStep(null);
    };
    document.addEventListener('pointerdown', clear);
    return () => document.removeEventListener('pointerdown', clear);
  }, [filledStep]);

  const onStepPointerUp = (i) => (e) => {
    if (e.pointerType && e.pointerType !== 'mouse') {
      setFilledStep((cur) => (cur === i ? null : i));
    }
  };

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="landing">
      <div
        className={'landing-nav-wrap' + (navHidden && !menuOpen ? ' is-hidden' : '')}
        ref={navWrapRef}
        onFocus={() => setNavHidden(false)}
      >
        <header className={'landing-nav' + (menuOpen ? ' is-open' : '')} data-theme={navTheme}>
          <a className="landing-brand" href="#top" aria-label="nabzgah home" onClick={closeMenu}>
            <img className="logo-on-dark" src="/logo-wordmark-light.png" alt="nabzgah" />
            <img className="logo-on-light" src="/logo-wordmark-dark.png" alt="" aria-hidden="true" />
          </a>

          <nav className="landing-links" aria-label="Main">
            {NAV_LINKS.map((l) => (
              <a key={l.href} href={l.href}>{l.label}</a>
            ))}
          </nav>

          <div className="landing-nav-actions">
            <button className="landing-login" type="button" onClick={onLogin}>Log in</button>
            <button className="landing-cta" type="button" onClick={onSignup}>Sign up</button>
            <button
              className="landing-menu-btn"
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label={menuOpen ? 'Close menu' : 'Open menu'}
              aria-expanded={menuOpen}
              aria-controls="landing-mobile-menu"
            >
              <Icon name={menuOpen ? 'close' : 'menu'} size={20} />
            </button>
          </div>

          <div id="landing-mobile-menu" className={'landing-menu' + (menuOpen ? ' is-open' : '')}>
            {NAV_LINKS.map((l) => (
              <a key={l.href} href={l.href} onClick={closeMenu}>{l.label}</a>
            ))}
            <button
              className="menu-login"
              type="button"
              onClick={() => {
                closeMenu();
                onLogin();
              }}
            >
              Log in
            </button>
          </div>
        </header>
      </div>

      <section className="landing-hero" id="top" data-theme="dark">
        <img className="landing-hero-mark" src="/logo-mark-light.png" alt="" aria-hidden="true" />

        <div className="landing-hero-inner">
          <h1>
            Every heartbeat,<br />
            <em>within reach.</em>
          </h1>

          <p className="landing-hero-sub">
            nabzgah watches over patients from a distance. It reads their vitals as they arrive,
            notices when something looks wrong, and helps the nearest hospital act in time.
          </p>

          <div className="landing-hero-actions">
            <button className="landing-btn light big" onClick={onLogin}>
              Open the console <Icon name="arrow" size={17} />
            </button>
            <a className="landing-btn ghost-dark big" href="#overview">See how it works</a>
          </div>
        </div>

        <div className="landing-hero-visual">
          <div className="landing-frame">
            <video autoPlay muted loop playsInline poster="/login-bg.jpg" aria-hidden="true">
              <source src="/login-bg.mp4" type="video/mp4" />
            </video>

            <div className="landing-frame-shade" aria-hidden="true" />

            <div className="landing-hud live">
              <span className="hud-label">Live monitoring</span>
              <b>100 devices</b>
              <span className="hud-sub">Sending vitals every second</span>
            </div>

            <svg className="landing-ecg" viewBox="0 0 400 80" preserveAspectRatio="none" aria-hidden="true">
              <polyline
                points="0,44 70,44 86,44 96,30 106,60 118,12 132,70 144,40 154,44 230,44 240,36 250,52 260,44 400,44"
                fill="none"
                stroke="#8fa2ff"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>

            <div className="landing-alert" id="critical-alert">
              <div className="alert-top">
                <div className="alert-id">
                  <span className="alert-chip"><Icon name="heartPulse" size={19} /></span>
                  <span>Critical</span>
                </div>
                <span className="alert-time">Just now</span>
              </div>

              <h3>Tachycardia</h3>

              <div className="alert-figures">
                <div className="alert-fig">
                  <b>163</b>
                  <span>bpm</span>
                </div>
                <div className="alert-fig">
                  <b>88%</b>
                  <span>SpO2</span>
                </div>
              </div>

              <div className="alert-summary" id="alert-ai-summary" hidden={!summaryOpen}>
                <b>AI summary ready</b>
                <p>Heart rate is 163 bpm at rest and oxygen is 88%. Check the patient now and send the nearest team.</p>
              </div>

              <div className="alert-foot">
                <span><span className="nowrap">PIMS Islamabad</span> · <span className="nowrap">Device-42</span></span>
                <button
                  type="button"
                  className="alert-arrow"
                  aria-expanded={summaryOpen}
                  aria-controls="alert-ai-summary"
                  aria-label={summaryOpen ? 'Close AI summary' : 'Open AI summary'}
                  onClick={() => setSummaryOpen((v) => !v)}
                >
                  <Icon name={summaryOpen ? 'close' : 'arrowUpRight'} size={18} />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="landing-overview" id="overview" data-theme="light">
        <div className="landing-wrap">
          <div className="overview-head">
            <div>
              <h2>A calm extra pair of eyes for every patient.</h2>
            </div>

            <div className="overview-copy">
              <p>
                When a patient goes home, the worry does not. nabzgah keeps their care team close
                without tying them to a hospital bed.
              </p>
              <p>
                Small wearables send heart rate, oxygen, temperature, and steps every second. If
                something starts to drift, the right people hear about it early, with a short note
                on what to do next.
              </p>
            </div>
          </div>

          <div className="overview-stats">
            <div className="overview-stat"><b>100</b><span>Wearables sending readings</span></div>
            <div className="overview-stat"><b>4</b><span>Signs checked with every reading</span></div>
            <div className="overview-stat"><b>5</b><span>Hospitals in Islamabad and Rawalpindi</span></div>
            <div className="overview-stat"><b>24/7</b><span>Alerts checked day and night</span></div>
          </div>

          <ol className="how-steps" id="how">
            {STEPS.map((s, i) => (
              <li
                className={'how-step' + (filledStep === i ? ' is-filled' : '')}
                key={s.title}
                onPointerUp={onStepPointerUp(i)}
              >
                <span className="step-liquid" aria-hidden="true">
                  <svg className="step-wave" viewBox="0 0 400 32" preserveAspectRatio="none" aria-hidden="true">
                    <path d="M0,18 C34,4 62,30 100,18 C138,6 164,28 204,18 C244,8 270,28 310,18 C346,9 372,22 400,16 L400,32 L0,32 Z" />
                  </svg>
                </span>
                <h3>{s.title}</h3>
                <p>{s.text}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section className="landing-features" id="features" data-theme="dark">
        <div className="landing-wrap">
          <div className="features-head">
            <h2>Quiet when all is well.<br />Quick when it is not.</h2>
            <p>
              Behind the scenes, every reading, alert, and view is handled with care and kept
              private.
            </p>
          </div>

          <div className="poster-grid">
            {POSTERS.map((p) => (
              <article className={`poster v-${p.variant}`} key={p.title}>
                <span className="poster-blob glow" aria-hidden="true" />
                <span className="poster-blob shade one" aria-hidden="true" />
                <span className="poster-blob shade two" aria-hidden="true" />
                <span className="poster-vignette" aria-hidden="true" />
                <span className="poster-grain" aria-hidden="true" />
                <span className="poster-scan" aria-hidden="true" />

                <div className="poster-content">
                  <span className="poster-label">{p.label}</span>
                  <h3 className="poster-title">{p.title}</h3>
                  <div className="poster-foot">
                    <p className="poster-line1">{p.line1}</p>
                    <p className="poster-line2">{p.line2}</p>
                    {p.href ? (
                      <a className="poster-link" href={p.href}>
                        {p.cta} <Icon name="arrowUpRight" size={14} />
                      </a>
                    ) : (
                      <button className="poster-link" type="button" onClick={onLogin}>
                        {p.cta} <Icon name="arrowUpRight" size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <footer className="landing-footer" id="get-started" data-theme="light">
        <div className="landing-wrap">
          <div className="footer-top">
            <h2>Care that stays close, even from far away.</h2>
            <button className="landing-btn footer-cta" onClick={onLogin}>
              Open the console <Icon name="arrow" size={16} />
            </button>
          </div>

          <div className="footer-cols">
            <div>
              <h4>Explore</h4>
              <a href="#overview">Overview</a>
              <a href="#how">How it works</a>
              <a href="#features">Features</a>
            </div>

            <div>
              <h4>Who it is for</h4>
              <button className="footer-link" onClick={onLogin}>Hospital teams</button>
              <button className="footer-link" onClick={onLogin}>Organization admins</button>
              <button className="footer-link" onClick={onLogin}>Employees</button>
              <button className="footer-link" onClick={onLogin}>Platform admins</button>
            </div>

            <div>
              <h4>Get started</h4>
              <button className="footer-link" onClick={onLogin}>Log in</button>
              <button className="footer-link" onClick={onSignup}>Sign up</button>
            </div>

            <div>
              <h4>Contact</h4>
              <p>Islamabad &amp; Rawalpindi</p>
              <p>Advanced Database Systems project</p>
            </div>
          </div>

          <div className="footer-brand">
            <img src="/logo-wordmark-navy.png" alt="nabzgah" />
          </div>

          <div className="footer-legal">
            <span>© 2026 nabzgah. Made with care. All rights reserved.</span>
            <span>Alerts only. Not a medical diagnosis.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
