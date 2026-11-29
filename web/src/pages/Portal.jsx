import { useCallback, useEffect, useState } from 'react';
import { api } from '../api.js';
import { Empty, Panel, fmtDate, fmtDateTime } from '../ui.jsx';

const dayKey = (iso) => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
const hour = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

export default function Portal({ user }) {
  const pid = user.patientId;
  const [profile, setProfile] = useState(null);
  const [appointments, setAppointments] = useState([]);
  const [prescriptions, setPrescriptions] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [error, setError] = useState(null);
  const [rescheduling, setRescheduling] = useState(null);

  const reload = useCallback(() => Promise.all([
    api('GET', `/api/rest/patients/${pid}`),
    api('GET', '/api/rest/appointments'),
    api('GET', `/api/rest/patients/${pid}/prescriptions`),
  ]).then(([p, a, o]) => { setProfile(p); setAppointments(a); setPrescriptions(o); })
    .catch((err) => setError(err.message)), [pid]);

  useEffect(() => {
    reload();
    api('GET', '/api/rest/doctors').then(setDoctors).catch(() => {});
  }, [reload]);

  const act = (promise) => promise
    .then(() => { setError(null); reload(); return true; })
    .catch((err) => { setError(err.message); return false; });

  if (!pid) return <Empty title="Aucun dossier patient associé à ce compte" />;
  const upcoming = appointments.filter((a) => a.status === 'SCHEDULED' && Date.parse(a.end) > Date.now());
  const past = appointments.filter((a) => !upcoming.includes(a)).reverse();

  return (
    <div className="portal">
      <section className="portal-hero">
        <p className="eyebrow">Portail patient · API REST · OpenAPI 3</p>
        <h2>Bonjour {profile?.firstName ?? ''}</h2>
        {upcoming[0]
          ? <p>Prochain rendez-vous <b>{fmtDateTime(upcoming[0].start)}</b> avec {upcoming[0].doctorName} — {upcoming[0].mode === 'TELECONSULTATION' ? 'téléconsultation' : 'au cabinet'}.</p>
          : <p>Aucun rendez-vous à venir.</p>}
      </section>
      {error && <p className="step-error" role="alert">{error}</p>}

      <div className="portal-grid">
        <Panel title="Mes rendez-vous">
          <ul className="appts">
            {upcoming.map((a) => (
              <li key={a.id}>
                <div>
                  <strong>{fmtDateTime(a.start)}</strong>
                  <span>{a.doctorName} · {a.reason}</span>
                  <small className="dim">{a.mode === 'TELECONSULTATION' ? 'Téléconsultation' : 'Au cabinet'}{a.urgent ? ' · urgent' : ''} · {a.id}</small>
                  {a.teleconsultationUrl && <small className="mono dim">{a.teleconsultationUrl}</small>}
                </div>
                <div className="row-actions">
                  <button type="button" className="btn btn-small btn-ghost" onClick={() => setRescheduling(rescheduling?.id === a.id ? null : a)}>Déplacer</button>
                  <button type="button" className="btn btn-small btn-danger" onClick={() => act(api('DELETE', `/api/rest/appointments/${a.id}`))}>Annuler</button>
                </div>
                {rescheduling?.id === a.id && (
                  <SlotPicker doctorId={a.doctorId} onPick={(start) => { setRescheduling(null); act(api('PATCH', `/api/rest/appointments/${a.id}`, { start })); }} />
                )}
              </li>
            ))}
            {!upcoming.length && <li className="dim">Aucun rendez-vous planifié.</li>}
          </ul>
          {past.length > 0 && (
            <details className="past">
              <summary>Historique ({past.length})</summary>
              <ul className="plain">{past.map((a) => <li key={a.id}><span className="mono dim">{fmtDate(a.start)}</span> {a.doctorName} — {a.reason} <span className={`status-tag st-${a.status.toLowerCase()}`}>{a.status === 'CANCELLED' ? 'annulé' : 'terminé'}</span></li>)}</ul>
            </details>
          )}
        </Panel>

        <Booking pid={pid} doctors={doctors} onBooked={(p) => act(p)} />

        <Panel title="Mes ordonnances">
          <ul className="prescriptions">
            {prescriptions.map((o) => (
              <li key={o.id} className={o.status === 'EXPIRED' ? 'expired' : ''}>
                <header>
                  <code>{o.id}</code>
                  <span className={`status-tag st-${o.status.toLowerCase()}`}>{o.status === 'ACTIVE' ? 'active' : 'expirée'}</span>
                </header>
                <p className="dim">{o.doctorName} · le {fmtDate(o.issuedAt)} · valable jusqu'au {fmtDate(o.validUntil)}</p>
                <ul className="plain">{o.items.map((it) => <li key={it.medication}><b>{it.medication}</b> {it.dosage} — {it.frequency}</li>)}</ul>
              </li>
            ))}
          </ul>
        </Panel>

        {profile && <ProfileForm profile={profile} onSave={(changes) => act(api('PATCH', `/api/rest/patients/${pid}`, changes))} />}
      </div>
    </div>
  );
}

