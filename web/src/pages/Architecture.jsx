import { Panel, ProtocolTag } from '../ui.jsx';

const H = 58;
const NODES = {
  web: { x: 20, y: 250, w: 170, label: 'Client web', sub: 'React · PWA · nginx :8088' },
  gateway: { x: 235, y: 250, w: 200, label: 'API Gateway', sub: 'JWT · rôles · quotas :3000', health: 'gateway' },
  soap: { x: 495, y: 25, w: 215, label: 'Dossier & CNAM', sub: 'SOAP 1.1 · WSDL :8001', health: 'insurance-soap' },
  rest: { x: 495, y: 130, w: 215, label: 'Portail & régulation', sub: 'REST · OpenAPI :8002', health: 'portal-rest' },
  graphql: { x: 495, y: 235, w: 215, label: 'Tableau de bord', sub: 'GraphQL · SSE :8003', health: 'dashboard-graphql' },
  grpc: { x: 495, y: 340, w: 215, label: 'Télémétrie', sub: 'gRPC · HTTP/2 :50051', health: 'telemetry-grpc' },
  ia: { x: 495, y: 445, w: 215, label: 'Assistant IA', sub: 'REST · Gemini :8005', health: 'assistant-ai' },
  orchestrator: { x: 775, y: 130, w: 205, label: 'Orchestrateur', sub: 'Workflow urgence :8004', health: 'orchestrator' },
  iot: { x: 775, y: 340, w: 205, label: 'Capteurs IoT', sub: 'Flux gRPC bidirectionnel', health: 'iot-sensors' },
  postgres: { x: 775, y: 445, w: 205, label: 'PostgreSQL', sub: '5 bases · 1 rôle/service', health: 'postgres' },
  jaeger: { x: 20, y: 445, w: 170, label: 'Jaeger', sub: 'Traces OTLP · :16686', health: 'jaeger' },
};

// [de, vers, nature, sortie, entrée]
const EDGES = [
  ['web', 'gateway', 'http', 'right', 'left'],
  ['gateway', 'soap', 'soap', 'right', 'left'],
  ['gateway', 'rest', 'rest', 'right', 'left'],
  ['gateway', 'graphql', 'graphql', 'right', 'left'],
  ['gateway', 'grpc', 'grpc', 'right', 'left'],
  ['orchestrator', 'soap', 'soap', 'left', 'right'],
  ['orchestrator', 'rest', 'rest', 'left', 'right'],
  ['orchestrator', 'graphql', 'graphql', 'left', 'right'],
  ['orchestrator', 'ia', 'ia', 'left', 'right'],
  ['grpc', 'orchestrator', 'grpc', 'right', 'bottom'],
  ['iot', 'grpc', 'grpc', 'left', 'right'],
  ['graphql', 'ia', 'ia', 'left', 'left'],
];

const anchor = (n, side) => ({
  left: [n.x, n.y + H / 2], right: [n.x + n.w, n.y + H / 2], top: [n.x + n.w / 2, n.y], bottom: [n.x + n.w / 2, n.y + H],
}[side]);

const DOCS = [
  ['OpenAPI 3 — Swagger UI', '/api/docs/rest/', 'REST', 'Portail patient et régulation, testable en direct'],
  ['WSDL', '/api/docs/dossier-cnam.wsdl', 'SOAP', '6 opérations document/literal, SOAP Faults'],
  ['SDL GraphQL', '/api/docs/dashboard.graphql', 'GraphQL', 'Requêtes, mutations, souscription, synthèse IA'],
  ['GraphiQL', '/api/graphql', 'GraphQL', 'Explorateur interactif (personnel soignant)'],
  ['Protocol Buffers', '/api/docs/telemetry.proto', 'gRPC', 'Unaire, flux serveur, flux bidirectionnel'],
  ['OpenAPI de l\'assistant IA', '/api/docs/assistant-openapi.yaml', 'IA', 'Contrat interne, sortie du LLM validée'],
];

const PATTERNS = [
  ['API Gateway', 'Point d\'entrée unique : JWT, rôles, quotas, identifiant de corrélation, médiation gRPC → SSE'],
  ['Orchestration', 'Processus métier gRPC → SOAP → REST → SOAP → GraphQL → IA piloté par un service dédié'],
  ['Base par service', 'PostgreSQL : une base et un rôle par service, aucun accès croisé entre bases'],
  ['Traçage distribué', 'OpenTelemetry dans chaque service, une trace Jaeger par workflow d\'urgence'],
  ['Résilience', 'Délais, nouvelles tentatives avec backoff, replis par étape, mode dégradé'],
  ['Idempotence', 'Fiche d\'intervention unique par workflow : une nouvelle tentative ne crée pas de doublon'],
  ['IA avec garde-fous', 'Données pseudonymisées, sortie JSON validée, repli déterministe par règles'],
  ['Contrat d\'abord', 'OpenAPI valide les requêtes, WSDL / SDL / .proto décrivent chaque interface'],
];

