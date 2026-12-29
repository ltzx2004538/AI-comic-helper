// The connection test (POST /api/llms/test): one tiny request per model, failures reported as results.
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { startApp } = require('../helpers/app.js');

let app;
before(async () => {
  // "down" points at a closed port to stand in for a server that isn't running (e.g. Ollama not started).
  app = await startApp({
    env: {
      LLM_PROVIDERS: 'mock,down',
      LLM_DOWN_BASE_URL: 'http://127.0.0.1:9',
      LLM_DOWN_MODELS: 'offline',
      LLM_TEST_TIMEOUT_MS: '300',
    },
  });
});
after(() => app.stop());

const testLlm = (llm) => app.api('POST', '/api/llms/test', { llm });

test('a model that answers is ok, and the request is a tiny one to that model with its key', async () => {
  const { status, body } = await testLlm('mock/model-b');
  assert.equal(status, 200);
  assert.equal(body.id, 'mock/model-b');
  assert.equal(body.ok, true);
  assert.equal(body.kind, 'ok');
  assert.equal(typeof body.ms, 'number');
  const sent = app.llm.lastRequest();
  assert.equal(sent.model, 'model-b');
  assert.equal(sent.auth, 'Bearer test-key');
  assert.equal(sent.messages.length, 1);
});

test('HTTP errors come back as results grouped by cause, with the status and the provider detail', async () => {
  const cases = [
    [429, 'quota'],
    [503, 'busy'],
    [500, 'busy'],
    [401, 'auth'],
    [403, 'auth'],
    [404, 'notFound'],
    [400, 'error'],
  ];
  for (const [code, kind] of cases) {
    app.llm.queueReply({ status: code, message: `mock ${code}` });
    const { status, body } = await testLlm('mock/model-a');
    assert.equal(status, 200, `HTTP ${code}`);
    assert.equal(body.ok, false);
    assert.equal(body.kind, kind, `HTTP ${code}`);
    assert.equal(body.status, code);
    assert.match(body.error, new RegExp(`mock ${code}`));
  }
});

test('a 200 that is not a chat completion is a bad response (BASE_URL pointing at a web page)', async () => {
  app.llm.queueReply({ raw: '<html>Welcome</html>' });
  const { body } = await testLlm('mock/model-a');
  assert.equal(body.ok, false);
  assert.equal(body.kind, 'badResponse');
  assert.match(body.error, /Welcome/);
});

test('a model slower than LLM_TEST_TIMEOUT_MS is a timeout', async () => {
  app.llm.queueReply({ delayMs: 1500, content: 'OK' });
  const { body } = await testLlm('mock/model-a');
  assert.equal(body.ok, false);
  assert.equal(body.kind, 'timeout');
  assert.ok(body.ms < 1500);
});

test('a server that cannot be reached is a network failure', async () => {
  const { status, body } = await testLlm('down/offline');
  assert.equal(status, 200);
  assert.equal(body.id, 'down/offline');
  assert.equal(body.ok, false);
  assert.equal(body.kind, 'network');
  assert.ok(body.error);
});

test('the model id is required and must be configured; only POST is allowed', async () => {
  assert.equal((await app.api('POST', '/api/llms/test', {})).status, 400);
  const unknown = await testLlm('mock/nope');
  assert.equal(unknown.status, 400);
  assert.match(unknown.body.error, /Unknown LLM/);
  assert.equal((await app.api('GET', '/api/llms/test')).status, 405);
});

test('with no LLM configured the test explains why', async () => {
  const bare = await startApp({ env: { LLM_PROVIDERS: '' } });
  try {
    const { status, body } = await bare.api('POST', '/api/llms/test', { llm: 'mock/model-a' });
    assert.equal(status, 503);
    assert.match(body.error, /No LLM configured/);
  } finally {
    await bare.stop();
  }
});
