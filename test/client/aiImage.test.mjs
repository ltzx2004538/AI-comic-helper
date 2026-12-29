// client/src/service/aiImage.js and the image calls of api.js.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FEATURES,
  IMAGES_MAX,
  SIZES,
  addImages,
  cleanImage,
  restoreImage,
  newManual,
  orderImages,
  promptOf,
  removeImage,
  viewText,
  canSubmit,
  changePart,
  claudeBlocked,
  errorKey,
  filledParts,
  firstImage,
  formatElapsed,
  hasBusyJob,
  imageSpace,
  jobsOfSpace,
  jobViews,
  latestDone,
  newPart,
  pictureCount,
  pictureFileName,
  replaceJob,
  stageText,
  costumeViews,
  spotObject,
  wholeCostume,
} from '../../client/src/service/aiImage.js';
import * as api from '../../client/src/service/api.js';
import cn from '../../client/src/translation/cn.js';

const lookup = (key) => key.split('.').reduce((node, part) => node?.[part], cn);
const job = (id, ...statuses) => ({ id, versions: statuses.map((status, i) => ({ number: i + 1, status })) });

test('a job is busy while any version is queued or running', () => {
  assert.equal(hasBusyJob([job('a', 'done'), job('b', 'failed')]), false);
  assert.equal(hasBusyJob([job('a', 'done', 'queued')]), true);
  assert.equal(hasBusyJob([job('a', 'running')]), true);
});

test('only a clear no from the Claude check blocks submitting, and each has a text', () => {
  assert.deepEqual(['missing', 'loggedOut', 'ok', '', undefined].map(claudeBlocked), [true, true, false, false, false]);
  for (const key of ['title', 'missing', 'loggedOut', 'check']) assert.ok(lookup(`aiImage.claude.${key}`), key);
});

test('a close-up needs both its picture and its name; empty rows are ignored', () => {
  const [a, b] = [newPart(), newPart()];
  assert.notEqual(a.id, b.id);
  const ready = (parts) => canSubmit({ draft: {}, offline: true, feature: 'material', prompt: 'p', parts });
  assert.equal(ready([a, b]), true);
  assert.equal(ready(changePart([a, b], a.id, { file: {} })), false);
  assert.equal(ready(changePart([a, b], a.id, { name: 'belt' })), false);
  const parts = changePart([a, b], b.id, { file: {}, name: 'belt' });
  assert.equal(ready(parts), true);
  assert.deepEqual(filledParts(parts).map((part) => part.id), [b.id]);
});

test('a repair by prompt needs a draft and a prompt', () => {
  for (const feature of ['material', 'focus']) {
    assert.equal(canSubmit({ draft: {}, mode: '', lora: '', offline: true, feature, prompt: 'p' }), true);
    assert.equal(canSubmit({ draft: {}, mode: '', lora: '', offline: true, feature, prompt: ' ' }), false);
  }
  assert.equal(canSubmit({ draft: {}, offline: true, prompt: 'p' }), false);
  assert.equal(canSubmit({ draft: null, mode: 'costume', lora: 'hero', offline: true, prompt: 'p' }), false);
});

test('the developer switch only matters offline, and each space only shows its own jobs', () => {
  assert.deepEqual([imageSpace(false, false), imageSpace(false, true), imageSpace(true, false), imageSpace(true, true)], ['claude', 'claude', 'offline', 'developer']);
  const jobs = ['claude', 'offline', 'developer'].map((provider) => ({ id: provider, provider }));
  for (const space of ['claude', 'offline', 'developer']) assert.deepEqual(jobsOfSpace(jobs, space).map((j) => j.id), [space]);
});

test('a costume repair needs a draft and a ticked object, but no words', () => {
  const form = { draft: {}, offline: true, feature: 'costume', objects: { boots: 'side' } };
  assert.equal(canSubmit(form), true);
  assert.equal(canSubmit({ ...form, objects: {} }), false);
  assert.equal(canSubmit({ ...form, draft: null }), false);
  for (const id of FEATURES) assert.ok(lookup(`aiImage.feature.${id}.name`) && lookup(`aiImage.feature.${id}.hint`), id);
});