function SlotPicker({ doctorId, onPick }) {
  const [slots, setSlots] = useState(null);
  useEffect(() => {
    setSlots(null);
    api('GET', `/api/rest/slots?doctorId=${doctorId}&days=7`).then(setSlots).catch(() => setSlots([]));
  }, [doctorId]);
  if (!slots) return <p className="dim">Chargement des créneaux…</p>;
  if (!slots.length) return <p className="dim">Aucun créneau libre sur 7 jours.</p>;
  const byDay = slots.reduce((acc, s) => ({ ...acc, [dayKey(s.start)]: [...(acc[dayKey(s.start)] ?? []), s] }), {});
  return (
    <div className="slots">
      {Object.entries(byDay).slice(0, 4).map(([day, list]) => (
        <div key={day} className="slot-day">
          <span>{day}</span>
          <div>{list.map((s) => <button type="button" key={s.start} className="slot" onClick={() => onPick(s.start)}>{hour(s.start)}</button>)}</div>
        </div>
      ))}
    </div>
  );
}

function Booking({ pid, doctors, onBooked }) {
  const [doctorId, setDoctorId] = useState('');
  const [start, setStart] = useState(null);
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState('IN_PERSON');
  const doctor = doctorId || doctors[0]?.id;

  const submit = (e) => {
    e.preventDefault();
    onBooked(api('POST', '/api/rest/appointments', { patientId: pid, doctorId: doctor, start, reason, mode }));
    setStart(null);
    setReason('');
  };

  return (
    <Panel title="Prendre rendez-vous" className="booking">
      <form onSubmit={submit}>
        <label>Médecin
          <select value={doctor ?? ''} onChange={(e) => { setDoctorId(e.target.value); setStart(null); }}>
            {doctors.map((d) => <option key={d.id} value={d.id}>Dr. {d.firstName} {d.lastName} — {d.specialty}</option>)}
          </select>
        </label>
        {doctor && (start
          ? <p className="picked">Créneau choisi : <b>{fmtDateTime(start)}</b> <button type="button" className="btn btn-small btn-ghost" onClick={() => setStart(null)}>Changer</button></p>
          : <SlotPicker doctorId={doctor} onPick={setStart} />)}
        <label>Motif
          <input value={reason} onChange={(e) => setReason(e.target.value)} minLength={3} maxLength={300} required placeholder="Ex. suivi trimestriel" />
        </label>
        <div className="radios" role="radiogroup" aria-label="Mode de consultation">
          {[['IN_PERSON', 'Au cabinet'], ['TELECONSULTATION', 'Téléconsultation']].map(([value, label]) => (
            <label key={value} className="check"><input type="radio" name="mode" checked={mode === value} onChange={() => setMode(value)} /> {label}</label>
          ))}
        </div>
        <button type="submit" className="btn btn-primary" disabled={!start}>Confirmer le rendez-vous</button>
      </form>
    </Panel>
  );
}

function ProfileForm({ profile, onSave }) {
  const [form, setForm] = useState({ phone: profile.phone, email: profile.email, address: profile.address, emergencyContact: profile.emergencyContact });
  const [saved, setSaved] = useState(false);
  const setIn = (key, field, value) => setForm((f) => ({ ...f, [key]: { ...f[key], [field]: value } }));
  const submit = (e) => {
    e.preventDefault();
    onSave(form).then((ok) => {
      if (!ok) return;
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    });
  };
  return (
    <Panel title="Mon profil & coordonnées" extra={<span className="dim mono">maj {fmtDateTime(profile.updatedAt)}</span>}>
      <form className="profile" onSubmit={submit}>
        <label>Téléphone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
        <label>E-mail<input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
        <label>Adresse<input value={form.address.street} onChange={(e) => setIn('address', 'street', e.target.value)} /></label>
        <label>Ville<input value={form.address.city} onChange={(e) => setIn('address', 'city', e.target.value)} /></label>
        <label>Code postal<input value={form.address.postalCode} onChange={(e) => setIn('address', 'postalCode', e.target.value)} /></label>
        <label>Contact d'urgence<input value={form.emergencyContact.name} onChange={(e) => setIn('emergencyContact', 'name', e.target.value)} /></label>
        <label>Tél. du contact<input value={form.emergencyContact.phone} onChange={(e) => setIn('emergencyContact', 'phone', e.target.value)} /></label>
        <label>Lien<input value={form.emergencyContact.relation} onChange={(e) => setIn('emergencyContact', 'relation', e.target.value)} /></label>
        <div className="row-actions">
          <button type="submit" className="btn btn-primary">Enregistrer (PATCH)</button>
          {saved && <span className="ok-text">Profil mis à jour</span>}
        </div>
      </form>
    </Panel>
  );
}
