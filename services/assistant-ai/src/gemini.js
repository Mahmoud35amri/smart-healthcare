// Appel à Google Gemini (generateContent) avec sortie JSON contrainte par un schéma, puis validation stricte.
const API_KEY = process.env.GEMINI_API_KEY ?? '';
// flash-lite : ~1 s de latence sur l'offre gratuite, quand flash dépasse souvent 30 s (mesuré le 2026-11-29).
export const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'; // || : une variable vide garde le défaut
const TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS ?? 9000);
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

export const geminiConfigured = () => API_KEY.length > 0;

// Budget d'appels au LLM sur une minute glissante. Au-delà, l'appelant se replie sur les règles cliniques :
// un visiteur (ou un script) ne peut pas épuiser le quota de la clé ni faire grimper la facture.
export function createBudget(limit, windowMs = 60_000) {
  const calls = [];
  return (now = Date.now()) => {
    while (calls.length && now - calls[0] >= windowMs) calls.shift();
    if (calls.length >= limit) return false;
    calls.push(now);
    return true;
  };
}

const SYSTEM = `Tu es l'assistant de régulation médicale d'une plateforme de télésurveillance à domicile (Tunisie).
Données fictives de démonstration, pseudonymisées. Rédige en français, ton clinique, sans jargon inutile.
- "text" : 2 à 4 phrases : situation, éléments de gravité, ce qui est déjà engagé.
- "priority" : P1 urgence vitale, P2 urgence relative, P3 non urgent.
- "actions" : 2 à 4 actions de régulation concrètes et courtes.
Ne pose pas de diagnostic définitif, ne prescris pas de médicament nominatif, n'invente aucune donnée absente du contexte.`;

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    text: { type: 'STRING' },
    priority: { type: 'STRING', enum: ['P1', 'P2', 'P3'] },
    actions: { type: 'ARRAY', items: { type: 'STRING' } },
  },
  required: ['text', 'priority', 'actions'],
};

// La sortie d'un LLM est une donnée externe : rien n'est utilisé sans être validé.
export function validate(output) {
  const ok = output
    && typeof output.text === 'string' && output.text.trim().length >= 20 && output.text.length <= 900
    && ['P1', 'P2', 'P3'].includes(output.priority)
    && Array.isArray(output.actions) && output.actions.length >= 1
    && output.actions.every((a) => typeof a === 'string' && a.trim().length > 0 && a.length <= 200);
  return ok ? { text: output.text.trim(), priority: output.priority, actions: output.actions.slice(0, 4).map((a) => a.trim()) } : null;
}

export async function generate(task, context) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM }] },
      contents: [{ role: 'user', parts: [{ text: `${task}\n\nContexte (JSON) :\n${JSON.stringify(context)}` }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: 700, responseMimeType: 'application/json', responseSchema: SCHEMA },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const body = await res.json();
  const raw = body.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  const parsed = validate(JSON.parse(raw));
  if (!parsed) throw new Error('sortie Gemini invalide');
  return parsed;
}
