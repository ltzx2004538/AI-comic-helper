// Image enhancement jobs: keeps the uploaded pictures and results in the image workshop folder (AI_IMAGE_DIR) and
// runs its repair script, one job at a time because there is only one GPU.
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { cleanObjects, costumeDir, findView, listCostumes } = require('./aiImageCostumes.js');
const { logImage } = require('./aiImageLog.js');
const { developerDir, privateDir, privateProblem } = require('./aiImagePrivate.js');
const { httpError } = require('./llm.js');

const MAX_UPLOAD_BYTES = 60 * 1024 * 1024;
const MAX_NOTE = 1000;
const MAX_PROMPT = 5000;
// Offline pictures per run; the page offers the same numbers (PICTURE_COUNTS).
const MAX_PICTURES = 3;
// Close-ups per offline job; the page has the same limits (PARTS_MAX, PART_NAME_MAX).
const MAX_PARTS = 4;
const MAX_PART_NAME = 60;
const JOB_TIMEOUT_MS = Number(process.env.AI_IMAGE_TIMEOUT_MS) || 20 * 60 * 1000;
const MODES = ['costume'];
// What the offline mode can do; the page has the same list (FEATURES).
const LOCAL_FEATURES = ['costume', 'material', 'focus', 'manual'];
// Manual mode; the page offers the same (IMAGES_MAX, RATIOS, SIZES).
const MAX_IMAGES = 10;
const RATIOS = ['auto', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9'];
const SIZES = ['1K', '2K', '4K'];
// How long a cancelled repair gets to stop the GPU work and delete its temporary pictures before it is killed.
const STOP_GRACE_MS = 15000;
const CLAUDE_CHECK_MS = 15000;
const EXPORT_NAME = /^\d{8}-\d{6}-[0-9a-f]{6}_v\d+(-\d+)?(_\d+)?\.png$/;
const JOB_ID = /^\d{8}-\d{6}-[0-9a-f]{6}$/;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };

const queue = [];
let active = null;

const enabled = () => Boolean(process.env.AI_IMAGE_DIR);

// The spaces share the queue (one GPU) and nothing else: each has its own pictures, records, exports and log.
// Every function below gets the space it works in, so one can never list or open a job of another.
const CLAUDE = {
  provider: 'claude',
  // What the paint program may write to; web_jobs lies inside.
  root: () => path.join(process.env.AI_IMAGE_DIR, 'output'),
  jobsDir: () => path.join(process.env.AI_IMAGE_DIR, 'output', 'web_jobs'),
  // Next to the workshop folder, not in this repository: pictures don't belong in a public (or cloud-synced) project.
  exportDir: () => process.env.AI_IMAGE_EXPORT_DIR || path.join(process.env.AI_IMAGE_DIR, '..', 'export'),
  log: logImage,
  // Finished pictures never change, so the browser may keep them.
  cacheControl: 'private, max-age=86400',
};
// The offline mode, once for each position of the developer switch. problem: '' when the space can be used.
const localSpace = (provider, root, problem) => ({
  provider,
  root,
  problem,
  jobsDir: () => path.join(root(), 'jobs'),
  exportDir: () => path.join(root(), 'export'),
  log: (event, details) => logImage(event, details, path.join(root(), 'log')),
  // No copy in the browser's cache, which lies outside the folder.
  cacheControl: 'no-store',
});
const OFFLINE = localSpace('offline', privateDir, privateProblem);
const DEVELOPER = localSpace('developer', developerDir, () => '');
// First part of the address -> space.
const LOCAL_SPACES = { offline: OFFLINE, developer: DEVELOPER };

const promptFile = () => path.join(process.env.AI_IMAGE_DIR, 'output', 'web_prompt.txt');

function requireEnabled() {
  if (!enabled()) throw httpError(503, 'AI_IMAGE_DIR is not set in .env');
}

function requireUsable(space) {
  const problem = space.problem();
  if (problem) throw httpError(503, `offline mode: ${problem}`);
}

