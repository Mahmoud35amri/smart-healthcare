// Base "portal" (PostgreSQL) : propriété exclusive du portail REST.
import pg from 'pg';
import { AMBULANCES, HOSPITAL, loadSeed } from './data.js';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
pool.on('error', (err) => console.error('[db] connexion perdue :', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS patient_profiles (
  id text PRIMARY KEY,
  data jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS appointments (
  id serial PRIMARY KEY,
  patient_id text NOT NULL REFERENCES patient_profiles(id),
  doctor_id text NOT NULL,
  start_at timestamptz NOT NULL,
  end_at timestamptz NOT NULL,
  reason text NOT NULL,
  mode text NOT NULL,
  status text NOT NULL,
  urgent boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Un créneau standard ne peut être réservé qu'une fois, même sous requêtes concurrentes.
CREATE UNIQUE INDEX IF NOT EXISTS appointments_one_booking_per_slot
  ON appointments (doctor_id, start_at) WHERE status = 'SCHEDULED' AND NOT urgent;
CREATE INDEX IF NOT EXISTS appointments_by_patient ON appointments (patient_id, start_at);
CREATE TABLE IF NOT EXISTS prescriptions (
  id text PRIMARY KEY,
  patient_id text NOT NULL REFERENCES patient_profiles(id),
  doctor_id text NOT NULL,
  issued_at date NOT NULL,
  valid_until date NOT NULL,
  items jsonb NOT NULL
);
CREATE TABLE IF NOT EXISTS hospitals (
  id text PRIMARY KEY,
  name text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS ambulances (
  id text PRIMARY KEY,
  call_sign text NOT NULL,
  base text NOT NULL,
  crew jsonb NOT NULL,
  base_lat double precision NOT NULL,
  base_lng double precision NOT NULL
);
CREATE TABLE IF NOT EXISTS dispatches (
  id serial PRIMARY KEY,
  patient_id text NOT NULL REFERENCES patient_profiles(id),
  ambulance_id text NOT NULL REFERENCES ambulances(id),
  priority text NOT NULL,
  reason text NOT NULL,
  plan jsonb NOT NULL,
  distance_km double precision NOT NULL,
  eta_minutes integer NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dispatches_by_ambulance ON dispatches (ambulance_id, created_at DESC);
`;

async function waitForDatabase(attempts = 30) {
  for (let i = 1; ; i++) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      console.warn(`[db] PostgreSQL indisponible (${err.code ?? err.message}), nouvel essai ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

export async function tx(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// Schéma + données de démonstration, idempotent : un redémarrage ne duplique rien et ne perd rien.
export async function migrate() {
  await waitForDatabase();
  const seeded = await tx(async (c) => {
    // Plusieurs réplicas (Kubernetes) démarrent ensemble : le verrou les fait migrer l'un après l'autre.
    await c.query("SELECT pg_advisory_xact_lock(hashtext('portal-migrate'))");
    await c.query(SCHEMA);
    const { rows } = await c.query('SELECT count(*)::int AS n FROM patient_profiles');
    if (rows[0].n > 0) return false;

    const seed = loadSeed();
    for (const profile of seed.profiles.values()) {
      await c.query('INSERT INTO patient_profiles (id, data) VALUES ($1, $2)', [profile.id, profile]);
    }
    for (const a of seed.appointments) {
      await c.query(
        `INSERT INTO appointments (patient_id, doctor_id, start_at, end_at, reason, mode, status, urgent, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,false,$8,$8)`,
        [a.patientId, a.doctorId, a.start, a.end, a.reason, a.mode, a.status, a.createdAt],
      );
    }
    for (const p of seed.prescriptions) {
      await c.query('INSERT INTO prescriptions VALUES ($1,$2,$3,$4,$5,$6)', [p.id, p.patientId, p.doctorId, p.issuedAt, p.validUntil, JSON.stringify(p.items)]);
    }
    await c.query('INSERT INTO hospitals VALUES ($1,$2,$3,$4)', [HOSPITAL.id, HOSPITAL.name, HOSPITAL.location.lat, HOSPITAL.location.lng]);
    for (const a of AMBULANCES) {
      await c.query('INSERT INTO ambulances VALUES ($1,$2,$3,$4,$5,$6)', [a.id, a.callSign, a.base, JSON.stringify(a.crew), a.location.lat, a.location.lng]);
    }
    return true;
  });
  if (seeded) console.log('[db] base portal initialisée avec les données de démonstration');
}
