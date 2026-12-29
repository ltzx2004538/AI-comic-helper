// timeoutMs: give up waiting after this long; the error then has timeout: true so the page can say so in its language.
async function request(method, url, body, timeoutMs) {
  let res;
  try {
    res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined,
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw Object.assign(new Error(err.message), { timeout: true });
    throw err;
  }
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data;
}

export const fetchWorks = () => request('GET', '/api/works');
export const createWork = (name) => request('POST', '/api/works', { name });
export const updateWork = (id, name) => request('PUT', `/api/works/${encodeURIComponent(id)}`, { name });
// Also deletes the work's scenes and their lines.
export const deleteWork = (id) => request('DELETE', `/api/works/${encodeURIComponent(id)}`);

export const fetchScenes = () => request('GET', '/api/scenes');
// scene: { workId, name, source, cast }; cast lists names of the work's characters.
export const createScene = (scene) => request('POST', '/api/scenes', scene);
// Left-out source or cast keeps the saved one.
export const updateScene = (id, scene) => request('PUT', `/api/scenes/${encodeURIComponent(id)}`, scene);
export const deleteScene = (id) => request('DELETE', `/api/scenes/${encodeURIComponent(id)}`);
// A new scene in the same work with the same source and cast but no lines; resolves to it.
export const copyScene = (id, name) => request('POST', `/api/scenes/${encodeURIComponent(id)}/copy`, { name });

const nameSuffix = (name) => (name ? `/${encodeURIComponent(name)}` : '');

// Characters ({ name, cnName, personality, source, useSource }) belong to a work; each call resolves to the work's cast.
const charactersUrl = (workId, name) => `/api/works/${encodeURIComponent(workId)}/characters${nameSuffix(name)}`;
export const createCharacter = (workId, character) => request('POST', charactersUrl(workId), character);
// Renaming (character.name !== name) also renames them in every scene's cast and on the work's lines.
export const updateCharacter = (workId, name, character) => request('PUT', charactersUrl(workId, name), character);
// Also takes them out of every scene of the work, with all their lines.
export const deleteCharacter = (workId, name) => request('DELETE', charactersUrl(workId, name));
// Drafts a personality profile from character.source (pasted lines and/or links); nothing is saved.
// Resolves to { personality, references }.
export const generateProfile = (workId, { name, cnName, personality, source, llm }) =>
  request('POST', `/api/works/${encodeURIComponent(workId)}/profile`, { name, cnName, personality, source, llm });

// A scene's cast. Adding a name the work already has adds that character; a new name also creates it in the work.
// Removing takes them out of this scene only, with their lines in it. Both resolve to the scene's characters.
const sceneCastUrl = (sceneId, name) => `/api/scenes/${encodeURIComponent(sceneId)}/characters${nameSuffix(name)}`;
export const addToScene = (sceneId, character) => request('POST', sceneCastUrl(sceneId), character);
export const removeFromScene = (sceneId, name) => request('DELETE', sceneCastUrl(sceneId, name));

export const fetchLines = () => request('GET', '/api/lines');
// line.anchor + line.position (1 after, -1 before): a line of the same scene to insert next to; otherwise at the end.
export const createLine = (line) => request('POST', '/api/lines', line);
export const updateLine = (id, line) => request('PUT', `/api/lines/${encodeURIComponent(id)}`, line);
// Moves the line to its scene's bin; it can be restored from there.
export const deleteLine = (id) => request('DELETE', `/api/lines/${encodeURIComponent(id)}`);

const trashUrl = (sceneId) => `/api/scenes/${encodeURIComponent(sceneId)}/trash`;
// The scene's deleted lines, most recent first: [{ id, sceneId, speaker, cn, en, deletedAt, after }].
export const fetchTrash = (sceneId) => request('GET', trashUrl(sceneId));
// Puts the line back where it was; resolves to { line, lines: the scene's lines in order, cast }.
export const restoreLine = (sceneId, lineId) =>
  request('POST', `${trashUrl(sceneId)}/${encodeURIComponent(lineId)}/restore`);
// Deletes lines in the bin for good; resolves to what is left in the bin.
export const purgeTrash = (sceneId, ids) => request('DELETE', trashUrl(sceneId), { ids });
// ids: every line ID of the scene in the new order. Resolves to the scene's lines in that order.
// ids: every scene ID of the work, in the new order; resolves to the work's scenes.
export const updateSceneOrder = (workId, ids) => request('PUT', `/api/works/${encodeURIComponent(workId)}/scene-order`, { ids });
export const updateLineOrder = (sceneId, ids) => request('PUT', `/api/scenes/${encodeURIComponent(sceneId)}/line-order`, { ids });
// draft: optional edited { cn, en } to refine instead of the saved line. URLs in instruction are fetched as references.
// Resolves to { versions: [{ cn, en }], references: [{ url, ok, chars?, error? }] }.
// preferOriginal: reuse the references' own lines (e.g. a game transcript) when they contain this moment.
export const refineLine = (id, { draft, instruction, styles, llm, preferOriginal }) =>
  request('POST', `/api/lines/${encodeURIComponent(id)}/refine`, { draft, instruction, styles, llm, preferOriginal });

// "Translate only": to ('cn' | 'en') is written from the other language of the line, or of draft when given.
// Resolves to { cn, en }; nothing is saved.
export const translateLine = (id, { draft, to, llm }) =>
  request('POST', `/api/lines/${encodeURIComponent(id)}/translate`, { draft, to, llm });

