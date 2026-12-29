// /api/ai-image: uploads, the job queue, revisions, export and the prompt. The repair program is a fake.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { afterEach, beforeEach, test } = require('node:test');
const { startApp } = require('../helpers/app.js');

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('draft')]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('banana')]);

let app;
let dir;
let exportDir;

const oldRow = JSON.stringify({ time: new Date(Date.now() - 25 * 3600 * 1000).toISOString(), event: 'too-old' });
const recentRow = JSON.stringify({ time: new Date(Date.now() - 23 * 3600 * 1000).toISOString(), event: 'recent' });
const readImageLog = () =>
  fs.readFileSync(path.join(dir, 'log', 'ai-image.jsonl'), 'utf8').trim().split('\n').map((row) => JSON.parse(row));

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-image-test-'));
  fs.mkdirSync(path.join(dir, 'log'));
  fs.writeFileSync(path.join(dir, 'log', 'ai-image.jsonl'), `${oldRow}\n${recentRow}\n`);
  exportDir = path.join(dir, 'export');
  // "python scripts/repair_job.py ..." becomes "node scripts/repair_job.py ...".
  fs.mkdirSync(path.join(dir, 'scripts'));
  for (const name of ['repair_job.py', 'local_job.py', 'manual_job.py']) fs.copyFileSync(path.join(__dirname, '..', 'helpers', 'fakeRepair.js'), path.join(dir, 'scripts', name));
  fs.writeFileSync(path.join(dir, 'local_prompt.txt'), 'default prompt\n');
  // "claude auth status" becomes "node auth status", which runs this file in the workshop folder.
  claudeExits(0);
  fs.writeFileSync(path.join(dir, 'loras.json'), JSON.stringify([{ id: 'hero', name: 'Hero', lora: 'hero.safetensors:0.7' }]));
  app = await startApp({ env: { AI_IMAGE_DIR: dir, AI_IMAGE_CLAUDE_BIN: process.execPath, AI_IMAGE_PYTHON: process.execPath, AI_IMAGE_EXPORT_DIR: exportDir, AI_IMAGE_LOG_DIR: path.join(dir, 'log') } });
});

