import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { alarm } from '../alarm.js';
import { useEventSource } from '../hooks.js';
import EcgCanvas from '../components/EcgCanvas.jsx';
import { ALERT_TYPES, CONSCIOUSNESS, DEPARTMENTS, Empty, Icon, Panel, RiskBadge, SCENARIOS, fmtTime, strip } from '../ui.jsx';

const ALARM_HOLD_MS = 20_000;
// Alarme affichée : la plus grave, puis la plus spécifique (arrêt cardiaque avant score NEWS2).
const SPECIFICITY = { ALERT_TYPE_CARDIAC_ARREST: 3, ALERT_TYPE_FALL: 2, ALERT_TYPE_RESPIRATORY_DISTRESS: 2, ALERT_TYPE_EARLY_WARNING_SCORE: 0 };
const rank = (a) => (a.severity === 'SEVERITY_CRITICAL' ? 10 : 0) + (SPECIFICITY[a.type] ?? 1);

export default function Monitoring({ patients }) {
  const [frames, setFrames] = useState({});
  const [alerts, setAlerts] = useState([]);
  const [paused, setPaused] = useState(false);
  const pausedRef = useRef(false);
  const sinks = useRef(new Map());

  useEffect(() => {
    api('GET', '/api/telemetry/alerts?limit=25').then((r) => setAlerts(r.alerts)).catch(() => {});
  }, []);

  const stream = useEventSource('/api/telemetry/stream?ecg=1', {
    frame: (f) => {
      if (pausedRef.current) return;
      const { ecgUv, ...vitals } = f.vitals;
      sinks.current.get(vitals.patientId)?.(ecgUv);
      setFrames((prev) => ({ ...prev, [vitals.patientId]: { vitals, assessment: f.assessment, at: Date.now() } }));
    },
    alert: (a) => {
      setAlerts((prev) => [a, ...prev].slice(0, 40));
      alarm(strip(a.severity, 'SEVERITY_'));
    },
  });

  const togglePause = () => {
    pausedRef.current = !pausedRef.current;
    setPaused(pausedRef.current);
  };

  // Une fonction stable par patient : sinon chaque rendu relancerait le canvas ECG.
  const subscribers = useRef(new Map());
  const subscribeFor = useCallback((id) => {
    if (!subscribers.current.has(id)) {
      subscribers.current.set(id, (fn) => {
        sinks.current.set(id, fn);
        return () => sinks.current.delete(id);
      });
    }
    return subscribers.current.get(id);
  }, []);

  const now = Date.now();
  const activeAlarm = (id) => alerts
    .filter((a) => a.patientId === id && now - a.timestamp < ALARM_HOLD_MS)
    .sort((a, b) => rank(b) - rank(a))[0];
  const ids = (patients.size ? [...patients.keys()] : Object.keys(frames).sort())
    .map((id) => ({ id, alarm: activeAlarm(id) }))
    .sort((a, b) => (b.alarm ? rank(b.alarm) : -1) - (a.alarm ? rank(a.alarm) : -1));
  const critical = alerts.filter((a) => a.severity === 'SEVERITY_CRITICAL' && now - a.timestamp < 600_000).length;
  const scores = Object.values(frames).map((f) => f.assessment.news2);

  return (
    <div className="monitoring">
      <div className="kpis">
        <div className="kpi"><span>Patients télésuivis</span><strong>{Object.keys(frames).length}</strong></div>
        <div className={`kpi ${critical ? 'kpi-crit' : ''}`}><span>Alertes critiques · 10 min</span><strong>{critical}</strong></div>
        <div className="kpi"><span>NEWS2 moyen</span><strong>{scores.length ? (scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(1) : '—'}</strong></div>
        <div className={`kpi ${stream === 'open' && !paused ? 'kpi-ok' : 'kpi-warn'}`}>
          <span>Flux gRPC → SSE</span>
          <strong>{paused ? 'En pause' : stream === 'open' ? 'En direct' : 'Reconnexion…'}</strong>
        </div>
        <button type="button" className="btn" onClick={togglePause} aria-pressed={paused} style={{ alignSelf: 'center', justifySelf: 'start' }}>
          <Icon name={paused ? 'play' : 'pause'} /> {paused ? 'Reprendre le flux' : 'Mettre en pause'}
        </button>
      </div>

      <div className="monitoring-grid">
        <div className="monitors">
          {ids.map(({ id, alarm: a }, i) => (
            <MonitorTile
              key={id}
              id={id}
              patient={patients.get(id)}
              frame={frames[id]}
              alarmSeverity={a ? strip(a.severity, 'SEVERITY_').toLowerCase() : null}
              alarmMessage={a?.message ?? null}
              lead={i === 0 && a?.severity === 'SEVERITY_CRITICAL'}
              subscribe={subscribeFor(id)}
            />
          ))}
          {!ids.length && <Empty title="En attente des capteurs IoT…">Le flux de télémétrie démarre dès qu'un capteur se connecte au service gRPC.</Empty>}
        </div>

        <Panel title="Journal des alertes" className="alert-log" extra={<span className="dim mono">{alerts.length}</span>}>
          <ol>
            {alerts.map((a) => (
              <li key={a.id} className={`sev-${strip(a.severity, 'SEVERITY_').toLowerCase()}`}>
                <time>{fmtTime(a.timestamp)}</time>
                <strong>{ALERT_TYPES[strip(a.type, 'ALERT_TYPE_')] ?? a.type}</strong>
                <span className="who-line">{patients.get(a.patientId)?.fullName ?? a.patientId}</span>
                <p>{a.message}</p>
              </li>
            ))}
          </ol>
          {!alerts.length && <p className="dim pad">Aucune alerte. Les seuils critiques et le score NEWS2 sont évalués à chaque mesure.</p>}
        </Panel>
      </div>
    </div>
  );
}

// Mémoïsé : la mise à jour d'un patient (6 par seconde au total) ne redessine pas les cinq autres moniteurs.
const MonitorTile = memo(function MonitorTile({ id, patient, frame, alarmSeverity, alarmMessage, lead, subscribe }) {
  const v = frame?.vitals;
  const a = frame?.assessment;
  const stale = !frame || Date.now() - frame.at > 5000;
  const level = strip(a?.risk, 'RISK_') || 'UNKNOWN';
  const arrest = v && v.heartRate === 0;

  return (
    <article className={`monitor ${alarmSeverity ? `alarm-${alarmSeverity}` : ''} ${lead ? 'lead' : ''} ${stale ? 'stale' : ''}`} aria-label={`Moniteur de ${patient?.fullName ?? id}`}>
      <header className="monitor-head">
        <div>
          <span className="bed">{id}</span>
          <strong>{patient?.fullName ?? id}</strong>
          <span className="dim">{patient ? `${patient.age} ans · ${DEPARTMENTS[patient.department]}` : ''}</span>
        </div>
        <RiskBadge level={level} news2={a?.news2} />
      </header>

      <div className="monitor-wave">
        <span className="lead-label">ECG · II · 25 mm/s</span>
        <EcgCanvas subscribe={subscribe} color="#0369a1" />
        {alarmMessage && <div className="alarm-banner">{alarmMessage}</div>}
        {stale && <div className="signal-lost">Signal en attente</div>}
      </div>

      <div className="numerics">
        <Numeric label="FC" unit="bpm" tone="hr" big value={!v ? '—' : arrest ? '---' : Math.round(v.heartRate)} flag={arrest || v?.heartRate > 130} />
        <Numeric label="SpO₂" unit="%" tone="spo2" value={v ? Math.round(v.spo2) : '—'} flag={v?.spo2 < 90} />
        <Numeric label="FR" unit="/min" tone="resp" value={v ? Math.round(v.respiratoryRate) : '—'} flag={v && (v.respiratoryRate >= 25 || v.respiratoryRate <= 8)} />
        <Numeric label="PA" unit="mmHg" tone="bp" value={v ? `${v.systolicBp}/${v.diastolicBp}` : '—'} flag={v?.systolicBp < 90} />
        <Numeric label="T°" unit="°C" tone="temp" value={v ? v.temperature.toFixed(1) : '—'} flag={v?.temperature >= 38.5} />
      </div>

      <footer className="monitor-foot">
        <span className="dim">Conscience : <b className={v && v.consciousness !== 'CONSCIOUSNESS_ALERT' ? 'warn-text' : ''}>{v ? CONSCIOUSNESS[strip(v.consciousness, 'CONSCIOUSNESS_')] : '—'}</b></span>
        <ScenarioControl patientId={id} />
      </footer>
    </article>
  );
});

function Numeric({ label, unit, value, tone, big, flag }) {
  return (
    <div className={`numeric tone-${tone} ${big ? 'big' : ''} ${flag ? 'flag' : ''}`}>
      <span className="n-label">{label}<small>{unit}</small></span>
      <span className="n-value">{value}</span>
    </div>
  );
}

function ScenarioControl({ patientId }) {
  const [scenario, setScenario] = useState(SCENARIOS[0][0]);
  const [feedback, setFeedback] = useState(null);
  const inject = async () => {
    try {
      await api('POST', '/api/telemetry/scenarios', { patientId, scenario });
      setFeedback({ ok: true, text: 'Envoyé au capteur' });
    } catch (err) {
      setFeedback({ ok: false, text: err.message });
    }
    setTimeout(() => setFeedback(null), 3000);
  };
  return (
    <div className="scenario">
      {feedback && <span className={`feedback ${feedback.ok ? 'ok-text' : 'crit-text'}`} role="status">{feedback.text}</span>}
      <select value={scenario} onChange={(e) => setScenario(e.target.value)} aria-label={`Scénario clinique pour ${patientId}`}>
        {SCENARIOS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <button type="button" className="btn btn-small btn-primary" onClick={inject}>Injecter</button>
    </div>
  );
}
