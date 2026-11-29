// Évaluation clinique d'une mesure : score NEWS2 (Royal College of Physicians, 2017) + règles d'alerte.
// shortcut: patient supposé à l'air ambiant (pas de point "oxygène") et SpO2 en échelle 1 ; ajouter ces champs au capteur si besoin.

export const SEVERITY_RANK = { SEVERITY_INFO: 0, SEVERITY_WARNING: 1, SEVERITY_CRITICAL: 2 };

const band = (value, bands) => bands.find(([max]) => value <= max)[1];

export function news2(v) {
  const points = [
    band(Math.round(v.respiratoryRate), [[8, 3], [11, 1], [20, 0], [24, 2], [Infinity, 3]]),
    band(Math.round(v.spo2), [[91, 3], [93, 2], [95, 1], [Infinity, 0]]),
    band(v.systolicBp, [[90, 3], [100, 2], [110, 1], [219, 0], [Infinity, 3]]),
    band(Math.round(v.heartRate), [[40, 3], [50, 1], [90, 0], [110, 1], [130, 2], [Infinity, 3]]),
    v.consciousness === 'CONSCIOUSNESS_ALERT' ? 0 : 3,
    band(Math.round(v.temperature * 10) / 10, [[35, 3], [36, 1], [38, 0], [39, 1], [Infinity, 2]]),
  ];
  const score = points.reduce((sum, p) => sum + p, 0);
  const risk =
    score >= 7 ? 'RISK_HIGH'
    : score >= 5 ? 'RISK_MEDIUM'
    : points.includes(3) ? 'RISK_LOW_MEDIUM'
    : 'RISK_LOW';
  return { news2: score, risk };
}

const hr = (v) => Math.round(v.heartRate);

const RULES = [
  {
    type: 'ALERT_TYPE_CARDIAC_ARREST', severity: 'SEVERITY_CRITICAL',
    when: (v) => v.heartRate < 30 || v.heartRate > 220,
    message: (v) => (v.heartRate < 1
      ? 'Arrêt cardio-circulatoire suspecté : aucune activité cardiaque organisée'
      : `Arrêt cardio-circulatoire suspecté (FC ${hr(v)} bpm)`),
  },
  {
    type: 'ALERT_TYPE_FALL', severity: 'SEVERITY_CRITICAL',
    when: (v) => v.accelMagnitude >= 2.5,
    message: (v) => `Chute détectée (impact ${v.accelMagnitude.toFixed(1)} g)`,
  },
  {
    type: 'ALERT_TYPE_HYPOXEMIA', severity: 'SEVERITY_CRITICAL',
    when: (v) => v.spo2 < 85,
    message: (v) => `Hypoxémie sévère (SpO₂ ${Math.round(v.spo2)} %)`,
  },
  {
    type: 'ALERT_TYPE_RESPIRATORY_DISTRESS', severity: 'SEVERITY_CRITICAL',
    when: (v) => v.respiratoryRate >= 30,
    message: (v) => `Détresse respiratoire (FR ${Math.round(v.respiratoryRate)}/min)`,
  },
  {
    type: 'ALERT_TYPE_HYPOTENSION', severity: 'SEVERITY_WARNING',
    when: (v) => v.systolicBp < 90 && v.heartRate >= 30,
    message: (v) => `Hypotension (PAS ${v.systolicBp} mmHg)`,
  },
  {
    type: 'ALERT_TYPE_TACHYCARDIA', severity: 'SEVERITY_WARNING',
    when: (v) => v.heartRate > 130 && v.heartRate <= 220,
    message: (v) => `Tachycardie (FC ${hr(v)} bpm)`,
  },
  {
    type: 'ALERT_TYPE_BRADYCARDIA', severity: 'SEVERITY_WARNING',
    when: (v) => v.heartRate >= 30 && v.heartRate < 45,
    message: (v) => `Bradycardie (FC ${hr(v)} bpm)`,
  },
  {
    type: 'ALERT_TYPE_HYPERTHERMIA', severity: 'SEVERITY_WARNING',
    when: (v) => v.temperature >= 39.5,
    message: (v) => `Hyperthermie (${v.temperature.toFixed(1)} °C)`,
  },
];

export function assess(vitals) {
  const { news2: score, risk } = news2(vitals);
  const alerts = RULES.filter((r) => r.when(vitals))
    .map((r) => ({ type: r.type, severity: r.severity, message: r.message(vitals) }));
  if (score >= 5) {
    alerts.push({
      type: 'ALERT_TYPE_EARLY_WARNING_SCORE',
      severity: score >= 7 ? 'SEVERITY_CRITICAL' : 'SEVERITY_WARNING',
      message: score >= 7
        ? `Score NEWS2 = ${score} : risque clinique élevé, réponse d'urgence requise`
        : `Score NEWS2 = ${score} : risque moyen, évaluation clinique urgente`,
    });
  }
  return { news2: score, risk, alerts };
}