afterEach(async () => {
  await app.stop();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

const claudeExits = (code) => fs.writeFileSync(path.join(dir, 'auth'), `process.exit(${code});`);
const plan = (value) => fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify(value));
const calls = () => fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

async function upload(data, headers) {
  const res = await fetch(`${app.baseUrl}/api/ai-image/uploads`, { method: 'POST', body: data, headers });
  return { status: res.status, body: await res.json() };
}

async function submit() {
  const draft = (await upload(PNG)).body.uploadId;
  const banana = (await upload(JPG)).body.uploadId;
  return app.api('POST', '/api/ai-image/jobs', { draft, banana, provider: 'claude', mode: 'costume', lora: 'hero' });
}

async function settled(id) {
  for (let i = 0; i < 200; i += 1) {
    const { body } = await app.api('GET', `/api/ai-image/jobs/${id}`);
    if (['done', 'failed', 'cancelled'].includes(body.versions.at(-1).status)) return body;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('job did not finish');
}

test('two uploads become a job that runs and serves its pictures', async () => {
  const created = await submit();
  assert.equal(created.status, 201);
  const job = await settled(created.body.id);
  assert.equal(job.versions[0].status, 'done');
  assert.deepEqual([job.versions[0].current, job.versions[0].total], [1, 2]);
  assert.deepEqual((await app.api('GET', '/api/ai-image/jobs')).body.map((j) => j.id), [job.id]);

  const picture = async (name) => {
    const res = await fetch(`${app.baseUrl}/api/ai-image/jobs/${job.id}/files/${name}`);
    return [res.status, res.headers.get('content-type'), Buffer.from(await res.arrayBuffer())];
  };
  assert.deepEqual(await picture('draft'), [200, 'image/png', PNG]);
  assert.deepEqual(await picture('banana'), [200, 'image/jpeg', JPG]);
  assert.equal((await picture('v1-result'))[2].toString(), 'result of v1');
  assert.equal((await picture('v1-preview'))[1], 'image/jpeg');
  assert.equal((await picture('v2-result'))[0], 404);
  assert.equal((await picture('job.json'))[0], 404);
  assert.equal((await picture('constructor'))[0], 404);
});

test('every function of the offline mode also runs here, with Claude looking at the pictures', async () => {
  const option = (name) => calls().at(-1)[calls().at(-1).indexOf(name) + 1];
  const rules = path.join(dir, '..', 'rules', 'content_check.py');
  const create = (body) => app.api('POST', '/api/ai-image/jobs', { provider: 'claude', mode: 'costume', pictures: 1, ...body });
  assert.deepEqual((await app.api('GET', '/api/ai-image/paint-prompt')).body, { prompt: 'default prompt', defaultPrompt: 'default prompt' });
  const image = (await upload(PNG)).body.uploadId;
  const manual = await create({ feature: 'manual', prompt: 'words', images: [image], ratio: '1:1', size: '2K' });
  const material = await create({ feature: 'material', prompt: 'gold', draft: (await upload(PNG)).body.uploadId });
  for (const { status, body } of [manual, material]) {
    assert.equal(status, 201);
    const job = await settled(body.id);
    assert.equal(job.versions[0].status, 'done');
    assert.equal(option('--llm'), 'claude');
    assert.equal(option('--rules'), rules);
    assert.equal(option('--private'), path.join(dir, 'output'));
    assert.equal((await fetch(`${app.baseUrl}/api/ai-image/jobs/${job.id}/files/v1-preview-1`)).status, 200);
  }
  assert.equal((await app.api('GET', '/api/ai-image/paint-prompt')).body.prompt, 'gold');
  assert.deepEqual((await app.api('GET', '/api/ai-image/costumes')).body, []);
  assert.equal((await app.api('POST', '/api/ai-image/costumes', {})).status, 405);
  assert.equal((await create({ feature: 'manual', prompt: 'x', ratio: '1:1', size: '9K' })).status, 400);
});

test('without an edited version the draft itself is repaired', async () => {
  const draft = (await upload(PNG)).body.uploadId;
  const { status, body } = await app.api('POST', '/api/ai-image/jobs', { draft, mode: 'costume', lora: 'hero' });
  assert.equal(status, 201);
  assert.deepEqual(Object.keys(body.files), ['draft']);
  assert.equal((await settled(body.id)).versions[0].status, 'done');
  assert.equal(calls().at(-1).includes('--banana'), false);
  assert.equal((await fetch(`${app.baseUrl}/api/ai-image/jobs/${body.id}/files/banana`)).status, 404);
});

test('uploads must be images, and a job needs real uploads', async () => {
  assert.equal((await upload(Buffer.from('<svg></svg>'))).status, 400);
  const { uploadId } = (await upload(PNG)).body;
  assert.equal((await app.api('POST', '/api/ai-image/jobs', { banana: uploadId })).status, 400);
  assert.equal((await app.api('POST', '/api/ai-image/jobs', { draft: uploadId, banana: '../../server.js' })).status, 400);
  assert.equal((await app.api('POST', '/api/ai-image/jobs', { draft: uploadId, banana: uploadId, provider: 'local', mode: 'costume', lora: 'hero' })).status, 400);
});

test('a revision repairs the chosen version and passes the note as one argument', async () => {
  const { id } = (await submit()).body;
  await settled(id);
  const note = '--out C:\\ & "手环" 改一下';
  const revised = await app.api('POST', `/api/ai-image/jobs/${id}/revise`, { note, version: 1 });
  assert.equal(revised.status, 201);
  const job = await settled(id);
  assert.deepEqual(job.versions.map((v) => [v.number, v.note, v.baseVersion, v.status]), [[1, '', null, 'done'], [2, note, 1, 'done']]);
  const args = calls().at(-1);
  assert.ok(args.includes(`--note=${note}`));
  assert.ok(args[args.indexOf('--base') + 1].endsWith(path.join('v1', 'result.png')));

  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/revise`, { note: ' ', version: 1 })).status, 400);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/revise`, { note: 'x', version: 9 })).status, 400);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/revise`, { note: 'x'.repeat(1001), version: 1 })).status, 400);
});

test('jobs run one at a time, in order', async () => {
  plan({ delay: 200 });
  const first = (await submit()).body;
  const second = (await submit()).body;
  assert.equal(second.versions[0].status, 'queued');
  await settled(first.id);
  assert.equal((await settled(second.id)).versions[0].status, 'done');
});

test('waiting and running jobs can be cancelled, the next one then starts, and a cancelled one can be retried', async () => {
  plan({ delay: 3000 });
  const running = (await submit()).body;
  const waiting = (await submit()).body;
  const next = (await submit()).body;
  const cancel = (id) => app.api('POST', `/api/ai-image/jobs/${id}/cancel`);
  assert.equal((await cancel(waiting.id)).body.versions[0].status, 'cancelled');
  // Let the fake program start reading before it is told to stop.
  for (let i = 0; i < 100 && !fs.existsSync(path.join(dir, 'calls.jsonl')); i += 1) await new Promise((r) => setTimeout(r, 20));
  plan({});
  assert.equal((await cancel(running.id)).status, 200);
  assert.equal((await settled(next.id)).versions[0].status, 'done');
  assert.equal((await settled(running.id)).versions[0].status, 'cancelled');
  assert.equal(calls().length, 2);

  assert.equal((await cancel(next.id)).status, 400);
  assert.equal((await cancel('20260101-000000-abcdef')).status, 404);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${waiting.id}/retry`)).status, 201);
  assert.equal((await settled(waiting.id)).versions[1].status, 'done');
});

