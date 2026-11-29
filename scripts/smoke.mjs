// Test de bout en bout de la plateforme, via le point d'entrée public (client web -> API Gateway).
// Usage : docker compose up -d --build   puis   node scripts/smoke.mjs   (BASE_URL=http://localhost:8088 par défaut)
import assert from 'node:assert/strict';

const BASE = process.env.BASE_URL ?? 'http://localhost:8088';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function login(username, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }),
  });
  assert.equal(res.status, 200, `connexion ${username} : HTTP ${res.status}`);
  return (await res.json()).token;
}

const client = (token) => async (method, path, body, headers = {}) => {
  const isJson = body !== undefined && typeof body !== 'string';
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(isJson ? { 'content-type': 'application/json' } : {}), ...headers },
    body: isJson ? JSON.stringify(body) : body,
  });
  const text = await res.text();
  return { status: res.status, text, json: () => JSON.parse(text) };
};

const envelope = (op, inner) => `<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:c="http://smarthealth.tn/ws/dossier-cnam/v1"><soapenv:Body><c:${op}Request>${inner}</c:${op}Request></soapenv:Body></soapenv:Envelope>`;

let failures = 0;
async function check(name, fn) {
  const t0 = Date.now();
  try {
    await fn();
    console.log(`  ✓ ${name} (${Date.now() - t0} ms)`);
  } catch (err) {
    failures += 1;
    console.log(`  ✗ ${name}\n      ${err.message}`);
  }
}

console.log(`Smart Healthcare — test de bout en bout sur ${BASE}\n`);
const doc = client(await login('medecin', 'Medecin@2026'));
const patient = client(await login('patient', 'Patient@2026'));

await check('Gateway : tous les microservices sont UP', async () => {
  const { services } = (await doc('GET', '/api/health')).json();
  const down = services.filter((s) => s.status !== 'UP').map((s) => s.name);
  assert.deepEqual(down, [], `services hors ligne : ${down.join(', ')}`);
});

await check('REST : réserver un créneau libre puis annuler', async () => {
  const slots = (await doc('GET', '/api/rest/slots?doctorId=DOC-02&days=7')).json();
  assert.ok(slots.length > 0, 'aucun créneau');
  const created = await doc('POST', '/api/rest/appointments', { patientId: 'PAT-1002', doctorId: 'DOC-02', start: slots[0].start, reason: 'Test de bout en bout' });
  assert.equal(created.status, 201, created.text);
  const again = await doc('POST', '/api/rest/appointments', { patientId: 'PAT-1002', doctorId: 'DOC-02', start: slots[0].start, reason: 'Double réservation' });
  assert.equal(again.status, 409, 'la double réservation doit être refusée');
  assert.equal((await doc('DELETE', `/api/rest/appointments/${created.json().id}`)).status, 204);
});

await check('REST : requête invalide rejetée par le contrat OpenAPI (RFC 7807)', async () => {
  const r = await doc('PATCH', '/api/rest/patients/PAT-1002', { phone: 'abc' });
  assert.equal(r.status, 400);
  assert.equal(r.json().status, 400);
});

await check('SOAP : verifierDroitsCNAM (filière privée, CS 1 remboursée à 70 %)', async () => {
  const r = await doc('POST', '/api/soap', envelope('verifierDroitsCNAM', '<c:identifiantUnique>PAT-1002</c:identifiantUnique><c:codeActe>CONS-S</c:codeActe>'), { 'content-type': 'text/xml', SOAPAction: 'verifierDroitsCNAM' });
  assert.equal(r.status, 200);
  assert.match(r.text, /<tauxRemboursement>70<\/tauxRemboursement>/);
});

await check('SOAP : patient inconnu -> SOAP Fault en HTTP 500', async () => {
  const r = await doc('POST', '/api/soap', envelope('consulterDossier', '<c:identifiantUnique>PAT-9999</c:identifiantUnique>'), { 'content-type': 'text/xml', SOAPAction: 'consulterDossier' });
  assert.equal(r.status, 500);
  assert.match(r.text, /PATIENT_INCONNU/);
});

await check('GraphQL : une requête agrège dossier local + gRPC + REST', async () => {
  const r = await doc('POST', '/api/graphql', { query: '{ patient(id: "PAT-1004") { fullName risk { level } vitals { heartRate } prescriptions { id } appointments { id } } }' });
  const body = r.json();
  assert.equal(body.errors, undefined, JSON.stringify(body.errors));
  const p = body.data.patient;
  assert.ok(p.vitals?.heartRate > 0, 'constantes gRPC absentes');
  assert.ok(p.prescriptions.length > 0, 'ordonnances REST absentes');
});

