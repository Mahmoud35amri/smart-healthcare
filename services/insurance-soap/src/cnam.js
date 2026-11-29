// Règles métier CNAM (simulées, inspirées de la convention tunisienne) : nomenclature en lettres-clés,
// taux de remboursement par régime, APCI, plafond annuel, feuilles de soins signées RSA-SHA256.
import { createHash, sign, verify } from 'node:crypto';

// Valeur unitaire des lettres-clés, en dinars (TND, 3 décimales).
export const LETTRES_CLES = { C: 45, CS: 60, V: 60, K: 3, Z: 2.5, B: 0.35, AMI: 6, FU: 80, AMB: 120, FJ: 150 };

export const NOMENCLATURE = {
  'CONS-G': { libelle: 'Consultation de médecine générale', lettre: 'C', coef: 1 },
  'CONS-S': { libelle: 'Consultation de spécialiste', lettre: 'CS', coef: 1 },
  TELECONS: { libelle: 'Téléconsultation', lettre: 'C', coef: 1 },
  'VISITE-D': { libelle: 'Visite à domicile', lettre: 'V', coef: 1 },
  ECG: { libelle: 'Électrocardiogramme 12 dérivations', lettre: 'K', coef: 10 },
  'RADIO-TH': { libelle: 'Radiographie du thorax', lettre: 'Z', coef: 15 },
  'BILAN-B': { libelle: 'Bilan biologique standard', lettre: 'B', coef: 60 },
  'SOINS-INF': { libelle: 'Soins infirmiers à domicile', lettre: 'AMI', coef: 2 },
  URG: { libelle: 'Passage aux urgences (forfait)', lettre: 'FU', coef: 1, urgence: true },
  AMB: { libelle: 'Transport sanitaire urgent (ambulance)', lettre: 'AMB', coef: 1, urgence: true },
  'HOSP-J': { libelle: "Journée d'hospitalisation", lettre: 'FJ', coef: 1 },
};

export const TAUX_REGIME = { FILIERE_PUBLIQUE: 80, FILIERE_PRIVEE: 70, REMBOURSEMENT: 50 };
export const PLAFOND_ANNUEL = 600; // TND — filière privée & remboursement, hors APCI et urgences

export class ErreurMetier extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const round3 = (x) => Math.round(x * 1000) / 1000;
const today = () => new Date().toISOString().slice(0, 10);

export const droitsOuverts = (patient, date = today()) => patient.cnam.dateFinDroits >= date;

export function acte(codeActe) {
  // Object.hasOwn : « constructor » ou « __proto__ » ne doivent pas passer pour des actes (montants NaN en base).
  if (!Object.hasOwn(NOMENCLATURE, codeActe)) throw new ErreurMetier('ACTE_INCONNU', `Acte inconnu dans la nomenclature : ${codeActe}`);
  return NOMENCLATURE[codeActe];
}

// shortcut: une APCI couvre ici tous les actes du patient ; en réalité seuls les soins liés à l'affection le sont.
export function calculerGarantie({ codeActe, regime, apci, ouverts = true, plafondRestant = PLAFOND_ANNUEL }) {
  const a = acte(codeActe);
  if (!Object.hasOwn(TAUX_REGIME, regime)) throw new ErreurMetier('REGIME_INCONNU', `Régime inconnu : ${regime}`);
  const tarif = round3(LETTRES_CLES[a.lettre] * a.coef);
  const integrale = ouverts && (apci || Boolean(a.urgence));
  const taux = !ouverts ? 0 : integrale ? 100 : TAUX_REGIME[regime];
  const plafonne = ouverts && !integrale && regime !== 'FILIERE_PUBLIQUE';
  const pris = round3(plafonne ? Math.min(tarif * taux / 100, plafondRestant) : tarif * taux / 100);
  return {
    codeActe,
    libelleActe: a.libelle,
    cotation: `${a.lettre} ${a.coef}`,
    tarifConventionnel: tarif,
    regime,
    tauxRemboursement: taux,
    priseEnChargeIntegrale: integrale,
    montantPrisEnCharge: pris,
    ticketModerateur: round3(tarif - pris),
    plafonne,
  };
}

// Contenu signé : ordre des champs figé pour que la signature soit reproductible.
const contenuCertifie = (f) => JSON.stringify([
  f.numeroFeuille, f.dateEmission, f.identifiantUnique, f.codeMedecin,
  f.ligne.map((l) => [l.codeActe, l.quantite, l.montant, l.tauxRemboursement, l.partCNAM]),
  f.montantTotal, f.partCNAM, f.ticketModerateur,
]);

export function emettreFeuille({ patient, codeMedecin, actes, numeroFeuille, date, plafondRestant, privateKey }) {
  const ouverts = droitsOuverts(patient, date.toISOString().slice(0, 10));
  const apci = patient.cnam.apci.length > 0;
  let plafond = plafondRestant;
  const ligne = actes.map(({ codeActe, quantite }) => {
    const g = calculerGarantie({ codeActe, regime: patient.cnam.regime, apci, ouverts, plafondRestant: Infinity });
    const montant = round3(g.tarifConventionnel * quantite);
    const voulu = round3(g.montantPrisEnCharge * quantite);
    const partCNAM = g.plafonne ? round3(Math.min(voulu, plafond)) : voulu;
    if (g.plafonne) plafond = round3(plafond - partCNAM);
    return { codeActe, libelle: g.libelleActe, cotation: g.cotation, quantite, montant, tauxRemboursement: g.tauxRemboursement, partCNAM };
  });
  const montantTotal = round3(ligne.reduce((s, l) => s + l.montant, 0));
  const partCNAM = round3(ligne.reduce((s, l) => s + l.partCNAM, 0));
  const feuille = {
    numeroFeuille,
    dateEmission: date.toISOString(),
    identifiantUnique: patient.id,
    codeMedecin,
    ligne,
    montantTotal,
    partCNAM,
    ticketModerateur: round3(montantTotal - partCNAM),
  };
  const contenu = contenuCertifie(feuille);
  return {
    feuille: {
      ...feuille,
      empreinte: createHash('sha256').update(contenu).digest('hex'),
      signature: sign('sha256', Buffer.from(contenu), privateKey).toString('base64'),
      algorithme: 'RSA-SHA256',
    },
    plafondRestant: plafond,
  };
}

export function verifierSignature(feuille, signatureBase64, publicKey) {
  try {
    return verify('sha256', Buffer.from(contenuCertifie(feuille)), publicKey, Buffer.from(signatureBase64, 'base64'));
  } catch {
    return false;
  }
}
