// Base "telemetry" (PostgreSQL) : historique des alertes. Les mesures brutes restent en mémoire (flux temps réel).
// shortcut: pas de stockage des séries de constantes ; une base temporelle (TimescaleDB) s'impose si l'historique fin est requis.
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
pool.on('error', (err) => console.error('[db] connexion perdue :', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS alerts (
  id uuid PRIMARY KEY,
  patient_id text NOT NULL,
  type text NOT NULL,
  severity text NOT NULL,
  message text NOT NULL,
  raised_at timestamptz NOT NULL,
  assessment jsonb NOT NULL,
  vitals jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS alerts_recent ON alerts (raised_at DESC);
CREATE INDEX IF NOT EXISTS alerts_by_patient ON alerts (patient_id, raised_at DESC);
`;

export async function migrate(attempts = 30) {
  for (let i = 1; ; i++) {
    try {
      await pool.query(SCHEMA);
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      console.warn(`[db] PostgreSQL indisponible (${err.code ?? err.message}), nouvel essai ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

export function saveAlert(a) {
  return pool.query(
    'INSERT INTO alerts (id, patient_id, type, severity, message, raised_at, assessment, vitals) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)',
    [a.id, a.patientId, a.type, a.severity, a.message, new Date(a.timestamp), a.assessment, a.vitals],
  );
}

export async function listAlerts(patientId, limit) {
  const { rows } = await pool.query(
    'SELECT * FROM alerts WHERE ($1::text IS NULL OR patient_id = $1) ORDER BY raised_at DESC LIMIT $2',
    [patientId || null, limit],
  );
  return rows.map((r) => ({
    id: r.id, patientId: r.patient_id, type: r.type, severity: r.severity, message: r.message,
    timestamp: r.raised_at.getTime(), assessment: r.assessment, vitals: r.vitals,
  }));
}