// Batch "translate only": fills the missing language of the scene's lines in ids with one LLM request.
// instruction: optional style, e.g. "short". Resolves to [{ id, speaker, cn, en, to }] in script order; nothing is saved.
export const translateLines = (sceneId, { ids, instruction, llm }) =>
  request('POST', `/api/scenes/${encodeURIComponent(sceneId)}/translate`, { ids, instruction, llm });

// Predicts the next count (1-10) lines of a scene; nothing is saved.
// Resolves to { lines: [{ speaker, cn, en }], references: [{ url, ok, chars?, error? }] }.
export const predictLines = (sceneId, { count, instruction, llm, preferOriginal }) =>
  request('POST', `/api/scenes/${encodeURIComponent(sceneId)}/predict`, { count, instruction, llm, preferOriginal });

export const fetchStyles = () => request('GET', '/api/styles');
export const updateStyles = (styles) => request('PUT', '/api/styles', { styles });

export const fetchLlms = () => request('GET', '/api/llms');
// One tiny request to the model; resolves to { id, ok, kind, ms, status?, error? } even when the model fails.
export const testLlm = (llm) => request('POST', '/api/llms/test', { llm });

// Same as CHAT_TIMEOUT_MS in server/chat.js.
export const CHAT_TIMEOUT_MS = 120000;

// Story chat: messages is the whole conversation, oldest first, ending with the writer's question.
// Resolves to { reply, lines: [{ speaker, cn, en }], references }; nothing is saved. Rejects with timeout: true after 2 minutes.
export const chatAboutScene = (sceneId, { messages, llm }) =>
  request('POST', `/api/scenes/${encodeURIComponent(sceneId)}/chat`, { messages, llm }, CHAT_TIMEOUT_MS);

// --- Image enhancement (/ai-image) ---
// space: 'claude', 'offline' or 'developer'. Each has its own addresses, so the server never mixes their pictures.
const imagePath = (space, rest) => `/api/ai-image/${space === 'claude' ? '' : `${space}/`}${rest}`;
const imageJobPath = (space, id, action) => imagePath(space, `jobs/${encodeURIComponent(id)}/${action}`);
// Resolves to { problem }: '' when the offline mode can be used.
export const fetchOfflineStatus = (space) => request('GET', imagePath(space, 'status'));
// Resolves to { prompt, defaultPrompt }: the prompt used last in this space, or the default.
export const fetchOfflinePrompt = (space) => request('GET', imagePath(space, space === 'claude' ? 'paint-prompt' : 'prompt'));
// Resolves to { claude: 'ok' | 'missing' | 'loggedOut' }.
export const fetchImageStatus = () => request('GET', '/api/ai-image/status');
// job: { id, provider, createdAt, files, versions: [{ number, note, status, stage, result, code, error, … }] }, newest first.
export const fetchImageJobs = (space = 'claude') => request('GET', imagePath(space, 'jobs'));
// draft, banana: the uploadId of each picture; without banana the draft itself is repaired. Resolves to the job right away; it runs in the background.
export const createImageJob = ({ draft, provider, mode, feature, prompt, reference, costume, objects, spot, pictures, parts, images, ratio, size, keepFace }, space = 'claude') =>
  request('POST', imagePath(space, 'jobs'), { draft, provider, mode, feature, prompt, reference, costume, objects, spot, pictures, parts, images, ratio, size, keepFace });
// picture: which picture of the version, when it has several.
export const reviseImageJob = (id, { note, version, picture }, space = 'claude') =>
  request('POST', imageJobPath(space, id, 'revise'), { note, version, picture });
export const retryImageJob = (id, space = 'claude') => request('POST', imageJobPath(space, id, 'retry'));
// Works for a waiting job and for the running one, which needs a few seconds to stop.
export const cancelImageJob = (id, space = 'claude') => request('POST', imageJobPath(space, id, 'cancel'));
// Copies the full-size picture into the export folder; resolves to { file }.
export const exportImageJob = (id, { version, picture }, space = 'claude') =>
  request('POST', imageJobPath(space, id, 'export'), { version, picture });
// Deletes the draft and all versions for good; exported pictures stay.
export const deleteImageJob = (id, space = 'claude') => request('DELETE', imagePath(space, `jobs/${encodeURIComponent(id)}`));
// Opens the folder of an exported picture on this computer.
export const showExportedImage = (file, space = 'claude') => request('POST', imagePath(space, 'show-export'), { file });
// Resolves to [{ id, name, objects: [{ id, name, views: [{ id, name, picture }] }] }]; picture: whether the view has a design to show.
export const fetchCostumes = (space) => request('GET', imagePath(space, 'costumes'));
export const costumeReferenceUrl = (space, ...ids) => imagePath(space, `costumes/${ids.map(encodeURIComponent).join('/')}`);
// name: 'draft', 'banana', 'reference', 'v1-preview', 'v1-result', or 'v1-result-2' when a version has several pictures.
export const imageFileUrl = (id, name, space = 'claude') => imageJobPath(space, id, `files/${name}`);

// The file itself is the body: base64 in JSON would make a 20 MB render a third larger.
export async function uploadImage(file, space = 'claude') {
  const res = await fetch(imagePath(space, 'uploads'), { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error || `HTTP ${res.status}`), { status: res.status });
  return data.uploadId;
}
