// Story chat messages are [{ role: 'user' | 'assistant', content, failed?, lines?, added?, addedIds?, characters?,
// addedCharacters? }]; the browser keeps them per scene. lines: suggested [{ id?, anchor?, position?, speaker, cn, en }]
// from the reply (id: the script line it revises; anchor + position: the script line a new line goes after (1) or
// before (-1)); added: indexes of those the writer already put in the script; addedIds: { [index]: ID of the line it
// became }, so the next suggestion for the same spot can go next to it. characters / addedCharacters: the same for
// suggested [{ id?, name, cnName, personality }] (id: the name of the cast character it edits).
const ROLES = ['user', 'assistant'];

export const chatStorageKey = (sceneId) => `dialogue-board.chat.${sceneId}`;
export const CHAT_LLM_STORAGE_KEY = 'dialogue-board.chat-llm';

// The chat has its own model choice (a stronger one is often worth it for discussion); until one is picked, or if the
// picked one was removed from .env, it follows the page's model.
export function chatLlmId(llms, chosen, pageLlmId) {
  return llms.some((l) => l.id === chosen) ? chosen : pageLlmId;
}

const POSITIONS = [1, -1];

function isLine(line) {
  const id = line?.id === undefined || typeof line.id === 'string';
  const anchor = line?.anchor === undefined || (typeof line.anchor === 'string' && POSITIONS.includes(line.position));
  return id && anchor && typeof line?.speaker === 'string' && typeof line.cn === 'string' && typeof line.en === 'string';
}

// Only entries for suggestions that exist and were added, with a line ID.
function storedAddedIds(raw, added) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(added.filter((i) => typeof raw[i] === 'string').map((i) => [i, raw[i]]));
}

function isCharacter(character) {
  return (
    (character?.id === undefined || typeof character.id === 'string') &&
    typeof character?.name === 'string' &&
    character.name.trim() !== '' &&
    typeof character.cnName === 'string' &&
    typeof character.personality === 'string'
  );
}

// [items, indexes of those already added]; indexes past the end or not integers are dropped.
function storedSuggestions(rawItems, rawAdded, isItem) {
  const items = Array.isArray(rawItems) ? rawItems.filter(isItem) : [];
  const added = Array.isArray(rawAdded) ? rawAdded.filter((i) => Number.isInteger(i) && i < items.length) : [];
  return [items, added];
}

// Stored text may be from an older version or hand-edited; anything unreadable starts a fresh conversation.
export function parseStoredChat(raw) {
  try {
    const messages = JSON.parse(raw);
    if (!Array.isArray(messages)) return [];
    return messages
      .filter((m) => ROLES.includes(m?.role) && typeof m.content === 'string')
      .map(({ lines: rawLines, added: rawAdded, addedIds: rawAddedIds, characters: rawChars, addedCharacters: rawAddedChars, errorCode, ...m }) => {
        if (m.failed && Number.isInteger(errorCode)) m.errorCode = errorCode;
        const [lines, added] = storedSuggestions(rawLines, rawAdded, isLine);
        if (lines.length) Object.assign(m, { lines, added });
        const addedIds = storedAddedIds(rawAddedIds, added);
        if (Object.keys(addedIds).length) m.addedIds = addedIds;
        const [characters, addedCharacters] = storedSuggestions(rawChars, rawAddedChars, isCharacter);
        if (characters.length) Object.assign(m, { characters, addedCharacters });
        return m;
      })
      .filter((m) => m.content || m.lines || m.characters);
  } catch {
    return [];
  }
}

// A question that failed got no answer, so it is left out of what the model sees. Suggested lines and characters go
// back in the reply's own block format, so the model remembers what it proposed ("change the second line").
export function messagesToSend(messages) {
  return messages
    .filter((m) => !m.failed)
    .map(({ role, content, lines, characters }) => {
      const parts = [content];
      if (lines?.length) {
        parts.push(`<lines>\n${JSON.stringify(lines.map(suggestionForModel))}\n</lines>`);
      }
      if (characters?.length) {
        const shown = characters.map(characterForModel);
        parts.push(`<characters>\n${JSON.stringify(shown)}\n</characters>`);
      }
      return { role, content: parts.filter(Boolean).join('\n') };
    });
}

// The id stays on a revision, and the anchor on an insertion, so the model knows which script line it was about.
function suggestionForModel({ id, anchor, position, speaker, cn, en }) {
  if (id) return { id, speaker, cn, en };
  if (anchor) return { anchor, position, speaker, cn, en };
  return { speaker, cn, en };
}

