// Médiation de protocole : les navigateurs ne parlent pas gRPC (HTTP/2 trailers), la gateway traduit en SSE / JSON.
import path from 'node:path';
import express from 'express';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { problem } from './auth.js';

const ROOT = path.resolve(import.meta.dirname, '../..');
const TELEMETRY_ADDR = process.env.TELEMETRY_ADDR ?? 'localhost:50051';
const PATIENT_ID = /^PAT-\d{4}$/;
const SCENARIOS = ['SCENARIO_NORMAL', 'SCENARIO_CARDIAC_ARREST', 'SCENARIO_RESPIRATORY_DISTRESS', 'SCENARIO_FALL', 'SCENARIO_SEPSIS'];

const definition = protoLoader.loadSync(path.join(ROOT, 'contracts/telemetry.proto'), {
  longs: Number, enums: String, defaults: true, oneofs: true,
});
const { Telemetry } = grpc.loadPackageDefinition(definition).healthcare.telemetry.v1;
export const telemetry = new Telemetry(TELEMETRY_ADDR, grpc.credentials.createInsecure());

export const unary = (method, request, deadlineMs = 2000) => new Promise((resolve, reject) => {
  telemetry[method](request, { deadline: Date.now() + deadlineMs }, (err, res) => (err ? reject(err) : resolve(res)));
});

export const telemetryRouter = express.Router();

// Flux gRPC Watch -> Server-Sent Events (événements "frame" et "alert").
telemetryRouter.get('/stream', (req, res) => {
  const patientIds = String(req.query.patients ?? '').split(',').filter((id) => PATIENT_ID.test(id));
  const call = telemetry.Watch({ patientIds, includeEcg: req.query.ecg === '1' });
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  call.on('data', (event) => res.write(`event: ${event.payload}\ndata: ${JSON.stringify(event[event.payload])}\n\n`));
  call.on('error', (err) => {
    if (err.code !== grpc.status.CANCELLED) {
      res.write(`event: unavailable\ndata: ${JSON.stringify({ message: err.details || err.message })}\n\n`);
    }
    res.end();
  });
  call.on('end', () => res.end());
  req.on('close', () => call.cancel());
});

telemetryRouter.get('/snapshot', async (_req, res) => {
  try {
    res.json(await unary('GetSnapshot', {}));
  } catch (err) {
    problem(res, 502, `Télémétrie indisponible : ${err.details || err.message}`);
  }
});

telemetryRouter.get('/alerts', async (req, res) => {
  const patientId = PATIENT_ID.test(req.query.patientId ?? '') ? req.query.patientId : '';
  try {
    res.json(await unary('ListAlerts', { patientId, limit: Number(req.query.limit) || 30 }));
  } catch (err) {
    problem(res, 502, `Télémétrie indisponible : ${err.details || err.message}`);
  }
});

telemetryRouter.post('/scenarios', express.json({ limit: '2kb' }), async (req, res) => {
  const { patientId, scenario } = req.body ?? {};
  if (!PATIENT_ID.test(patientId ?? '') || !SCENARIOS.includes(scenario)) {
    return problem(res, 400, `patientId (PAT-xxxx) et scenario (${SCENARIOS.join(', ')}) sont requis`);
  }
  try {
    const ack = await unary('TriggerScenario', { patientId, scenario });
    return res.status(ack.accepted ? 202 : 409).json(ack);
  } catch (err) {
    return problem(res, 502, `Télémétrie indisponible : ${err.details || err.message}`);
  }
});