export default function Architecture({ health, user }) {
  const byName = new Map((health?.services ?? []).map((s) => [s.name, s]));
  const up = (node) => !node.health || byName.get(node.health)?.status === 'UP';
  const staff = user.role !== 'patient';
  const jaeger = health?.links?.jaeger;

  return (
    <div className="architecture">
      <Panel title="Carte des microservices" extra={<span className="dim mono">{health ? `sondée à ${new Date(health.checkedAt).toLocaleTimeString('fr-FR')}` : 'gateway injoignable'}</span>}>
        <svg className="arch-map" viewBox="0 0 1000 525" role="img" aria-label="Architecture microservices et état de santé de chaque service">
          <defs>
            <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M0 0L10 5L0 10z" fill="context-stroke" />
            </marker>
          </defs>
          {EDGES.map(([from, to, kind, out, inn]) => {
            const [x1, y1] = anchor(NODES[from], out);
            const [x2, y2] = anchor(NODES[to], inn);
            const dx = Math.max(Math.abs(x2 - x1) / 2, 40);
            const c1 = out === 'bottom' ? [x1, y1 + 70] : [x1 + (out === 'left' ? -dx : dx), y1];
            const c2 = inn === 'bottom' ? [x2, y2 + 70] : [x2 + (inn === 'left' ? -dx : dx), y2];
            const alive = up(NODES[from]) && up(NODES[to]);
            return (
              <path key={`${from}-${to}`} className={`edge edge-${kind} ${alive ? 'alive' : 'dead'}`} markerEnd="url(#arrow)"
                d={`M${x1} ${y1} C${c1[0]} ${c1[1]} ${c2[0]} ${c2[1]} ${x2} ${y2}`} />
            );
          })}
          {Object.entries(NODES).map(([key, n]) => {
            const s = byName.get(n.health);
            const ok = up(n);
            return (
              <g key={key} className={`node ${ok ? 'up' : 'down'}`}>
                <rect x={n.x} y={n.y} width={n.w} height={H} rx="8" />
                <circle cx={n.x + 16} cy={n.y + 19} r="5" className="node-led" />
                <text x={n.x + 28} y={n.y + 24} className="node-title">{n.label}</text>
                <text x={n.x + 14} y={n.y + 44} className="node-sub">{n.sub}</text>
                {s?.latencyMs != null && key !== 'gateway' && <text x={n.x + n.w - 10} y={n.y + 24} textAnchor="end" className="node-lat">{s.latencyMs} ms</text>}
                {!ok && <text x={n.x + n.w / 2} y={n.y + H + 16} textAnchor="middle" className="node-down">Hors ligne</text>}
              </g>
            );
          })}
        </svg>
      </Panel>

      <div className="arch-grid">
        <Panel title="Supervision">
          <table className="health-table">
            <thead><tr><th>Service</th><th>Protocole</th><th>État</th><th>Latence</th><th>Détail</th></tr></thead>
            <tbody>
              {(health?.services ?? []).map((s) => (
                <tr key={s.name}>
                  <td><b>{s.label}</b><br /><span className="mono dim">{s.name}</span></td>
                  <td>{s.protocol}</td>
                  <td className={s.status === 'UP' ? 'ok-text' : 'crit-text'}><b>{s.status === 'UP' ? 'En service' : 'Hors ligne'}</b></td>
                  <td className="mono">{s.latencyMs != null ? `${s.latencyMs} ms` : '—'}</td>
                  <td className="dim">{s.detail}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        <Panel title="Documentation des contrats">
          <ul className="docs">
            {DOCS.filter(([, href]) => staff || href !== '/api/graphql').map(([label, href, protocol, desc]) => (
              <li key={href}>
                <a href={href} target="_blank" rel="noreferrer"><ProtocolTag protocol={protocol} /><b>{label}</b></a>
                <span className="dim">{desc}</span>
              </li>
            ))}
            {staff && jaeger && (
              <li>
                <a href={jaeger} target="_blank" rel="noreferrer"><ProtocolTag protocol="OTLP" /><b>Jaeger — traces distribuées</b></a>
                <span className="dim">Chaque workflow d'urgence est une trace traversant tous les services</span>
              </li>
            )}
          </ul>
        </Panel>

        <Panel title="Patrons d'architecture mis en œuvre" className="patterns">
          <dl>
            {PATTERNS.map(([name, desc]) => (
              <div key={name}><dt>{name}</dt><dd>{desc}</dd></div>
            ))}
          </dl>
        </Panel>
      </div>
    </div>
  );
}