// The id stays on an edit, so the model knows which character it changed.
function characterForModel({ id, name, cnName, personality }) {
  if (id) return { id, name, cnName, personality };
  return { name, cnName, personality };
}

// The cast character a suggestion edits, or null when it is a new character. One who left the cast since the reply
// came is not edited from here (the suggestion then joins the cast as a new character, or fails if the name is taken).
export function characterTarget(suggestion, cast) {
  if (!suggestion.id) return null;
  return cast.find((c) => c.name === suggestion.id) || null;
}

// What an edit saves: the whole character (source and useSource kept, since saving replaces it), with the old text
// kept for a field the model left empty.
export function editedCharacter(suggestion, target) {
  return {
    ...target,
    cnName: suggestion.cnName || target.cnName,
    personality: suggestion.personality || target.personality,
  };
}

// The scene line a suggestion replaces, or null when it is a new line. A line deleted since the reply came is
// gone, so the suggestion falls back to being added as a new line.
export function replaceTarget(suggestion, sceneLines) {
  if (!suggestion.id) return null;
  return sceneLines.find((l) => l.id === suggestion.id) || null;
}

// Where a new suggested line goes: { anchor, position } for POST /api/lines, or null for the end of the scene (no
// anchor, or the anchor line was deleted since the reply came). Suggestions for the same spot (same anchor and
// position) keep their order whichever is added first: one goes right after the nearest earlier one already in the
// script, or else right before the nearest later one, and only the first of them goes next to the anchor itself.
export function insertTarget(message, lineIndex, sceneLines) {
  const line = message.lines[lineIndex];
  if (!line.anchor || replaceTarget(line, sceneLines)) return null;
  if (!sceneLines.some((l) => l.id === line.anchor)) return null;
  const inScript = (i) => {
    const other = message.lines[i];
    const id = message.addedIds?.[i];
    const sameSpot = other.anchor === line.anchor && other.position === line.position && !other.id;
    return sameSpot && id && sceneLines.some((l) => l.id === id) ? id : null;
  };
  for (let i = lineIndex - 1; i >= 0; i--) {
    const id = inScript(i);
    if (id) return { anchor: id, position: 1 };
  }
  for (let i = lineIndex + 1; i < message.lines.length; i++) {
    const id = inScript(i);
    if (id) return { anchor: id, position: -1 };
  }
  return { anchor: line.anchor, position: line.position };
}

// What a replacement saves: the suggestion, with the old text kept for a language the model left empty.
export function replacedLine(suggestion, target) {
  return { speaker: suggestion.speaker, cn: suggestion.cn || target.cn, en: suggestion.en || target.en };
}

// The server reports a model-service failure as 502 "<llm> request failed (503): …". The writer only needs the
// service's own code (503 busy, 429 quota), so it is taken from the message; otherwise our server's status is used.
export function chatErrorCode(err) {
  const match = /request failed \((\d{3})\)/.exec(err?.message || '');
  if (match) return Number(match[1]);
  if (Number.isInteger(err?.status)) return err.status;
  return null;
}

// Indexes of a reply's suggested lines that are not in the script yet.
export function pendingLines(message) {
  const added = message.added || [];
  return (message.lines || []).map((_, i) => i).filter((i) => !added.includes(i));
}

// lineId: the script line the suggestion became (kept for insertTarget).
export function markAdded(messages, messageIndex, lineIndexes, lineId) {
  const marked = markIn(messages, messageIndex, 'added', lineIndexes);
  if (!lineId) return marked;
  return marked.map((m, i) => {
    if (i !== messageIndex) return m;
    const addedIds = { ...m.addedIds };
    for (const index of lineIndexes) addedIds[index] = lineId;
    return { ...m, addedIds };
  });
}

// Indexes of a reply's suggested characters that are not in the cast yet.
export function pendingCharacters(message) {
  const added = message.addedCharacters || [];
  return (message.characters || []).map((_, i) => i).filter((i) => !added.includes(i));
}

export function markCharactersAdded(messages, messageIndex, characterIndexes) {
  return markIn(messages, messageIndex, 'addedCharacters', characterIndexes);
}

function markIn(messages, messageIndex, key, indexes) {
  return messages.map((m, i) => {
    if (i !== messageIndex) return m;
    return { ...m, [key]: [...new Set([...(m[key] || []), ...indexes])].sort((a, b) => a - b) };
  });
}