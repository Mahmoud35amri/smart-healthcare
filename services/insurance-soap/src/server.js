// Service 1 — Dossier Patient Informatisé & Facturation Assurance CNAM (SOAP 1.1).
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import soap from 'soap';
import {
  PLAFOND_ANNUEL, ErreurMetier, acte, calculerGarantie, droitsOuverts, emettreFeuille, verifierSignature,
} from './cnam.js';
import { migrate, pool, tx } from './db.js';

const ROOT = path.resolve(import.meta.dirname, '../../..');
const PORT = Number(process.env.PORT ?? 8001);
const SOAP_PATH = '/ws/dossier-cnam';
const DAY_MS = 86_400_000;

const wsdl = fs.readFileSync(path.join(ROOT, 'contracts/dossier-cnam.wsdl'), 'utf8');
// Le dossier administratif certifié est un référentiel en lecture seule ; les feuilles et plafonds vivent en base.
const patients = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, 'shared/patients.json'), 'utf8')).map((p) => [p.id, p]));
const { privateKey, publicKey, empty } = await migrate();

const asArray = (x) => (x == null ? [] : Array.isArray(x) ? x : [x]);

function patientOuErreur(id) {
  const patient = patients.get(id);
  if (!patient) throw new ErreurMetier('PATIENT_INCONNU', `Aucun dossier pour l'identifiant ${id}`);
  return patient;
}