test('the whole costume takes every object that is prepared for the side; one object keeps the side when it can', () => {
  const views = (...ids) => ids.map((id) => ({ id, name: id.toUpperCase() }));
  const [tiara, boots] = [{ id: 'tiara', views: views('front', 'side') }, { id: 'boots', views: views('front', 'side', 'back') }];
  const costume = { objects: [tiara, boots] };
  assert.deepEqual(costumeViews(costume).map((view) => view.id), ['front', 'side', 'back']);
  assert.deepEqual(wholeCostume(costume, 'side'), { tiara: 'side', boots: 'side' });
  assert.deepEqual(wholeCostume(costume, 'back'), { boots: 'back' });
  assert.deepEqual(wholeCostume({ objects: [{ ...tiara, spotOnly: true }, boots] }, 'side'), { boots: 'side' });
  assert.deepEqual(spotObject(boots, 'back'), { boots: 'back' });
  assert.deepEqual(spotObject(tiara, 'back'), { tiara: 'front' });
  assert.deepEqual(spotObject(tiara, ''), { tiara: 'front' });
});

test('the manual mode needs only words; pictures are added until the list is full', () => {
  const manual = newManual();
  assert.equal(canSubmit({ offline: true, feature: 'manual', manual }), false);
  assert.equal(canSubmit({ offline: true, feature: 'manual', manual: { ...manual, prompt: 'x' } }), true);
  const files = Array(8).fill({ type: 'image/png' });
  const images = addImages(addImages([], [...files, { type: 'text/plain' }]), files);
  assert.equal(images.length, IMAGES_MAX);
  assert.equal(new Set(images.map((image) => image.id)).size, IMAGES_MAX);
  assert.equal(removeImage(images, images[0].id)[0], images[1]);
  const [a, b, c] = images;
  const cleaned = cleanImage([a, b], b.id, 'new');
  assert.deepEqual(cleaned, [a, { id: b.id, file: 'new', original: b.file }]);
  assert.deepEqual(restoreImage(cleaned, b.id), [a, b]);
  assert.deepEqual(orderImages([a, b, c], [c.id, a.id, b.id]), [c, a, b]);
  for (const size of SIZES) assert.ok(lookup(`aiImage.manual.sizes.${size}`), size);
});

test('each version shows the words it was painted with', () => {
  const manual = { feature: 'manual', prompt: 'first' };
  assert.equal(promptOf(manual, { note: '' }), 'first');
  assert.equal(promptOf(manual, { note: 'second' }), 'second');
  assert.equal(promptOf({ feature: 'material', prompt: 'first' }, { note: 'second' }), 'first');
  assert.equal(promptOf({ feature: 'costume' }, { note: '' }), '');
});

test('the pictures of the manual mode can be looked at under their number', () => {
  assert.deepEqual(jobViews({ files: { image1: 'a', image2: 'b' } }), ['result', 'image1', 'image2']);
  assert.deepEqual(viewText('image2'), { key: 'aiImage.view.image', params: { number: '2' } });
  assert.equal(viewText('draft').key, 'aiImage.view.draft');
});

test('api: everything the offline forms fill in is sent', async () => {
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = JSON.parse(options.body);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const material = { draft: 'a', provider: 'offline', mode: 'costume', feature: 'material', prompt: 'p', reference: 'r', pictures: 1, parts: [{ name: 'belt', picture: 'b' }] };
  const costume = { draft: 'a', provider: 'offline', mode: 'costume', feature: 'costume', costume: 'c', objects: { boots: 'side' }, spot: true, pictures: 1 };
  const manual = { provider: 'offline', feature: 'manual', prompt: 'p', images: ['a', 'b'], ratio: '4:3', size: '1K', keepFace: true, pictures: 2 };
  for (const form of [material, costume, manual]) {
    await api.createImageJob(form, 'offline');
    assert.deepEqual(sent, form);
  }
});

test('the number of pictures is 1 to 3, and 3 when nothing useful was saved', () => {
  assert.deepEqual(['1', '2', '3', null, '0', '9', 'x'].map(pictureCount), [1, 2, 3, 3, 3, 3, 3]);
});

test('only a version with several pictures gets a picture number in its file name', () => {
  assert.equal(pictureFileName({ number: 2, result: {} }, 'preview', 1), 'v2-preview');
  assert.equal(pictureFileName({ number: 2, result: { pictures: 3 } }, 'result', 3), 'v2-result-3');
});

test('api: every offline call goes to the offline addresses', async () => {
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(url);
    return { ok: true, status: 200, json: async () => ({}) };
  };
  await api.fetchOfflineStatus('offline');
  await api.fetchOfflinePrompt('offline');
  await api.fetchCostumes('offline');
  await api.fetchImageJobs('offline');
  await api.uploadImage({ type: 'image/png' }, 'offline');
  await api.createImageJob({ draft: 'a' }, 'offline');
  await api.reviseImageJob('j', { note: 'n', version: 1, picture: 2 }, 'offline');
  await api.retryImageJob('j', 'offline');
  await api.cancelImageJob('j', 'offline');
  await api.exportImageJob('j', { version: 1, picture: 2 }, 'offline');
  await api.deleteImageJob('j', 'offline');
  await api.showExportedImage('f', 'offline');
  urls.push(api.imageFileUrl('j', 'draft', 'offline'), api.costumeReferenceUrl('offline', 'c', 'boots', 'back'));
  assert.equal(urls.length, 14);
  for (const url of urls) assert.ok(url.startsWith('/api/ai-image/offline/'), url);
});

