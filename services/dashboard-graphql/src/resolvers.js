import { GraphQLError } from 'graphql';
import { createPubSub } from 'graphql-yoga';
import { assistant, grpcCall, rest } from './clients.js';
import { CARE_HISTORY, PATIENTS, PATIENTS_BY_ID, ageOf, summarize } from './clinical.js';
import { interventionNumber, pool, toIntervention } from './db.js';

export const pubSub = createPubSub();

const internalOnly = (ctx, what) => {
  // Trafic interne uniquement : une requête relayée par la gateway porte toujours x-user-role.
  if (ctx.viaGateway) throw new GraphQLError(`${what} réservée à l'orchestrateur`, { extensions: { code: 'FORBIDDEN' } });
};

const publish = (row) => {
  const intervention = toIntervention(row);
  pubSub.publish('intervention', intervention);
  return intervention;
};

const DEPARTMENTS = ['CARDIOLOGIE', 'PNEUMOLOGIE', 'GERIATRIE', 'ENDOCRINOLOGIE', 'NEPHROLOGIE'];
const RISK_ORDER = { HIGH: 4, MEDIUM: 3, LOW_MEDIUM: 2, LOW: 1, UNKNOWN: 0 };
const strip = (value, prefix) => (value ?? '').replace(prefix, '');
const clamp = (n, min, max) => Math.min(Math.max(n, min), max);

// Contexte par requête : l'instantané gRPC est chargé une seule fois, même pour 50 patients (pas de N+1).
export function createContext({ request }) {
  const once = (load) => {
    let promise;
    return () => (promise ??= load());
  };
  const name = request.headers.get('x-user-name');
  return {
    viaGateway: request.headers.has('x-user-role'),
    userName: name ? decodeURIComponent(name) : null,
    snapshot: once(() => grpcCall('GetSnapshot', {})
      .then((r) => new Map(r.frames.map((f) => [f.vitals.patientId, f])))
      .catch((err) => {
        console.warn('[graphql] télémétrie indisponible, constantes non résolues :', err.details ?? err.message);
        return new Map();
      })),
    doctors: once(() => rest('/doctors').catch(() => [])),
  };
}

const toVitals = (v) => ({
  heartRate: v.heartRate,
  spo2: v.spo2,
  respiratoryRate: v.respiratoryRate,
  temperature: v.temperature,
  systolicBp: v.systolicBp,
  diastolicBp: v.diastolicBp,
  consciousness: strip(v.consciousness, 'CONSCIOUSNESS_'),
  measuredAt: new Date(v.timestamp).toISOString(),
});

const riskOf = (snapshot, id) => {
  const frame = snapshot.get(id);
  return frame
    ? { news2: frame.assessment.news2, level: strip(frame.assessment.risk, 'RISK_') }
    : { news2: null, level: 'UNKNOWN' };
};

const notFound = (what) => new GraphQLError(`${what} introuvable`, { extensions: { code: 'NOT_FOUND' } });

