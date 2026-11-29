// Évolution des constantes vitales selon le scénario clinique injecté par la centrale.
// `t` = secondes écoulées depuis le début du scénario ; chaque scénario revient à la normale après `duration`.

const lerp = (from, to, k) => from + (to - from) * k;
const ramp = (t, seconds) => Math.min(Math.max(t / seconds, 0), 1);
const jitter = (amp) => (Math.random() * 2 - 1) * amp;

const SCENARIOS = {
  SCENARIO_NORMAL: { duration: Infinity, at: () => ({}) },

  SCENARIO_CARDIAC_ARREST: {
    duration: 45,
    at: (b, t) => ({
      rhythm: t < 25 ? 'vf' : 'asystole',
      heartRate: 0,
      spo2: Math.max(b.spo2 - t * 1.2, 55),
      respiratoryRate: t < 8 ? 5 : 0,
      systolicBp: 50,
      diastolicBp: 25,
      consciousness: 'CONSCIOUSNESS_UNRESPONSIVE',
    }),
  },

  SCENARIO_RESPIRATORY_DISTRESS: {
    duration: 50,
    at: (b, t) => {
      const k = ramp(t, 20);
      return {
        heartRate: lerp(b.heartRate, 124, k),
        spo2: lerp(b.spo2, 82, k),
        respiratoryRate: lerp(b.respiratoryRate, 34, k),
        systolicBp: b.systolicBp + 12 * k,
        consciousness: k > 0.8 ? 'CONSCIOUSNESS_CONFUSED' : b.consciousness,
      };
    },
  },

  SCENARIO_FALL: {
    duration: 25,
    at: (b, t) => ({
      accelMagnitude: t < 1.5 ? 3.4 : 1,
      heartRate: b.heartRate + (t < 15 ? 22 : 8),
    }),
  },

  // Détérioration progressive : le score NEWS2 franchit "moyen" puis "élevé" — l'escalade est automatique.
  SCENARIO_SEPSIS: {
    duration: 100,
    at: (b, t) => {
      const k = ramp(t, 70);
      return {
        heartRate: lerp(b.heartRate, 128, k),
        respiratoryRate: lerp(b.respiratoryRate, 27, k),
        temperature: lerp(b.temperature, 39.7, k),
        systolicBp: lerp(b.systolicBp, 88, k),
        diastolicBp: lerp(b.diastolicBp, 52, k),
        spo2: lerp(b.spo2, 92, k),
        consciousness: k > 0.85 ? 'CONSCIOUSNESS_CONFUSED' : b.consciousness,
      };
    },
  },
};

export const isFinished = (scenario, t) => t >= (SCENARIOS[scenario] ?? SCENARIOS.SCENARIO_NORMAL).duration;

export function vitalsAt(scenario, t, baseline) {
  const v = { rhythm: 'sinus', accelMagnitude: 1, ...baseline, ...(SCENARIOS[scenario] ?? SCENARIOS.SCENARIO_NORMAL).at(baseline, t) };
  const round1 = (x) => Math.round(x * 10) / 10;
  return {
    rhythm: v.rhythm,
    heartRate: v.heartRate > 0 ? round1(v.heartRate + jitter(1.5)) : 0,
    spo2: round1(Math.min(v.spo2 + jitter(0.4), 100)),
    respiratoryRate: v.respiratoryRate > 0 ? round1(v.respiratoryRate + jitter(0.6)) : 0,
    temperature: Math.round((v.temperature + jitter(0.04)) * 100) / 100,
    systolicBp: Math.round(v.systolicBp + jitter(2)),
    diastolicBp: Math.round(v.diastolicBp + jitter(2)),
    accelMagnitude: Math.round((v.accelMagnitude + jitter(0.03)) * 100) / 100,
    consciousness: v.consciousness,
  };
}
