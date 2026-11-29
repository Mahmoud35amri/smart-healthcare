import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, gql, setUnauthorizedHandler, subscribeTraffic } from './api.js';
import { alarm, isMuted, setMuted } from './alarm.js';
import { navigate, useEventSource, useHashRoute, useInterval } from './hooks.js';
import { ALERT_TYPES, BrandMark, Icon, Led, ProtocolTag, fmtTime } from './ui.jsx';
import Login from './pages/Login.jsx';
import Monitoring from './pages/Monitoring.jsx';
import Workflows from './pages/Workflows.jsx';
import Regulation from './pages/Regulation.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Insurance from './pages/Insurance.jsx';
import Portal from './pages/Portal.jsx';
import Architecture from './pages/Architecture.jsx';

const STAFF = ['medecin', 'admin'];
const PAGES = [
  { id: 'surveillance', label: 'Surveillance', protocol: 'gRPC', icon: 'pulse', roles: STAFF, title: 'Télésurveillance en temps réel' },
  { id: 'orchestration', label: 'Orchestration', protocol: 'Workflow', icon: 'flow', roles: STAFF, title: "Workflow d'urgence" },
  { id: 'regulation', label: 'Régulation', protocol: 'REST', icon: 'ambulance', roles: STAFF, title: 'Régulation des ambulances' },
  { id: 'dossiers', label: 'Dossiers', protocol: 'GraphQL', icon: 'folder', roles: STAFF, title: 'Tableau de bord médical' },
  { id: 'assurance', label: 'Assurance CNAM', protocol: 'SOAP', icon: 'shield', roles: STAFF, title: 'Dossier certifié & facturation' },
  { id: 'portail', label: 'Mon espace', protocol: 'REST', icon: 'user', roles: ['patient'], title: 'Mon espace santé' },
  { id: 'architecture', label: 'Architecture', protocol: 'Gateway', icon: 'grid', roles: [...STAFF, 'patient'], title: 'Architecture & supervision' },
];
const ROLE_LABEL = { medecin: 'Médecin', patient: 'Patient', admin: 'Administrateur' };

export default function App() {
  const [user, setUser] = useState(undefined);
  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    api('GET', '/api/auth/me').then((r) => setUser(r.user)).catch(() => setUser(null));
  }, []);

  if (user === undefined) return <div className="splash"><span className="splash-mark"><BrandMark size={56} /></span></div>;
  if (!user) return <Login onLogin={setUser} />;
  return <Shell user={user} onLogout={() => api('POST', '/api/auth/logout').finally(() => setUser(null))} />;
}

