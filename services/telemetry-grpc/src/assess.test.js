import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assess, news2 } from './assess.js';

const normal = {
  heartRate: 72, spo2: 98, respiratoryRate: 14, temperature: 36.8,
  systolicBp: 120, diastolicBp: 80, accelMagnitude: 1, consciousness: 'CONSCIOUSNESS_ALERT',
};

test('constantes normales : NEWS2 = 0, risque faible, aucune alerte', () => {
  assert.deepEqual(assess(normal), { news2: 0, risk: 'RISK_LOW', alerts: [] });
});

test('bornes NEWS2 officielles', () => {
  assert.equal(news2({ ...normal, respiratoryRate: 21 }).news2, 2);
  assert.equal(news2({ ...normal, respiratoryRate: 25 }).news2, 3);
  assert.equal(news2({ ...normal, spo2: 94 }).news2, 1);
  assert.equal(news2({ ...normal, spo2: 92 }).news2, 2);
  assert.equal(news2({ ...normal, systolicBp: 100 }).news2, 2);
  assert.equal(news2({ ...normal, heartRate: 91 }).news2, 1);
  assert.equal(news2({ ...normal, heartRate: 131 }).news2, 3);
  assert.equal(news2({ ...normal, temperature: 36.0 }).news2, 1);
  assert.equal(news2({ ...normal, temperature: 39.1 }).news2, 2);
});

test('un seul paramètre à 3 points : risque faible-moyen', () => {
  assert.deepEqual(news2({ ...normal, consciousness: 'CONSCIOUSNESS_CONFUSED' }), { news2: 3, risk: 'RISK_LOW_MEDIUM' });
});

test('sepsis : score >= 7, alerte critique NEWS2', () => {
  const r = assess({ ...normal, heartRate: 125, respiratoryRate: 26, temperature: 39.6, systolicBp: 92, spo2: 93 });
  assert.equal(r.risk, 'RISK_HIGH');
  assert.ok(r.news2 >= 7);
  const ews = r.alerts.find((a) => a.type === 'ALERT_TYPE_EARLY_WARNING_SCORE');
  assert.equal(ews.severity, 'SEVERITY_CRITICAL');
});

test('arrêt cardiaque (FC 0) : alerte critique, sans fausse hypotension/bradycardie', () => {
  const r = assess({ ...normal, heartRate: 0, systolicBp: 60, spo2: 80, consciousness: 'CONSCIOUSNESS_UNRESPONSIVE' });
  const types = r.alerts.map((a) => a.type);
  assert.ok(types.includes('ALERT_TYPE_CARDIAC_ARREST'));
  assert.ok(!types.includes('ALERT_TYPE_HYPOTENSION'));
  assert.ok(!types.includes('ALERT_TYPE_BRADYCARDIA'));
});

test('chute : pic d\'accélération >= 2.5 g', () => {
  const r = assess({ ...normal, accelMagnitude: 3.2 });
  assert.deepEqual(r.alerts.map((a) => [a.type, a.severity]), [['ALERT_TYPE_FALL', 'SEVERITY_CRITICAL']]);
});
