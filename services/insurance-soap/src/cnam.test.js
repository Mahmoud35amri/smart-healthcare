import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { calculerGarantie, emettreFeuille, verifierSignature } from './cnam.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const patient = (regime, apci = [], dateFinDroits = '2099-12-31') => ({ id: 'PAT-0001', cnam: { regime, apci, dateFinDroits } });

test('taux de remboursement par régime (consultation spécialiste CS 1 = 60 TND)', () => {
  assert.equal(calculerGarantie({ codeActe: 'CONS-S', regime: 'FILIERE_PUBLIQUE', apci: false }).montantPrisEnCharge, 48);
  assert.equal(calculerGarantie({ codeActe: 'CONS-S', regime: 'FILIERE_PRIVEE', apci: false }).montantPrisEnCharge, 42);
  const r = calculerGarantie({ codeActe: 'CONS-S', regime: 'REMBOURSEMENT', apci: false });
  assert.equal(r.tauxRemboursement, 50);
  assert.equal(r.ticketModerateur, 30);
});

test('APCI et urgences : prise en charge intégrale', () => {
  assert.equal(calculerGarantie({ codeActe: 'ECG', regime: 'REMBOURSEMENT', apci: true }).tauxRemboursement, 100);
  const amb = calculerGarantie({ codeActe: 'AMB', regime: 'REMBOURSEMENT', apci: false });
  assert.deepEqual([amb.tauxRemboursement, amb.ticketModerateur], [100, 0]);
});

test('droits fermés : aucune prise en charge', () => {
  const r = calculerGarantie({ codeActe: 'AMB', regime: 'FILIERE_PRIVEE', apci: false, ouverts: false });
  assert.deepEqual([r.tauxRemboursement, r.montantPrisEnCharge, r.ticketModerateur], [0, 0, 120]);
});

test('plafond annuel appliqué hors filière publique', () => {
  const r = calculerGarantie({ codeActe: 'HOSP-J', regime: 'FILIERE_PRIVEE', apci: false, plafondRestant: 20 });
  assert.equal(r.montantPrisEnCharge, 20);
});

test('acte inconnu : erreur métier', () => {
  assert.throws(() => calculerGarantie({ codeActe: 'XYZ', regime: 'FILIERE_PUBLIQUE', apci: false }), { code: 'ACTE_INCONNU' });
});

test('feuille de soins : totaux, plafond consommé, signature valide puis falsifiée', () => {
  const { feuille, plafondRestant } = emettreFeuille({
    patient: patient('FILIERE_PRIVEE'), codeMedecin: 'DOC-01', numeroFeuille: 'FS-TEST-1',
    actes: [{ codeActe: 'CONS-S', quantite: 1 }, { codeActe: 'URG', quantite: 1 }],
    date: new Date('2026-11-01T10:00:00Z'), plafondRestant: 600, privateKey,
  });
  assert.deepEqual([feuille.montantTotal, feuille.partCNAM, feuille.ticketModerateur], [140, 122, 18]);
  assert.equal(plafondRestant, 558); // seule la consultation (42) consomme le plafond, pas l'urgence
  assert.ok(verifierSignature(feuille, feuille.signature, publicKey));
  assert.ok(!verifierSignature({ ...feuille, montantTotal: 1 }, feuille.signature, publicKey));
  assert.ok(!verifierSignature(feuille, 'AAAA', publicKey));
});

test('clés héritées (constructor, __proto__...) refusées : sinon des montants NaN seraient enregistrés', () => {
  for (const codeActe of ['constructor', '__proto__', 'toString', 'hasOwnProperty']) {
    assert.throws(() => calculerGarantie({ codeActe, regime: 'FILIERE_PRIVEE', apci: false }), /Acte inconnu/);
  }
  assert.throws(() => calculerGarantie({ codeActe: 'CONS-G', regime: 'toString', apci: false }), /Régime inconnu/);
});