// Plafond annuel restant ; `lock` verrouille la ligne pour la durée de la transaction d'émission.
async function plafondRestant(db, patientId, annee, lock = false) {
  await db.query('INSERT INTO plafonds (patient_id, annee, restant) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [patientId, annee, PLAFOND_ANNUEL]);
  const { rows } = await db.query(`SELECT restant FROM plafonds WHERE patient_id = $1 AND annee = $2${lock ? ' FOR UPDATE' : ''}`, [patientId, annee]);
  return Number(rows[0].restant);
}

function validerActes(actes) {
  if (!actes.length || actes.length > 20) throw new ErreurMetier('ACTES_INVALIDES', 'Une feuille de soins contient de 1 à 20 actes');
  return actes.map((a) => {
    acte(a.codeActe);
    const quantite = Number(a.quantite);
    if (!Number.isInteger(quantite) || quantite < 1 || quantite > 10) {
      throw new ErreurMetier('QUANTITE_INVALIDE', `Quantité invalide pour ${a.codeActe} : ${a.quantite}`);
    }
    return { codeActe: a.codeActe, quantite };
  });
}

// Numérotation par séquence PostgreSQL et consommation du plafond dans une même transaction.
function enregistrerFeuille(patient, codeMedecin, actes, date) {
  const lignes = validerActes(actes);
  return tx(async (db) => {
    const { rows } = await db.query("SELECT nextval('feuille_seq') AS n");
    const numeroFeuille = `FS-${date.getUTCFullYear()}-${String(rows[0].n).padStart(6, '0')}`;
    const annee = date.getUTCFullYear();
    const { feuille, plafondRestant: restant } = emettreFeuille({
      patient, codeMedecin, actes: lignes, numeroFeuille, date, plafondRestant: await plafondRestant(db, patient.id, annee, true), privateKey,
    });
    await db.query('INSERT INTO feuilles (numero, patient_id, emise_le, contenu) VALUES ($1, $2, $3, $4)', [numeroFeuille, patient.id, date, feuille]);
    await db.query('UPDATE plafonds SET restant = $3 WHERE patient_id = $1 AND annee = $2', [patient.id, annee, restant]);
    return feuille;
  });
}

// Historique certifié de départ (première initialisation uniquement) : deux feuilles passées par patient.
if (empty) {
  for (const patient of patients.values()) {
    await enregistrerFeuille(patient, patient.attendingDoctorId, [{ codeActe: 'CONS-S', quantite: 1 }, { codeActe: 'ECG', quantite: 1 }], new Date(Date.now() - 200 * DAY_MS));
    await enregistrerFeuille(patient, patient.attendingDoctorId, [{ codeActe: 'BILAN-B', quantite: 1 }], new Date(Date.now() - 45 * DAY_MS));
  }
  console.log('[db] base cnam initialisée avec l\'historique de démonstration');
}

const dossier = (p) => ({
  identifiantUnique: p.id,
  nom: p.lastName,
  prenom: p.firstName,
  dateNaissance: p.birthDate,
  sexe: p.sex,
  cin: p.cin,
  groupeSanguin: p.bloodGroup,
  allergie: p.allergies,
  antecedent: p.medicalHistory,
  medecinTraitant: p.attendingDoctorId,
  matriculeCNAM: p.cnam.matricule,
  codeVignetteCNAM: p.cnam.vignette,
  regime: p.cnam.regime,
  droitsOuverts: droitsOuverts(p),
  dateFinDroits: p.cnam.dateFinDroits,
  apci: p.cnam.apci,
});

const restantCetteAnnee = (patient) => plafondRestant(pool, patient.id, new Date().getUTCFullYear());

const garantiePour = (patient, codeActe, restant, regime = patient.cnam.regime) => {
  const { plafonne, ...garantie } = calculerGarantie({
    codeActe, regime, apci: patient.cnam.apci.length > 0, ouverts: droitsOuverts(patient), plafondRestant: restant,
  });
  return garantie;
};

const operations = {
  consulterDossier({ identifiantUnique }) {
    return { dossier: dossier(patientOuErreur(identifiantUnique)) };
  },

  async verifierDroitsCNAM({ identifiantUnique, codeActe }) {
    const patient = patientOuErreur(identifiantUnique);
    const ouverts = droitsOuverts(patient);
    const restant = await restantCetteAnnee(patient);
    const garantie = garantiePour(patient, codeActe, restant);
    const motif = !ouverts
      ? `Droits CNAM expirés depuis le ${patient.cnam.dateFinDroits} : régularisation administrative requise`
      : garantie.priseEnChargeIntegrale
        ? 'Prise en charge intégrale (APCI ou urgence vitale)'
        : `Remboursement à ${garantie.tauxRemboursement} % selon le régime ${patient.cnam.regime}`;
    return {
      identifiantUnique,
      assure: `${patient.firstName} ${patient.lastName}`,
      matriculeCNAM: patient.cnam.matricule,
      codeVignetteCNAM: patient.cnam.vignette,
      droitsOuverts: ouverts,
      couvert: ouverts && garantie.montantPrisEnCharge > 0,
      garantie,
      plafondRestant: restant,
      motif,
    };
  },

  async emettreFeuilleDeSoins({ identifiantUnique, codeMedecin, acte: actes }) {
    const patient = patientOuErreur(identifiantUnique);
    if (!/^DOC-\d{2}$/.test(codeMedecin ?? '')) throw new ErreurMetier('MEDECIN_INVALIDE', `Code médecin invalide : ${codeMedecin}`);
    return { feuille: await enregistrerFeuille(patient, codeMedecin, asArray(actes), new Date()) };
  },

  async verifierFeuilleDeSoins({ numeroFeuille, signature }) {
    const { rows } = await pool.query('SELECT contenu FROM feuilles WHERE numero = $1', [String(numeroFeuille ?? '')]);
    const feuille = rows[0]?.contenu;
    if (!feuille) throw new ErreurMetier('FEUILLE_INCONNUE', `Feuille de soins introuvable : ${numeroFeuille}`);
    const valide = verifierSignature(feuille, String(signature ?? ''), publicKey);
    return {
      numeroFeuille,
      valide,
      empreinte: feuille.empreinte,
      message: valide
        ? 'Signature RSA-SHA256 valide : feuille authentique et non modifiée'
        : 'Signature invalide : la feuille a été altérée ou ne provient pas de la CNAM',
    };
  },

  async consulterHistorique({ identifiantUnique }) {
    patientOuErreur(identifiantUnique);
    const { rows } = await pool.query('SELECT contenu FROM feuilles WHERE patient_id = $1 ORDER BY emise_le DESC', [identifiantUnique]);
    const historique = rows.map((r) => r.contenu);
    return {
      identifiantUnique,
      nombreFeuilles: historique.length,
      totalRembourse: Math.round(historique.reduce((s, f) => s + f.partCNAM, 0) * 1000) / 1000,
      feuille: historique,
    };
  },

  async comparerGaranties({ identifiantUnique, priseEnChargeA, priseEnChargeB }) {
    const patient = patientOuErreur(identifiantUnique);
    if (!priseEnChargeA?.codeActe || !priseEnChargeB?.codeActe) {
      throw new ErreurMetier('PRISE_EN_CHARGE_INVALIDE', 'Deux prises en charge (codeActe + regime) sont requises');
    }
    const restant = await restantCetteAnnee(patient);
    const garantieA = garantiePour(patient, priseEnChargeA.codeActe, restant, priseEnChargeA.regime);
    const garantieB = garantiePour(patient, priseEnChargeB.codeActe, restant, priseEnChargeB.regime);
    const ecart = Math.round((garantieB.montantPrisEnCharge - garantieA.montantPrisEnCharge) * 1000) / 1000;
    const recommandation = ecart === 0
      ? 'Les deux prises en charge sont équivalentes pour la CNAM'
      : `La prise en charge ${ecart > 0 ? 'B' : 'A'} est plus favorable : ${Math.abs(ecart).toFixed(3)} TND de plus remboursés`;
    return { garantieA, garantieB, ecartPartCNAM: ecart, recommandation };
  },
};

// Les erreurs métier deviennent des SOAP Faults (HTTP 500, faultcode Client) décrites dans le WSDL.
const asSoapOperation = (name, fn) => async (args) => {
  try {
    return await fn(args ?? {});
  } catch (err) {
    if (!(err instanceof ErreurMetier)) console.error(`[soap] ${name}`, err);
    const code = err instanceof ErreurMetier ? err.code : 'ERREUR_INTERNE';
    const message = err instanceof ErreurMetier ? err.message : 'Erreur interne du service CNAM';
    throw {
      Fault: {
        faultcode: err instanceof ErreurMetier ? 'soap:Client' : 'soap:Server',
        faultstring: message,
        detail: { erreurDossier: { code, message } },
        statusCode: 500, // SOAP 1.1 : une Fault est renvoyée en HTTP 500
      },
    };
  }
};

const service = {
  DossierCNAMService: {
    DossierCNAMPort: Object.fromEntries(Object.entries(operations).map(([name, fn]) => [name, asSoapOperation(name, fn)])),
  },
};

const app = express();
app.get('/health', async (_req, res) => {
  const { rows } = await pool.query('SELECT count(*)::int AS n FROM feuilles');
  res.json({ status: 'UP', database: 'UP', feuilles: rows[0].n });
});

app.listen(PORT, () => {
  console.log(`Service SOAP DossierCNAM : http://localhost:${PORT}${SOAP_PATH}?wsdl`);
});
const soapServer = soap.listen(app, SOAP_PATH, service, wsdl);
soapServer.log = (type, data) => {
  if (type === 'error') console.error('[soap]', data);
};
