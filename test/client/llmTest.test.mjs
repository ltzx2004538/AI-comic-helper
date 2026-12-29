// client/src/service/llmTest.js: what the LLM connection test page shows for each result.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SLOW_MS, connectionStatus } from '../../client/src/service/llmTest.js';
import cn from '../../client/src/translation/cn.js';

const lookup = (key) => key.split('.').reduce((node, part) => node?.[part], cn);

test('connectionStatus: not tested and testing', () => {
  assert.deepEqual(connectionStatus(undefined), { tone: 'idle', key: 'llmTest.idle', params: {} });
  assert.equal(connectionStatus({ testing: true }).tone, 'testing');
});

test('connectionStatus: a working model shows seconds, and is marked slow past SLOW_MS', () => {
  const fast = connectionStatus({ ok: true, kind: 'ok', ms: 1234 });
  assert.equal(fast.tone, 'ok');
  assert.equal(fast.key, 'llmTest.ok');
  assert.equal(fast.params.seconds, '1.2');
  const slow = connectionStatus({ ok: true, kind: 'ok', ms: SLOW_MS + 1 });
  assert.equal(slow.tone, 'slow');
  assert.equal(slow.key, 'llmTest.slow');
});

test('connectionStatus: each failure cause has its own message, unknown ones fall back to a generic one', () => {
  for (const kind of ['quota', 'busy', 'auth', 'notFound', 'timeout', 'network', 'badResponse']) {
    const status = connectionStatus({ ok: false, kind, status: 503, ms: 30000 });
    assert.equal(status.tone, 'fail');
    assert.equal(status.key, `llmTest.kind.${kind}`);
    assert.equal(typeof lookup(status.key), 'string', status.key);
  }
  const other = connectionStatus({ ok: false, kind: 'something new', ms: 5 });
  assert.equal(other.key, 'llmTest.kind.error');
  assert.equal(other.params.status, '');
  assert.equal(connectionStatus({ ok: false, kind: 'busy', status: 503, ms: 5 }).params.status, 503);
});
