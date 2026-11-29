// Base "orchestrator" (PostgreSQL) : historique des workflows d'urgence.
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
pool.on('error', (err) => console.error('[db] connexion perdue :', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS workflow_runs (
  id text PRIMARY KEY,
  patient_id text NOT NULL,
  status text NOT NULL,
  started_at timestamptz NOT NULL,
  data jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS workflow_runs_recent ON workflow_runs (started_at DESC);
`;

export async function migrate(attempts = 30) {
  for (let i = 1; ; i++) {
    try {
      await pool.query(SCHEMA);
      // Un workflow encore "en cours" au démarrage a été interrompu par un arrêt du service.
      await pool.query(`UPDATE workflow_runs SET status = 'FAILED', data = jsonb_set(data, '{status}', '"FAILED"') WHERE status = 'RUNNING'`);
      return;
    } catch (err) {
      if (i >= attempts) throw err;
      console.warn(`[db] PostgreSQL indisponible (${err.code ?? err.message}), nouvel essai ${i}/${attempts}`);
      await new Promise((r) => setTimeout(r, 1000));
    }
  }
}

export async function recentRuns(limit) {
  const { rows } = await pool.query('SELECT data FROM workflow_runs ORDER BY started_at DESC LIMIT $1', [limit]);
  return rows.map((r) => r.data);
}

// Écritures sérialisées : l'état final d'un workflow ne peut pas être écrasé par une mise à jour plus ancienne.
let queue = Promise.resolve();
export function saveRun(run) {
  queue = queue
    .then(() => pool.query(
      `INSERT INTO workflow_runs (id, patient_id, status, started_at, data) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (id) DO UPDATE SET status = EXCLUDED.status, data = EXCLUDED.data`,
      [run.id, run.patientId, run.status, run.startedAt, run],
    ))
    .catch((err) => console.error('[db] workflow non archivé :', err.message));
  return queue;
}
