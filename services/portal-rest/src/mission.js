// Mission d'ambulance : base -> domicile du patient -> hôpital -> retour à la base.
// La position est calculée à partir de l'heure de départ : aucune écriture périodique en base.
// shortcut: trajets à vol d'oiseau, sans itinéraire routier ; brancher un moteur de routage (OSRM) pour un vrai tracé.

export const SPEED_KMH = 45;      // vitesse moyenne en ville
const MOBILISATION_MIN = 1;       // départ de l'équipage
const ON_SCENE_MIN = 6;           // prise en charge sur place

const rad = (d) => (d * Math.PI) / 180;
export function haversineKm(a, b) {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const driveMinutes = (from, to) => (haversineKm(from, to) / SPEED_KMH) * 60;

// Durées réelles (minutes) ; `timeScale` accélère la simulation pour la démonstration (×6 : 3 min réelles = 30 s).
export function planMission({ origin, patient, hospital, base }) {
  return [
    { phase: 'EN_ROUTE', from: origin, to: patient, minutes: MOBILISATION_MIN + driveMinutes(origin, patient) },
    { phase: 'ON_SCENE', from: patient, to: patient, minutes: ON_SCENE_MIN },
    { phase: 'TRANSPORT', from: patient, to: hospital, minutes: driveMinutes(patient, hospital) },
    { phase: 'RETURNING', from: hospital, to: base, minutes: driveMinutes(hospital, base) },
  ];
}

export function etaMinutes(plan) {
  return Math.max(1, Math.round(plan[0].minutes));
}

export function positionAt(plan, startedAt, now, timeScale = 1) {
  let elapsedMin = ((now - startedAt) / 60_000) * timeScale;
  for (const segment of plan) {
    if (elapsedMin < segment.minutes) {
      const progress = segment.minutes > 0 ? elapsedMin / segment.minutes : 1;
      return {
        phase: segment.phase,
        progress: Math.round(progress * 1000) / 1000,
        location: {
          lat: segment.from.lat + (segment.to.lat - segment.from.lat) * progress,
          lng: segment.from.lng + (segment.to.lng - segment.from.lng) * progress,
        },
        destination: segment.to,
        phaseRemainingSeconds: Math.ceil(((segment.minutes - elapsedMin) * 60) / timeScale),
      };
    }
    elapsedMin -= segment.minutes;
  }
  const last = plan[plan.length - 1];
  return { phase: 'DONE', progress: 1, location: last.to, destination: last.to, phaseRemainingSeconds: 0 };
}

// Disponible pour une nouvelle mission : au repos, ou sur le chemin du retour.
export const isAvailable = (phase) => phase === 'DONE' || phase === 'RETURNING';