// The browser sends an Origin with every POST / PUT. Refusing other sites keeps a random web page from starting jobs here.
function requireLocalOrigin(req) {
  const { origin } = req.headers;
  if (!origin) return;
  let host = '';
  try {
    host = new URL(origin).hostname;
  } catch {
    // "null" origin: refused below.
  }
  if (host !== 'localhost' && host !== '127.0.0.1') throw httpError(403, 'only this computer may use this');
}

function writeJson(file, value) {
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}

const jobFolder = (space, id) => path.join(space.jobsDir(), id);
const saveJob = (space, job) => writeJson(path.join(jobFolder(space, job.id), 'job.json'), job);

function readJob(space, id) {
  if (!JOB_ID.test(id)) throw httpError(404, `job ${id} not found`);
  let job;
  try {
    job = JSON.parse(fs.readFileSync(path.join(jobFolder(space, id), 'job.json'), 'utf8'));
  } catch {
    throw httpError(404, `job ${id} not found`);
  }
  // A job is only alive while this process knows it; after a restart it can never finish.
  for (const version of job.versions) {
    const known = (active && active.version.key === version.key) || queue.some((q) => q.version.key === version.key);
    if ((version.status === 'queued' || version.status === 'running') && !known) {
      version.status = 'failed';
      version.code = 'interrupted';
    }
  }
  return job;
}

function listJobs(space) {
  let names = [];
  try {
    names = fs.readdirSync(space.jobsDir());
  } catch {
    // No job yet.
  }
  return names.filter((n) => JOB_ID.test(n) && fs.existsSync(path.join(jobFolder(space, n), 'job.json'))).sort().reverse().map((n) => readJob(space, n));
}

function imageType(head) {
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return '.jpg';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return '.webp';
  return null;
}

function readBinary(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      // Keep reading without storing, so the browser gets the 413 instead of a broken connection.
      if (size <= MAX_UPLOAD_BYTES) chunks.push(chunk);
      else chunks.length = 0;
    });
    req.on('error', reject);
    req.on('end', () => {
      if (size > MAX_UPLOAD_BYTES) reject(httpError(413, `image is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`));
      else resolve(Buffer.concat(chunks));
    });
  });
}

const uploadsDir = (space) => path.join(space.jobsDir(), 'uploads');

async function saveUpload(space, req) {
  const data = await readBinary(req);
  const type = imageType(data);
  if (!type) throw httpError(400, 'only PNG, JPG and WebP images are supported');
  const uploadId = crypto.randomBytes(12).toString('hex') + type;
  fs.mkdirSync(uploadsDir(space), { recursive: true });
  fs.writeFileSync(path.join(uploadsDir(space), uploadId), data);
  space.log('upload', { uploadId, bytes: data.length });
  return { uploadId };
}

function uploadPath(space, id) {
  const file = path.join(uploadsDir(space), String(id));
  if (!/^[0-9a-f]{24}\.(png|jpg|webp)$/.test(String(id)) || !fs.existsSync(file)) throw httpError(400, 'upload the image first');
  return file;
}

function newVersion(job, note, baseVersion) {
  const number = job.versions.length + 1;
  return { key: `${job.id}/v${number}`, number, note, baseVersion, status: 'queued', createdAt: new Date().toISOString() };
}

// The workshop decides which LoRAs exist: loras.json holds [{ id, name, lora }].
function listLoras() {
  try {
    return JSON.parse(fs.readFileSync(path.join(process.env.AI_IMAGE_DIR, 'loras.json'), 'utf8')).map(({ id, name }) => ({ id, name }));
  } catch (err) {
    logImage('loras-unreadable', { error: err.message });
    return [];
  }
}

// [{ name, picture: uploadId }] -> [{ name, file }]
function cleanParts(space, parts) {
  if (!Array.isArray(parts) || parts.length > MAX_PARTS) throw httpError(400, `parts must be a list of at most ${MAX_PARTS}`);
  return parts.map((part) => {
    const name = typeof part?.name === 'string' ? part.name.trim() : '';
    if (!name || name.length > MAX_PART_NAME) throw httpError(400, `each close-up needs a name of at most ${MAX_PART_NAME} characters`);
    return { name, file: uploadPath(space, part.picture) };
  });
}