test('latestDone skips a failed or running revision', () => {
  assert.equal(latestDone(job('a', 'done', 'done', 'failed')).number, 2);
  assert.equal(latestDone(job('a', 'running')), null);
});

test('jobViews leaves out the edited version when there is none', () => {
  assert.deepEqual(jobViews({ files: { draft: 'd', banana: 'b' } }), ['result', 'banana', 'draft']);
  assert.deepEqual(jobViews({ files: { draft: 'd' } }), ['result', 'draft']);
});

test('replaceJob updates a job in place and puts a new one first', () => {
  const jobs = [job('a', 'done'), job('b', 'done')];
  assert.deepEqual(replaceJob(jobs, job('b', 'done', 'queued')).map((j) => [j.id, j.versions.length]), [['a', 1], ['b', 2]]);
  assert.deepEqual(replaceJob(jobs, job('c', 'queued')).map((j) => j.id), ['c', 'a', 'b']);
});

test('firstImage ignores files that are not pictures', () => {
  const png = { type: 'image/png' };
  assert.equal(firstImage([{ type: 'text/plain' }, png]), png);
  assert.equal(firstImage([{ type: 'image/gif' }]), null);
  assert.equal(firstImage(undefined), null);
});

test('every stage and error code has a text; unknown ones fall back', () => {
  for (const stage of ['prepare', 'locate', 'inspect', 'engine', 'repair', 'choose', 'export', 'check', 'lines', 'paint', 'stopping', 'surprise']) {
    assert.ok(lookup(stageText({ status: 'running', stage }).key), stage);
  }
  assert.ok(lookup(stageText({ status: 'queued' }).key));
  assert.deepEqual(stageText({ status: 'running', stage: 'repair', current: 2, total: 5 }).params, { current: 2, total: 5 });
  for (const code of ['claude', 'declined', 'badAnswer', 'engine', 'mismatch', 'aspect', 'timeout', 'interrupted', 'declinedLocal', 'badCheck', 'circle', 'circleText', 'rules']) {
    assert.equal(errorKey(code), `aiImage.error.${code}`);
    assert.ok(lookup(errorKey(code)), code);
  }
  assert.equal(errorKey(undefined), 'aiImage.error.internal');
});

test('formatElapsed', () => {
  assert.deepEqual([0, 9000, 75000, -5].map(formatElapsed), ['0:00', '0:09', '1:15', '0:00']);
});

test('api: uploads send the file itself; the other calls send JSON', async () => {
  const calls = [];
  let reply = { status: 201, body: { uploadId: 'u1' } };
  globalThis.fetch = async (url, options) => {
    calls.push({ url, ...options });
    return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
  };
  const file = { type: 'image/png' };
  assert.equal(await api.uploadImage(file), 'u1');
  assert.deepEqual([calls[0].url, calls[0].body, calls[0].headers['Content-Type']], ['/api/ai-image/uploads', file, 'image/png']);

  await api.createImageJob({ draft: 'a', provider: 'claude', mode: 'costume' });
  assert.deepEqual(JSON.parse(calls[1].body), { draft: 'a', provider: 'claude', mode: 'costume' });
  await api.reviseImageJob('j1', { note: 'n', version: 2 });
  assert.deepEqual([calls[2].url, JSON.parse(calls[2].body)], ['/api/ai-image/jobs/j1/revise', { note: 'n', version: 2 }]);
  await api.exportImageJob('j1', { version: 2 });
  await api.cancelImageJob('j1');
  assert.deepEqual([calls[4].method, calls[4].url], ['POST', '/api/ai-image/jobs/j1/cancel']);
  assert.deepEqual([calls[3].url, JSON.parse(calls[3].body)], ['/api/ai-image/jobs/j1/export', { version: 2 }]);
  assert.equal(api.imageFileUrl('j1', 'v2-preview'), '/api/ai-image/jobs/j1/files/v2-preview');

  reply = { status: 413, body: { error: 'too large' } };
  await assert.rejects(api.uploadImage(file), { message: 'too large', status: 413 });
});
