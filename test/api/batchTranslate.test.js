// Batch translation (POST /api/scenes/:id/translate): the missing language of several lines in one request, not saved.
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const { startApp, seedData } = require('../helpers/app.js');

const URL = '/api/scenes/S001/translate';

let app;
before(async () => {
  const data = seedData();
  data.lines.push({ id: 'L005', sceneId: 'S001', speaker: 'Sam', cn: '只有中文', en: '' });
  data.lines.push({ id: 'L006', sceneId: 'S001', speaker: 'Narrator', cn: '', en: 'Only English here.' });
  data.nextLineNumber = 7;
  app = await startApp({ data });
});
after(() => app.stop());

test('both directions in one request, in script order; nothing is saved', async () => {
  const saved = app.readData();
  const calls = app.llm.requests.length;
  const { status, body } = await app.api('POST', URL, { ids: ['L006', 'L005', 'L004'], instruction: '简短，美漫' });
  assert.equal(status, 200);
  assert.deepEqual(body, [
    { id: 'L004', speaker: 'Background', cn: '雨下得更大了。', en: 'English L004', to: 'en' },
    { id: 'L005', speaker: 'Sam', cn: '只有中文', en: 'English L005', to: 'en' },
    { id: 'L006', speaker: 'Narrator', cn: '中文 L006', en: 'Only English here.', to: 'cn' },
  ]);
  assert.equal(app.llm.requests.length, calls + 1);
  assert.deepEqual(app.readData(), saved);

  const { user } = app.llm.lastRequest();
  assert.match(user, /Style from the writer: 简短，美漫/);
  assert.match(user, /Sam \(Chinese name: 萨姆\)/);
  assert.doesNotMatch(user, /Alex/);
});

test('the style is optional', async () => {
  assert.equal((await app.api('POST', URL, { ids: ['L005'] })).status, 200);
  assert.doesNotMatch(app.llm.lastRequest().user, /Style from the writer/);
});

test('rejects missing, foreign, unknown and already bilingual lines without asking the model', async () => {
  const calls = app.llm.requests.length;
  for (const ids of [undefined, 'L005', [], ['L003'], ['L005', 'L999'], ['L005', 'L001']]) {
    assert.equal((await app.api('POST', URL, { ids })).status, 400, JSON.stringify(ids));
  }
  assert.equal((await app.api('POST', '/api/scenes/S999/translate', { ids: ['L005'] })).status, 404);
  assert.equal((await app.api('GET', URL)).status, 405);
  assert.equal(app.llm.requests.length, calls);
});

test('an answer that skips, repeats or empties a line is asked for again, then becomes 502', async () => {
  const reply = (translations) => ({ content: JSON.stringify({ translations }) });
  const one = { id: 'L004', text: 'Rain.' };
  app.llm.queueReply(reply([one]));
  assert.equal((await app.api('POST', URL, { ids: ['L004', 'L005'] })).status, 200);

  const bad = [[one, one], [one, { id: 'L005', text: ' ' }], [one, null], undefined];
  for (const translations of bad) {
    app.llm.queueReply(reply(translations));
    app.llm.queueReply(reply(translations));
    assert.equal((await app.api('POST', URL, { ids: ['L004', 'L005'] })).status, 502, JSON.stringify(translations));
  }
});

test('a request error (429) is not retried', async () => {
  const calls = app.llm.requests.length;
  app.llm.queueReply({ status: 429 });
  assert.equal((await app.api('POST', URL, { ids: ['L005'] })).status, 502);
  assert.equal(app.llm.requests.length, calls + 1);
});