function Shell({ user, onLogout }) {
  const staff = STAFF.includes(user.role);
  const pages = PAGES.filter((p) => p.roles.includes(user.role));
  const { page, params } = useHashRoute();
  const current = pages.find((p) => p.id === page) ?? pages[0];

  const [health, setHealth] = useState(null);
  useInterval(() => { api('GET', '/api/health').then(setHealth).catch(() => setHealth(null)); }, 5000);

  // Annuaire des patients (personnel uniquement), partagé par toutes les pages.
  const [patients, setPatients] = useState(new Map());
  useEffect(() => {
    if (!staff) return;
    gql('query Annuaire { patients { id fullName firstName lastName age sex department } }')
      .then(({ data }) => setPatients(new Map(data.patients.map((p) => [p.id, p]))))
      .catch(() => {});
  }, [staff]);

  // Workflows en direct (SSE) : alimentent la page Orchestration et les notifications.
  const [runs, setRuns] = useState([]);
  const [toasts, setToasts] = useState([]);
  const dismiss = useCallback((id) => setToasts((t) => t.filter((x) => x.id !== id)), []);
  const knownRuns = useRef(new Set());
  useEventSource(staff ? '/api/workflows/stream' : null, {
    snapshot: (list) => {
      list.forEach((r) => knownRuns.current.add(r.id));
      setRuns(list);
    },
    run: (run) => {
      if (!knownRuns.current.has(run.id)) {
        knownRuns.current.add(run.id);
        setToasts((t) => [{ id: run.id, run }, ...t].slice(0, 4));
        setTimeout(() => dismiss(run.id), 10_000);
        alarm(run.severity);
      }
      setRuns((prev) => (prev.some((r) => r.id === run.id)
        ? prev.map((r) => (r.id === run.id ? run : r))
        : [run, ...prev].slice(0, 50)));
    },
  });

  const [muted, setMutedState] = useState(isMuted());
  const [trafficOpen, setTrafficOpen] = useState(false);

  const Page = {
    surveillance: Monitoring, orchestration: Workflows, regulation: Regulation, dossiers: Dashboard,
    assurance: Insurance, portail: Portal, architecture: Architecture,
  }[current.id];

  return (
    <div className="shell">
      <aside className="rail">
        <div className="brand">
          <BrandMark size={34} />
          <div><strong>Smart Health</strong><span>Hôpital connecté · Tunis</span></div>
        </div>
        <nav aria-label="Navigation principale">
          {pages.map((p) => (
            <a key={p.id} href={`#/${p.id}`} className={p.id === current.id ? 'active' : ''} aria-current={p.id === current.id ? 'page' : undefined}>
              <Icon name={p.icon} />
              <span>{p.label}</span>
              <ProtocolTag protocol={p.protocol} />
            </a>
          ))}
        </nav>
        <div className="rail-foot">
          <div className="who">
            <span className="avatar">{user.name.replace('Dr. ', '').split(' ').map((w) => w[0]).join('').slice(0, 2)}</span>
            <div><strong>{user.name}</strong><span>{ROLE_LABEL[user.role]}</span></div>
          </div>
          <button type="button" className="icon-btn" onClick={onLogout} aria-label="Se déconnecter" title="Se déconnecter"><Icon name="logout" /></button>
        </div>
      </aside>

      <header className="topbar">
        <h1>{current.title}</h1>
        <div className="topbar-right">
          <button type="button" className="health-strip" onClick={() => navigate('/architecture')} title="Santé des microservices">
            {(health?.services ?? []).map((s) => <Led key={s.name} status={s.status} label={`${s.label} (${s.protocol}) : ${s.status}`} />)}
            <span>{health ? `${health.services.filter((s) => s.status === 'UP').length}/${health.services.length} services` : 'Gateway injoignable'}</span>
          </button>
          <Clock />
          <button type="button" className={`icon-btn ${trafficOpen ? 'on' : ''}`} onClick={() => setTrafficOpen((o) => !o)} aria-label="Console de trafic" title="Trafic via la gateway"><Icon name="terminal" /></button>
          {staff && (
            <button type="button" className="icon-btn" onClick={() => { setMuted(!muted); setMutedState(!muted); }}
              aria-label={muted ? 'Activer les alarmes sonores' : 'Couper les alarmes sonores'} title={muted ? 'Alarmes coupées' : 'Alarmes sonores actives'}>
              <Icon name={muted ? 'mute' : 'sound'} />
            </button>
          )}
        </div>
      </header>

      <main className="content" key={current.id}>
        <Page user={user} patients={patients} runs={runs} health={health} params={params} />
      </main>

      {trafficOpen && <TrafficDrawer onClose={() => setTrafficOpen(false)} />}

      <div className="toasts" aria-live="assertive">
        {toasts.map(({ id, run }) => (
          <button type="button" key={id} className={`toast toast-${run.severity.toLowerCase()}`}
            onClick={() => { dismiss(id); navigate(`/orchestration?run=${id}`); }}>
            <Icon name="alert" size={22} />
            <span>
              <strong>{ALERT_TYPES[run.alertType] ?? run.alertType} — {patients.get(run.patientId)?.fullName ?? run.patientId}</strong>
              <small>{run.alertMessage}</small>
              <em>Workflow {run.id} déclenché · voir l'orchestration</em>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useInterval(() => setNow(new Date()), 1000);
  return <time className="clock">{now.toLocaleTimeString('fr-FR')}</time>;
}

function TrafficDrawer({ onClose }) {
  const [entries, setEntries] = useState([]);
  useEffect(() => subscribeTraffic(setEntries), []);
  const stats = useMemo(() => {
    const by = {};
    for (const e of entries) by[e.protocol] = (by[e.protocol] ?? 0) + 1;
    return by;
  }, [entries]);
  return (
    <section className="drawer" aria-label="Trafic via l'API Gateway">
      <header>
        <h3>Trafic client → API Gateway</h3>
        <div className="drawer-stats">{Object.entries(stats).map(([p, n]) => <span key={p}><ProtocolTag protocol={p} /> {n}</span>)}</div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Fermer"><Icon name="close" /></button>
      </header>
      <div className="drawer-body">
        <table>
          <tbody>
            {entries.map((e) => (
              <tr key={e.id}>
                <td className="mono dim">{fmtTime(e.at)}</td>
                <td><ProtocolTag protocol={e.protocol} /></td>
                <td className="mono">{e.method}</td>
                <td className="mono path">{e.url}{e.label ? <span className="dim"> · {e.label}</span> : null}</td>
                <td className={`mono status-${String(e.status)[0]}`}>{e.status || 'ERR'}</td>
                <td className="mono dim num">{e.ms} ms</td>
                <td className="mono dim num">{e.bytes} o</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!entries.length && <p className="dim pad">Aucune requête pour le moment. Naviguez dans l'application : chaque appel est tracé ici.</p>}
      </div>
    </section>
  );
}