await check('Sécurité : un patient ne voit que son dossier et pas les services cliniques', async () => {
  assert.equal((await patient('GET', '/api/rest/patients/PAT-1004')).status, 200);
  assert.equal((await patient('GET', '/api/rest/patients/PAT-1001')).status, 403);
  assert.equal((await patient('POST', '/api/graphql', { query: '{ patients { id } }' })).status, 403);
  assert.equal((await patient('POST', '/api/soap', envelope('consulterDossier', ''))).status, 403);
  assert.equal((await fetch(`${BASE}/api/rest/doctors`)).status, 401);
});

await check('Sécurité : createIntervention réservée à l\'orchestrateur (refusée même au médecin)', async () => {
  const { data, errors } = (await doc('POST', '/api/graphql', {
    query: `mutation { createIntervention(input: { workflowId: "WF-FORGE", patientId: "PAT-1001", severity: CRITICAL,
      alertType: "FORGE", alertMessage: "fiche forgée", news2: 0, coverage: { status: UNAVAILABLE },
      response: { kind: MANUAL, reference: "-" } }) { id } }`,
  })).json();
  assert.equal(data, null, 'une fiche forgée a été créée');
  assert.equal(errors?.[0]?.extensions?.code, 'FORBIDDEN', JSON.stringify(errors));
});

await check('Workflow : arrêt cardiaque -> gRPC -> SOAP -> REST -> SOAP -> GraphQL -> IA', async () => {
  const before = (await doc('GET', '/api/workflows')).json();
  const recent = new Set(before.filter((r) => Date.now() - Date.parse(r.startedAt) < 150_000).map((r) => r.patientId));
  const patientId = ['PAT-1001', 'PAT-1006', 'PAT-1003', 'PAT-1002', 'PAT-1005'].find((id) => !recent.has(id));
  assert.ok(patientId, 'tous les patients sont en période de refroidissement, relancez dans 2 minutes');
  // Les workflows sont archivés en base : seul un run apparu après l'injection compte.
  const known = new Set(before.map((r) => r.id));

  const ack = await doc('POST', '/api/telemetry/scenarios', { patientId, scenario: 'SCENARIO_CARDIAC_ARREST' });
  assert.equal(ack.status, 202, ack.text);
  let run;
  for (let i = 0; i < 50 && !run; i++) {
    await sleep(500);
    run = (await doc('GET', '/api/workflows')).json()
      .find((r) => r.patientId === patientId && !known.has(r.id) && r.status !== 'RUNNING');
  }
  await doc('POST', '/api/telemetry/scenarios', { patientId, scenario: 'SCENARIO_NORMAL' });
  assert.ok(run, 'aucun workflow terminé en 25 s');
  assert.equal(run.status, 'COMPLETED', run.steps.map((s) => `${s.protocol}:${s.status}`).join(' '));
  assert.deepEqual(run.steps.map((s) => s.protocol), ['gRPC', 'SOAP', 'REST', 'SOAP', 'GraphQL', 'IA']);

  const { data } = (await doc('POST', '/api/graphql', {
    query: '{ interventions(limit: 50) { workflowId response { kind } aiSummary { source model priority } } }',
  })).json();
  const intervention = data.interventions.find((i) => i.workflowId === run.id);
  assert.equal(intervention?.response.kind, 'AMBULANCE', 'fiche d\'intervention absente du tableau de bord');
  assert.equal(intervention.aiSummary?.priority, 'P1', 'synthèse IA absente de la fiche');

  const fleet = (await doc('GET', '/api/rest/ambulances')).json();
  assert.ok(fleet.some((a) => a.status === 'EN_ROUTE' && a.mission?.patientId === patientId), 'aucune ambulance en route vers le patient');
  const ai = run.steps.at(-1);
  console.log(`      ${run.id} : ${run.durationMs} ms · IA ${intervention.aiSummary.source}${intervention.aiSummary.model ? ` (${intervention.aiSummary.model})` : ''} · trace ${run.traceId ?? 'non tracée'}`);
  if (ai.status !== 'SUCCESS') console.log(`      note : étape IA ${ai.status} — ${ai.summary}`);
});

console.log(failures ? `\n${failures} vérification(s) en échec` : '\nToutes les vérifications passent');
process.exit(failures ? 1 : 0);
