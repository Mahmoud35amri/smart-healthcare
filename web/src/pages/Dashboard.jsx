import { useCallback, useEffect, useState } from 'react';
import { gql } from '../api.js';
import { useEventSource, useInterval } from '../hooks.js';
import { ALERT_TYPES, CONSCIOUSNESS, Code, DEPARTMENTS, Empty, Icon, Panel, RISK, RiskBadge, fmtBytes, fmtDate, fmtDateTime, fmtTND, fmtTime } from '../ui.jsx';

const INTERVENTION_FIELDS = `
fragment Fiche on Intervention {
  id workflowId status severity alertType alertMessage news2 createdAt acknowledgedBy acknowledgedAt
  patient { id fullName department }
  vitalsAtAlert { heartRate spo2 respiratoryRate systolicBp }
  coverage { status regime rate message }
  response { kind reference etaMinutes details }
  careSheet { number totalAmount cnamShare }
  aiSummary { text priority actions source model generatedAt }
}`;

const BRIEFING_QUERY = `query SyntheseIA($id: ID!) {
  patient(id: $id) { aiBriefing { text priority actions source model generatedAt } }
}`;

const PRIORITY = { P1: 'Urgence vitale', P2: 'Urgence relative', P3: 'Non urgent' };

function AiSummary({ summary, clamp = false }) {
  if (!summary) return <div className="ai-box pending" role="status">Synthèse clinique IA en cours de génération…</div>;
  const llm = summary.source === 'LLM';
  return (
    <div className={`ai-box ${llm ? '' : 'rules'} ${clamp ? 'clamp' : ''}`}>
      <header>
        <Icon name="ai" size={16} />
        <span>{llm ? `Synthèse IA · ${summary.model}` : 'Synthèse par règles cliniques (IA indisponible)'}</span>
        <span className={`sev-chip prio prio-${summary.priority}`} title={PRIORITY[summary.priority]}>{summary.priority}</span>
      </header>
      <p>{summary.text}</p>
      {!clamp && <ul>{summary.actions.map((a) => <li key={a}>{a}</li>)}</ul>}
    </div>
  );
}

const SUBSCRIPTION_URL = `/api/graphql?query=${encodeURIComponent(`subscription FluxInterventions { interventionChanged { ...Fiche } } ${INTERVENTION_FIELDS}`)}`;

const PATIENT_QUERY = `query DossierPatient($id: ID!) {
  patient(id: $id) {
    id fullName age sex bloodGroup department attendingDoctor
    pathologies { code label since }
    treatment { name dosage frequency }
    risk { news2 level }
    vitals { heartRate spo2 respiratoryRate temperature systolicBp diastolicBp consciousness measuredAt }
    alerts(limit: 5) { id type severity message at }
    appointments { id start doctorName reason mode }
    prescriptions(activeOnly: true) { id issuedAt validUntil items { medication dosage frequency } }
    careSummary(groupBy: TYPE) { key count totalCost }
    careHistory(limit: 6) { total items { id date type label cost } }
  }
}`;

const CARE_LABELS = {
  CONSULTATION: 'Consultations', TELECONSULTATION: 'Téléconsultations', HOSPITALISATION: 'Hospitalisations',
  BIOLOGIE: 'Biologie', IMAGERIE: 'Imagerie', URGENCE: 'Urgences',
};
const COVERAGE = { VERIFIED: ['Couvert', 'ok'], NOT_COVERED: ['Non couvert', 'crit'], UNAVAILABLE: ['Non vérifié', 'warn'] };
const RESPONSE = { AMBULANCE: 'Ambulance', URGENT_TELECONSULTATION: 'Téléconsultation urgente', MANUAL: 'Régulation manuelle' };

