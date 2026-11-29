// Synthèse de repli, déterministe : utilisée sans clé API, si le LLM est lent ou si sa sortie est invalide.

const DEPARTMENTS = {
  CARDIOLOGIE: 'cardiologie', PNEUMOLOGIE: 'pneumologie', GERIATRIE: 'gériatrie', ENDOCRINOLOGIE: 'endocrinologie', NEPHROLOGIE: 'néphrologie',
};

const ACTIONS = {
  CARDIAC_ARREST: [
    "Guider la réanimation cardio-pulmonaire par téléphone jusqu'à l'arrivée du SAMU",
    'Préparer la salle de déchocage et le défibrillateur',
    'Prévenir le cardiologue de garde',
  ],
  FALL: [
    "Rappeler le patient ou l'aidant pour évaluer la conscience et la douleur",
    'Rechercher un traumatisme crânien ou une fracture du col fémoral',
    'Réévaluer le risque de chute à domicile',
  ],
  RESPIRATORY_DISTRESS: [
    'Oxygénothérapie dès la prise en charge',
    'Position demi-assise, surveillance de la SpO₂',
    'Prévenir le pneumologue de garde',
  ],
  HYPOXEMIA: [
    'Oxygénothérapie dès la prise en charge',
    'Vérifier le capteur de SpO₂ et recontrôler',
    'Rechercher une décompensation respiratoire ou cardiaque',
  ],
  EARLY_WARNING_SCORE: [
    'Évaluation clinique urgente par téléconsultation',
    'Rechercher un sepsis : température, fréquence respiratoire, pression artérielle',
    'Réévaluer le score NEWS2 dans 30 minutes',
  ],
};
const DEFAULT_ACTIONS = ['Évaluation clinique rapide', 'Contrôler les constantes à 15 minutes', 'Informer le médecin traitant'];

const describePatient = (p) => {
  const pathologies = (p.pathologies ?? []).map((x) => x.label.toLowerCase()).join(', ');
  return `Patient${p.sex === 'F' ? 'e' : ''} de ${p.age} ans suivi${p.sex === 'F' ? 'e' : ''} en ${DEPARTMENTS[p.department] ?? p.department.toLowerCase()}${pathologies ? ` (${pathologies})` : ''}.`;
};

const describeVitals = (v) => (v
  ? `Constantes : FC ${Math.round(v.heartRate) || 'non mesurable'}, SpO₂ ${Math.round(v.spo2)} %, FR ${Math.round(v.respiratoryRate)}/min, PA ${v.systolicBp}/${v.diastolicBp} mmHg, T° ${Number(v.temperature).toFixed(1)} °C.`
  : '');

export function interventionSummary(ctx) {
  const priority = ctx.severity === 'CRITICAL' ? 'P1' : 'P2';
  const text = [
    describePatient(ctx.patient),
    `${ctx.alertMessage} (NEWS2 ${ctx.news2}).`,
    describeVitals(ctx.vitals),
    ctx.response ? `Réponse engagée : ${ctx.response}.` : '',
  ].filter(Boolean).join(' ');
  return { text, priority, actions: ACTIONS[ctx.alertType] ?? DEFAULT_ACTIONS };
}

export function patientBriefing(ctx) {
  const level = ctx.risk?.level ?? 'UNKNOWN';
  const priority = level === 'HIGH' ? 'P1' : level === 'MEDIUM' ? 'P2' : 'P3';
  const treatment = (ctx.patient.treatment ?? []).map((t) => t.name).join(', ');
  const text = [
    describePatient(ctx.patient),
    describeVitals(ctx.vitals),
    ctx.risk?.news2 != null ? `Score NEWS2 actuel : ${ctx.risk.news2}.` : '',
    treatment ? `Traitement en cours : ${treatment}.` : '',
    ctx.alerts?.length ? `${ctx.alerts.length} alerte(s) récente(s), la dernière : ${ctx.alerts[0]}.` : 'Aucune alerte récente.',
  ].filter(Boolean).join(' ');
  const actions = priority === 'P3'
    ? ['Poursuivre la télésurveillance', 'Maintenir le traitement en cours', 'Prochain contrôle selon le calendrier prévu']
    : ['Planifier une téléconsultation rapprochée', 'Réévaluer le score NEWS2 dans 30 minutes', 'Vérifier l\'observance du traitement'];
  return { text, priority, actions };
}
