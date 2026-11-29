// Service 2 — Portail patient & prise de rendez-vous (REST, contrat OpenAPI 3, PostgreSQL).
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import YAML from 'yaml';
import { DOCTORS, SLOT_MINUTES, doctorName, slotGrid, tunisToday } from './data.js';
import { migrate, pool, tx } from './db.js';
import { etaMinutes, haversineKm, isAvailable, planMission, positionAt } from './mission.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const PORT = Number(process.env.PORT ?? 8002);
const TIME_SCALE = Number(process.env.AMBULANCE_TIME_SCALE ?? 6); // simulation accélérée pour la démonstration
const spec = YAML.parse(fs.readFileSync(path.join(ROOT, 'contracts/portal-openapi.yaml'), 'utf8'));

class HttpError extends Error {
  constructor(status, detail) {
    super(detail);
    this.status = status;
  }
}

// La gateway authentifie et transmet l'identité ; le service applique les règles d'accès à SES données.
const isPatient = (req) => req.get('x-user-role') === 'patient';
function assertOwner(req, patientId) {
  if (isPatient(req) && req.get('x-patient-id') !== patientId) throw new HttpError(403, 'Accès limité à votre propre dossier');
}
function assertStaff(req) {
  if (isPatient(req)) throw new HttpError(403, 'Réservé au personnel soignant');
}
function doctorOr404(id) {
  const doctor = DOCTORS.find((d) => d.id === id);
  if (!doctor) throw new HttpError(404, `Médecin ${id} introuvable`);
  return doctor;
}

const toProfile = (row) => ({ ...row.data, updatedAt: row.updated_at.toISOString() });
async function profileOr404(id, db = pool) {
  const { rows } = await db.query('SELECT data, updated_at FROM patient_profiles WHERE id = $1', [id]);
  if (!rows.length) throw new HttpError(404, `Patient ${id} introuvable`);
  return toProfile(rows[0]);
}

const toAppointment = (r) => ({
  id: `RDV-${r.id}`,
  patientId: r.patient_id,
  doctorId: r.doctor_id,
  doctorName: doctorName(r.doctor_id),
  start: r.start_at.toISOString(),
  end: r.end_at.toISOString(),
  reason: r.reason,
  mode: r.mode,
  status: r.status,
  urgent: r.urgent,
  teleconsultationUrl: r.mode === 'TELECONSULTATION' ? `https://teleconsult.example.tn/room/RDV-${r.id}` : null,
  createdAt: r.created_at.toISOString(),
  updatedAt: r.updated_at.toISOString(),
});

async function appointmentOr404(req) {
  const { rows } = await pool.query('SELECT * FROM appointments WHERE id = $1', [Number(req.params.appointmentId.slice(4))]);
  if (!rows.length) throw new HttpError(404, `Rendez-vous ${req.params.appointmentId} introuvable`);
  assertOwner(req, rows[0].patient_id);
  return rows[0];
}

function assertOnGrid(startIso) {
  const start = new Date(startIso);
  const tunisDay = new Date(start.getTime() + 3_600_000).toISOString().slice(0, 10);
  if (!slotGrid(tunisDay, 1).some((s) => s.getTime() === start.getTime())) {
    throw new HttpError(400, 'Le début doit correspondre à un créneau de la grille (jours ouvrés, 30 min)');
  }
  if (start.getTime() <= Date.now()) throw new HttpError(400, 'Le créneau est déjà passé');
  return start;
}

// Violation de l'index unique "un créneau = une réservation" -> 409, y compris en cas de requêtes simultanées.
const slotTaken = (err) => {
  if (err.code === '23505') throw new HttpError(409, 'Ce créneau vient d\'être réservé');
  throw err;
};
const endOf = (start) => new Date(start.getTime() + SLOT_MINUTES * 60_000);

