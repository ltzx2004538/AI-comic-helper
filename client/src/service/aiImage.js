// Rules of the image enhancement page that need no UI, so they can be tested.

export const PROMPT_MAX = 5000;
export const NOTE_MAX = 1000;
export const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const ERROR_CODES = ['claude', 'declined', 'badAnswer', 'engine', 'mismatch', 'aspect', 'timeout', 'interrupted', 'declinedLocal', 'badCheck', 'circle', 'circleText', 'noCircle', 'noPaint', 'rules', 'noChecker'];
const STAGES = ['prepare', 'locate', 'inspect', 'engine', 'repair', 'choose', 'export', 'check', 'lines', 'paint', 'stopping'];

// Only a clear "no" blocks the page; when the check itself failed the server still decides.
export const claudeBlocked = (state) => state === 'missing' || state === 'loggedOut';

export const OFFLINE_STORAGE_KEY = 'dialogue-board.image-offline';
export const PICTURES_STORAGE_KEY = 'dialogue-board.image-pictures';
export const PICTURE_COUNTS = [1, 2, 3];

// The saved number of pictures per run; anything else than an offered one gives the most.
export function pictureCount(saved) {
  const count = Number(saved);
  return PICTURE_COUNTS.includes(count) ? count : PICTURE_COUNTS.at(-1);
}

// Close-ups per job; the server allows the same numbers.
export const PARTS_MAX = 4;
export const PART_NAME_MAX = 60;

let nextPartId = 1;

export function newPart() {
  const part = { id: nextPartId, file: null, name: '' };
  nextPartId += 1;
  return part;
}

export const changePart = (parts, id, changes) => parts.map((part) => (part.id === id ? { ...part, ...changes } : part));

// Rows left empty are ignored.
export const filledParts = (parts) => parts.filter((part) => part.file || part.name.trim());

const partsReady = (parts) => filledParts(parts).every((part) => part.file && part.name.trim());

export const DEVELOPER_STORAGE_KEY = 'dialogue-board.image-developer';

// What both modes can do; the server has the same list.
export const FEATURES = ['costume', 'material', 'focus', 'manual'];

// Manual mode; the server allows the same. 'auto' keeps the ratio of picture 1.
export const IMAGES_MAX = 10;
export const RATIOS = ['auto', '1:1', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9'];
export const SIZES = ['1K', '2K', '4K'];
export const newManual = () => ({ prompt: '', images: [], ratio: 'auto', size: '2K', keepFace: true });

let nextImageId = 1;

// Pictures among the files, behind those already there, until the list is full.
export function addImages(images, files) {
  const added = Array.from(files || []).filter((file) => IMAGE_TYPES.includes(file.type)).slice(0, IMAGES_MAX - images.length);
  return [...images, ...added.map((file) => ({ id: nextImageId++, file }))];
}

export const orderImages = (images, ids) => ids.map((id) => images.find((image) => image.id === id));

// original keeps the picture as it was chosen, for the way back.
export const cleanImage = (images, id, file) => images.map((image) => (image.id === id ? { ...image, file, original: image.file } : image));
export const restoreImage = (images, id) => images.map((image) => (image.id === id ? { id, file: image.original } : image));

export const removeImage = (images, id) => images.filter((image) => image.id !== id);

// Two ways to repair a prepared costume: all of it, or one object where the user painted over the picture with green.
export const COSTUME_REPAIRS = ['whole', 'spot'];

// The sides a costume was prepared for: [{ id, name }].
export const costumeViews = (costume) => [...new Map(costume.objects.flatMap((object) => object.views).map((view) => [view.id, view])).values()];

// Every object that has something to show from this side, without those next to the face: { <object id>: <view id> }.
export const wholeCostume = (costume, viewId) =>
  Object.fromEntries(costume.objects.filter((object) => !object.spotOnly && object.views.some((view) => view.id === viewId)).map((object) => [object.id, viewId]));

// One object; it keeps the chosen side when it has it.
export function spotObject(object, viewId) {
  const view = object.views.find((item) => item.id === viewId) || object.views[0];
  return { [object.id]: view.id };
}
// Where the pictures and prompts of the current mode are kept; also the provider of its jobs.
export function imageSpace(offline, developer) {
  if (!offline) return 'claude';
  if (developer) return 'developer';
  return 'offline';
}

// Only the older program (repair_job.py) lists what it repaired.
export const listsRepairs = (job) => !job.feature && job.provider === 'claude';

// A reply that was still on its way when the mode was switched must not show pictures kept elsewhere.
export const jobsOfSpace = (jobs, space) => jobs.filter((job) => job.provider === space);

// kind: 'preview' or 'result'. Versions of the older program hold a single picture without a number.
export function pictureFileName(version, kind, picture) {
  const name = `v${version.number}-${kind}`;
  return version.result.pictures ? `${name}-${picture}` : name;
}

export const canSubmit = ({ draft, feature = '', objects = {}, prompt = '', parts = [], manual }) => {
  if (feature === 'manual') return Boolean(manual.prompt.trim());
  if (!draft || !FEATURES.includes(feature)) return false;
  if (feature === 'costume') return Object.keys(objects).length > 0;
  return Boolean(prompt.trim()) && partsReady(parts);
};

export const isBusy = (version) => version.status === 'queued' || version.status === 'running';

// Any job still working: the page then keeps asking the server.
export const hasBusyJob = (jobs) => jobs.some((job) => job.versions.some(isBusy));

export const latestVersion = (job) => job.versions.at(-1);

// The newest finished version, shown while a revision is still running or after it failed.
export const latestDone = (job) => job.versions.findLast((v) => v.status === 'done') || null;

// What the card can show; a job made from the draft alone has no edited version.
export const jobViews = (job) => ['result', 'banana', 'draft', 'reference', ...manualViews(job)].filter((name) => name === 'result' || job.files[name]);

const manualViews = (job) => Object.keys(job.files).filter((name) => name.startsWith('image'));

// The words a version was painted with; '' for a costume, whose prompt is built in.
export function promptOf(job, version) {
  // In the manual mode a later change is painted with the new words alone.
  if (job.feature === 'manual' && version.note) return version.note;
  return job.prompt || '';
}

// { key, params } for t(): the pictures of the manual mode are numbered like in its prompt.
export function viewText(name) {
  if (name.startsWith('image')) return { key: 'aiImage.view.image', params: { number: name.slice(5) } };
  return { key: `aiImage.view.${name}`, params: {} };
}

export function replaceJob(jobs, job) {
  if (!jobs.some((j) => j.id === job.id)) return [job, ...jobs];
  return jobs.map((j) => (j.id === job.id ? job : j));
}

// First image among dropped or pasted files.
export function firstImage(files) {
  return Array.from(files || []).find((f) => IMAGE_TYPES.includes(f.type)) || null;
}

// { key, params } for t(): what the job is doing right now.
export function stageText(version) {
  if (version.status === 'queued') return { key: 'aiImage.stage.queued', params: {} };
  const stage = STAGES.includes(version.stage) ? version.stage : 'prepare';
  return { key: `aiImage.stage.${stage}`, params: { current: version.current || 1, total: version.total || 1 } };
}

export function errorKey(code) {
  return `aiImage.error.${ERROR_CODES.includes(code) ? code : 'internal'}`;
}

// 75000 -> '1:15'
export function formatElapsed(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
