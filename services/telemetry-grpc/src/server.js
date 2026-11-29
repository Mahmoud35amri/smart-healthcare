// Service 4 — Télémétrie médicale & alertes temps réel (gRPC).
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { assess, SEVERITY_RANK } from './assess.js';
import { listAlerts, migrate, saveAlert } from './db.js';

const PROTO = path.resolve(import.meta.dirname, '../../../contracts/telemetry.proto');
const PORT = process.env.PORT ?? '50051';
const ALERT_COOLDOWN_MS = 60_000; // même alerte, même patient : au plus une par minute
const PATIENT_ID = /^PAT-\d{4}$/;
const SCENARIOS = new Set(['SCENARIO_NORMAL', 'SCENARIO_CARDIAC_ARREST', 'SCENARIO_RESPIRATORY_DISTRESS', 'SCENARIO_FALL', 'SCENARIO_SEPSIS']);

const definition = protoLoader.loadSync(PROTO, { longs: Number, enums: String, defaults: true, oneofs: true });
const { Telemetry } = grpc.loadPackageDefinition(definition).healthcare.telemetry.v1;

const devices = new Map();          // patientId -> flux bidirectionnel du capteur
const latest = new Map();           // patientId -> dernière VitalFrame (sans ECG)
const watchers = new Set();         // postes de surveillance (Watch)
const alertSubscribers = new Set(); // abonnés aux alertes (SubscribeAlerts)
const lastAlertAt = new Map();      // `${patientId}:${type}` -> timestamp

const withoutEcg = (vitals) => ({ ...vitals, ecgUv: [] });

function safeWrite(call, message) {
  try { call.write(message); } catch (err) { console.warn('[stream] écriture impossible :', err.message); }
}

function publishFrame(frame) {
  const light = { ...frame, vitals: withoutEcg(frame.vitals) };
  for (const w of watchers) {
    if (w.ids.size && !w.ids.has(frame.vitals.patientId)) continue;
    safeWrite(w.call, { frame: w.includeEcg ? frame : light });
  }
}

function publishAlert(alert) {
  // La diffusion temps réel ne dépend pas de la base : une panne PostgreSQL ne retarde aucune alerte.
  saveAlert(alert).catch((err) => console.error('[db] alerte non archivée :', err.message));
  console.log(`[alerte] ${alert.severity} ${alert.patientId} ${alert.type} — ${alert.message}`);
  for (const w of watchers) {
    if (!w.ids.size || w.ids.has(alert.patientId)) safeWrite(w.call, { alert });
  }
  for (const s of alertSubscribers) {
    if (SEVERITY_RANK[alert.severity] >= s.minRank) safeWrite(s.call, alert);
  }
}

function ingest(vitals) {
  const { news2, risk, alerts: raised } = assess(vitals);
  const assessment = { news2, risk };
  latest.set(vitals.patientId, { vitals: withoutEcg(vitals), assessment });
  publishFrame({ vitals, assessment });

  const now = Date.now();
  for (const raisedAlert of raised) {
    const key = `${vitals.patientId}:${raisedAlert.type}`;
    if (now - (lastAlertAt.get(key) ?? 0) < ALERT_COOLDOWN_MS) continue;
    lastAlertAt.set(key, now);
    publishAlert({
      id: randomUUID(), patientId: vitals.patientId, ...raisedAlert,
      timestamp: now, assessment, vitals: withoutEcg(vitals),
    });
  }
}

// Ajoute un abonné à un ensemble et le retire dès que le flux se termine, quelle qu'en soit la raison.
function track(set, entry) {
  set.add(entry);
  const remove = () => set.delete(entry);
  for (const event of ['cancelled', 'error', 'finish', 'close']) entry.call.on(event, remove);
}

const handlers = {
  Connect(call) {
    let patientId = null;
    call.on('data', (vitals) => {
      if (!PATIENT_ID.test(vitals.patientId)) {
        call.destroy(new Error(`patient_id invalide : ${vitals.patientId}`));
        return;
      }
      if (patientId !== vitals.patientId) {
        patientId = vitals.patientId;
        devices.set(patientId, call);
        safeWrite(call, { type: 'ACK', message: `Capteur ${vitals.deviceId} enregistré pour ${patientId}` });
        console.log(`[capteur] ${vitals.deviceId} connecté (${patientId})`);
      }
      ingest(vitals);
    });
    const release = () => {
      if (patientId && devices.get(patientId) === call) {
        devices.delete(patientId);
        console.log(`[capteur] ${patientId} déconnecté`);
      }
    };
    call.on('end', () => { release(); call.end(); });
    call.on('error', release);
    call.on('cancelled', release);
  },

  Watch(call) {
    track(watchers, { call, ids: new Set(call.request.patientIds), includeEcg: call.request.includeEcg });
  },

  SubscribeAlerts(call) {
    track(alertSubscribers, { call, minRank: SEVERITY_RANK[call.request.minSeverity] ?? 0 });
  },

  GetSnapshot({ request }, callback) {
    const ids = new Set(request.patientIds);
    const frames = [...latest.values()].filter((f) => !ids.size || ids.has(f.vitals.patientId));
    callback(null, { frames });
  },

  ListAlerts({ request }, callback) {
    const limit = Math.min(Math.max(request.limit || 20, 1), 200);
    listAlerts(request.patientId, limit)
      .then((alerts) => callback(null, { alerts }))
      .catch((err) => callback({ code: grpc.status.UNAVAILABLE, details: `Historique indisponible : ${err.message}` }));
  },

  TriggerScenario({ request }, callback) {
    if (!SCENARIOS.has(request.scenario)) {
      callback({ code: grpc.status.INVALID_ARGUMENT, details: `Scénario inconnu : ${request.scenario}` });
      return;
    }
    const device = devices.get(request.patientId);
    if (!device) {
      callback(null, { accepted: false, message: `Aucun capteur connecté pour ${request.patientId}` });
      return;
    }
    safeWrite(device, { type: 'SET_SCENARIO', scenario: request.scenario, message: 'Scénario injecté par la centrale' });
    console.log(`[scénario] ${request.scenario} -> ${request.patientId}`);
    callback(null, { accepted: true, message: `Scénario ${request.scenario} envoyé au capteur de ${request.patientId}` });
  },
};

await migrate();
const server = new grpc.Server();
server.addService(Telemetry.service, handlers);
server.bindAsync(`0.0.0.0:${PORT}`, grpc.ServerCredentials.createInsecure(), (err) => {
  if (err) {
    console.error('Démarrage gRPC impossible :', err);
    process.exit(1);
  }
  console.log(`Télémétrie gRPC à l'écoute sur :${PORT}`);
});
