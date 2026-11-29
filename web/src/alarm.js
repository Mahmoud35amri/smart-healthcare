// Alarmes sonores : motif "haute priorité" (3 + 2 impulsions) inspiré de la norme IEC 60601-1-8.
const PATTERNS = {
  CRITICAL: { freq: 880, at: [0, 0.18, 0.36, 0.9, 1.08] },
  WARNING: { freq: 660, at: [0, 0.25, 0.5] },
};

let context = null;
let muted = false;
let lastPlayed = 0;

try { muted = localStorage.getItem('sh-muted') === '1'; } catch { /* stockage indisponible */ }

export const isMuted = () => muted;

export function setMuted(value) {
  muted = value;
  try { localStorage.setItem('sh-muted', value ? '1' : '0'); } catch { /* stockage indisponible */ }
}

export function alarm(severity) {
  const pattern = PATTERNS[severity];
  if (muted || !pattern || Date.now() - lastPlayed < 2500) return;
  lastPlayed = Date.now();
  try {
    context ??= new AudioContext();
    const t0 = context.currentTime + 0.02;
    for (const offset of pattern.at) {
      const osc = context.createOscillator();
      const gain = context.createGain();
      osc.type = 'triangle';
      osc.frequency.value = pattern.freq;
      gain.gain.setValueAtTime(0.0001, t0 + offset);
      gain.gain.exponentialRampToValueAtTime(0.18, t0 + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + offset + 0.14);
      osc.connect(gain).connect(context.destination);
      osc.start(t0 + offset);
      osc.stop(t0 + offset + 0.16);
    }
  } catch {
    // Audio bloqué par le navigateur tant qu'il n'y a pas eu d'interaction : l'alarme visuelle reste active.
  }
}
