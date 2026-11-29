// Synthèse d'un tracé ECG : complexe PQRST modélisé par une somme de gaussiennes,
// fibrillation ventriculaire (FV) et asystolie pour le scénario d'arrêt cardiaque.

// [position dans le cycle cardiaque (0..1), amplitude en mV, largeur]
const WAVES = [
  [0.18, 0.12, 0.022],  // P
  [0.335, -0.1, 0.009], // Q
  [0.36, 1.15, 0.011],  // R
  [0.385, -0.22, 0.01], // S
  [0.62, 0.32, 0.04],   // T
];

const pqrst = (x) => WAVES.reduce((sum, [mu, amp, w]) => sum + amp * Math.exp(-((x - mu) ** 2) / (2 * w * w)), 0);
const TAU = 2 * Math.PI;

function sampleMv(rhythm, t, phase) {
  const noise = (Math.random() - 0.5) * 0.02;
  if (rhythm === 'vf') {
    return 0.45 * Math.sin(TAU * 5.2 * t) * (0.6 + 0.4 * Math.sin(TAU * 0.7 * t)) + 0.15 * Math.sin(TAU * 8.3 * t + 1) + noise;
  }
  if (rhythm === 'asystole') return 0.03 * Math.sin(TAU * 0.3 * t) + noise * 1.5;
  return pqrst(phase) + 0.04 * Math.sin(TAU * 0.25 * t) + noise;
}

// Renvoie `count` échantillons en microvolts ; `phase` assure la continuité d'un paquet à l'autre.
export function ecgChunk({ rhythm, heartRate, phase, t0, count, sampleRate }) {
  const samples = new Array(count);
  let p = phase;
  for (let i = 0; i < count; i++) {
    p = (p + heartRate / 60 / sampleRate) % 1;
    samples[i] = Math.round(sampleMv(rhythm, t0 + i / sampleRate, p) * 1000);
  }
  return { samples, phase: p };
}
