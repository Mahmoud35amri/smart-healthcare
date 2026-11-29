// Orchestrateur : écoute les alertes gRPC et exécute le workflow d'urgence ; expose l'état des workflows (REST + SSE).
import express from 'express';
import { telemetry } from './clients.js';
import { migrate, recentRuns, saveRun } from './db.js';
import { runEmergencyWorkflow } from './workflow.js';

const PORT = Number(process.env.PORT ?? 8004);
const COOLDOWN_MS = Number(process.env.WORKFLOW_COOLDOWN_MS ?? 90_000);
const MAX_RUNS = 50;
const SEVERITY_RANK = { SEVERITY_INFO: 0, SEVERITY_WARNING: 1, SEVERITY_CRITICAL: 2 };

let runs = [];
const lastByPatient = new Map(); // patientId -> { rank, at, running }
const streams = new Set();

function broadcast(event, data) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of streams) res.write(frame);
}

function publish(run) {
  runs = runs.some((r) => r.id === run.id)
    ? runs.map((r) => (r.id === run.id ? run : r))
    : [run, ...runs].slice(0, MAX_RUNS);
  broadcast('run', run);
  saveRun(run);
}

// Une alerte déclenche un workflow sauf si le patient vient d'être pris en charge ; une escalade (WARNING -> CRITICAL) passe toujours.
function shouldRun(alert) {
  const rank = SEVERITY_RANK[alert.severity] ?? 0;
  const last = lastByPatient.get(alert.patientId);
  if (!last || rank > last.rank) return true;
  return !last.running && Date.now() - last.at > COOLDOWN_MS;
}

async function handleAlert(alert) {
  if (!shouldRun(alert)) return;
  const entry = { rank: SEVERITY_RANK[alert.severity] ?? 0, at: Date.now(), running: true };
  lastByPatient.set(alert.patientId, entry);
  const run = await runEmergencyWorkflow(alert, publish);
  if (lastByPatient.get(alert.patientId) === entry) {
    lastByPatient.set(alert.patientId, { ...entry, at: Date.now(), running: false });
  }
  console.log(`[workflow] ${run.id} ${run.status} en ${run.durationMs} ms`);
}

function subscribeAlerts() {
  const call = telemetry.SubscribeAlerts({ minSeverity: 'SEVERITY_WARNING' });
  let closed = false;
  const resubscribe = (reason) => {
    if (closed) return;
    closed = true;
    console.warn(`[orchestrateur] flux d'alertes interrompu (${reason}), reconnexion dans 2 s`);
    setTimeout(subscribeAlerts, 2000);
  };
  call.on('data', (alert) => {
    handleAlert(alert).catch((err) => console.error('[orchestrateur] alerte non traitée :', err));
  });
  call.on('error', (err) => resubscribe(err.details || err.message));
  call.on('end', () => resubscribe('fin du flux'));
  console.log('[orchestrateur] abonné aux alertes gRPC (WARNING et plus)');
}

const app = express();
app.get('/health', (_req, res) => res.json({ status: 'UP', runs: runs.length }));
app.get('/workflows', (_req, res) => res.json(runs));

app.get('/workflows/stream', (req, res) => {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write(`event: snapshot\ndata: ${JSON.stringify(runs)}\n\n`);
  streams.add(res);
  const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
  req.on('close', () => {
    clearInterval(ping);
    streams.delete(res);
  });
});

app.get('/workflows/:id', (req, res) => {
  const run = runs.find((r) => r.id === req.params.id);
  if (!run) {
    res.status(404).type('application/problem+json').json({ title: 'Not Found', status: 404, detail: `Workflow ${req.params.id} introuvable` });
    return;
  }
  res.json(run);
});

await migrate();
runs = await recentRuns(MAX_RUNS);
app.listen(PORT, () => {
  console.log(`Orchestrateur à l'écoute sur :${PORT} (${runs.length} workflows archivés rechargés)`);
  subscribeAlerts();
});
