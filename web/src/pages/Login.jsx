import { useState } from 'react';
import { api } from '../api.js';
import { BrandMark, ProtocolTag } from '../ui.jsx';

const DEMO = [
  { username: 'medecin', password: 'Medecin@2026', role: 'Médecin régulateur', who: 'Dr. Sami Bouaziz', desc: 'Surveillance, orchestration, régulation, dossiers, CNAM' },
  { username: 'patient', password: 'Patient@2026', role: 'Patient', who: 'Amira Jlassi', desc: 'Rendez-vous, ordonnances, coordonnées' },
  { username: 'admin', password: 'Admin@2026', role: 'Administrateur', who: 'Administrateur SI', desc: 'Supervision de la plateforme' },
];

// Le parcours d'urgence, tel que l'orchestrateur l'exécute.
const FLOW = [
  ['gRPC', 'Alerte du capteur'],
  ['SOAP', 'Droits CNAM'],
  ['REST', 'Ambulance'],
  ['SOAP', 'Feuille signée'],
  ['GraphQL', 'Fiche médecin'],
  ['IA', 'Synthèse clinique'],
];

export default function Login({ onLogin }) {
  const [form, setForm] = useState({ username: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (credentials) => {
    setBusy(true);
    setError(null);
    try {
      const { user } = await api('POST', '/api/auth/login', credentials);
      onLogin(user);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <section className="login-hero">
        <div className="brand-lockup"><BrandMark size={44} /> Smart Health</div>
        <div>
          <p className="eyebrow">Service Oriented Computing · 2026-2027</p>
          <h1>Télésurveillance à domicile, hôpital connecté.</h1>
        </div>
        <p className="lede">
          Une alerte d'un capteur porté par le patient déclenche en quelques millisecondes un parcours de prise en charge
          à travers cinq services hétérogènes, derrière une API Gateway unique.
        </p>
        <svg className="login-ecg" viewBox="0 0 760 72" preserveAspectRatio="none" aria-hidden="true">
          <path d="M0 44 H150 l10 -6 10 6 H200 l6 8 8 -46 8 56 6 -18 H300 c10 0 16 -10 26 -10 s16 10 26 10 H480 l10 -6 10 6 H530 l6 8 8 -46 8 56 6 -18 H630 c10 0 16 -10 26 -10 s16 10 26 10 H760" />
        </svg>
        <ol className="flow" aria-label="Parcours d'urgence orchestré">
          {FLOW.map(([protocol, label], i) => (
            <li key={label}>
              <ProtocolTag protocol={protocol} />
              <span>{String(i + 1).padStart(2, '0')} · {label}</span>
            </li>
          ))}
        </ol>
      </section>

      <section className="login-card" aria-labelledby="login-title">
        <h2 id="login-title">Connexion</h2>
        <form onSubmit={(e) => { e.preventDefault(); submit(form); }}>
          <label>
            Identifiant
            <input autoComplete="username" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
          </label>
          <label>
            Mot de passe
            <input type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
          </label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
        </form>
        <p className="eyebrow">Comptes de démonstration</p>
        <div className="demo-accounts">
          {DEMO.map((d) => (
            <button type="button" key={d.username} className="demo" disabled={busy} onClick={() => submit({ username: d.username, password: d.password })}>
              <strong>{d.role}</strong>
              <span>{d.who}</span>
              <small>{d.desc}</small>
              <code>{d.username} / {d.password}</code>
            </button>
          ))}
        </div>
        <p className="fine">JWT dans un cookie httpOnly · SameSite strict · limitation de débit à la connexion</p>
      </section>
    </div>
  );
}
