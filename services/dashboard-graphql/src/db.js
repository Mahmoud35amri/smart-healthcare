// Base "dashboard" (PostgreSQL) : fiches d'intervention d'urgence et leurs synthèses IA.
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
pool.on('error', (err) => console.error('[db] connexion perdue :', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS interventions (
  id serial PRIMARY KEY,
  workflow_id text NOT NULL UNIQUE,   -- idempotence : une nouvelle tentative de l'orchestrateur ne duplique pas la fiche
  patient_id text NOT NULL,
  status text NOT NULL DEFAULT 'OPEN',
  data jsonb NOT NULL,
  ai_summary jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  acknowledged_by text,
  acknowledged_at timestamptz
);
CREATE INDEX IF NOT EXISTS interventions_recent ON interventions (created_at DESC);
CREATE INDEX IF NOT EXISTS interventions_by_patient ON interventions (patient_id, created_at DESC);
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

export const toIntervention = (r) => ({
  ...r.data,
  id: `INT-${r.id}`,
  workflowId: r.workflow_id,
  patientId: r.patient_id,
  status: r.status,
  aiSummary: r.ai_summary,
  createdAt: r.created_at.toISOString(),
  acknowledgedBy: r.acknowledged_by,
  acknowledgedAt: r.acknowledged_at?.toISOString() ?? null,
});

export const interventionNumber = (id) => Number(String(id).replace(/^INT-/, ''));
