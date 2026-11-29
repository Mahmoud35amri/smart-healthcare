// Clients vers les autres microservices : gRPC (télémétrie) et REST (portail).
import path from 'node:path';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TELEMETRY_ADDR = process.env.TELEMETRY_ADDR ?? 'localhost:50051';
const PORTAL_URL = process.env.PORTAL_URL ?? 'http://localhost:8002';

const definition = protoLoader.loadSync(path.join(ROOT, 'contracts/telemetry.proto'), {
  longs: Number, enums: String, defaults: true, oneofs: true,
});
const { Telemetry } = grpc.loadPackageDefinition(definition).healthcare.telemetry.v1;
const telemetry = new Telemetry(TELEMETRY_ADDR, grpc.credentials.createInsecure());

export const grpcCall = (method, request, deadlineMs = 2000) => new Promise((resolve, reject) => {
  telemetry[method](request, { deadline: Date.now() + deadlineMs }, (err, response) => (err ? reject(err) : resolve(response)));
});

export async function rest(pathname) {
  const res = await fetch(`${PORTAL_URL}${pathname}`, { signal: AbortSignal.timeout(3000) });
  if (!res.ok) throw new Error(`Portail REST ${pathname} : HTTP ${res.status}`);
  return res.json();
}

const ASSISTANT_URL = process.env.ASSISTANT_URL ?? 'http://localhost:8005';

export async function assistant(pathname, body) {
  const res = await fetch(`${ASSISTANT_URL}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`Assistant IA ${pathname} : HTTP ${res.status}`);
  return res.json();
}
