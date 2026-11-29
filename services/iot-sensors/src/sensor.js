// Capteurs IoT virtuels : un objet connecté par patient, relié à la centrale par un flux gRPC bidirectionnel.
// Montant : 1 mesure/seconde + 250 échantillons ECG. Descendant : commandes de la centrale (ACK, scénario).
import fs from 'node:fs';
import path from 'node:path';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { ecgChunk } from './ecg.js';
import { isFinished, vitalsAt } from './scenarios.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TELEMETRY_ADDR = process.env.TELEMETRY_ADDR ?? 'localhost:50051';
const SAMPLE_RATE = 250;
const MAX_RETRY_MS = 10_000;

const definition = protoLoader.loadSync(path.join(ROOT, 'contracts/telemetry.proto'), {
  longs: Number, enums: String, defaults: true, oneofs: true,
});
const { Telemetry } = grpc.loadPackageDefinition(definition).healthcare.telemetry.v1;
const client = new Telemetry(TELEMETRY_ADDR, grpc.credentials.createInsecure());
const patients = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/patients.json'), 'utf8'));

function startDevice(patient) {
  const deviceId = `WEAR-${patient.id.slice(4)}`;
  let scenario = 'SCENARIO_NORMAL';
  let scenarioStart = Date.now();
  let phase = 0;
  let retryMs = 1000;

  const setScenario = (next) => {
    scenario = next;
    scenarioStart = Date.now();
    console.log(`[${deviceId}] scénario -> ${next}`);
  };

  const measure = () => {
    const t = (Date.now() - scenarioStart) / 1000;
    if (isFinished(scenario, t)) setScenario('SCENARIO_NORMAL');
    const { rhythm, ...vitals } = vitalsAt(scenario, t, patient.baseline);
    const ecg = ecgChunk({ rhythm, heartRate: vitals.heartRate, phase, t0: Date.now() / 1000, count: SAMPLE_RATE, sampleRate: SAMPLE_RATE });
    phase = ecg.phase;
    return { patientId: patient.id, deviceId, timestamp: Date.now(), ...vitals, ecgUv: ecg.samples, ecgSampleRate: SAMPLE_RATE };
  };

  const connect = () => {
    const call = client.Connect();
    let closed = false;
    const timer = setInterval(() => call.write(measure()), 1000);

    call.on('data', (command) => {
      retryMs = 1000;
      if (command.type === 'SET_SCENARIO') setScenario(command.scenario);
      else if (command.type === 'ACK') console.log(`[${deviceId}] ${command.message}`);
    });

    const reconnect = (reason) => {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      console.warn(`[${deviceId}] flux interrompu (${reason}), nouvelle tentative dans ${retryMs} ms`);
      setTimeout(connect, retryMs);
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    };
    call.on('error', (err) => reconnect(err.details || err.message));
    call.on('end', () => reconnect('fin du flux'));
  };

  connect();
}

console.log(`Démarrage de ${patients.length} capteurs virtuels -> ${TELEMETRY_ADDR}`);
patients.forEach(startDevice);
