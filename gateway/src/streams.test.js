import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { limitStreams } from './streams.js';

const req = (ip, path = '/telemetry/stream', accept = '') => ({ ip, path, get: () => accept });
const res = () => Object.assign(new EventEmitter(), { refused: false });

function harness(perIp, total) {
  const mw = limitStreams({ perIp, total, onLimit: (r) => { r.refused = true; } });
  return (request) => {
    const response = res();
    let passed = false;
    mw(request, response, () => { passed = true; });
    return { passed, response };
  };
}

test('plafond par IP, libéré à la fermeture du flux', () => {
  const open = harness(2, 10);
  const a = open(req('1.1.1.1'));
  open(req('1.1.1.1'));
  assert.equal(open(req('1.1.1.1')).passed, false);   // 3e flux de la même IP
  assert.equal(open(req('2.2.2.2')).passed, true);    // une autre IP n'est pas concernée
  a.response.emit('close');
  assert.equal(open(req('1.1.1.1')).passed, true);    // place libérée
});

test('plafond global et requêtes ordinaires non comptées', () => {
  const open = harness(5, 2);
  open(req('1.1.1.1'));
  open(req('2.2.2.2'));
  assert.equal(open(req('3.3.3.3')).passed, false);
  assert.equal(open(req('3.3.3.3', '/rest/appointments')).passed, true);
  assert.equal(open(req('3.3.3.3', '/graphql', 'application/json')).passed, true);
  assert.equal(open(req('3.3.3.3', '/graphql', 'text/event-stream')).passed, false);
});