export const resolvers = {
  Query: {
    async patients(_, { filter }, ctx) {
      const f = filter ?? {};
      const snapshot = await ctx.snapshot();
      const term = f.search?.trim().toLowerCase();
      const pathology = f.pathology?.trim().toLowerCase();
      return PATIENTS
        .filter((p) => !f.department || p.department === f.department)
        .filter((p) => !pathology || p.pathologies.some((x) => x.code.toLowerCase().startsWith(pathology)
          || (pathology.length >= 3 && x.label.toLowerCase().includes(pathology))))
        .filter((p) => !term || `${p.firstName} ${p.lastName} ${p.id}`.toLowerCase().includes(term))
        .filter((p) => !f.riskLevels?.length || f.riskLevels.includes(riskOf(snapshot, p.id).level))
        .sort((a, b) => RISK_ORDER[riskOf(snapshot, b.id).level] - RISK_ORDER[riskOf(snapshot, a.id).level]
          || (riskOf(snapshot, b.id).news2 ?? -1) - (riskOf(snapshot, a.id).news2 ?? -1));
    },
    patient: (_, { id }) => PATIENTS_BY_ID.get(id) ?? null,
    async interventions(_, { status, limit }) {
      const { rows } = await pool.query(
        'SELECT * FROM interventions WHERE ($1::text IS NULL OR status = $1) ORDER BY created_at DESC LIMIT $2',
        [status ?? null, clamp(limit ?? 20, 1, 100)],
      );
      return rows.map(toIntervention);
    },
    async departmentStats(_, __, ctx) {
      const snapshot = await ctx.snapshot();
      const { rows } = await pool.query("SELECT patient_id FROM interventions WHERE status = 'OPEN'");
      const open = rows.map((r) => r.patient_id);
      return DEPARTMENTS.map((department) => {
        const members = PATIENTS.filter((p) => p.department === department);
        const scores = members.map((p) => riskOf(snapshot, p.id).news2).filter((s) => s != null);
        return {
          department,
          patients: members.length,
          highRisk: members.filter((p) => ['HIGH', 'MEDIUM'].includes(riskOf(snapshot, p.id).level)).length,
          averageNews2: scores.length ? Math.round((scores.reduce((a, b) => a + b, 0) / scores.length) * 10) / 10 : null,
          openInterventions: open.filter((id) => PATIENTS_BY_ID.get(id)?.department === department).length,
        };
      });
    },
  },

  Mutation: {
    async createIntervention(_, { input }, ctx) {
      internalOnly(ctx, 'Création');
      if (!PATIENTS_BY_ID.has(input.patientId)) throw notFound(`Patient ${input.patientId}`);
      const { workflowId, patientId, ...data } = input;
      // Idempotent : rejouer la même mutation (nouvelle tentative) renvoie la même fiche, sans doublon.
      const { rows } = await pool.query(
        `INSERT INTO interventions (workflow_id, patient_id, data) VALUES ($1, $2, $3)
         ON CONFLICT (workflow_id) DO UPDATE SET data = EXCLUDED.data
         RETURNING *`,
        [workflowId, patientId, data],
      );
      return publish(rows[0]);
    },
    async acknowledgeIntervention(_, { id }, ctx) {
      const { rows } = await pool.query(
        `UPDATE interventions SET status = 'ACKNOWLEDGED', acknowledged_by = $2, acknowledged_at = now()
         WHERE id = $1 AND status = 'OPEN' RETURNING *`,
        [interventionNumber(id), ctx.userName ?? 'Système'],
      );
      if (rows.length) return publish(rows[0]);
      const existing = await pool.query('SELECT * FROM interventions WHERE id = $1', [interventionNumber(id)]);
      if (!existing.rows.length) throw notFound(`Intervention ${id}`);
      return toIntervention(existing.rows[0]);
    },
    async attachAiSummary(_, { id, input }, ctx) {
      internalOnly(ctx, 'Synthèse IA');
      const { rows } = await pool.query('UPDATE interventions SET ai_summary = $2 WHERE id = $1 RETURNING *', [interventionNumber(id), input]);
      if (!rows.length) throw notFound(`Intervention ${id}`);
      return publish(rows[0]);
    },
  },

  Subscription: {
    interventionChanged: {
      subscribe: () => pubSub.subscribe('intervention'),
      resolve: (payload) => payload,
    },
  },

  Patient: {
    fullName: (p) => `${p.firstName} ${p.lastName}`,
    age: (p) => ageOf(p.birthDate),
    async attendingDoctor(p, _, ctx) {
      const d = (await ctx.doctors()).find((doc) => doc.id === p.attendingDoctorId);
      return d ? `Dr. ${d.firstName} ${d.lastName}` : p.attendingDoctorId;
    },
    async vitals(p, _, ctx) {
      const frame = (await ctx.snapshot()).get(p.id);
      return frame ? toVitals(frame.vitals) : null;
    },
    risk: async (p, _, ctx) => riskOf(await ctx.snapshot(), p.id),
    async alerts(p, { limit }) {
      const { alerts } = await grpcCall('ListAlerts', { patientId: p.id, limit: clamp(limit, 1, 50) });
      return alerts.map((a) => ({
        id: a.id,
        type: strip(a.type, 'ALERT_TYPE_'),
        severity: strip(a.severity, 'SEVERITY_'),
        message: a.message,
        news2: a.assessment?.news2 ?? null,
        at: new Date(a.timestamp).toISOString(),
      }));
    },
    async appointments(p, { upcoming }) {
      const list = await rest(`/appointments?patientId=${encodeURIComponent(p.id)}`);
      return upcoming ? list.filter((a) => a.status === 'SCHEDULED' && Date.parse(a.end) > Date.now()) : list;
    },
    async prescriptions(p, { activeOnly }) {
      const list = await rest(`/patients/${encodeURIComponent(p.id)}/prescriptions`);
      return activeOnly ? list.filter((x) => x.status === 'ACTIVE') : list;
    },
    careHistory(p, { limit, offset, type }) {
      const all = CARE_HISTORY.get(p.id).filter((e) => !type || e.type === type);
      const start = Math.max(offset, 0);
      return { total: all.length, items: all.slice(start, start + clamp(limit, 1, 100)) };
    },
    careSummary: (p, { groupBy }) => summarize(CARE_HISTORY.get(p.id), groupBy),
    async interventions(p) {
      const { rows } = await pool.query('SELECT * FROM interventions WHERE patient_id = $1 ORDER BY created_at DESC LIMIT 20', [p.id]);
      return rows.map(toIntervention);
    },
    // Données pseudonymisées : ni nom, ni CIN, ni adresse ne quittent la plateforme vers le LLM.
    async aiBriefing(p, _, ctx) {
      const frame = (await ctx.snapshot()).get(p.id);
      const { alerts } = await grpcCall('ListAlerts', { patientId: p.id, limit: 5 }).catch(() => ({ alerts: [] }));
      return assistant('/v1/patients/briefing', {
        patient: { age: ageOf(p.birthDate), sex: p.sex, department: p.department, pathologies: p.pathologies, treatment: p.treatment },
        vitals: frame ? toVitals(frame.vitals) : null,
        risk: riskOf(await ctx.snapshot(), p.id),
        alerts: alerts.map((a) => a.message),
      });
    },
  },

  Intervention: {
    patient: (i) => PATIENTS_BY_ID.get(i.patientId),
  },
};