export default function Dashboard() {
  const [interventions, setInterventions] = useState([]);
  const [fresh, setFresh] = useState(new Set());
  const [stats, setStats] = useState([]);
  const [filter, setFilter] = useState({ department: '', pathology: '', riskLevels: [], search: '' });
  const [list, setList] = useState({ patients: [], bytes: 0, error: null });
  const [selected, setSelected] = useState(null);

  const upsert = useCallback((i) => setInterventions((prev) => [i, ...prev.filter((x) => x.id !== i.id)]
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12)), []);

  useEffect(() => {
    gql(`query Interventions { interventions(limit: 12) { ...Fiche } } ${INTERVENTION_FIELDS}`)
      .then(({ data }) => setInterventions(data.interventions)).catch(() => {});
  }, []);

  const live = useEventSource(SUBSCRIPTION_URL, {
    next: (payload) => {
      const i = payload.data?.interventionChanged;
      if (!i) return;
      upsert(i);
      setFresh((s) => new Set(s).add(i.id));
      setTimeout(() => setFresh((s) => { const n = new Set(s); n.delete(i.id); return n; }), 4000);
    },
  });

  useInterval(() => {
    gql('query Stats { departmentStats { department patients highRisk averageNews2 openInterventions } }')
      .then(({ data }) => setStats(data.departmentStats)).catch(() => {});
  }, 10_000);

  const loadPatients = useCallback(() => {
    const variables = {
      filter: {
        ...(filter.department && { department: filter.department }),
        ...(filter.pathology && { pathology: filter.pathology }),
        ...(filter.search && { search: filter.search }),
        ...(filter.riskLevels.length && { riskLevels: filter.riskLevels }),
      },
    };
    gql(`query Patients($filter: PatientFilter) {
  patients(filter: $filter) { id fullName age sex department risk { news2 level } vitals { heartRate spo2 } pathologies { code label } }
}`, variables)
      .then(({ data, bytes }) => setList({ patients: data.patients, bytes, error: null }))
      .catch((err) => setList((l) => ({ ...l, error: err.message })));
  }, [filter]);

  useEffect(() => {
    const t = setTimeout(loadPatients, 250);
    const id = setInterval(loadPatients, 5000);
    return () => { clearTimeout(t); clearInterval(id); };
  }, [loadPatients]);

  const acknowledge = (id) => gql(`mutation PriseEnCharge($id: ID!) { acknowledgeIntervention(id: $id) { ...Fiche } } ${INTERVENTION_FIELDS}`, { id })
    .then(({ data }) => upsert(data.acknowledgeIntervention)).catch(() => {});

  const toggleRisk = (level) => setFilter((f) => ({
    ...f, riskLevels: f.riskLevels.includes(level) ? f.riskLevels.filter((l) => l !== level) : [...f.riskLevels, level],
  }));

  return (
    <div className="dashboard">
      <section className="interventions" aria-label="Interventions d'urgence">
        <header className="section-head">
          <h2>Fiches d'intervention d'urgence</h2>
          <span className={`live-pill ${live === 'open' ? 'on' : ''}`}>Souscription GraphQL {live === 'open' ? 'active' : '…'}</span>
        </header>
        <div className="int-strip">
          {interventions.map((i) => (
            <InterventionCard key={i.id} i={i} fresh={fresh.has(i.id)} onAck={() => acknowledge(i.id)} />
          ))}
          {!interventions.length && <p className="dim pad">Aucune intervention. Elles apparaissent ici en direct à la fin de chaque workflow d'urgence.</p>}
        </div>
      </section>

      <section className="dept-stats" aria-label="Indicateurs par service">
        {stats.map((s) => (
          <div key={s.department} className="dept">
            <span>{DEPARTMENTS[s.department]}</span>
            <strong>{s.patients}<small> patients</small></strong>
            <em>NEWS2 moy. {s.averageNews2 ?? '—'} · à risque {s.highRisk} · ouvertes {s.openInterventions}</em>
          </div>
        ))}
      </section>

      <div className="dash-grid">
        <Panel title="Patients" className="patient-list" extra={<span className="dim mono">{list.patients.length} · {fmtBytes(list.bytes)}</span>}>
          <div className="filters">
            <input type="search" placeholder="Nom ou identifiant…" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value })} aria-label="Recherche" />
            <select value={filter.department} onChange={(e) => setFilter({ ...filter, department: e.target.value })} aria-label="Service hospitalier">
              <option value="">Tous les services</option>
              {Object.entries(DEPARTMENTS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
            <input placeholder="Pathologie (CIM-10 ou libellé)" value={filter.pathology} onChange={(e) => setFilter({ ...filter, pathology: e.target.value })} aria-label="Pathologie" />
            <div className="chips" role="group" aria-label="Niveau de risque">
              {['HIGH', 'MEDIUM', 'LOW_MEDIUM', 'LOW'].map((level) => (
                <button type="button" key={level} className={`chip risk-${RISK[level].tone} ${filter.riskLevels.includes(level) ? 'on' : ''}`} aria-pressed={filter.riskLevels.includes(level)} onClick={() => toggleRisk(level)}>
                  {RISK[level].label}
                </button>
              ))}
            </div>
          </div>
          {list.error && <p className="step-error">{list.error}</p>}
          <ul className="rows">
            {list.patients.map((p) => (
              <li key={p.id}>
                <button type="button" className={selected === p.id ? 'active' : ''} onClick={() => setSelected(p.id)}>
                  <RiskBadge level={p.risk.level} news2={p.risk.news2} />
                  <span className="row-main">
                    <strong>{p.fullName}</strong>
                    <small>{DEPARTMENTS[p.department]} · {p.pathologies.map((x) => x.code).join(', ')}</small>
                  </span>
                  <span className="row-vitals mono">
                    <span className="tone-ecg">{p.vitals ? Math.round(p.vitals.heartRate) || '---' : '—'}</span>
                    <span className="tone-spo2">{p.vitals ? `${Math.round(p.vitals.spo2)}%` : '—'}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Panel>

        {selected ? <PatientRecord key={selected} id={selected} /> : (
          <Empty title="Sélectionnez un patient">
            Une seule requête GraphQL consolide le dossier clinique, les constantes et alertes (gRPC), les rendez-vous et ordonnances (REST).
          </Empty>
        )}
      </div>
    </div>
  );
}

function InterventionCard({ i, fresh, onAck }) {
  const [coverageLabel, coverageTone] = COVERAGE[i.coverage.status];
  return (
    <article className={`int-card sev-${i.severity.toLowerCase()} ${fresh ? 'fresh' : ''} ${i.status === 'ACKNOWLEDGED' ? 'acked' : ''}`}>
      <header>
        <span className={`sev-chip sev-${i.severity.toLowerCase()}`}>{ALERT_TYPES[i.alertType] ?? i.alertType}</span>
        <time className="mono dim">{fmtTime(i.createdAt)}</time>
      </header>
      <h4>{i.patient.fullName}</h4>
      <p className="dim">{i.alertMessage}</p>
      <dl>
        <dt>NEWS2</dt><dd>{i.news2}</dd>
        <dt>{RESPONSE[i.response.kind]}</dt><dd>{i.response.reference}{i.response.etaMinutes != null ? ` · ${i.response.etaMinutes} min` : ''}</dd>
        <dt>CNAM</dt><dd className={`${coverageTone}-text`}>{coverageLabel}{i.coverage.rate != null ? ` · ${i.coverage.rate} %` : ''}</dd>
        <dt>Feuille</dt><dd>{i.careSheet ? `${i.careSheet.number}` : 'à régulariser'}</dd>
      </dl>
      <AiSummary summary={i.aiSummary} clamp />
      {i.status === 'OPEN'
        ? <button type="button" className="btn btn-small btn-primary" onClick={onAck}>Prendre en charge</button>
        : <p className="acked-by">Pris en charge par {i.acknowledgedBy} à {fmtTime(i.acknowledgedAt)}</p>}
    </article>
  );
}

function PatientRecord({ id }) {
  const [result, setResult] = useState(null);
  const [showQuery, setShowQuery] = useState(false);
  const [briefing, setBriefing] = useState({ state: 'idle' });

  const requestBriefing = () => {
    setBriefing({ state: 'loading' });
    gql(BRIEFING_QUERY, { id })
      .then(({ data }) => setBriefing({ state: 'done', summary: data.patient.aiBriefing }))
      .catch((err) => setBriefing({ state: 'error', message: err.message }));
  };

  useInterval(() => {
    gql(PATIENT_QUERY, { id }).then(setResult).catch((err) => setResult({ fatal: err.message }));
  }, 10_000);

  if (!result) return <Panel className="record"><p className="dim pad">Chargement du dossier…</p></Panel>;
  if (result.fatal) return <Panel className="record"><p className="step-error">{result.fatal}</p></Panel>;
  const p = result.data.patient;
  const v = p.vitals;
  const maxCost = Math.max(...p.careSummary.map((b) => b.totalCost), 1);

  return (
    <Panel
      className="record"
      title={<>{p.fullName} <span className="dim">· {p.age} ans · {p.sex === 'F' ? 'Femme' : 'Homme'} · {p.bloodGroup}</span></>}
      extra={(
        <div className="row-actions">
          <button type="button" className="btn btn-small" onClick={requestBriefing} disabled={briefing.state === 'loading'}>
            <Icon name="ai" size={16} /> {briefing.state === 'loading' ? 'Synthèse en cours…' : 'Synthèse IA du dossier'}
          </button>
          <button type="button" className="btn btn-small btn-ghost" onClick={() => setShowQuery((s) => !s)}>{showQuery ? 'Masquer' : 'Voir'} la requête · {fmtBytes(result.bytes)}</button>
        </div>
      )}
    >
      {briefing.state === 'done' && <AiSummary summary={briefing.summary} />}
      {briefing.state === 'error' && <p className="step-error">Synthèse indisponible : {briefing.message}</p>}
      {showQuery && (
        <div className="query-box">
          <p className="dim">1 requête → 3 sources : dossier clinique (local), télémétrie (gRPC GetSnapshot + ListAlerts), portail (REST). Seuls les champs demandés transitent.</p>
          <Code text={PATIENT_QUERY} kind="json" />
        </div>
      )}
      {result.errors.length > 0 && (
        <p className="step-error">Réponse partielle : {result.errors.map((e) => `${e.path?.join('.')} — ${e.message}`).join(' ; ')}</p>
      )}

      <div className="record-grid">
        <div className="record-block vitals-block">
          <h4>Constantes <small className="dim">{v ? fmtTime(v.measuredAt) : ''}</small></h4>
          {v ? (
            <div className="mini-numerics">
              <span className="tone-ecg"><b>{Math.round(v.heartRate) || '---'}</b> bpm</span>
              <span className="tone-spo2"><b>{Math.round(v.spo2)}</b> %</span>
              <span className="tone-resp"><b>{Math.round(v.respiratoryRate)}</b> /min</span>
              <span className="tone-bp"><b>{v.systolicBp}/{v.diastolicBp}</b></span>
              <span className="tone-temp"><b>{v.temperature.toFixed(1)}</b> °C</span>
              <span className="dim">{CONSCIOUSNESS[v.consciousness]}</span>
            </div>
          ) : <p className="dim">Télémétrie indisponible</p>}
          <RiskBadge level={p.risk.level} news2={p.risk.news2} />
        </div>

        <div className="record-block">
          <h4>Pathologies</h4>
          <ul className="plain">{p.pathologies.map((x) => <li key={x.code}><code>{x.code}</code> {x.label} <span className="dim">depuis {fmtDate(x.since)}</span></li>)}</ul>
          <h4>Traitement en cours</h4>
          <ul className="plain">{p.treatment.map((t) => <li key={t.name}><b>{t.name}</b> {t.dosage} <span className="dim">· {t.frequency}</span></li>)}</ul>
          <p className="dim">Médecin traitant : {p.attendingDoctor}</p>
        </div>

        <div className="record-block">
          <h4>Alertes récentes</h4>
          {p.alerts == null ? <p className="warn-text">Service de télémétrie indisponible</p>
            : p.alerts.length ? <ul className="plain">{p.alerts.map((a) => <li key={a.id} className={`sev-${a.severity.toLowerCase()}-text`}>{fmtTime(a.at)} — {a.message}</li>)}</ul>
              : <p className="dim">Aucune alerte</p>}
          <h4>Rendez-vous à venir</h4>
          {p.appointments == null ? <p className="warn-text">Portail REST indisponible</p>
            : p.appointments.length ? <ul className="plain">{p.appointments.map((a) => <li key={a.id}>{fmtDateTime(a.start)} — {a.doctorName} <span className="dim">· {a.reason}</span></li>)}</ul>
              : <p className="dim">Aucun</p>}
          <h4>Ordonnances actives</h4>
          {p.prescriptions == null ? <p className="warn-text">Portail REST indisponible</p>
            : <ul className="plain">{p.prescriptions.map((o) => <li key={o.id}><code>{o.id}</code> {o.items.map((it) => it.medication).join(', ')} <span className="dim">· jusqu'au {fmtDate(o.validUntil)}</span></li>)}</ul>}
        </div>

        <div className="record-block">
          <h4>Historique de soins <small className="dim">agrégé côté serveur</small></h4>
          <ul className="bars">
            {p.careSummary.map((b) => (
              <li key={b.key}>
                <span>{CARE_LABELS[b.key]}</span>
                <span className="bar"><i style={{ width: `${(b.totalCost / maxCost) * 100}%` }} /></span>
                <span className="mono">{b.count} · {fmtTND(b.totalCost)}</span>
              </li>
            ))}
          </ul>
          <h4>Derniers soins <small className="dim">{p.careHistory.items.length}/{p.careHistory.total}</small></h4>
          <ul className="plain">{p.careHistory.items.map((e) => <li key={e.id}><span className="mono dim">{e.date}</span> {e.label}</li>)}</ul>
        </div>
      </div>
    </Panel>
  );
}
