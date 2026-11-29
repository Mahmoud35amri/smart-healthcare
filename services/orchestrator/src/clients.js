// Clients des 4 services, chacun dans son protocole. Chaque appel renvoie aussi la requête / réponse
// brute (enveloppe XML, JSON, requête GraphQL) pour l'inspecteur de messages du client web.
import path from 'node:path';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import soap from 'soap';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const TELEMETRY_ADDR = process.env.TELEMETRY_ADDR ?? 'localhost:50051';
const SOAP_URL = process.env.SOAP_URL ?? 'http://localhost:8001/ws/dossier-cnam';
const PORTAL_URL = process.env.PORTAL_URL ?? 'http://localhost:8002';
const GRAPHQL_URL = process.env.GRAPHQL_URL ?? 'http://localhost:8003/graphql';
export const ASSISTANT_URL = process.env.ASSISTANT_URL ?? 'http://localhost:8005';
const TIMEOUT_MS = Number(process.env.CALL_TIMEOUT_MS ?? 3000);

// ---- gRPC ----
const definition = protoLoader.loadSync(path.join(ROOT, 'contracts/telemetry.proto'), {
  longs: Number, enums: String, defaults: true, oneofs: true,
});
const { Telemetry } = grpc.loadPackageDefinition(definition).healthcare.telemetry.v1;
export const telemetry = new Telemetry(TELEMETRY_ADDR, grpc.credentials.createInsecure());

// ---- SOAP ----
let soapClientPromise = null;
function soapClient() {
  soapClientPromise ??= soap.createClientAsync(`${SOAP_URL}?wsdl`, { endpoint: SOAP_URL, wsdl_options: { timeout: TIMEOUT_MS } })
    .catch((err) => {
      soapClientPromise = null; // WSDL injoignable : on réessaiera au prochain appel
      throw err;
    });
  return soapClientPromise;
}

export async function soapCall(operation, args, requestId) {
  const client = await soapClient();
  try {
    const [result, rawResponse, , rawRequest] = await client[`${operation}Async`](args, { timeout: TIMEOUT_MS }, { 'X-Request-Id': requestId });
    return { data: result, request: rawRequest, response: rawResponse };
  } catch (err) {
    const fault = err.root?.Envelope?.Body?.Fault;
    if (fault) {
      // Une SOAP Fault est une réponse métier : inutile de réessayer.
      throw Object.assign(new Error(`SOAP Fault : ${fault.faultstring}`), { retryable: false, response: err.body });
    }
    throw err;
  }
}

// ---- REST ----
const pretty = (value) => JSON.stringify(value, null, 2);

export async function restCall(method, pathname, body, requestId, { baseUrl = PORTAL_URL, timeoutMs = TIMEOUT_MS, name = 'Portail REST' } = {}) {
  const request = `${method} ${pathname} HTTP/1.1\nContent-Type: application/json\nX-Request-Id: ${requestId}\n\n${pretty(body)}`;
  let res;
  try {
    res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-request-id': requestId },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw Object.assign(new Error(`${name} injoignable (${err.cause?.code ?? err.name})`), { request });
  }
  const data = await res.json().catch(() => null);
  const response = `HTTP/1.1 ${res.status} ${res.statusText}\n\n${pretty(data)}`;
  if (!res.ok) {
    throw Object.assign(new Error(data?.detail ?? `HTTP ${res.status}`), { retryable: res.status >= 500 && res.status !== 503, request, response });
  }
  return { data, request, response };
}

// ---- GraphQL ----
export async function graphqlCall(query, variables, requestId) {
  const request = `POST /graphql HTTP/1.1\nX-Request-Id: ${requestId}\n\n${query.trim()}\n\n# variables\n${pretty(variables)}`;
  let res;
  try {
    res = await fetch(GRAPHQL_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-request-id': requestId },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (err) {
    throw Object.assign(new Error(`Service GraphQL injoignable (${err.cause?.code ?? err.name})`), { request });
  }
  const body = await res.json().catch(() => null);
  const response = `HTTP/1.1 ${res.status} ${res.statusText}\n\n${pretty(body)}`;
  if (!res.ok || body?.errors) {
    throw Object.assign(new Error(body?.errors?.[0]?.message ?? `HTTP ${res.status}`), { retryable: !body?.errors, request, response });
  }
  return { data: body.data, request, response };
}
