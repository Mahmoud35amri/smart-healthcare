import { useState } from 'react';
import { navigate } from '../hooks.js';
import { ALERT_TYPES, Code, Empty, Icon, Panel, ProtocolTag, fmtTime } from '../ui.jsx';

const STATUS = {
  PENDING: { label: 'En attente', tone: 'dim' },
  RUNNING: { label: 'En cours', tone: 'run' },
  SUCCESS: { label: 'Succès', tone: 'ok' },
  WARNING: { label: 'Alerte métier', tone: 'warn' },
  DEGRADED: { label: 'Mode dégradé', tone: 'degraded' },
  SKIPPED: { label: 'Reporté', tone: 'dim' },
  FAILED: { label: 'Échec', tone: 'crit' },
  COMPLETED: { label: 'Terminé', tone: 'ok' },
};

export default function Workflows({ runs, patients, params, health }) {
  const [selectedId, setSelectedId] = useState(params.get('run'));
  const [stepKey, setStepKey] = useState(null);
  const [tab, setTab] = useState('request');

  const run = runs.find((r) => r.id === selectedId) ?? runs[0];
  const step = run?.steps.find((s) => s.key === stepKey)
    ?? run?.steps.findLast((s) => s.status !== 'PENDING')
    ?? run?.steps[0];

  const done = runs.filter((r) => r.durationMs != null);
  const avg = done.length ? Math.round(done.reduce((a, r) => a + r.durationMs, 0) / done.length) : null;

  if (!runs.length) {
    return (
      <Empty title="Aucun workflow d'urgence pour l'instant">
        <p>Le workflow démarre automatiquement dès qu'une alerte gRPC de sévérité WARNING ou CRITICAL est émise.</p>
        <button type="button" className="btn btn-primary" onClick={() => navigate('/surveillance')}>Injecter un scénario depuis la surveillance</button>
      </Empty>
    );
  }

  const select = (id) => { setSelectedId(id); setStepKey(null); };

  return (
    <div className="workflows">
      <div className="kpis">
        <div className="kpi"><span>Workflows exécutés</span><strong>{runs.length}</strong></div>
        <div className="kpi kpi-ok"><span>Terminés</span><strong>{runs.filter((r) => r.status === 'COMPLETED').length}</strong></div>
        <div className="kpi kpi-warn"><span>Mode dégradé</span><strong>{runs.filter((r) => r.status === 'DEGRADED').length}</strong></div>
        <div className="kpi"><span>Durée moyenne</span><strong>{avg != null ? `${avg} ms` : '—'}</strong></div>
      </div>
      <p className="hint" style={{ marginBottom: 16 }}>
        Démo résilience : <code>docker compose stop insurance-soap</code> puis injectez un scénario. L'urgence continue sans l'assurance :
        l'étape SOAP passe en mode dégradé après 3 tentatives, l'ambulance part quand même.
      </p>

      <div className="wf-layout">
        <Panel title="Historique" className="wf-list">
          <ol>
            {runs.map((r) => (
              <li key={r.id}>
                <button type="button" className={r.id === run.id ? 'active' : ''} onClick={() => select(r.id)}>
                  <span className={`dot tone-${STATUS[r.status].tone}`} />
                  <span className="wf-li-main">
                    <strong>{patients.get(r.patientId)?.fullName ?? r.patientId}</strong>
                    <small>{ALERT_TYPES[r.alertType] ?? r.alertType} · {fmtTime(r.startedAt)}</small>
                  </span>
                  <span className={`sev-chip sev-${r.severity.toLowerCase()}`}>{r.severity}</span>
                </button>
              </li>
            ))}
          </ol>
        </Panel>

        <div className="wf-detail">
          <header className="wf-head">
            <div>
              <p className="eyebrow mono">{run.id}</p>
              <h2>{patients.get(run.patientId)?.fullName ?? run.patientId} <span className={`sev-chip sev-${run.severity.toLowerCase()}`}>{run.severity}</span></h2>
              <p className="dim">{run.alertMessage} · NEWS2 {run.news2}</p>
            </div>
            <div className={`wf-status tone-${STATUS[run.status].tone}`}>
              <strong>{STATUS[run.status].label}</strong>
              <span className="mono">{run.durationMs != null ? `${run.durationMs} ms de bout en bout` : 'en cours…'}</span>
              {run.traceId && health?.links?.jaeger && (
                <a className="btn btn-small" href={`${health.links.jaeger}/trace/${run.traceId}`} target="_blank" rel="noreferrer">
                  <Icon name="external" size={16} /> Voir la trace dans Jaeger
                </a>
              )}
            </div>
          </header>

          <ol className="pipeline" aria-label="Étapes du workflow">
            {run.steps.map((s, i) => (
              <li key={s.key} className={`stage tone-${STATUS[s.status].tone} ${s.key === step?.key ? 'selected' : ''} ${run.steps[i + 1]?.status === 'RUNNING' ? 'feeding' : ''}`}>
                <button type="button" onClick={() => setStepKey(s.key)}>
                  <span className="stage-no">{String(i + 1).padStart(2, '0')}</span>
                  <ProtocolTag protocol={s.protocol} />
                  <strong>{s.label}</strong>
                  <span className="stage-status">{STATUS[s.status].label}</span>
                  <span className="stage-meta mono">
                    {s.durationMs != null ? `${s.durationMs} ms` : '—'}
                    {s.attempts > 1 ? ` · ${s.attempts} essais` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ol>

          {step && (
            <Panel
              className="inspector"
              title={<><ProtocolTag protocol={step.protocol} /> {step.label}</>}
              extra={(
                <div className="tabs" role="tablist">
                  {[['request', 'Requête'], ['response', 'Réponse']].map(([key, label]) => (
                    <button type="button" key={key} role="tab" aria-selected={tab === key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>
                  ))}
                </div>
              )}
            >
              {step.summary && <p className="step-summary">{step.summary}</p>}
              {step.error && <p className="step-error">{step.error}</p>}
              <Code text={tab === 'request' ? step.request : step.response} />
            </Panel>
          )}
        </div>
      </div>
    </div>
  );
}
