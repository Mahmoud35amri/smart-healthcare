// API Gateway : point d'entrée unique — authentification, contrôle des rôles, limitation de débit,
// routage vers les microservices, médiation gRPC -> SSE, supervision et portail de documentation.
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { createProxyMiddleware } from 'http-proxy-middleware';
import swaggerUi from 'swagger-ui-express';
import { COOKIE, TTL_SECONDS, authenticate, issueToken, problem, requireAuth, requireRole } from './auth.js';
import { limitStreams } from './streams.js';
import { telemetryRouter, unary } from './telemetry.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PORT = Number(process.env.PORT ?? 3000);
const SOAP_URL = process.env.SOAP_URL ?? 'http://localhost:8001';
const PORTAL_URL = process.env.PORTAL_URL ?? 'http://localhost:8002';
const GRAPHQL_URL = process.env.GRAPHQL_URL ?? 'http://localhost:8003';
const ORCHESTRATOR_URL = process.env.ORCHESTRATOR_URL ?? 'http://localhost:8004';
const ASSISTANT_URL = process.env.ASSISTANT_URL ?? 'http://localhost:8005';
const JAEGER_URL = process.env.JAEGER_URL ?? 'http://localhost:16686';
const JAEGER_PUBLIC_URL = process.env.JAEGER_PUBLIC_URL ?? 'http://localhost:16686';
const STAFF = ['medecin', 'admin'];

const app = express();
// Nombre de proxys devant la gateway : nginx (1) ; en production Traefik + nginx (2). Sert à l'IP du client (quotas).
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
app.disable('x-powered-by');

// Identifiant de corrélation propagé à tous les services + journal d'accès.
app.use((req, res, next) => {
  req.id = req.get('x-request-id') ?? randomUUID();
  res.set('x-request-id', req.id);
  const t0 = Date.now();
  res.on('finish', () => console.log(`[gw] ${res.statusCode} ${req.method} ${req.originalUrl} ${Date.now() - t0}ms ${req.user?.username ?? '-'} ${req.id}`));
  next();
});

app.use('/api', rateLimit({ windowMs: 60_000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false }));

// ---- Authentification (public) ----
const loginLimiter = rateLimit({
  windowMs: 60_000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
  skipSuccessfulRequests: true, // seuls les échecs comptent : une classe derrière une même IP peut se connecter
  handler: (_req, res) => problem(res, 429, 'Trop de tentatives de connexion, réessayez dans une minute'),
});

app.post('/api/auth/login', loginLimiter, express.json({ limit: '2kb' }), (req, res) => {
  const { username, password } = req.body ?? {};
  if (typeof username !== 'string' || typeof password !== 'string' || username.length > 50 || password.length > 100) {
    return problem(res, 400, 'username et password sont requis');
  }
  const user = authenticate(username, password);
  if (!user) return problem(res, 401, 'Identifiants incorrects');
  const token = issueToken(user);
  res.cookie(COOKIE, token, {
    httpOnly: true, sameSite: 'strict', secure: process.env.COOKIE_SECURE === 'true', maxAge: TTL_SECONDS * 1000, path: '/',
  });
  return res.json({ user, token }); // token renvoyé pour les clients API (SoapUI, Postman) ; le navigateur utilise le cookie
});

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie(COOKIE, { path: '/' });
  res.status(204).end();
});

app.get('/api/auth/me', requireAuth, (req, res) => res.json({ user: req.user }));

// ---- Supervision (public) : chaque service est sondé dans son propre protocole ----
async function probe(fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    return { status: 'UP', latencyMs: Date.now() - t0, detail };
  } catch (err) {
    return { status: 'DOWN', latencyMs: Date.now() - t0, detail: err.details || err.cause?.code || err.message };
  }
}

const httpUp = async (url, describe = (res) => `HTTP ${res.status}`) => {
  const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return describe(res);
};

