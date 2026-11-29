// Service 5 — Assistant clinique IA (REST interne, contrat OpenAPI) : Gemini avec repli déterministe.
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import * as OpenApiValidator from 'express-openapi-validator';
import YAML from 'yaml';
import { MODEL, createBudget, generate, geminiConfigured } from './gemini.js';
import { interventionSummary, patientBriefing } from './rules.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const PORT = Number(process.env.PORT ?? 8005);
const spec = YAML.parse(fs.readFileSync(path.join(ROOT, 'contracts/assistant-openapi.yaml'), 'utf8'));

const takeLlmCall = createBudget(Number(process.env.LLM_CALLS_PER_MINUTE ?? 20));

// Toujours une réponse exploitable : le LLM d'abord (dans la limite du budget), les règles cliniques en repli.
async function summarize(task, context, fallback) {
  const t0 = Date.now();
  if (geminiConfigured() && takeLlmCall()) {
    try {
      const out = await generate(task, context);
      return { ...out, source: 'LLM', model: MODEL, generatedAt: new Date().toISOString(), latencyMs: Date.now() - t0 };
    } catch (err) {
      console.warn(`[ia] repli sur les règles : ${err.name === 'TimeoutError' ? 'délai dépassé' : err.message}`);
    }
  }
  return { ...fallback(context), source: 'RULES', model: null, generatedAt: new Date().toISOString(), latencyMs: Date.now() - t0 };
}

const app = express();
app.use(express.json({ limit: '32kb' }));
app.get('/health', (_req, res) => res.json({ status: 'UP', mode: geminiConfigured() ? `LLM (${MODEL})` : 'règles uniquement' }));
app.use(OpenApiValidator.middleware({ apiSpec: { ...spec, servers: [{ url: '/' }] }, validateRequests: true, validateResponses: false }));

app.post('/v1/interventions/summary', async (req, res) => {
  res.json(await summarize(
    "Rédige la synthèse de régulation de cette alerte d'urgence pour le médecin qui reçoit la fiche d'intervention.",
    req.body,
    interventionSummary,
  ));
});

app.post('/v1/patients/briefing', async (req, res) => {
  res.json(await summarize(
    "Rédige une synthèse du dossier de ce patient télésuivi pour le médecin qui l'ouvre, avec les points de vigilance.",
    req.body,
    patientBriefing,
  ));
});

app.use((err, req, res, _next) => {
  const status = err.status ?? 500;
  if (status >= 500) console.error(`[ia] ${req.method} ${req.originalUrl}`, err);
  res.status(status).type('application/problem+json').json({
    title: status >= 500 ? 'Internal Server Error' : 'Bad Request',
    status,
    detail: status >= 500 ? 'Erreur interne de l\'assistant' : err.message,
  });
});

app.listen(PORT, () => console.log(`Assistant IA à l'écoute sur :${PORT} — ${geminiConfigured() ? `Gemini ${MODEL}` : 'mode règles (aucune clé GEMINI_API_KEY)'}`));
