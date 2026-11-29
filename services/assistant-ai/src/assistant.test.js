import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBudget, validate } from './gemini.js';
import { interventionSummary, patientBriefing } from './rules.js';

const patient = { age: 68, sex: 'M', department: 'CARDIOLOGIE', pathologies: [{ code: 'I50.0', label: 'Insuffisance cardiaque congestive' }], treatment: [{ name: 'Bisoprolol' }] };
const vitals = { heartRate: 0, spo2: 82, respiratoryRate: 5, temperature: 36.7, systolicBp: 50, diastolicBp: 25 };

test('règles : arrêt cardiaque -> P1 et actions de réanimation', () => {
  const s = interventionSummary({ severity: 'CRITICAL', alertType: 'CARDIAC_ARREST', alertMessage: 'Arrêt cardio-circulatoire suspecté', news2: 13, vitals, patient });
  assert.equal(s.priority, 'P1');
  assert.match(s.text, /68 ans/);
  assert.match(s.text, /FC non mesurable/);
  assert.match(s.actions[0], /réanimation/);
});

test('règles : patient stable -> P3', () => {
  assert.equal(patientBriefing({ patient, risk: { news2: 1, level: 'LOW' }, alerts: [] }).priority, 'P3');
});

test('validation de la sortie du LLM : rejette les formes invalides', () => {
  assert.equal(validate(null), null);
  assert.equal(validate({ text: 'court', priority: 'P1', actions: ['x'] }), null);
  assert.equal(validate({ text: 'Une synthèse suffisamment longue pour passer.', priority: 'P9', actions: ['x'] }), null);
  assert.equal(validate({ text: 'Une synthèse suffisamment longue pour passer.', priority: 'P1', actions: [] }), null);
  const ok = validate({ text: '  Une synthèse suffisamment longue pour passer.  ', priority: 'P2', actions: ['a', 'b', 'c', 'd', 'e'] });
  assert.equal(ok.actions.length, 4);
  assert.equal(ok.text, 'Une synthèse suffisamment longue pour passer.');
});

test('budget LLM : au plus N appels par minute glissante, puis repli', () => {
  const take = createBudget(2, 60_000);
  assert.equal(take(0), true);
  assert.equal(take(1_000), true);
  assert.equal(take(2_000), false);      // 3e appel dans la même minute : refusé
  assert.equal(take(60_000), true);      // le 1er appel est sorti de la fenêtre
  assert.equal(take(60_500), false);
});