app.get('/api/health', async (_req, res) => {
  const snapshot = probe(async () => (await unary('GetSnapshot', {}, 1500)).frames);
  const [soap, rest, graphql, orchestrator, grpcProbe, assistant, jaeger] = await Promise.all([
    probe(() => httpUp(`${SOAP_URL}/health`, async (r) => `${(await r.json()).feuilles} feuilles en base`)),
    probe(() => httpUp(`${PORTAL_URL}/health`, () => 'PostgreSQL connecté')),
    probe(() => httpUp(`${GRAPHQL_URL}/health`)),
    probe(() => httpUp(`${ORCHESTRATOR_URL}/health`)),
    snapshot,
    probe(() => httpUp(`${ASSISTANT_URL}/health`, async (r) => (await r.json()).mode)),
    probe(() => httpUp(`${JAEGER_URL}/`, () => 'OpenTelemetry (OTLP)')),
  ]);
  const frames = Array.isArray(grpcProbe.detail) ? grpcProbe.detail : [];
  const liveSensors = frames.filter((f) => Date.now() - f.vitals.timestamp < 5000).length;
  res.json({
    checkedAt: new Date().toISOString(),
    services: [
      { name: 'gateway', label: 'API Gateway', protocol: 'HTTP', status: 'UP', latencyMs: 0, detail: `Port ${PORT}` },
      { name: 'insurance-soap', label: 'Dossier patient & CNAM', protocol: 'SOAP', ...soap },
      { name: 'portal-rest', label: 'Portail patient & RDV', protocol: 'REST', ...rest },
      { name: 'dashboard-graphql', label: 'Tableau de bord médical', protocol: 'GraphQL', ...graphql },
      { name: 'telemetry-grpc', label: 'Télémétrie & alertes', protocol: 'gRPC', ...grpcProbe, detail: grpcProbe.status === 'UP' ? `${frames.length} patients suivis` : grpcProbe.detail },
      { name: 'iot-sensors', label: 'Capteurs IoT', protocol: 'gRPC stream', status: liveSensors ? 'UP' : 'DOWN', latencyMs: null, detail: `${liveSensors} capteurs actifs` },
      { name: 'orchestrator', label: 'Orchestrateur', protocol: 'Workflow', ...orchestrator },
      { name: 'assistant-ai', label: 'Assistant clinique IA', protocol: 'REST · LLM', ...assistant },
      {
        // La gateway n'a pas d'accès SQL : l'état de PostgreSQL est déduit des services qui le sondent dans leur /health.
        name: 'postgres', label: 'PostgreSQL (5 bases)', protocol: 'SQL', latencyMs: null,
        status: soap.status === 'UP' || rest.status === 'UP' ? 'UP' : 'DOWN',
        detail: 'Une base et un rôle par service, sondé via SOAP et REST',
      },
      { name: 'jaeger', label: 'Traçage distribué', protocol: 'OTLP', ...jaeger },
    ],
    links: { jaeger: JAEGER_PUBLIC_URL },
  });
});

// ---- Documentation des contrats (public) : WSDL, OpenAPI, SDL, .proto ----
const CONTRACT_TYPES = { '.wsdl': 'text/xml', '.yaml': 'text/yaml', '.graphql': 'text/plain', '.proto': 'text/plain' };
app.use('/api/docs/rest', (req, res, next) => (req.originalUrl === '/api/docs/rest' ? res.redirect(301, '/api/docs/rest/') : next()));
app.use('/api/docs/rest', swaggerUi.serve, swaggerUi.setup(null, {
  customSiteTitle: 'Smart Healthcare — API REST',
  swaggerOptions: { url: '/api/docs/portal-openapi.yaml', withCredentials: true },
}));
app.use('/api/docs', express.static(path.join(ROOT, 'contracts'), {
  setHeaders: (res, file) => res.set('content-type', `${CONTRACT_TYPES[path.extname(file)] ?? 'text/plain'}; charset=utf-8`),
}));

// ---- Routes protégées ----
app.use('/api', requireAuth);
app.use('/api', limitStreams({
  perIp: 12, total: 100,
  onLimit: (res) => problem(res, 429, 'Trop de flux temps réel ouverts : fermez des onglets et réessayez'),
}));

function proxy(target, pathRewrite) {
  return createProxyMiddleware({
    target,
    changeOrigin: true,
    pathRewrite,
    on: {
      proxyReq(proxyReq, req) {
        // Les services font confiance à ces en-têtes : ils sont toujours réécrits ici, jamais repris du client.
        proxyReq.removeHeader('cookie');
        proxyReq.removeHeader('authorization');
        proxyReq.setHeader('x-request-id', req.id);
        proxyReq.setHeader('x-user-role', req.user.role);
        proxyReq.setHeader('x-user-name', encodeURIComponent(req.user.name));
        if (req.user.patientId) proxyReq.setHeader('x-patient-id', req.user.patientId);
        else proxyReq.removeHeader('x-patient-id');
      },
      error(err, req, res) {
        console.error(`[gw] proxy ${req.originalUrl} : ${err.code ?? err.message}`);
        if (res.headersSent) return res.end();
        return problem(res, 502, `Service indisponible (${err.code ?? 'erreur réseau'})`);
      },
    },
  });
}

app.use('/api/rest', proxy(PORTAL_URL));
app.use('/api/soap', requireRole(...STAFF), proxy(SOAP_URL, { '^/': '/ws/dossier-cnam' }));
app.use('/api/graphql', requireRole(...STAFF), proxy(GRAPHQL_URL, { '^/': '/graphql' }));
app.use('/api/workflows', requireRole(...STAFF), proxy(ORCHESTRATOR_URL, { '^/': '/workflows/' }));
app.use('/api/telemetry', requireRole(...STAFF), telemetryRouter);

app.use('/api', (_req, res) => problem(res, 404, 'Route inconnue'));

app.listen(PORT, () => console.log(`API Gateway à l'écoute sur :${PORT}`));