// ---- Flotte d'ambulances : position calculée depuis le plan de mission ----
async function fleet(db = pool, now = Date.now()) {
  const { rows } = await db.query(`
    SELECT a.*, d.id AS dispatch_id, d.patient_id, d.plan, d.created_at AS dispatched_at
    FROM ambulances a
    LEFT JOIN LATERAL (SELECT * FROM dispatches WHERE ambulance_id = a.id ORDER BY created_at DESC LIMIT 1) d ON true
    ORDER BY a.id`);
  return rows.map((r) => {
    const baseLocation = { lat: r.base_lat, lng: r.base_lng };
    const pos = r.plan ? positionAt(r.plan, r.dispatched_at.getTime(), now, TIME_SCALE) : null;
    const active = pos && pos.phase !== 'DONE';
    return {
      id: r.id,
      callSign: r.call_sign,
      base: r.base,
      crew: r.crew,
      baseLocation,
      status: active ? pos.phase : 'AVAILABLE',
      available: !active || isAvailable(pos.phase),
      location: active ? pos.location : baseLocation,
      mission: active ? {
        dispatchId: `DSP-${r.dispatch_id}`,
        patientId: r.patient_id,
        phase: pos.phase,
        progress: pos.progress,
        destination: pos.destination,
        phaseRemainingSeconds: pos.phaseRemainingSeconds,
      } : null,
    };
  });
}

const toDispatch = (r, ambulance, hospitalName) => ({
  id: `DSP-${r.id}`,
  patientId: r.patient_id,
  priority: r.priority,
  reason: r.reason,
  ambulance,
  distanceKm: r.distance_km,
  etaMinutes: r.eta_minutes,
  destination: hospitalName,
  status: positionAt(r.plan, r.created_at.getTime(), Date.now(), TIME_SCALE).phase,
  createdAt: r.created_at.toISOString(),
});

const app = express();
app.use(express.json({ limit: '100kb' }));
app.get('/health', async (_req, res) => {
  await pool.query('SELECT 1');
  res.json({ status: 'UP', database: 'UP' });
});
app.use(OpenApiValidator.middleware({
  apiSpec: { ...spec, servers: [{ url: '/' }] }, // le préfixe /api/rest appartient à la gateway
  validateRequests: true,
  validateResponses: false,
  validateSecurity: false,
}));

// ---- Patients ----
app.get('/patients', async (req, res) => {
  assertStaff(req);
  const { rows } = await pool.query('SELECT data, updated_at FROM patient_profiles ORDER BY id');
  res.json(rows.map(toProfile));
});

app.get('/patients/:patientId', async (req, res) => {
  assertOwner(req, req.params.patientId);
  res.json(await profileOr404(req.params.patientId));
});

app.patch('/patients/:patientId', async (req, res) => {
  assertOwner(req, req.params.patientId);
  const { rows } = await pool.query(
    'UPDATE patient_profiles SET data = data || $2::jsonb, updated_at = now() WHERE id = $1 RETURNING data, updated_at',
    [req.params.patientId, JSON.stringify(req.body)],
  );
  if (!rows.length) throw new HttpError(404, `Patient ${req.params.patientId} introuvable`);
  res.json(toProfile(rows[0]));
});

app.get('/patients/:patientId/prescriptions', async (req, res) => {
  assertOwner(req, req.params.patientId);
  await profileOr404(req.params.patientId);
  const { rows } = await pool.query('SELECT * FROM prescriptions WHERE patient_id = $1 ORDER BY issued_at DESC', [req.params.patientId]);
  const today = tunisToday();
  res.json(rows.map((p) => {
    const validUntil = p.valid_until.toISOString().slice(0, 10);
    return {
      id: p.id, patientId: p.patient_id, doctorId: p.doctor_id, doctorName: doctorName(p.doctor_id),
      issuedAt: p.issued_at.toISOString().slice(0, 10), validUntil, status: validUntil >= today ? 'ACTIVE' : 'EXPIRED', items: p.items,
    };
  }));
});

