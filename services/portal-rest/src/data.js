// Données propres au portail : médecins, ambulances, ordonnances, rendez-vous et grille de créneaux.
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const DAY_MS = 86_400_000;
const TZ = '+01:00'; // Africa/Tunis, sans heure d'été
const SLOT_TIMES = ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30', '14:00', '14:30', '15:00', '15:30', '16:00', '16:30'];
export const SLOT_MINUTES = 30;
export const HOSPITAL = { id: 'HOP-01', name: 'CHU Smart Health — Tunis', location: { lat: 36.8066, lng: 10.1606 } };

export const DOCTORS = [
  { id: 'DOC-01', firstName: 'Sami', lastName: 'Bouaziz', specialty: 'Cardiologie', onCall: false },
  { id: 'DOC-02', firstName: 'Ines', lastName: 'Chaabane', specialty: 'Pneumologie', onCall: false },
  { id: 'DOC-03', firstName: 'Karim', lastName: 'Ayari', specialty: 'Gériatrie', onCall: false },
  { id: 'DOC-04', firstName: 'Hela', lastName: 'Mejri', specialty: 'Néphrologie', onCall: false },
  { id: 'DOC-05', firstName: 'Nour', lastName: 'Ferchichi', specialty: 'Endocrinologie', onCall: false },
  { id: 'DOC-06', firstName: 'Walid', lastName: 'Khelifi', specialty: "Médecine d'urgence", onCall: true },
];

export const AMBULANCES = [
  { id: 'AMB-01', callSign: 'SAMU 01', base: 'Tunis Centre', crew: ['Dr. Mehdi Saidi', 'Inf. Rania Bouzid'], location: { lat: 36.8065, lng: 10.1815 } },
  { id: 'AMB-02', callSign: 'SAMU 02', base: 'Ariana', crew: ['Dr. Olfa Masmoudi', 'Amb. Hatem Riahi'], location: { lat: 36.8625, lng: 10.1956 } },
  { id: 'AMB-03', callSign: 'SAMU 03', base: 'Ben Arous', crew: ['Dr. Anis Zouari', 'Inf. Sarra Ghanmi'], location: { lat: 36.7472, lng: 10.2333 } },
  { id: 'AMB-04', callSign: 'SMUR 04', base: 'La Marsa', crew: ['Dr. Yosra Belhadj', 'Amb. Fares Toumi'], location: { lat: 36.8892, lng: 10.3229 } },
];

export const doctorName = (id) => {
  const d = DOCTORS.find((doc) => doc.id === id);
  return d ? `Dr. ${d.firstName} ${d.lastName}` : null;
};

export const tunisToday = () => new Date(Date.now() + 3_600_000).toISOString().slice(0, 10);
const addDays = (isoDay, n) => new Date(Date.parse(`${isoDay}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
const isWeekday = (isoDay) => ![0, 6].includes(new Date(`${isoDay}T12:00:00Z`).getUTCDay());

// Grille théorique de créneaux d'un jour ouvré (lundi-vendredi).
export function slotGrid(fromDay, days) {
  const result = [];
  for (let i = 0; i < days; i++) {
    const day = addDays(fromDay, i);
    if (!isWeekday(day)) continue;
    for (const time of SLOT_TIMES) result.push(new Date(`${day}T${time}:00${TZ}`));
  }
  return result;
}

const nextWeekday = (offset) => {
  let day = addDays(tunisToday(), offset);
  while (!isWeekday(day)) day = addDays(day, 1);
  return day;
};

const ts = (day, time) => new Date(`${day}T${time}:00${TZ}`);

function seedAppointments() {
  const rows = [
    ['PAT-1004', 'DOC-05', nextWeekday(2), '10:00', 'Suivi trimestriel du diabète (HbA1c)', 'IN_PERSON', 'SCHEDULED'],
    ['PAT-1004', 'DOC-05', nextWeekday(-40), '09:30', 'Adaptation des doses d\'insuline', 'TELECONSULTATION', 'COMPLETED'],
    ['PAT-1001', 'DOC-01', nextWeekday(3), '09:30', 'Contrôle échographie cardiaque', 'IN_PERSON', 'SCHEDULED'],
    ['PAT-1002', 'DOC-02', nextWeekday(1), '14:30', 'Épreuves fonctionnelles respiratoires', 'IN_PERSON', 'SCHEDULED'],
    ['PAT-1006', 'DOC-04', nextWeekday(4), '11:00', 'Bilan pré-dialyse', 'TELECONSULTATION', 'SCHEDULED'],
  ];
  return rows.map(([patientId, doctorId, day, time, reason, mode, status], i) => {
    const start = ts(day, time);
    const id = `RDV-${i + 1}`;
    return {
      id, patientId, doctorId, doctorName: doctorName(doctorId),
      start: start.toISOString(), end: new Date(start.getTime() + SLOT_MINUTES * 60_000).toISOString(),
      reason, mode, status, urgent: false,
      teleconsultationUrl: mode === 'TELECONSULTATION' ? `https://teleconsult.example.tn/room/${id}` : null,
      createdAt: new Date(start.getTime() - 10 * DAY_MS).toISOString(), updatedAt: new Date(start.getTime() - 10 * DAY_MS).toISOString(),
    };
  });
}

function seedPrescriptions(patients) {
  const iso = (offset) => addDays(tunisToday(), offset);
  return patients.flatMap((p) => {
    const items = p.treatment.map((t) => ({ medication: t.name, dosage: t.dosage, frequency: t.frequency, durationDays: 90 }));
    return [
      { id: `ORD-${p.id.slice(4)}-2`, patientId: p.id, doctorId: p.attendingDoctorId, doctorName: doctorName(p.attendingDoctorId), issuedAt: iso(-20), validUntil: iso(70), status: 'ACTIVE', items },
      { id: `ORD-${p.id.slice(4)}-1`, patientId: p.id, doctorId: p.attendingDoctorId, doctorName: doctorName(p.attendingDoctorId), issuedAt: iso(-200), validUntil: iso(-110), status: 'EXPIRED', items: items.slice(0, 1) },
    ];
  });
}

const PROFILE_FIELDS = ['id', 'firstName', 'lastName', 'birthDate', 'sex', 'phone', 'email', 'address', 'emergencyContact', 'location'];

export function loadSeed() {
  const patients = JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/patients.json'), 'utf8'));
  return {
    profiles: new Map(patients.map((p) => [p.id, { ...Object.fromEntries(PROFILE_FIELDS.map((f) => [f, p[f]])), updatedAt: new Date().toISOString() }])),
    appointments: seedAppointments(),
    prescriptions: seedPrescriptions(patients),
  };
}
