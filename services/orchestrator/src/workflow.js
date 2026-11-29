// Processus métier : prise en charge automatisée d'une alerte médicale à domicile.
// gRPC (alerte) -> SOAP (dossier + droits CNAM) -> REST (ambulance ou RDV urgent) -> SOAP (feuille de soins)
// -> GraphQL (fiche médecin) -> IA (synthèse clinique, ajoutée à la fiche).
// Règle métier : l'urgence n'attend jamais l'assurance ni l'IA. Chaque étape a un repli ; le médecin est toujours prévenu.
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { ASSISTANT_URL, graphqlCall, restCall, soapCall } from './clients.js';

const tracer = trace.getTracer('orchestrator');

const STEPS = [
  { key: 'alert', label: "Réception de l'alerte temps réel", protocol: 'gRPC' },
  { key: 'coverage', label: 'Dossier patient & droits CNAM', protocol: 'SOAP' },
  { key: 'response', label: "Ambulance ou rendez-vous d'urgence", protocol: 'REST' },
  { key: 'careSheet', label: 'Feuille de soins certifiée', protocol: 'SOAP' },
  { key: 'dashboard', label: "Fiche d'intervention du médecin", protocol: 'GraphQL' },
  { key: 'ai', label: 'Synthèse clinique IA', protocol: 'IA' },
];

const CREATE_INTERVENTION = `
mutation CreateIntervention($input: InterventionInput!) {
  createIntervention(input: $input) {
    id
    status
    patient { department age sex pathologies { code label } treatment { name dosage frequency } }
    coverage { status rate }
    response { kind reference etaMinutes details }
  }
}`;

const ATTACH_AI_SUMMARY = `
mutation AttachAiSummary($id: ID!, $input: AiSummaryInput!) {
  attachAiSummary(id: $id, input: $input) { id aiSummary { source model priority } }
}`;

const asArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const strip = (value, prefix) => (value ?? '').replace(prefix, '');
const describe = (err) => err.details ?? err.message ?? String(err);
const formatTime = (iso) => new Date(iso).toLocaleTimeString('fr-TN', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Tunis' });

// Un span OpenTelemetry englobe tout le workflow : Jaeger affiche ses appels SOAP, REST, GraphQL et IA comme une seule trace.
export function runEmergencyWorkflow(alert, emit) {
  return tracer.startActiveSpan(
    `workflow d'urgence ${strip(alert.type, 'ALERT_TYPE_')}`,
    { attributes: { 'patient.id': alert.patientId, 'alert.severity': alert.severity } },
    async (span) => {
      const traceId = span.spanContext().traceId;
      try {
        const run = await execute(alert, emit, /^0+$/.test(traceId) ? null : traceId);
        span.setAttribute('workflow.id', run.id);
        span.setAttribute('workflow.status', run.status);
        if (run.status === 'FAILED') span.setStatus({ code: SpanStatusCode.ERROR });
        return run;
      } finally {
        span.end();
      }
    },
  );
}

async function execute(alert, emit, traceId) {
  const critical = alert.severity === 'SEVERITY_CRITICAL';
  const patientId = alert.patientId;
  const startedAt = Date.now();
  let run = {
    id: `WF-${startedAt.toString(36).toUpperCase()}-${patientId.slice(4)}`,
    traceId,
    patientId,
    severity: strip(alert.severity, 'SEVERITY_'),
    alertType: strip(alert.type, 'ALERT_TYPE_'),
    alertMessage: alert.message,
    news2: alert.assessment?.news2 ?? 0,
    status: 'RUNNING',
    startedAt: new Date(startedAt).toISOString(),
    durationMs: null,
    steps: STEPS.map((s) => ({ ...s, status: 'PENDING', attempts: 0 })),
  };
  const update = (key, patch) => {
    run = { ...run, steps: run.steps.map((s) => (s.key === key ? { ...s, ...patch } : s)) };
    emit(run);
  };
  emit(run);

  // Étape résiliente : délai max (dans les clients), nouvelles tentatives avec backoff exponentiel, puis repli.
  async function step(key, fn, { retries = 2, fallback } = {}) {
    const t0 = Date.now();
    update(key, { status: 'RUNNING', startedAt: new Date(t0).toISOString() });
    for (let attempt = 1; ; attempt++) {
      try {
        const out = await fn();
        update(key, {
          status: out.skipped ? 'SKIPPED' : out.warning ? 'WARNING' : 'SUCCESS',
          durationMs: Date.now() - t0, attempts: attempt, summary: out.summary,
          request: out.request ?? null, response: out.response ?? null, error: null,
        });
        return out.data;
      } catch (err) {
        if (err.retryable !== false && attempt <= retries) {
          update(key, { attempts: attempt, error: `Tentative ${attempt} échouée : ${describe(err)}` });
          await sleep(250 * 2 ** (attempt - 1));
          continue;
        }
        // Seuls nos messages bruts (chaînes) sont conservés : axios/soap attachent des objets socket circulaires.
        const raw = (value) => (typeof value === 'string' ? value : null);
        const failure = { durationMs: Date.now() - t0, attempts: attempt, error: describe(err), request: raw(err.request), response: raw(err.response) };
        if (!fallback) {
          update(key, { ...failure, status: 'FAILED', summary: 'Échec définitif' });
          throw err;
        }
        const fb = fallback(err);
        update(key, { ...failure, status: 'DEGRADED', summary: fb.summary });
        return fb.data;
      }
    }
  }

  try {
    // 1. gRPC — l'alerte arrive par le flux serveur SubscribeAlerts
    await step('alert', async () => ({
      summary: `${run.alertMessage} — NEWS2 ${run.news2} — latence capteur → orchestrateur ${Date.now() - alert.vitals.timestamp} ms`,
      request: 'rpc SubscribeAlerts(AlertSubscription) returns (stream Alert)\n\n{ "minSeverity": "SEVERITY_WARNING" }',
      response: JSON.stringify(alert, null, 2),
    }));

    // 2. SOAP — dossier certifié et droits CNAM, en parallèle
    const codeActe = critical ? 'AMB' : 'TELECONS';
    const { dossier, coverage } = await step('coverage', async () => {
      const [d, v] = await Promise.all([
        soapCall('consulterDossier', { identifiantUnique: patientId }, run.id),
        soapCall('verifierDroitsCNAM', { identifiantUnique: patientId, codeActe }, run.id),
      ]);
      const droits = v.data;
      const g = droits.garantie;
      const covered = droits.couvert === true || droits.couvert === 'true';
      return {
        warning: !covered,
        summary: covered
          ? `${droits.assure} — ${codeActe} couvert à ${g.tauxRemboursement} % (${g.regime})`
          : `${droits.assure} — NON COUVERT : ${droits.motif}. Prise en charge maintenue (urgence)`,
        request: `<!-- consulterDossier -->\n${d.request}\n\n<!-- verifierDroitsCNAM -->\n${v.request}`,
        response: `<!-- consulterDossier -->\n${d.response}\n\n<!-- verifierDroitsCNAM -->\n${v.response}`,
        data: {
          dossier: d.data.dossier,
          coverage: {
            status: covered ? 'VERIFIED' : 'NOT_COVERED',
            regime: g.regime,
            rate: Number(g.tauxRemboursement),
            fullCoverage: g.priseEnChargeIntegrale === true || g.priseEnChargeIntegrale === 'true',
            message: droits.motif,
          },
        },
      };
    }, {
      fallback: () => ({
        summary: 'Service CNAM indisponible — prise en charge provisoire, régularisation ultérieure',
        data: { dossier: null, coverage: { status: 'UNAVAILABLE', message: 'Droits non vérifiés (service CNAM indisponible)' } },
      }),
    });

    // 3. REST — ambulance (critique) ou téléconsultation urgente (avertissement)
    const response = await step('response', async () => {
      if (critical) {
        const r = await restCall('POST', '/ambulances/dispatches', { patientId, priority: 'P1', reason: run.alertMessage }, run.id);
        const d = r.data;
        return {
          ...r,
          summary: `${d.ambulance.callSign} (${d.ambulance.base}) en route — ${d.distanceKm} km, arrivée estimée ${d.etaMinutes} min`,
          data: { kind: 'AMBULANCE', reference: d.id, etaMinutes: d.etaMinutes, details: `${d.ambulance.callSign} — ${d.ambulance.crew.join(', ')} → ${d.destination}` },
        };
      }
      const r = await restCall('POST', '/appointments', {
        patientId, doctorId: dossier?.medecinTraitant, urgent: true, mode: 'TELECONSULTATION',
        reason: `Alerte télésurveillance : ${run.alertMessage}`.slice(0, 300),
      }, run.id);
      const a = r.data;
      return {
        ...r,
        summary: `Téléconsultation urgente à ${formatTime(a.start)} avec ${a.doctorName} (${a.id})`,
        data: {
          kind: 'URGENT_TELECONSULTATION', reference: a.id,
          etaMinutes: Math.max(0, Math.round((Date.parse(a.start) - Date.now()) / 60_000)),
          details: `${a.doctorName} — ${a.teleconsultationUrl}`,
        },
      };
    }, {
      fallback: (err) => ({
        summary: `Réservation automatique impossible (${describe(err)}) — régulation manuelle requise`,
        data: { kind: 'MANUAL', reference: 'A-REGULER', details: 'Contacter le SAMU / le médecin traitant manuellement' },
      }),
    });

    // 4. SOAP — enregistrement formel des actes, feuille de soins signée
    const careSheet = await step('careSheet', async () => {
      if (coverage.status === 'UNAVAILABLE') {
        return { skipped: true, summary: 'Reportée : service CNAM indisponible', data: null };
      }
      const actes = critical ? [{ codeActe: 'URG', quantite: 1 }, { codeActe: 'AMB', quantite: 1 }] : [{ codeActe: 'TELECONS', quantite: 1 }];
      const r = await soapCall('emettreFeuilleDeSoins', {
        identifiantUnique: patientId, codeMedecin: dossier?.medecinTraitant ?? 'DOC-06', acte: actes,
      }, run.id);
      const f = r.data.feuille;
      return {
        ...r,
        summary: `${f.numeroFeuille} — ${f.montantTotal} TND, part CNAM ${f.partCNAM} TND, signée ${f.algorithme}`,
        data: { number: f.numeroFeuille, totalAmount: Number(f.montantTotal), cnamShare: Number(f.partCNAM), signature: f.signature },
      };
    }, { fallback: () => ({ summary: 'Feuille de soins à régulariser ultérieurement', data: null }) });

    // 5. GraphQL — fiche d'intervention enrichie, poussée en direct au médecin (souscription)
    const v = alert.vitals;
    const intervention = await step('dashboard', async () => {
      const r = await graphqlCall(CREATE_INTERVENTION, {
        input: {
          workflowId: run.id,
          patientId,
          severity: run.severity,
          alertType: run.alertType,
          alertMessage: run.alertMessage,
          news2: run.news2,
          vitalsAtAlert: {
            heartRate: v.heartRate, spo2: v.spo2, respiratoryRate: v.respiratoryRate,
            temperature: v.temperature, systolicBp: v.systolicBp, diastolicBp: v.diastolicBp,
          },
          coverage, response, careSheet,
        },
      }, run.id);
      const i = r.data.createIntervention;
      return { ...r, summary: `Fiche ${i.id} publiée en temps réel sur le tableau de bord`, data: i };
    }, { retries: 3 });

    // 6. IA — synthèse clinique (données pseudonymisées), attachée à la fiche déjà publiée
    await step('ai', async () => {
      const p = intervention.patient;
      const r = await restCall('POST', '/v1/interventions/summary', {
        severity: run.severity,
        alertType: run.alertType,
        alertMessage: run.alertMessage.slice(0, 300),
        news2: run.news2,
        vitals: {
          heartRate: v.heartRate, spo2: v.spo2, respiratoryRate: v.respiratoryRate, temperature: v.temperature,
          systolicBp: v.systolicBp, diastolicBp: v.diastolicBp, consciousness: strip(v.consciousness, 'CONSCIOUSNESS_'),
        },
        patient: {
          age: p.age, sex: p.sex, department: p.department, pathologies: p.pathologies, treatment: p.treatment,
          allergies: asArray(dossier?.allergie).map(String).slice(0, 10),
        },
        coverage: (coverage.message ?? coverage.status).slice(0, 200),
        response: (intervention.response.details ?? intervention.response.reference).slice(0, 200),
      }, run.id, { baseUrl: ASSISTANT_URL, timeoutMs: 15_000, name: 'Assistant IA' });
      const s = r.data;
      const attached = await graphqlCall(ATTACH_AI_SUMMARY, {
        id: intervention.id,
        input: { text: s.text, priority: s.priority, actions: s.actions, source: s.source, model: s.model, generatedAt: s.generatedAt },
      }, run.id);
      return {
        warning: s.source !== 'LLM',
        summary: s.source === 'LLM'
          ? `Synthèse ${s.model} en ${s.latencyMs} ms · priorité ${s.priority}, ajoutée à la fiche ${intervention.id}`
          : `Synthèse par règles cliniques (LLM indisponible) · priorité ${s.priority}`,
        request: r.request,
        response: `${r.response}\n\n# attachAiSummary (GraphQL)\n${attached.response}`,
      };
    }, { retries: 1, fallback: () => ({ summary: 'Assistant IA indisponible — fiche publiée sans synthèse' }) });
  } catch (err) {
    console.error(`[workflow] ${run.id} interrompu :`, describe(err));
  }

  const statuses = run.steps.map((s) => s.status);
  run = {
    ...run,
    status: statuses.includes('FAILED') ? 'FAILED' : statuses.includes('DEGRADED') ? 'DEGRADED' : 'COMPLETED',
    durationMs: Date.now() - startedAt,
  };
  emit(run);
  return run;
}