// Everything is the user's: the prompt, up to ten pictures (or none), the ratio and the size.
function createManualJob(space, { prompt, images = [], ratio, size, keepFace = false, pictures = 1 }) {
  const text = cleanPrompt(prompt);
  if (!Array.isArray(images) || images.length > MAX_IMAGES) throw httpError(400, `images must be a list of at most ${MAX_IMAGES}`);
  if (!RATIOS.includes(ratio)) throw httpError(400, 'choose a ratio');
  if (!SIZES.includes(size)) throw httpError(400, 'choose a size');
  if (typeof keepFace !== 'boolean') throw httpError(400, 'keepFace must be true or false');
  checkPictures(pictures);
  const files = Object.fromEntries(images.map((id, i) => [`image${i + 1}`, uploadPath(space, id)]));
  return storeJob(space, { mode: 'costume', feature: 'manual', prompt: text, ratio, size, keepFace, pictures }, files);
}

function checkPictures(pictures) {
  if (!(Number.isInteger(pictures) && pictures >= 1 && pictures <= MAX_PICTURES)) throw httpError(400, `pictures must be 1 to ${MAX_PICTURES}`);
}

// Both modes have the same functions. A Claude job without one is of the older kind: repair_job.py with a LoRA.
function createJob(space, { draft, banana, provider = space.provider, mode, lora, feature = space === CLAUDE ? undefined : 'material', prompt, reference, costume, objects, spot = false, pictures = MAX_PICTURES, parts = [] }) {
  if (provider !== space.provider) throw httpError(400, `provider ${provider} is not supported yet`);
  if (!MODES.includes(mode)) throw httpError(400, 'choose what to do with the picture');
  const older = feature === undefined;
  // The new program paints the whole picture without a LoRA.
  if (older && !listLoras().some((item) => item.id === lora)) throw httpError(400, 'choose a LoRA');
  if (!older && !LOCAL_FEATURES.includes(feature)) throw httpError(400, 'choose a function');
  // The prompt of a costume is built in: the user only ticks its objects.
  const special = feature === 'costume' ? { costume, objects: cleanObjects(space.log, costume, objects), spot: spot === true || undefined } : {};
  if (special.spot && Object.keys(special.objects).length > 1) throw httpError(400, 'choose one object for the painted part');
  const text = older || special.costume ? undefined : cleanPrompt(prompt);
  if (!older) checkPictures(pictures);
  // Without an edited version the draft itself is repaired (pictures with no face don't need the external tool).
  const files = { draft: uploadPath(space, draft) };
  if (banana && older) files.banana = uploadPath(space, banana);
  // A costume brings its own reference picture.
  if (reference && !older && !special.costume) files.reference = uploadPath(space, reference);
  const closeUps = older || special.costume ? [] : cleanParts(space, parts);
  closeUps.forEach((part, i) => {
    files[`part${i + 1}`] = part.file;
  });
  // The next picture starts with the prompt that was used last.
  if (text) fs.mkdirSync(space.root(), { recursive: true });
  if (text) fs.writeFileSync(lastPromptFile(space), text, 'utf8');
  return storeJob(space, { mode, lora, feature, ...special, prompt: text, pictures: older ? undefined : pictures, parts: closeUps.length ? closeUps.map((part) => part.name) : undefined }, files);
}

// files: { <name in the job>: uploaded file }. The uploads move into the folder of the job.
function storeJob(space, details, files) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const job = { id: `${stamp}-${crypto.randomBytes(3).toString('hex')}`, provider: space.provider, ...details, createdAt: new Date().toISOString(), files: {}, versions: [] };
  fs.mkdirSync(jobFolder(space, job.id), { recursive: true });
  for (const [name, file] of Object.entries(files)) {
    job.files[name] = name + path.extname(file);
    fs.copyFileSync(file, path.join(jobFolder(space, job.id), job.files[name]));
  }
  for (const file of new Set(Object.values(files))) fs.rmSync(file);
  return enqueue(space, job, newVersion(job, '', null));
}