// ---- Médecins & créneaux ----
app.get('/doctors', (req, res) => {
  const specialty = req.query.specialty?.toLowerCase();
  res.json(specialty ? DOCTORS.filter((d) => d.specialty.toLowerCase().includes(specialty)) : DOCTORS);
});

app.get('/slots', async (req, res) => {
  const doctor = doctorOr404(req.query.doctorId);
  const grid = slotGrid(req.query.from ?? tunisToday(), Number(req.query.days ?? 5));
  if (!grid.length) return res.json([]);
  const { rows } = await pool.query(
    "SELECT start_at FROM appointments WHERE doctor_id = $1 AND status = 'SCHEDULED' AND start_at BETWEEN $2 AND $3",
    [doctor.id, grid[0], grid[grid.length - 1]],
  );
  const booked = new Set(rows.map((r) => r.start_at.getTime()));
  const now = Date.now();
  return res.json(grid
    .filter((s) => s.getTime() > now && !booked.has(s.getTime()))
    .map((s) => ({ doctorId: doctor.id, start: s.toISOString(), end: endOf(s).toISOString() })));
});

// ---- Rendez-vous ----
app.get('/appointments', async (req, res) => {
  const patientId = isPatient(req) ? req.get('x-patient-id') : req.query.patientId;
  const { rows } = await pool.query(
    `SELECT * FROM appointments
     WHERE ($1::text IS NULL OR patient_id = $1) AND ($2::text IS NULL OR doctor_id = $2) AND ($3::text IS NULL OR status = $3)
     ORDER BY start_at`,
    [patientId ?? null, req.query.doctorId ?? null, req.query.status ?? null],
  );
  res.json(rows.map(toAppointment));
});

app.post('/appointments', async (req, res) => {
  const { patientId, reason, urgent = false } = req.body;
  assertOwner(req, patientId);
  await profileOr404(patientId);
  let doctorId = req.body.doctorId;
  let start;
  if (urgent) {
    // Urgence : hors grille, au quart d'heure suivant (+15 min), médecin indiqué ou d'astreinte.
    doctorId = doctorId ?? DOCTORS.find((d) => d.onCall).id;
    doctorOr404(doctorId);
    const quarter = 15 * 60_000;
    start = new Date(Math.ceil((Date.now() + quarter) / quarter) * quarter);
  } else {
    if (!doctorId || !req.body.start) throw new HttpError(400, 'doctorId et start sont obligatoires pour un rendez-vous standard');
    doctorOr404(doctorId);
    start = assertOnGrid(req.body.start);
  }
  const mode = req.body.mode ?? (urgent ? 'TELECONSULTATION' : 'IN_PERSON');
  const { rows } = await pool.query(
    `INSERT INTO appointments (patient_id, doctor_id, start_at, end_at, reason, mode, status, urgent)
     VALUES ($1,$2,$3,$4,$5,$6,'SCHEDULED',$7) RETURNING *`,
    [patientId, doctorId, start, endOf(start), reason, mode, urgent],
  ).catch(slotTaken);
  const appt = toAppointment(rows[0]);
  res.status(201).location(`/api/rest/appointments/${appt.id}`).json(appt);
});

app.get('/appointments/:appointmentId', async (req, res) => {
  res.json(toAppointment(await appointmentOr404(req)));
});

app.patch('/appointments/:appointmentId', async (req, res) => {
  const appt = await appointmentOr404(req);
  if (appt.status !== 'SCHEDULED') throw new HttpError(409, `Rendez-vous ${appt.status === 'CANCELLED' ? 'annulé' : 'terminé'} : modification impossible`);
  const start = req.body.start ? assertOnGrid(req.body.start) : appt.start_at;
  const { rows } = await pool.query(
    `UPDATE appointments SET start_at = $2, end_at = $3, reason = $4, mode = $5, updated_at = now() WHERE id = $1 RETURNING *`,
    [appt.id, start, endOf(start), req.body.reason ?? appt.reason, req.body.mode ?? appt.mode],
  ).catch(slotTaken);
  res.json(toAppointment(rows[0]));
});

