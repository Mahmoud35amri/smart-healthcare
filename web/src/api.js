// Tous les appels passent par l'API Gateway (/api). Chaque échange est journalisé pour la console "Trafic".

let traffic = [];
const trafficListeners = new Set();
let onUnauthorized = () => {};
let sequence = 0;

export const setUnauthorizedHandler = (fn) => { onUnauthorized = fn; };

export function subscribeTraffic(fn) {
  trafficListeners.add(fn);
  fn(traffic);
  return () => trafficListeners.delete(fn);
}

function record(entry) {
  traffic = [{ id: ++sequence, at: new Date(), ...entry }, ...traffic].slice(0, 80);
  trafficListeners.forEach((fn) => fn(traffic));
}

export class ApiError extends Error {
  constructor(status, message, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const protocolOf = (url) => (url.startsWith('/api/rest') ? 'REST'
  : url.startsWith('/api/soap') ? 'SOAP'
  : url.startsWith('/api/graphql') ? 'GraphQL'
  : url.startsWith('/api/telemetry') ? 'gRPC'
  : 'HTTP');

async function send(method, url, { body, headers, label } = {}) {
  const t0 = performance.now();
  let res;
  try {
    res = await fetch(url, { method, headers, body, credentials: 'same-origin' });
  } catch {
    record({ method, url, label, protocol: protocolOf(url), status: 0, ms: Math.round(performance.now() - t0), bytes: 0 });
    throw new ApiError(0, "API Gateway injoignable");
  }
  const text = await res.text();
  record({ method, url, label, protocol: protocolOf(url), status: res.status, ms: Math.round(performance.now() - t0), bytes: new Blob([text]).size });
  if (res.status === 401 && !url.startsWith('/api/auth/')) onUnauthorized();
  return { res, text };
}

const parse = (text) => {
  try { return text ? JSON.parse(text) : null; } catch { return null; }
};

export async function api(method, url, payload) {
  const { res, text } = await send(method, url, payload === undefined ? {} : {
    body: JSON.stringify(payload), headers: { 'content-type': 'application/json' },
  });
  const data = parse(text);
  if (!res.ok) throw new ApiError(res.status, data?.detail ?? `Erreur HTTP ${res.status}`, data);
  return data;
}

// GraphQL : renvoie aussi les erreurs partielles et la taille de la réponse (argument "bande passante").
export async function gql(query, variables) {
  const label = query.match(/(?:query|mutation)\s+(\w+)/)?.[1] ?? 'query';
  const { res, text } = await send('POST', '/api/graphql', {
    body: JSON.stringify({ query, variables }), headers: { 'content-type': 'application/json' }, label,
  });
  const body = parse(text);
  if (!res.ok) throw new ApiError(res.status, body?.detail ?? `Erreur HTTP ${res.status}`, body);
  if (body?.errors && !body.data) throw new ApiError(200, body.errors[0].message, body);
  return { data: body.data, errors: body.errors ?? [], bytes: new Blob([text]).size };
}

export const SOAP_NS = 'http://smarthealth.tn/ws/dossier-cnam/v1';

export async function soap(operation, bodyXml) {
  const envelope = `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:cnam="${SOAP_NS}">
  <soapenv:Header/>
  <soapenv:Body>
    <cnam:${operation}Request>
${bodyXml}
    </cnam:${operation}Request>
  </soapenv:Body>
</soapenv:Envelope>`;
  const { res, text } = await send('POST', '/api/soap', {
    body: envelope, headers: { 'content-type': 'text/xml; charset=utf-8', SOAPAction: operation }, label: operation,
  });
  if (res.status === 401 || res.status === 403 || res.status === 502) throw new ApiError(res.status, parse(text)?.detail ?? `Erreur HTTP ${res.status}`);
  return { status: res.status, request: envelope, response: text };
}

const xmlEscape = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Construit le contenu XML d'une requête à partir d'un objet (tableaux = éléments répétés).
export function toXml(obj, indent = '      ') {
  return Object.entries(obj).flatMap(([key, value]) => (Array.isArray(value) ? value : [value]).map((v) => (
    v !== null && typeof v === 'object'
      ? `${indent}<cnam:${key}>\n${toXml(v, `${indent}  `)}\n${indent}</cnam:${key}>`
      : `${indent}<cnam:${key}>${xmlEscape(v)}</cnam:${key}>`
  ))).join('\n');
}

// Convertit le Body d'une réponse SOAP en objet JS (éléments répétés -> tableaux).
export function parseSoap(xml) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  const fault = doc.getElementsByTagNameNS('*', 'Fault')[0];
  const body = doc.getElementsByTagNameNS('*', 'Body')[0];
  const convert = (el) => {
    const children = [...el.children];
    if (!children.length) return el.textContent;
    const out = {};
    for (const child of children) {
      const value = convert(child);
      const key = child.localName;
      out[key] = key in out ? [].concat(out[key], value) : value;
    }
    return out;
  };
  if (fault) return { fault: convert(fault) };
  const payload = body?.firstElementChild;
  return { result: payload ? convert(payload) : null };
}
