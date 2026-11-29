// Base "cnam" (PostgreSQL) : feuilles de soins certifiées, plafonds annuels, clé de signature.
import { generateKeyPairSync } from 'node:crypto';
import pg from 'pg';

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 10 });
pool.on('error', (err) => console.error('[db] connexion perdue :', err.message));

const SCHEMA = `
CREATE TABLE IF NOT EXISTS signing_key (
  id smallint PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  private_pem text NOT NULL,
  public_pem text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE SEQUENCE IF NOT EXISTS feuille_seq;
CREATE TABLE IF NOT EXISTS feuilles (
  numero text PRIMARY KEY,
  patient_id text NOT NULL,
  emise_le timestamptz NOT NULL,
  contenu jsonb NOT NULL
);
CREATE INDEX IF NOT EXISTS feuilles_par_patient ON feuilles (patient_id, emise_le DESC);
CREATE TABLE IF NOT EXISTS plafonds (
  patient_id text NOT NULL,
  annee integer NOT NULL,
  restant numeric(10,3) NOT NULL,
  PRIMARY KEY (patient_id, annee)
);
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

// shortcut: clé RSA conservée en base pour survivre aux redémarrages ; en production elle vit dans un HSM ou un KMS.
async function signingKey() {
  const existing = await pool.query('SELECT private_pem, public_pem FROM signing_key');
  if (existing.rows.length) return existing.rows[0];
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
  await pool.query('INSERT INTO signing_key (private_pem, public_pem) VALUES ($1, $2) ON CONFLICT DO NOTHING', [privateKey, publicKey]);
  return (await pool.query('SELECT private_pem, public_pem FROM signing_key')).rows[0];
}

export async function migrate() {
  await waitForDatabase();
  await pool.query(SCHEMA);
  const key = await signingKey();
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM feuilles');
  return { privateKey: key.private_pem, publicKey: key.public_pem, empty: rows[0].n === 0 };
}