app.delete('/appointments/:appointmentId', async (req, res) => {
  const appt = await appointmentOr404(req);
  await pool.query("UPDATE appointments SET status = 'CANCELLED', updated_at = now() WHERE id = $1", [appt.id]);
  res.status(204).end();
});

// ---- Régulation : hôpitaux, ambulances, envois ----
app.get('/hospitals', async (_req, res) => {
  const { rows } = await pool.query('SELECT * FROM hospitals ORDER BY id');
  res.json(rows.map((h) => ({ id: h.id, name: h.name, location: { lat: h.lat, lng: h.lng } })));
});

app.get('/ambulances', async (req, res) => {
  assertStaff(req);
  res.json(await fleet());
});

app.get('/ambulances/dispatches', async (req, res) => {
  assertStaff(req);
  const [{ rows }, ambulances, hospital] = await Promise.all([
    pool.query('SELECT * FROM dispatches ORDER BY created_at DESC LIMIT 50'),
    fleet(),
    pool.query('SELECT name FROM hospitals LIMIT 1'),
  ]);
  const byId = new Map(ambulances.map((a) => [a.id, a]));
  res.json(rows.map((r) => toDispatch(r, byId.get(r.ambulance_id), hospital.rows[0]?.name)));
});

app.post('/ambulances/dispatches', async (req, res) => {
  assertStaff(req);
  const { patientId, priority, reason } = req.body;
  const dispatch = await tx(async (db) => {
    await db.query('SELECT id FROM ambulances FOR UPDATE'); // deux envois simultanés ne prennent pas la même ambulance
    const patient = await profileOr404(patientId, db);
    const hospital = (await db.query('SELECT * FROM hospitals LIMIT 1')).rows[0];
    const candidates = (await fleet(db))
      .filter((a) => a.available)
      .map((a) => ({ ambulance: a, km: haversineKm(a.location, patient.location) }))
      .sort((x, y) => x.km - y.km);
    if (!candidates.length) throw new HttpError(503, 'Aucune ambulance disponible : escalade vers le SAMU régional');
    const { ambulance, km } = candidates[0];
    const plan = planMission({
      origin: ambulance.location, patient: patient.location, hospital: { lat: hospital.lat, lng: hospital.lng }, base: ambulance.baseLocation,
    });
    const { rows } = await db.query(
      `INSERT INTO dispatches (patient_id, ambulance_id, priority, reason, plan, distance_km, eta_minutes)
       VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
      [patientId, ambulance.id, priority, reason, JSON.stringify(plan), Math.round(km * 10) / 10, etaMinutes(plan)],
    );
    return toDispatch(rows[0], { ...ambulance, status: 'EN_ROUTE', available: false }, hospital.name);
  });
  res.status(201).json(dispatch);
});

// ---- Erreurs : RFC 7807 Problem Details ----
const TITLES = {
  400: 'Bad Request', 403: 'Forbidden', 404: 'Not Found', 405: 'Method Not Allowed', 409: 'Conflict',
  415: 'Unsupported Media Type', 500: 'Internal Server Error', 503: 'Service Unavailable',
};
app.use((err, req, res, _next) => {
  const status = err.status ?? 500;
  if (status >= 500 && !(err instanceof HttpError)) console.error(`[rest] ${req.method} ${req.originalUrl}`, err);
  res.status(status).type('application/problem+json').json({
    type: 'about:blank',
    title: TITLES[status] ?? 'Error',
    status,
    detail: status >= 500 && !(err instanceof HttpError) ? 'Erreur interne du portail' : err.message,
    ...(err.errors ? { errors: err.errors.map((e) => ({ path: e.path, message: e.message })) } : {}),
  });
});

await migrate();
app.listen(PORT, () => console.log(`Portail REST à l'écoute sur :${PORT} (simulation ambulances ×${TIME_SCALE})`));