function reviseJob(space, id, { note, version, picture = 1 }) {
  const job = readJob(space, id);
  const text = String(note || '').trim();
  if (!text) throw httpError(400, 'note is required');
  if (text.length > MAX_NOTE) throw httpError(400, `note is longer than ${MAX_NOTE} characters`);
  const base = job.versions.find((v) => v.number === version);
  if (!base || base.status !== 'done') throw httpError(400, 'version must be a finished one');
  return enqueue(space, job, { ...newVersion(job, text, base.number), basePicture: pictureNumber(base, picture) });
}

// A failed version runs again under a new number, so its error stays visible in job.json.
function retryJob(space, id) {
  const job = readJob(space, id);
  const last = job.versions.at(-1);
  if (last.status !== 'failed' && last.status !== 'cancelled') throw httpError(400, 'only a failed or cancelled job can be retried');
  return enqueue(space, job, { ...newVersion(job, last.note, last.baseVersion), basePicture: last.basePicture });
}

function cancelJob(space, id) {
  readJob(space, id);
  const waiting = queue.findIndex((q) => q.space === space && q.jobId === id);
  if (waiting >= 0) {
    const [{ version }] = queue.splice(waiting, 1);
    update(space, id, version, { status: 'cancelled', finishedAt: new Date().toISOString() });
    space.log('cancelled', { job: id, version: version.number, whileWaiting: true });
  } else if (active && active.space === space && active.jobId === id) active.stop('cancelled');
  else throw httpError(400, 'this job is not running');
  return readJob(space, id);
}

// Exports stay: they were taken out on purpose.
function deleteJob(space, id) {
  const job = readJob(space, id);
  if (job.versions.some((v) => v.status === 'queued' || v.status === 'running')) throw httpError(400, 'cancel the job first');
  fs.rmSync(jobFolder(space, id), { recursive: true, maxRetries: 3, retryDelay: 100 });
  space.log('deleted', { job: id });
  return { id };
}

function enqueue(space, job, version) {
  job.versions.push(version);
  saveJob(space, job);
  queue.push({ space, jobId: job.id, version });
  space.log('queued', { job: job.id, version: version.number, files: Object.keys(job.files), note: version.note, waiting: queue.length });
  runNext();
  return readJob(space, job.id);
}

function update(space, jobId, version, changes) {
  Object.assign(version, changes);
  const job = JSON.parse(fs.readFileSync(path.join(jobFolder(space, jobId), 'job.json'), 'utf8'));
  job.versions[version.number - 1] = version;
  saveJob(space, job);
}

function claudeArgs(job, version) {
  const folder = jobFolder(CLAUDE, job.id);
  const args = ['repair_job.py', '--draft', path.join(folder, job.files.draft)];
  if (job.files.banana) args.push('--banana', path.join(folder, job.files.banana));
  if (version.baseVersion) args.push('--base', path.join(folder, `v${version.baseVersion}`, 'result.png'));
  // Jobs from before the choice existed use the program's default.
  if (job.lora) args.push(`--lora=${job.lora}`);
  // "=" keeps a note that starts with "-" from being read as an option.
  if (version.note) args.push(`--note=${version.note}`);
  return args;
}

// Who looks at the pictures, and the rules for it. The offline mode never names Claude, and Claude never gets the rules of the private folder.
function llmArgs(space) {
  if (space === CLAUDE) return ['--llm', 'claude', '--rules', path.join(process.env.AI_IMAGE_DIR, '..', 'rules', 'content_check.py')];
  // The user's own rules, for both positions of the developer switch.
  if (!privateProblem()) return ['--rules', path.join(privateDir(), 'rules', 'content_check.py')];
  return [];
}

