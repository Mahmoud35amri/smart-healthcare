// Composants et libellés partagés.

export const DEPARTMENTS = {
  CARDIOLOGIE: 'Cardiologie', PNEUMOLOGIE: 'Pneumologie', GERIATRIE: 'Gériatrie',
  ENDOCRINOLOGIE: 'Endocrinologie', NEPHROLOGIE: 'Néphrologie',
};

export const RISK = {
  HIGH: { label: 'Élevé', tone: 'crit' },
  MEDIUM: { label: 'Moyen', tone: 'warn' },
  LOW_MEDIUM: { label: 'Faible-moyen', tone: 'watch' },
  LOW: { label: 'Faible', tone: 'ok' },
  UNKNOWN: { label: 'Inconnu', tone: 'dim' },
};

export const CONSCIOUSNESS = {
  ALERT: 'Éveillé', CONFUSED: 'Confus', VOICE: 'Réagit à la voix', PAIN: 'Réagit à la douleur', UNRESPONSIVE: 'Inconscient',
};

export const ALERT_TYPES = {
  CARDIAC_ARREST: 'Arrêt cardiaque', FALL: 'Chute', HYPOXEMIA: 'Hypoxémie', RESPIRATORY_DISTRESS: 'Détresse respiratoire',
  HYPOTENSION: 'Hypotension', TACHYCARDIA: 'Tachycardie', BRADYCARDIA: 'Bradycardie', HYPERTHERMIA: 'Hyperthermie',
  EARLY_WARNING_SCORE: 'Score NEWS2',
};

export const SCENARIOS = [
  ['SCENARIO_CARDIAC_ARREST', 'Arrêt cardiaque'],
  ['SCENARIO_RESPIRATORY_DISTRESS', 'Détresse respiratoire'],
  ['SCENARIO_FALL', 'Chute à domicile'],
  ['SCENARIO_SEPSIS', 'Sepsis (dégradation lente)'],
  ['SCENARIO_NORMAL', 'Retour à la normale'],
];

export const strip = (value, prefix) => (value ?? '').replace(prefix, '');

export const fmtTime = (iso) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const fmtDate = (iso) => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
export const fmtDateTime = (iso) => new Date(iso).toLocaleString('fr-FR', {
  weekday: 'short', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
});
export const fmtTND = (n) => `${Number(n).toLocaleString('fr-FR', { minimumFractionDigits: 3, maximumFractionDigits: 3 })} TND`;
export const fmtBytes = (n) => (n < 1024 ? `${n} o` : `${(n / 1024).toFixed(1)} Ko`);

const ICONS = {
  pulse: 'M3 12h4l2-6 4 12 2-6h6',
  flow: 'M4 5h5v4H4zM15 15h5v4h-5zM9 7h3a2 2 0 0 1 2 2v6a2 2 0 0 0 2 2',
  folder: 'M3 6h6l2 2h10v11H3z',
  shield: 'M12 3l7 3v5c0 5-3.5 8-7 10-3.5-2-7-5-7-10V6z M9 12l2 2 4-4',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21c1-4 4.5-6 8-6s7 2 8 6',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  logout: 'M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10',
  sound: 'M4 9h4l5-4v14l-5-4H4zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11',
  mute: 'M4 9h4l5-4v14l-5-4H4zM17 9l4 6M21 9l-4 6',
  terminal: 'M3 5h18v14H3zM7 9l3 3-3 3M12 15h5',
  refresh: 'M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7',
  alert: 'M12 3l10 18H2zM12 10v5M12 18v.01',
  close: 'M6 6l12 12M18 6L6 18',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  ambulance: 'M3 7h11v9H3zM14 10h4l3 3v3h-7zM6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8.5 9.5v4M6.5 11.5h4',
  ai: 'M9 3h6M12 3v3M5 9h14v10H5zM9 13h.01M15 13h.01M9 16h6M2 13v2M22 13v2',
  pause: 'M8 5v14M16 5v14',
  play: 'M7 5l12 7-12 7z',
  external: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
};

// Marque Smart Health : croix médicale traversée par un tracé de pouls.
export function BrandMark({ size = 32 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className="brand-mark">
      <rect width="48" height="48" rx="12" fill="#22D3EE" />
      <path d="M18 7h12v11h11v12H30v11H18V30H7V18h11z" fill="#0E7490" />
      <path d="M7 24h10l3-7 4.5 15 3.5-8h13" fill="none" stroke="#fff" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Icon({ name, size = 18 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={ICONS[name]} />
    </svg>
  );
}

export const ProtocolTag = ({ protocol }) => (
  <span className={`ptag ptag-${protocol.toLowerCase().replace(/\W+/g, '')}`}>{protocol}</span>
);

export function RiskBadge({ level = 'UNKNOWN', news2 }) {
  const risk = RISK[level] ?? RISK.UNKNOWN;
  return (
    <span className={`risk risk-${risk.tone}`} title={`Score NEWS2 ${news2 ?? '—'} — risque ${risk.label.toLowerCase()}`}>
      <b>{news2 ?? '—'}</b>
      <span>NEWS2 · {risk.label}</span>
    </span>
  );
}

export const Led = ({ status, label }) => <span className={`led led-${status === 'UP' ? 'up' : 'down'}`} title={label} />;

export function Panel({ title, extra, children, className = '' }) {
  return (
    <section className={`panel ${className}`}>
      {(title || extra) && (
        <header className="panel-head">
          <h3>{title}</h3>
          {extra}
        </header>
      )}
      {children}
    </section>
  );
}

export const Empty = ({ title, children }) => (
  <div className="empty">
    <p className="empty-title">{title}</p>
    {children && <div className="empty-body">{children}</div>}
  </div>
);

// ---- Affichage des messages bruts (XML SOAP, JSON, requêtes GraphQL) ----
const escapeHtml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function prettyXml(xml) {
  let depth = 0;
  return xml.trim().replace(/>\s*</g, '>\n<').split('\n').map((line) => {
    if (/^<\//.test(line)) depth = Math.max(depth - 1, 0);
    const out = '  '.repeat(depth) + line;
    if (/^<[^!?/]/.test(line) && !/\/>$/.test(line) && !/<\/[^>]+>$/.test(line)) depth += 1;
    return out;
  }).join('\n');
}

function highlight(text, kind) {
  const html = escapeHtml(text);
  if (kind === 'xml') {
    return html
      .replace(/([\w:-]+)=("[^"]*")/g, '<span class="tok-attr">$1</span>=<span class="tok-str">$2</span>')
      .replace(/(&lt;\/?)([\w:.-]+)/g, '$1<span class="tok-tag">$2</span>');
  }
  return html.replace(/("(?:[^"\\]|\\.)*")(\s*:)?|\b(-?\d+(?:\.\d+)?)\b|\b(true|false|null)\b/g, (m, str, colon, num, lit) => {
    if (str) return colon ? `<span class="tok-key">${str}</span>${colon}` : `<span class="tok-str">${str}</span>`;
    if (num) return `<span class="tok-num">${num}</span>`;
    return `<span class="tok-lit">${lit}</span>`;
  });
}

export function Code({ text, kind, className = '' }) {
  if (!text) return <pre className={`code code-empty ${className}`}>Aucun message</pre>;
  const isXml = (kind ?? (text.trim().startsWith('<') ? 'xml' : 'json')) === 'xml';
  const body = isXml ? prettyXml(text) : text;
  // Contenu échappé avant coloration : aucune donnée serveur n'est injectée telle quelle.
  return <pre className={`code ${className}`} dangerouslySetInnerHTML={{ __html: highlight(body, isXml ? 'xml' : 'json') }} />;
}
