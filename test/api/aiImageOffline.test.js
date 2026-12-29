// /api/ai-image/offline: the mode without Claude. Its pictures, records, exports and log stay in their own folder.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, beforeEach, test } = require('node:test');
const { startApp } = require('../helpers/app.js');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('draft')]);
const OFFLINE = '/api/ai-image/offline';
const DEVELOPER = '/api/ai-image/developer';

let app;
let dir;
let workshop;
let secret;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-image-offline-'));
  workshop = path.join(dir, 'workshop', 'mvp');
  secret = path.join(dir, 'private');
  fs.mkdirSync(path.join(workshop, 'scripts'), { recursive: true });
  for (const name of ['repair_job.py', 'local_job.py', 'manual_job.py']) fs.copyFileSync(path.join(__dirname, '..', 'helpers', 'fakeRepair.js'), path.join(workshop, 'scripts', name));
  fs.writeFileSync(path.join(workshop, 'local_prompt.txt'), 'default prompt\n');
  app = await start({ AI_IMAGE_PRIVATE_DIR: secret });
});

afterEach(async () => {
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

// Claude is missing in every test here: the offline mode must not need it.
const start = (env) => startApp({ env: { AI_IMAGE_DIR: workshop, AI_IMAGE_PYTHON: process.execPath, AI_IMAGE_CLAUDE_BIN: path.join(dir, 'no-claude.exe'), AI_IMAGE_EXPLORER: path.join(dir, 'no-explorer.exe'), ...env } });
const plan = (value) => fs.writeFileSync(path.join(workshop, 'plan.json'), JSON.stringify(value));
const calls = () => fs.readFileSync(path.join(workshop, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const filesUnder = (folder) => (fs.existsSync(folder) ? fs.readdirSync(folder, { recursive: true }).map(String) : []);

async function upload(base = OFFLINE) {
  const res = await fetch(`${app.baseUrl}${base}/uploads`, { method: 'POST', body: PNG });
  return (await res.json()).uploadId;
}

const submit = async (prompt = 'my prompt', base = OFFLINE) => app.api('POST', `${base}/jobs`, { draft: await upload(base), mode: 'costume', prompt });
// What the local program was told to paint in its last run.
const lastRequest = () => {
  const args = calls().at(-1);
  return JSON.parse(fs.readFileSync(args[args.indexOf('--request') + 1], 'utf8'));
};

function writeCostume() {
  const folder = path.join(workshop, '..', 'costumes', 'hero');
  const view = (id, ...reference) => ({ id, name: id.toUpperCase(), reference });
  const objects = [
    { id: 'boots', name: 'Boots', find: 'x', views: [view('front', 'front.png'), view('back', 'back.png', 'more.png')] },
    { id: 'hair', name: 'Hair', find: 'x', views: [{ id: 'front', name: 'FRONT' }] },
  ];
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'costume.json'), JSON.stringify({ name: 'Hero', objects }));
  for (const id of ['front', 'back']) fs.writeFileSync(path.join(folder, `${id}.png`), Buffer.concat([PNG, Buffer.from(id)]));
  return folder;
}

async function settled(id, base = OFFLINE) {
  for (let i = 0; i < 200; i += 1) {
    const { body } = await app.api('GET', `${base}/jobs/${id}`);
    if (['done', 'failed', 'cancelled'].includes(body.versions.at(-1).status)) return body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('job did not finish');
}

test('an offline job runs without Claude, with the local program and only a draft', async () => {
  assert.deepEqual((await app.api('GET', `${OFFLINE}/status`)).body, { problem: '' });
  const created = await submit();
  assert.equal(created.status, 201);
  const job = await settled(created.body.id);
  assert.deepEqual([job.provider, job.versions[0].status, job.versions[0].result.pictures], ['offline', 'done', 2]);
  const args = calls()[0];
  assert.equal(args[args.indexOf('--private') + 1], secret);
  assert.equal(args[args.indexOf('--rules') + 1], path.join(secret, 'rules', 'content_check.py'));
  assert.equal(args.some((arg) => arg.startsWith('--lora') || arg === '--banana'), false);
});

test('everything of an offline job stays in the private folder, and the other mode cannot see it', async () => {
  const { id } = (await submit()).body;
  await settled(id);
  await app.api('POST', `${OFFLINE}/jobs/${id}/export`, { version: 1, picture: 2 });
  await app.api('GET', `${OFFLINE}/jobs/${id}/files/v9-result`);
  const outside = filesUnder(path.join(dir, 'workshop'));
  assert.equal(outside.some((name) => name.includes(id) || /\.(png|jpg)$/.test(name)), false, outside.join('\n'));
  for (const name of outside.filter((n) => n.endsWith('ai-image.jsonl'))) {
    const text = fs.readFileSync(path.join(dir, 'workshop', name), 'utf8');
    assert.equal(text.includes(id) || text.includes('offline'), false);
  }
  assert.ok(fs.readFileSync(path.join(secret, 'log', 'ai-image.jsonl'), 'utf8').includes(id));

  assert.deepEqual((await app.api('GET', '/api/ai-image/jobs')).body, []);
  assert.equal((await app.api('GET', `/api/ai-image/jobs/${id}`)).status, 404);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/cancel`)).status, 404);
  assert.deepEqual((await app.api('GET', `${OFFLINE}/jobs`)).body.map((j) => j.id), [id]);
});

test('an upload of one mode cannot be used in the other', async () => {
  const draft = await upload('/api/ai-image');
  assert.equal((await app.api('POST', `${OFFLINE}/jobs`, { draft, mode: 'costume', prompt: 'x' })).status, 400);
  assert.equal((await app.api('POST', `${OFFLINE}/jobs`, { draft: await upload(), provider: 'claude', mode: 'costume', prompt: 'x' })).status, 400);
});

test('each picture can be opened, exported and changed further; the browser keeps no copy', async () => {
  const { id } = (await submit()).body;
  await settled(id);
  const res = await fetch(`${app.baseUrl}${OFFLINE}/jobs/${id}/files/v1-result-2`);
  assert.deepEqual([res.status, res.headers.get('cache-control'), await res.text()], [200, 'no-store', 'result-2 of v1']);
  assert.equal((await app.api('GET', `${OFFLINE}/jobs/${id}/files/v1-result-3`)).status, 404);

  const { file } = (await app.api('POST', `${OFFLINE}/jobs/${id}/export`, { version: 1, picture: 2 })).body;
  assert.equal(path.dirname(file), path.join(secret, 'export'));
  assert.equal(fs.readFileSync(file, 'utf8'), 'result-2 of v1');
  assert.equal(fs.readFileSync(file.replace(/png$/, 'txt'), 'utf8'), 'my prompt\n');

  assert.equal((await app.api('POST', `${OFFLINE}/jobs/${id}/revise`, { note: 'x', version: 1, picture: 9 })).status, 404);
  assert.equal((await app.api('POST', `${OFFLINE}/jobs/${id}/revise`, { note: 'brighter', version: 1, picture: 2 })).status, 201);
  await settled(id);
  const args = calls().at(-1);
  assert.ok(args[args.indexOf('--base') + 1].endsWith(path.join('v1', 'result-2.png')));
  assert.deepEqual(lastRequest(), { prompt: 'my prompt', note: 'brighter' });
  assert.equal(args.some((arg) => arg.includes('brighter')), false);
});

test('a declined picture says why, is not passed to Claude, and the next one still runs', async () => {
  plan({ error: { error: 'reason', code: 'declinedLocal' } });
  const { id } = (await submit()).body;
  const [version] = (await settled(id)).versions;
  assert.deepEqual([version.status, version.code, version.error], ['failed', 'declinedLocal', 'reason']);
  plan({});
  const next = (await submit()).body;
  assert.equal((await settled(next.id)).versions[0].status, 'done');
  assert.ok(calls().every((args) => args.includes('--private')));
});

test('a running offline job can be cancelled and retried', async () => {
  plan({ delay: 3000 });
  const { id } = (await submit()).body;
  for (let i = 0; i < 100 && !fs.existsSync(path.join(workshop, 'calls.jsonl')); i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal((await app.api('POST', `${OFFLINE}/jobs/${id}/cancel`)).status, 200);
  assert.equal((await settled(id)).versions[0].status, 'cancelled');
  plan({});
  assert.equal((await app.api('POST', `${OFFLINE}/jobs/${id}/retry`)).status, 201);
  assert.equal((await settled(id)).versions[1].status, 'done');
});

test('old offline jobs are deleted after 24 hours, exports stay', async () => {
  const old = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
  const folder = path.join(secret, 'jobs', '20260101-000000-aaaaaa');
  fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(path.join(folder, 'job.json'), JSON.stringify({ createdAt: old, versions: [] }));
  fs.mkdirSync(path.join(secret, 'export'), { recursive: true });
  fs.writeFileSync(path.join(secret, 'export', 'kept.png'), PNG);
  const second = await start({ AI_IMAGE_PRIVATE_DIR: secret });
  await second.stop();
  assert.equal(fs.existsSync(folder), false);
  assert.ok(fs.existsSync(path.join(secret, 'export', 'kept.png')));
});

test('without a separate folder the offline mode refuses to start', async () => {
  for (const [folder, reason] of [['', /not set/], ['relative', /full path/], [path.join(workshop, 'output'), /outside/], [path.join(__dirname, 'x'), /outside/]]) {
    const other = await start({ AI_IMAGE_PRIVATE_DIR: folder });
    try {
      assert.match((await other.api('GET', `${OFFLINE}/status`)).body.problem, reason);
      assert.equal((await other.api('GET', `${OFFLINE}/jobs`)).status, 503);
    } finally {
      await other.stop();
    }
  }
});

test('the prompt starts as the default, is required, and the last one is remembered', async () => {
  assert.deepEqual((await app.api('GET', `${OFFLINE}/prompt`)).body, { prompt: 'default prompt', defaultPrompt: 'default prompt' });
  for (const bad of [undefined, '  ', 5, 'x'.repeat(5001)]) {
    assert.equal((await app.api('POST', `${OFFLINE}/jobs`, { draft: await upload(), mode: 'costume', prompt: bad })).status, 400);
  }
  const { id } = (await submit('only the hair')).body;
  await settled(id);
  assert.deepEqual(lastRequest(), { prompt: 'only the hair', note: '' });
  assert.deepEqual((await app.api('GET', `${OFFLINE}/prompt`)).body, { prompt: 'only the hair', defaultPrompt: 'default prompt' });
});

test('with the developer switch on, prompt and result go to the workshop; off, neither does', async () => {
  const hidden = (await submit('hidden words')).body;
  const shown = (await submit('shown words', DEVELOPER)).body;
  await settled(hidden.id);
  assert.equal((await settled(shown.id, DEVELOPER)).provider, 'developer');

  const folder = path.join(workshop, '..', 'developer');
  assert.equal(calls().at(-1)[calls().at(-1).indexOf('--rules') + 1], path.join(secret, 'rules', 'content_check.py'));
  const job = JSON.parse(fs.readFileSync(path.join(folder, 'jobs', shown.id, 'job.json'), 'utf8'));
  assert.equal(job.prompt, 'shown words');
  assert.ok(fs.existsSync(path.join(folder, 'jobs', shown.id, 'v1', 'result-1.png')));
  const { file } = (await app.api('POST', `${DEVELOPER}/jobs/${shown.id}/export`, { version: 1, picture: 1 })).body;
  assert.equal(path.dirname(file), path.join(folder, 'export'));

  for (const name of filesUnder(path.join(dir, 'workshop'))) {
    const full = path.join(dir, 'workshop', name);
    assert.equal(name.includes(hidden.id), false);
    // calls.jsonl belongs to the fake program.
    if (fs.statSync(full).isFile() && !name.endsWith('calls.jsonl')) assert.equal(fs.readFileSync(full, 'utf8').includes('hidden words'), false, name);
  }
  assert.equal((await app.api('GET', `${DEVELOPER}/jobs/${hidden.id}`)).status, 404);
  assert.equal((await app.api('GET', `${OFFLINE}/jobs/${shown.id}`)).status, 404);
  assert.equal((await app.api('GET', `${DEVELOPER}/prompt`)).body.prompt, 'shown words');
  assert.equal((await app.api('GET', `${OFFLINE}/prompt`)).body.prompt, 'hidden words');
});

test('the objects of a costume are listed with their views; a broken costume is left out', async () => {
  assert.deepEqual((await app.api('GET', `${OFFLINE}/costumes`)).body, []);
  writeCostume();
  fs.mkdirSync(path.join(workshop, '..', 'costumes', 'broken'));
  assert.deepEqual((await app.api('GET', `${OFFLINE}/costumes`)).body, [
    { id: 'hero', name: 'Hero', objects: [
      { id: 'boots', name: 'Boots', views: [{ id: 'front', name: 'FRONT', picture: true }, { id: 'back', name: 'BACK', picture: true }] },
      { id: 'hair', name: 'Hair', views: [{ id: 'front', name: 'FRONT', picture: false }] },
    ] },
  ]);
  const picture = await fetch(`${app.baseUrl}${OFFLINE}/costumes/hero/boots/back`);
  assert.ok((await picture.text()).endsWith('back'));
  assert.equal((await app.api('GET', `${OFFLINE}/costumes/hero/hair/front`)).status, 404);
  for (const bad of ['hero/boots/top', 'hero/cape/front', 'hero/boots', 'hero']) assert.equal((await app.api('GET', `${OFFLINE}/costumes/${bad}`)).status, 400);
  assert.equal((await app.api('POST', `${OFFLINE}/costumes`)).status, 405);
});

test('a costume repair takes the ticked objects and no prompt, also for a later change', async () => {
  const folder = writeCostume();
  const create = async (options) => app.api('POST', `${OFFLINE}/jobs`, { draft: await upload(), mode: 'costume', feature: 'costume', costume: 'hero', objects: { boots: 'back', hair: 'front' }, ...options });
  const { body } = await create({ prompt: 'ignored' });
  assert.deepEqual([body.costume, body.objects, body.prompt], ['hero', { boots: 'back', hair: 'front' }, undefined]);
  await settled(body.id);
  assert.equal(calls().at(-1)[calls().at(-1).indexOf('--costume') + 1], folder);
  assert.deepEqual(lastRequest(), { prompt: '', note: '', objects: { boots: 'back', hair: 'front' } });
  await app.api('POST', `${OFFLINE}/jobs/${body.id}/revise`, { note: 'x', version: 1, picture: 1 });
  await settled(body.id);
  assert.deepEqual(lastRequest(), { prompt: '', note: 'x', objects: { boots: 'back', hair: 'front' } });
  const { file } = (await app.api('POST', `${OFFLINE}/jobs/${body.id}/export`, { version: 1, picture: 1 })).body;
  assert.equal(fs.readFileSync(file.replace(/png$/, 'txt'), 'utf8'), 'boots: back\nhair: front\n');
  assert.equal((await app.api('GET', `${OFFLINE}/prompt`)).body.prompt, 'default prompt');

  for (const bad of [{ objects: {} }, { objects: undefined }, { objects: ['boots'] }, { objects: { boots: 'top' } }, { objects: { cape: 'front' } }, { costume: '../scripts' }, { costume: undefined }, { feature: 'other' }]) assert.equal((await create(bad)).status, 400);
});

test('a repair of the painted part takes exactly one object and says so to the program', async () => {
  writeCostume();
  const create = async (objects) => app.api('POST', `${OFFLINE}/jobs`, { draft: await upload(), mode: 'costume', feature: 'costume', costume: 'hero', objects, spot: true });
  const { body } = await create({ boots: 'back' });
  await settled(body.id);
  assert.deepEqual(lastRequest(), { prompt: '', note: '', objects: { boots: 'back' }, spot: true });
  assert.equal((await create({ boots: 'back', hair: 'front' })).status, 400);
});

test('a circled repair tells the program that a circle is needed', async () => {
  const { id } = (await app.api('POST', `${OFFLINE}/jobs`, { draft: await upload(), mode: 'costume', feature: 'focus', prompt: 'p' })).body;
  await settled(id);
  assert.deepEqual(lastRequest(), { prompt: 'p', note: '', needsCircle: true });
});

test('the user chooses 1 to 3 pictures, also for a later change', async () => {
  const create = async (pictures) => app.api('POST', `${OFFLINE}/jobs`, { draft: await upload(), mode: 'costume', prompt: 'p', pictures });
  const asked = () => calls().at(-1)[calls().at(-1).indexOf('--pictures') + 1];
  const { id } = (await create(1)).body;
  await settled(id);
  assert.equal(asked(), '1');
  await app.api('POST', `${OFFLINE}/jobs/${id}/revise`, { note: 'x', version: 1, picture: 1 });
  await settled(id);
  assert.equal(asked(), '1');
  await settled((await create(undefined)).body.id);
  assert.equal(asked(), '3');
  for (const bad of [0, 4, 1.5, '2']) assert.equal((await create(bad)).status, 400);
});

test('picture 2 is optional', async () => {
  await settled((await submit()).body.id);
  assert.equal(calls().at(-1).includes('--reference'), false);
  const body = { draft: await upload(), reference: await upload(), mode: 'costume', prompt: 'p' };
  const { id } = (await app.api('POST', `${OFFLINE}/jobs`, body)).body;
  await settled(id);
  const args = calls().at(-1);
  assert.equal(args[args.indexOf('--reference') + 1], path.join(secret, 'jobs', id, 'reference.png'));
  assert.equal((await fetch(`${app.baseUrl}${OFFLINE}/jobs/${id}/files/reference`)).status, 200);
});

const manualJob = (body) => app.api('POST', `${OFFLINE}/jobs`, { feature: 'manual', prompt: ' only <Picture 2> ', ratio: '16:9', size: '2K', pictures: 1, ...body });

test('the manual mode sends the words of the user unchanged, with the pictures in their order', async () => {
  const images = [];
  for (let i = 0; i < 10; i += 1) images.push(await upload());
  const { status, body } = await manualJob({ images, keepFace: true });
  assert.equal(status, 201);
  const done = await settled(body.id);
  assert.equal(done.versions[0].status, 'done');
  const folder = path.join(secret, 'jobs', body.id);
  const files = images.map((_, i) => path.join(folder, `image${i + 1}.png`));
  assert.deepEqual(lastRequest(), { prompt: 'only <Picture 2>', images: files, keepFace: true, ratio: '16:9', size: '2K' });
  assert.equal(path.basename(calls().at(-1)[0]), '--private');
  assert.equal((await fetch(`${app.baseUrl}${OFFLINE}/jobs/${body.id}/files/image10`)).status, 200);

  // A later change works on the finished picture, with only the new words.
  await app.api('POST', `${OFFLINE}/jobs/${body.id}/revise`, { note: 'red sky', version: 1, picture: 2 });
  await settled(body.id);
  assert.deepEqual(lastRequest(), { prompt: 'red sky', images: [path.join(folder, 'v1', 'result-2.png'), ...files.slice(1)], keepFace: true, ratio: '16:9', size: '2K' });
});

test('the manual mode works without pictures and refuses what the page does not offer', async () => {
  const { body } = await manualJob({});
  await settled(body.id);
  assert.deepEqual(lastRequest().images, []);
  assert.equal(calls().at(-1).includes('--llm'), false);
  for (const bad of [{ prompt: ' ' }, { ratio: '5:1' }, { ratio: undefined }, { size: '8K' }, { keepFace: 'x' }, { pictures: 4 }, { images: 'x' }, { images: ['x'] }, { images: Array(11).fill(await upload()) }]) {
    assert.equal((await manualJob(bad)).status, 400, JSON.stringify(bad));
  }
});

test('close-ups go to the program with their names, also for a later change', async () => {
  const create = async (parts) => app.api('POST', `${OFFLINE}/jobs`, { draft: await upload(), mode: 'costume', prompt: 'p', parts });
  const { id } = (await create([{ name: ' left bracer ', picture: await upload() }, { name: 'belt', picture: await upload() }])).body;
  await settled(id);
  const folder = path.join(secret, 'jobs', id);
  const expected = [{ name: 'left bracer', picture: path.join(folder, 'part1.png') }, { name: 'belt', picture: path.join(folder, 'part2.png') }];
  assert.deepEqual(lastRequest(), { prompt: 'p', note: '', parts: expected });
  assert.ok(expected.every((part) => fs.existsSync(part.picture)));
  await app.api('POST', `${OFFLINE}/jobs/${id}/revise`, { note: 'x', version: 1, picture: 1 });
  await settled(id);
  assert.deepEqual(lastRequest().parts, expected);

  const picture = await upload();
  const part = { name: 'belt', picture };
  for (const bad of ['belt', [{ picture }], [{ name: ' ', picture }], [{ name: 'x'.repeat(61), picture }], [{ name: 'belt' }], [null], Array(5).fill(part)]) {
    assert.equal((await create(bad)).status, 400);
  }
});

test('a finished job can be deleted, a running one cannot, and exports stay', async () => {
  plan({ delay: 1500 });
  const { id } = (await submit()).body;
  assert.equal((await app.api('DELETE', `${OFFLINE}/jobs/${id}`)).status, 400);
  await settled(id);
  const { file } = (await app.api('POST', `${OFFLINE}/jobs/${id}/export`, { version: 1, picture: 1 })).body;
  assert.equal((await app.api('DELETE', `${DEVELOPER}/jobs/${id}`)).status, 404);
  assert.equal((await app.api('DELETE', `${OFFLINE}/jobs/${id}`)).status, 200);
  assert.equal(fs.existsSync(path.join(secret, 'jobs', id)), false);
  assert.ok(fs.existsSync(file));
  assert.equal((await app.api('DELETE', `${OFFLINE}/jobs/${id}`)).status, 404);
  assert.equal((await app.api('DELETE', `${OFFLINE}/jobs/..%2Fexport`)).status, 404);
});

test('only an exported picture of the same space can be shown in its folder', async () => {
  const { id } = (await submit()).body;
  await settled(id);
  const { file } = (await app.api('POST', `${OFFLINE}/jobs/${id}/export`, { version: 1, picture: 1 })).body;
  assert.deepEqual(await app.api('POST', `${OFFLINE}/show-export`, { file }), { status: 200, body: { file } });
  assert.equal((await app.api('POST', `${DEVELOPER}/show-export`, { file })).status, 404);
  for (const bad of [undefined, 'C:\\Windows\\System32\\calc.exe', '..\\prompt.txt', path.join(secret, 'prompt.txt')]) {
    assert.equal((await app.api('POST', `${OFFLINE}/show-export`, { file: bad })).status, 404);
  }
});

test('unknown offline addresses are 404 / 405, other websites are refused', async () => {
  assert.equal((await app.api('GET', `${OFFLINE}/loras`)).status, 404);
  assert.equal((await app.api('DELETE', `${OFFLINE}/jobs`)).status, 405);
  assert.equal((await app.api('POST', `${OFFLINE}/status`)).status, 405);
  const res = await fetch(`${app.baseUrl}${OFFLINE}/uploads`, { method: 'POST', body: PNG, headers: { Origin: 'https://example.com' } });
  assert.equal(res.status, 403);
});