// A finished picture that is changed further takes the place of picture 1, and only the new words count.
function manualArgs(space, job, version) {
  const folder = jobFolder(space, job.id);
  const request = path.join(folder, `v${version.number}-request.json`);
  const images = Object.keys(job.files).map((name) => path.join(folder, job.files[name]));
  if (version.baseVersion) images[0] = path.join(folder, `v${version.baseVersion}`, `result-${version.basePicture}.png`);
  writeJson(request, { prompt: version.note || job.prompt, images, keepFace: job.keepFace, ratio: job.ratio, size: job.size });
  return ['manual_job.py', '--private', space.root(), '--request', request, '--pictures', String(job.pictures), ...llmArgs(space)];
}

function programArgs(space, job, version) {
  if (!job.feature && space === CLAUDE) return claudeArgs(job, version);
  if (job.feature === 'manual') return manualArgs(space, job, version);
  return localArgs(space, job, version);
}

function localArgs(space, job, version) {
  const folder = jobFolder(space, job.id);
  // In a file: other programs can read the arguments of a running one, and they show up in crash reports.
  const request = path.join(folder, `v${version.number}-request.json`);
  const parts = job.parts?.map((name, i) => ({ name, picture: path.join(folder, job.files[`part${i + 1}`]) }));
  const prompt = job.objects ? '' : job.prompt || defaultPrompt();
  // Without a circle this function has nothing to do; painting the whole picture instead would be a surprise.
  const needsCircle = job.feature === 'focus' || undefined;
  writeJson(request, { prompt, note: version.note, parts, objects: job.objects, spot: job.spot, needsCircle });
  const args = ['local_job.py', '--draft', path.join(folder, job.files.draft), '--private', space.root(), '--request', request, ...llmArgs(space)];
  args.push('--pictures', String(job.pictures || MAX_PICTURES));
  if (job.objects) args.push('--costume', costumeDir(job.costume));
  if (job.files.reference) args.push('--reference', path.join(folder, job.files.reference));
  if (version.baseVersion) args.push('--base', path.join(folder, `v${version.baseVersion}`, `result-${version.basePicture}.png`));
  return args;
}

function runNext() {
  if (active || queue.length === 0) return;
  active = queue.shift();
  const { space, jobId, version } = active;
  const folder = jobFolder(space, jobId);
  const root = process.env.AI_IMAGE_DIR;
  const job = JSON.parse(fs.readFileSync(path.join(folder, 'job.json'), 'utf8'));
  update(space, jobId, version, { status: 'running', stage: 'prepare', startedAt: new Date().toISOString() });

  const python = process.env.AI_IMAGE_PYTHON || path.join(root, 'tools', 'psdenv', 'Scripts', 'python.exe');
  const [script, ...args] = programArgs(space, job, version);
  args.unshift(path.join(root, 'scripts', script));
  args.push('--out', path.join(folder, `v${version.number}`));
  args.push('--watch-stdin');

  // An argument list without a shell: nothing in the note can become a command.
  const child = spawn(python, args, { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  // The program may already be gone when it is told to stop.
  child.stdin.on('error', () => {});
  let rest = '';
  let stderr = '';
  let finished = false;
  let outcome = null;
  let stopped = null;
  let killTimer = null;

  // reason: 'cancelled' or 'timeout'.
  function stop(reason) {
    if (stopped) return;
    stopped = reason;
    if (reason === 'cancelled') update(space, jobId, version, { stage: 'stopping' });
    child.stdin.end('cancel\n');
    killTimer = setTimeout(() => child.kill(), STOP_GRACE_MS);
  }

  active.stop = stop;
  const timer = setTimeout(() => stop('timeout'), JOB_TIMEOUT_MS);

  function readMessage(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.stage && !stopped) {
      const { stage, current, total } = message;
      update(space, jobId, version, { stage, current, total });
      space.log('stage', { job: jobId, version: version.number, stage, current, total });
    }
    if (message.done) outcome = { status: 'done', result: message.done };
    if (message.error) outcome = { status: 'failed', code: message.code || 'internal', error: message.error };
  }

  function finish(fallback) {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    clearTimeout(killTimer);
    if (rest) readMessage(rest);
    let changes = outcome || { status: 'failed', code: 'internal', error: fallback || stderr.slice(-400) };
    if (stopped === 'timeout') changes = { status: 'failed', code: 'timeout' };
    if (stopped === 'cancelled') changes = { status: 'cancelled' };
    update(space, jobId, version, { ...changes, finishedAt: new Date().toISOString() });
    const entry = { job: jobId, version: version.number, seconds: Math.round((Date.now() - new Date(version.startedAt)) / 1000), ...changes };
    // The end of the program's own output explains crashes that have no error message.
    if (changes.status === 'failed') entry.stderr = stderr;
    space.log(changes.status, entry);
    active = null;
    runNext();
  }

  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    const lines = (rest + chunk).split('\n');
    rest = lines.pop();
    lines.forEach(readMessage);
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => (stderr = (stderr + chunk).slice(-4000)));
  child.on('error', (err) => finish(err.message));
  child.on('close', () => finish());
}

