import { test } from 'node:test';
import assert from 'node:assert/strict';
import { etaMinutes, haversineKm, isAvailable, planMission, positionAt } from './mission.js';

const base = { lat: 36.80, lng: 10.18 };
const patient = { lat: 36.85, lng: 10.18 };   // ~5,6 km au nord
const hospital = { lat: 36.81, lng: 10.16 };
const plan = planMission({ origin: base, patient, hospital, base });
const t0 = Date.parse('2026-11-30T10:00:00Z');

test('distance haversine plausible', () => {
  assert.ok(Math.abs(haversineKm(base, patient) - 5.56) < 0.05);
});

test('ETA = mobilisation + trajet à 45 km/h', () => {
  assert.equal(etaMinutes(plan), 8); // 1 min + 5,56 km / 45 km/h ≈ 8,4 min
});

test('au départ : en route, à la base', () => {
  const p = positionAt(plan, t0, t0);
  assert.equal(p.phase, 'EN_ROUTE');
  assert.deepEqual(p.location, base);
});

test('à mi-parcours : position interpolée entre base et patient', () => {
  const half = (plan[0].minutes / 2) * 60_000;
  const p = positionAt(plan, t0, t0 + half);
  assert.equal(p.phase, 'EN_ROUTE');
  assert.ok(Math.abs(p.location.lat - 36.825) < 1e-6);
});

test('la phase sur place suit le trajet, puis transport et retour', () => {
  const at = (min) => positionAt(plan, t0, t0 + min * 60_000).phase;
  assert.equal(at(plan[0].minutes + 0.1), 'ON_SCENE');
  assert.equal(at(plan[0].minutes + plan[1].minutes + 0.1), 'TRANSPORT');
  assert.equal(at(plan.reduce((s, x) => s + x.minutes, 0) + 1), 'DONE');
});

test('accélération de la simulation (×6)', () => {
  const p = positionAt(plan, t0, t0 + 10_000, 6); // 10 s réelles = 1 min simulée
  assert.equal(p.phase, 'EN_ROUTE');
  assert.equal(p.phaseRemainingSeconds, Math.ceil(((plan[0].minutes - 1) * 60) / 6));
});

test('disponibilité : au repos ou au retour seulement', () => {
  assert.ok(isAvailable('DONE') && isAvailable('RETURNING'));
  assert.ok(!isAvailable('EN_ROUTE') && !isAvailable('ON_SCENE') && !isAvailable('TRANSPORT'));
});
