// Données cliniques propres au tableau de bord : dossier médical et historique de soins.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const DAY_MS = 86_400_000;

export const PATIENTS = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/patients.json'), 'utf8'))
  .map(({ id, firstName, lastName, birthDate, sex, bloodGroup, department, pathologies, treatment, attendingDoctorId }) => ({
    id, firstName, lastName, birthDate, sex, bloodGroup, department, pathologies, treatment, attendingDoctorId,
  }));

export const PATIENTS_BY_ID = new Map(PATIENTS.map((p) => [p.id, p]));

const CARE = {
  CONSULTATION: { cost: 60, labels: ['Consultation de suivi', 'Consultation spécialisée', 'Bilan annuel'] },
  TELECONSULTATION: { cost: 45, labels: ['Téléconsultation de suivi', 'Téléconsultation résultats'] },
  HOSPITALISATION: { cost: 450, labels: ['Hospitalisation de jour', 'Hospitalisation (2 nuits)'] },
  BIOLOGIE: { cost: 21, labels: ['Bilan sanguin complet', 'Ionogramme', 'HbA1c', 'Bilan lipidique'] },
  IMAGERIE: { cost: 90, labels: ['Échographie', 'Radiographie thoracique', 'Scanner'] },
  URGENCE: { cost: 80, labels: ['Passage aux urgences'] },
};
const WEIGHTS = ['CONSULTATION', 'CONSULTATION', 'CONSULTATION', 'BIOLOGIE', 'BIOLOGIE', 'BIOLOGIE', 'TELECONSULTATION', 'TELECONSULTATION', 'IMAGERIE', 'HOSPITALISATION', 'URGENCE'];

// PRNG déterministe : l'historique d'un patient est identique à chaque démarrage.
function mulberry32(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildHistory(patient) {
  const rand = mulberry32(Number(patient.id.slice(4)));
  const count = 14 + Math.floor(rand() * 10);
  return Array.from({ length: count }, (_, i) => {
    const type = WEIGHTS[Math.floor(rand() * WEIGHTS.length)];
    const { cost, labels } = CARE[type];
    return {
      id: `${patient.id}-SOIN-${i + 1}`,
      date: new Date(Date.now() - Math.floor(rand() * 540 + 1) * DAY_MS).toISOString().slice(0, 10),
      type,
      label: labels[Math.floor(rand() * labels.length)],
      department: patient.department,
      cost: Math.round(cost * (0.85 + rand() * 0.4) * 1000) / 1000,
    };
  }).sort((a, b) => b.date.localeCompare(a.date));
}

export const CARE_HISTORY = new Map(PATIENTS.map((p) => [p.id, buildHistory(p)]));

const GROUP_KEY = { TYPE: (e) => e.type, MONTH: (e) => e.date.slice(0, 7), YEAR: (e) => e.date.slice(0, 4) };

export function summarize(events, groupBy) {
  const buckets = new Map();
  for (const e of events) {
    const key = GROUP_KEY[groupBy](e);
    const b = buckets.get(key) ?? { key, count: 0, totalCost: 0 };
    buckets.set(key, { key, count: b.count + 1, totalCost: Math.round((b.totalCost + e.cost) * 1000) / 1000 });
  }
  return [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key));
}

export function ageOf(birthDate) {
  const b = new Date(birthDate);
  const now = new Date();
  return now.getFullYear() - b.getFullYear() - (now < new Date(now.getFullYear(), b.getMonth(), b.getDate()) ? 1 : 0);
}