function finishedVersion(job, number) {
  const version = job.versions.find((v) => v.number === Number(number));
  if (!version || version.status !== 'done') throw httpError(404, 'this version is not finished');
  return version;
}

// The offline program paints several pictures per version, the Claude one a single picture.
function pictureNumber(version, picture) {
  const number = Number(picture);
  if (!Number.isInteger(number) || number < 1 || number > (version.result.pictures || 1)) throw httpError(404, 'no such picture');
  return number;
}

// kind: 'result' or 'preview'.
function pictureFile(version, kind, picture) {
  const number = pictureNumber(version, picture);
  const suffix = version.result.pictures ? `-${number}` : '';
  return path.join(`v${version.number}`, `${kind}${suffix}${kind === 'preview' ? '.jpg' : '.png'}`);
}

const jobText = (job) => job.prompt || Object.entries(job.objects).map((entry) => entry.join(': ')).join('\n');
const exportedText = (job, version) => (version.note ? `${jobText(job)}\n\n[v${version.number}] ${version.note}\n` : `${jobText(job)}\n`);

// Never overwrites: exporting the same version twice gives a second file.
function exportJob(space, id, { version, picture = 1 }) {
  const job = readJob(space, id);
  const chosen = finishedVersion(job, version);
  const source = path.join(jobFolder(space, id), pictureFile(chosen, 'result', picture));
  const base = `${job.id}_v${chosen.number}${chosen.result.pictures ? `-${picture}` : ''}`;
  fs.mkdirSync(space.exportDir(), { recursive: true });
  for (let copy = 1; ; copy += 1) {
    const name = `${base}${copy > 1 ? `_${copy}` : ''}.png`;
    try {
      fs.copyFileSync(source, path.join(space.exportDir(), name), fs.constants.COPYFILE_EXCL);
      // The job is deleted after a day; the prompt is what makes the picture repeatable.
      if (job.prompt || job.objects) fs.writeFileSync(path.join(space.exportDir(), name.replace(/\.png$/, '.txt')), exportedText(job, chosen), 'utf8');
      space.log('export', { job: id, version: chosen.number, file: name });
      return { file: path.join(space.exportDir(), name) };
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
  }
}

// Opens the export folder with the file selected. Only files this app exported, so no page can open anything else.
function showExport(space, { file }) {
  const name = path.basename(String(file || ''));
  const target = path.join(space.exportDir(), name);
  if (!EXPORT_NAME.test(name) || !fs.existsSync(target)) throw httpError(404, 'the exported picture is no longer there');
  // Explorer wants its own quoting: /select,"path". The name holds no quotes (checked above).
  const child = spawn(process.env.AI_IMAGE_EXPLORER || 'explorer.exe', [`/select,"${target}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true });
  child.on('error', (err) => space.log('open-failed', { error: err.message }));
  child.unref();
  return { file: target };
}

// name: draft, banana, reference, part<n>, image<n>, or v<n>-preview / v<n>-result, with -<picture> at the end when a version has several.
function sendFile(space, res, id, name) {
  const job = readJob(space, id);
  const match = name.match(/^v(\d+)-(preview|result)(?:-(\d+))?$/);
  let file;
  if (match) file = pictureFile(finishedVersion(job, match[1]), match[2], match[3] || 1);
  else if (Object.hasOwn(job.files, name)) file = job.files[name];
  else throw httpError(404, 'not found');
  const data = fs.readFileSync(path.join(jobFolder(space, id), file));
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)], 'Cache-Control': space.cacheControl });
  res.end(data);
}

// ---- the prompt of the offline mode ----
const defaultPrompt = () => fs.readFileSync(path.join(process.env.AI_IMAGE_DIR, 'local_prompt.txt'), 'utf8').trim();
const lastPromptFile = (space) => path.join(space.root(), 'prompt.txt');

function cleanPrompt(prompt) {
  const text = typeof prompt === 'string' ? prompt.trim() : '';
  if (!text) throw httpError(400, 'prompt is required');
  if (text.length > MAX_PROMPT) throw httpError(400, `prompt must be text of at most ${MAX_PROMPT} characters`);
  return text;
}

function readLocalPrompt(space) {
  const fallback = defaultPrompt();
  try {
    return { prompt: fs.readFileSync(lastPromptFile(space), 'utf8'), defaultPrompt: fallback };
  } catch {
    return { prompt: fallback, defaultPrompt: fallback };
  }
}

// ---- the prompt the user copies into the external tool ----
// The design an object is repaired after, so the user can see it.
function sendReference(space, res, costume, object, view) {
  const file = findView(space.log, costume, object, view).reference;
  const type = file && MIME[path.extname(file).toLowerCase()];
  if (!type || !fs.existsSync(file)) throw httpError(404, 'the costume has no reference picture');
  res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
  res.end(fs.readFileSync(file));
}

function readPrompt() {
  try {
    return { prompt: fs.readFileSync(promptFile(), 'utf8') };
  } catch {
    return { prompt: '' };
  }
}

function savePrompt({ prompt }) {
  if (typeof prompt !== 'string' || prompt.length > MAX_PROMPT) throw httpError(400, `prompt must be text of at most ${MAX_PROMPT} characters`);
  fs.mkdirSync(path.dirname(promptFile()), { recursive: true });
  fs.writeFileSync(promptFile(), prompt, 'utf8');
  return { prompt };
}

// 'ok', 'missing' (not installed) or 'loggedOut'. Costs no usage: the command only reads the saved login.
function claudeState() {
  // The repair program drops these too, so both see the same login.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('CLAUDE')));
  const options = { cwd: process.env.AI_IMAGE_DIR, env, timeout: CLAUDE_CHECK_MS, windowsHide: true };
  return new Promise((resolve) => {
    execFile(process.env.AI_IMAGE_CLAUDE_BIN || 'claude', ['auth', 'status'], options, (err) => {
      if (!err) resolve('ok');
      else resolve(err.code === 'ENOENT' ? 'missing' : 'loggedOut');
    });
  });
}

async function requireClaude() {
  const state = await claudeState();
  if (state !== 'ok') throw httpError(503, `start Claude first (${state})`);
}

// Handles everything under /api/ai-image. send and readBody come from server.js.
async function handleAiImage(req, res, url, helpers) {
  const parts = url.pathname.split('/').slice(3);
  const local = Object.hasOwn(LOCAL_SPACES, parts[0]) ? LOCAL_SPACES[parts[0]] : null;
  try {
    requireEnabled();
    if (req.method !== 'GET') requireLocalOrigin(req);
    if (local) await routeLocal(local, req, res, parts.slice(1), helpers);
    else await routeClaude(req, res, parts, helpers);
  } catch (err) {
    const entry = { method: req.method, path: url.pathname, status: err.status || 500, error: err.message };
    // Without a usable private folder there is no place for this entry; the common log must not get it instead.
    if (!local) CLAUDE.log('request-failed', entry);
    else if (!local.problem()) local.log('request-failed', entry);
    throw err;
  }
}

// /api/ai-image/offline/... and /developer/...: never looks for Claude, not even to see whether it is signed in.
async function routeLocal(space, req, res, parts, { send, readBody }) {
  const [resource, ...rest] = parts.map(decodeURIComponent);
  if (`${req.method} ${resource}` === 'GET status') return send(res, 200, { problem: space.problem() });
  requireUsable(space);
  if (`${req.method} ${resource}` === 'GET prompt') return send(res, 200, readLocalPrompt(space));
  if (`${req.method} ${resource}` === 'POST uploads') return send(res, 201, await saveUpload(space, req));
  if (`${req.method} ${resource}` === 'GET costumes') {
    // costumes, or costumes/<id>/<object>/<view>: the reference picture.
    if (rest.length === 0) return send(res, 200, listCostumes(space.log));
    return sendReference(space, res, ...rest);
  }
  if (`${req.method} ${resource}` === 'POST show-export') return send(res, 200, showExport(space, await readBody(req)));
  if (resource === 'jobs') return routeJobs(space, req, res, rest, { send, readBody });
  if (['costumes', 'prompt', 'show-export', 'status', 'uploads'].includes(resource)) return send(res, 405, { error: 'method not allowed' });
  send(res, 404, { error: 'not found' });
}

async function routeClaude(req, res, parts, { send, readBody }) {
  const [resource, ...rest] = parts.map(decodeURIComponent);
  const call = `${req.method} ${resource}`;
  if (call === 'GET status') return send(res, 200, { claude: await claudeState() });
  if (call === 'GET loras') return send(res, 200, listLoras());
  if (call === 'GET prompt') return send(res, 200, readPrompt());
  if (call === 'GET paint-prompt') return send(res, 200, readLocalPrompt(CLAUDE));
  if (resource === 'costumes' && req.method === 'GET') {
    if (rest.length === 0) return send(res, 200, listCostumes(CLAUDE.log));
    return sendReference(CLAUDE, res, ...rest);
  }
  if (call === 'PUT prompt') return send(res, 200, savePrompt(await readBody(req)));
  if (call === 'POST show-export') return send(res, 200, showExport(CLAUDE, await readBody(req)));
  if (call === 'POST uploads') return send(res, 201, await saveUpload(CLAUDE, req));
  if (resource === 'jobs') {
    const [id, action] = rest;
    // Everything that starts a repair needs Claude; without it the job would only fail minutes later.
    if (req.method === 'POST' && (!id || action === 'revise' || action === 'retry')) await requireClaude();
    return routeJobs(CLAUDE, req, res, rest, { send, readBody });
  }
  if (['costumes', 'loras', 'paint-prompt', 'prompt', 'show-export', 'status', 'uploads'].includes(resource)) return send(res, 405, { error: 'method not allowed' });
  send(res, 404, { error: 'not found' });
}

async function routeJobs(space, req, res, [id, action, name], { send, readBody }) {
  if (req.method === 'GET' && !id) return send(res, 200, listJobs(space));
  if (req.method === 'POST' && !id) {
    const body = await readBody(req);
    const create = body.feature === 'manual' ? createManualJob : createJob;
    return send(res, 201, create(space, body));
  }
  if (req.method === 'GET' && action === 'files') return sendFile(space, res, id, name || '');
  if (req.method === 'GET' && !action) return send(res, 200, readJob(space, id));
  if (req.method === 'DELETE' && id && !action) return send(res, 200, deleteJob(space, id));
  if (req.method === 'POST' && action === 'revise') return send(res, 201, reviseJob(space, id, await readBody(req)));
  if (req.method === 'POST' && action === 'retry') return send(res, 201, retryJob(space, id));
  if (req.method === 'POST' && action === 'cancel') return send(res, 200, cancelJob(space, id));
  if (req.method === 'POST' && action === 'export') return send(res, 201, exportJob(space, id, await readBody(req)));
  return send(res, 405, { error: 'method not allowed' });
}

module.exports = { handleAiImage };
