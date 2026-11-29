import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { buildSchema, parse, validate } from 'graphql';
import { MAX_ALIASES, MAX_DEPTH, queryLimits } from './limits.js';

const schema = buildSchema(fs.readFileSync(path.resolve(import.meta.dirname, '../../../contracts/dashboard.graphql'), 'utf8'));
const errors = (query) => validate(schema, parse(query), [queryLimits]).map((e) => e.message);

// Le schéma est cyclique : Patient.interventions -> Intervention.patient -> Patient.interventions...
const nested = (levels) => `{ patients { ${'interventions { patient { '.repeat(levels)}id${' } }'.repeat(levels)} } }`;

test('les requêtes du client web passent (profondeur 4 au plus)', () => {
  assert.deepEqual(errors(`query DossierPatient($id: ID!) { patient(id: $id) {
    prescriptions(activeOnly: true) { id items { medication dosage } }
    careHistory(limit: 6) { total items { id cost } }
  } }`), []);
});

test('profondeur bornée, y compris à travers les fragments', () => {
  assert.deepEqual(errors(nested(2)), []);
  assert.match(errors(nested(4))[0], /trop profonde/);
  const viaFragments = `{ patients { ...A } }
    fragment A on Patient { interventions { patient { ...B } } }
    fragment B on Patient { interventions { patient { ...C } } }
    fragment C on Patient { interventions { patient { id } } }`;
  assert.match(errors(viaFragments)[0], new RegExp(`maximum ${MAX_DEPTH}`));
});

test('nombre d\'alias borné (chaque alias peut relancer un résolveur coûteux, comme aiBriefing)', () => {
  const aliases = (n) => `{ ${Array.from({ length: n }, (_, i) => `a${i}: patients { id }`).join(' ')} }`;
  assert.deepEqual(errors(aliases(MAX_ALIASES)), []);
  assert.match(errors(aliases(MAX_ALIASES + 1))[0], /alias/);
});