test('a failure keeps its reason and can be retried', async () => {
  plan({ error: { error: 'not the same picture', code: 'mismatch' } });
  const { id } = (await submit()).body;
  const failed = (await settled(id)).versions[0];
  assert.deepEqual([failed.status, failed.code, failed.error], ['failed', 'mismatch', 'not the same picture']);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/export`, { version: 1 })).status, 404);

  plan({ crash: true });
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/retry`)).status, 201);
  const crashed = (await settled(id)).versions[1];
  assert.deepEqual([crashed.code, crashed.error], ['internal', 'Traceback: boom']);

  plan({});
  await app.api('POST', `/api/ai-image/jobs/${id}/retry`);
  assert.equal((await settled(id)).versions[2].status, 'done');
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/retry`)).status, 400);
});

test('the log keeps 24 hours and tells what happened to a job', async () => {
  assert.deepEqual(readImageLog().map((row) => row.event), ['recent', 'server-start']);
  plan({ crash: true });
  const { id } = (await submit()).body;
  await settled(id);
  await app.api('POST', '/api/ai-image/jobs', { draft: 'missing' });
  const rows = readImageLog().slice(2);
  assert.deepEqual(rows.map((row) => row.event), ['upload', 'upload', 'queued', 'stage', 'failed', 'request-failed']);
  assert.deepEqual([rows[4].job, rows[4].code, rows[4].stderr], [id, 'internal', 'Traceback: boom']);
  assert.deepEqual([rows[5].path, rows[5].status], ['/api/ai-image/jobs', 400]);
});

test('export copies the full-size result and never overwrites', async () => {
  const { id } = (await submit()).body;
  await settled(id);
  const first = (await app.api('POST', `/api/ai-image/jobs/${id}/export`, { version: 1 })).body.file;
  const second = (await app.api('POST', `/api/ai-image/jobs/${id}/export`, { version: 1 })).body.file;
  assert.notEqual(first, second);
  assert.equal(path.dirname(first), exportDir);
  assert.equal(fs.readFileSync(first, 'utf8'), 'result of v1');
  assert.equal(fs.readdirSync(exportDir).length, 2);
});

test('a job left running by a stopped server is reported as interrupted', async () => {
  const { id } = (await submit()).body;
  await settled(id);
  const file = path.join(dir, 'output', 'web_jobs', id, 'job.json');
  const job = JSON.parse(fs.readFileSync(file, 'utf8'));
  job.versions[0].status = 'running';
  fs.writeFileSync(file, JSON.stringify(job));
  const { versions } = (await app.api('GET', `/api/ai-image/jobs/${id}`)).body;
  assert.deepEqual([versions[0].status, versions[0].code], ['failed', 'interrupted']);
});

test('the prompt is empty at first and is kept after saving', async () => {
  assert.deepEqual((await app.api('GET', '/api/ai-image/prompt')).body, { prompt: '' });
  await app.api('PUT', '/api/ai-image/prompt', { prompt: '保持五官\n不变' });
  assert.deepEqual((await app.api('GET', '/api/ai-image/prompt')).body, { prompt: '保持五官\n不变' });
  assert.equal((await app.api('PUT', '/api/ai-image/prompt', { prompt: 'x'.repeat(5001) })).status, 400);
  assert.equal((await app.api('PUT', '/api/ai-image/prompt', {})).status, 400);
});

test('other websites are refused, and unknown addresses are 404 / 405', async () => {
  assert.equal((await upload(PNG, { Origin: 'https://example.com' })).status, 403);
  assert.equal((await upload(PNG, { Origin: 'http://localhost:5173' })).status, 201);
  assert.equal((await app.api('GET', '/api/ai-image/jobs/..%2F..')).status, 404);
  assert.equal((await app.api('GET', '/api/ai-image/nothing')).status, 404);
  assert.equal((await app.api('DELETE', '/api/ai-image/jobs')).status, 405);
  assert.equal((await app.api('GET', '/api/ai-image/uploads')).status, 405);
});

test('a job needs a mode that is ready and a known LoRA, which reaches the repair program', async () => {
  assert.deepEqual((await app.api('GET', '/api/ai-image/loras')).body, [{ id: 'hero', name: 'Hero' }]);
  const draft = (await upload(PNG)).body.uploadId;
  const status = async (options) => (await app.api('POST', '/api/ai-image/jobs', { draft, ...options })).status;
  assert.equal(await status({}), 400);
  assert.equal(await status({ mode: 'material', lora: 'hero' }), 400);
  assert.equal(await status({ mode: 'costume' }), 400);
  assert.equal(await status({ mode: 'costume', lora: 'other' }), 400);
  const { body } = await app.api('POST', '/api/ai-image/jobs', { draft, mode: 'costume', lora: 'hero' });
  const job = await settled(body.id);
  assert.deepEqual([job.mode, job.lora], ['costume', 'hero']);
  assert.ok(JSON.stringify(calls()[0]).includes('--lora=hero'));
});

test('nothing starts while Claude is signed out', async () => {
  assert.deepEqual((await app.api('GET', '/api/ai-image/status')).body, { claude: 'ok' });
  const { id } = (await submit()).body;
  await settled(id);
  claudeExits(1);
  assert.deepEqual((await app.api('GET', '/api/ai-image/status')).body, { claude: 'loggedOut' });
  assert.equal((await submit()).status, 503);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/revise`, { note: 'x', version: 1 })).status, 503);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/retry`)).status, 503);
  assert.equal((await app.api('POST', `/api/ai-image/jobs/${id}/export`, { version: 1 })).status, 201);
  assert.equal(calls().length, 1);
});

test('a missing Claude Code is told apart from a signed-out one', async () => {
  const plain = await startApp({ env: { AI_IMAGE_DIR: dir, AI_IMAGE_LOG_DIR: path.join(dir, 'log'), AI_IMAGE_CLAUDE_BIN: path.join(dir, 'no-claude.exe') } });
  try {
    assert.deepEqual((await plain.api('GET', '/api/ai-image/status')).body, { claude: 'missing' });
  } finally {
    await plain.stop();
  }
});

test('jobs and forgotten uploads are deleted 24 hours after their last activity, exports stay', async () => {
  const hoursAgo = (hours) => new Date(Date.now() - hours * 3600 * 1000);
  const jobs = path.join(dir, 'output', 'web_jobs');
  const addJob = (id, versions) => {
    fs.mkdirSync(path.join(jobs, id, 'v1'), { recursive: true });
    fs.writeFileSync(path.join(jobs, id, 'v1', 'result.png'), PNG);
    fs.writeFileSync(path.join(jobs, id, 'job.json'), JSON.stringify({ id, createdAt: hoursAgo(50), files: {}, versions }));
  };
  addJob('20260101-000000-aaaaaa', [{ status: 'done', createdAt: hoursAgo(26), finishedAt: hoursAgo(25) }]);
  addJob('20260101-000000-bbbbbb', [{ status: 'done', createdAt: hoursAgo(26), finishedAt: hoursAgo(23) }]);
  addJob('20260101-000000-cccccc', [{ status: 'done', finishedAt: hoursAgo(49) }, { status: 'running', createdAt: hoursAgo(1) }]);
  addJob('my-own-folder', []);
  fs.mkdirSync(path.join(jobs, 'uploads'));
  const uploads = { old: `${'a'.repeat(24)}.png`, recent: `${'b'.repeat(24)}.png` };
  for (const name of Object.values(uploads)) fs.writeFileSync(path.join(jobs, 'uploads', name), PNG);
  fs.utimesSync(path.join(jobs, 'uploads', uploads.old), hoursAgo(25), hoursAgo(25));
  fs.mkdirSync(exportDir);
  const exported = path.join(exportDir, '20260101-000000-aaaaaa_v1.png');
  fs.writeFileSync(exported, PNG);
  fs.utimesSync(exported, hoursAgo(99), hoursAgo(99));

  const script = path.join(__dirname, '..', '..', 'server', 'aiImageClean.js');
  const env = { ...process.env, AI_IMAGE_DIR: dir, AI_IMAGE_LOG_DIR: path.join(dir, 'log') };
  const clean = (...args) => execFileSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });
  assert.match(clean('--dry-run'), /Would delete 2\n/);
  assert.equal(fs.readdirSync(jobs).length, 5);

  // The server cleans when it starts.
  const second = await startApp({ env: { AI_IMAGE_DIR: dir, AI_IMAGE_LOG_DIR: path.join(dir, 'log') } });
  await second.stop();
  assert.deepEqual(fs.readdirSync(jobs).sort(), ['20260101-000000-bbbbbb', '20260101-000000-cccccc', 'my-own-folder', 'uploads']);
  assert.deepEqual(fs.readdirSync(path.join(jobs, 'uploads')), [uploads.recent]);
  assert.ok(fs.existsSync(exported));
  assert.equal(readImageLog().filter((row) => row.event === 'expired').length, 2);
  assert.match(clean(), /Deleted 0\n/);
});

test('without AI_IMAGE_DIR the page gets a clear 503', async () => {
  const plain = await startApp();
  try {
    const { status, body } = await plain.api('GET', '/api/ai-image/jobs');
    assert.equal(status, 503);
    assert.match(body.error, /AI_IMAGE_DIR/);
  } finally {
    await plain.stop();
  }
});
