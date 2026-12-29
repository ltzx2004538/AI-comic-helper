// Story chat: the floating chat on the scene page, for talking the plot through with the LLM. Nothing is saved:
// the browser keeps the conversation and sends it with every question, so the server stays stateless.
const { appendLog, logReferences } = require('./aiLog.js');
const { chat, httpError, referenceLimit } = require('./llm.js');
const { loadReferences } = require('./references.js');
const { BACKGROUND, NARRATOR, characterNotes, publicReferences, referenceBlock, sceneScript } = require('./prompt.js');

// Older turns are dropped (not rejected) so a long conversation keeps working within the model's context.
const MAX_MESSAGES = 20;
const MAX_CHARS = 8000;
const ROLES = ['user', 'assistant'];
// Suggested lines come after the reply in this block, so the reply itself stays plain text.
const LINES_BLOCK = /<lines>([\s\S]*?)<\/lines>/g;
const MAX_SUGGESTED = 10;
// A suggested new line can go right after (1) or right before (-1) a script line, e.g. "add a line after L109".
const POSITIONS = [1, -1];
// Suggested new characters (extras, passers-by) come in their own block, in the same shape the app stores,
// so the writer can add them to the cast as they are.
const CHARACTERS_BLOCK = /<characters>([\s\S]*?)<\/characters>/g;
const MAX_CHARACTERS = 10;
const MAX_NAME_CHARS = 40;
// The writer is waiting in the chat window, so it never hangs longer than this (LLM_CHAT_TIMEOUT_MS can change it;
// the browser gives up at 2 minutes, see CHAT_TIMEOUT_MS in client/src/service/api.js).
const chatTimeout = () => Number(process.env.LLM_CHAT_TIMEOUT_MS) || 120000;

// Small models drift into the prompt's language (English) when told only "reply in the writer's language", so the
// language is worked out here from the latest message and stated plainly as the prompt's last rule.
const CHINESE = /[\u4e00-\u9fff]/;

function replyLanguage(question) {
  if (CHINESE.test(question)) {
    return 'Language: the writer wrote in Chinese. Write all your text (explanations and discussion) in Simplified Chinese; ' +
      'only the "en" fields and English names stay in English.';
  }
  return "Language: write your text in the language of the writer's latest message.";
}

// editable: the scene's characters, the only ones a reply may change (the model sees their notes).
function systemPrompt(speakers, taken, editable, question) {
  return `Story discussion: you are a script consultant talking with a writer about the scene below.
- Stay true to the characters' personalities and to what has already happened in the script.
- Be concise: a few short paragraphs or a short list.
- Reply in plain text (no JSON, no tables), except for the optional lines and characters blocks below.
- Tone: neutral and to the point, like working notes. No small talk, praise, agreement fillers or enthusiasm
  ("Sure!", "Great idea", "没问题", "原来如此", "完美契合"), no restating the request, no "here is / 下面是…" intros,
  no closing questions or offers. Do not praise or criticise the writer's plot, setting or ideas unless they ask
  for your opinion.

Each reply is one of three kinds; decide from the writer's LATEST message only (earlier requests for lines do not carry over):
1. Lines: the message asks you to write, add or revise lines, or lays out the next beats or what a character says
   for you to turn into lines. Correcting a line you suggested (wrong speaker, wrong wording) also counts.
   Reply with a few short points on why the lines are written this way (word choice, tone, subtext, how they fit the
   character and the moment, what you changed and why), then the lines block. Explain your own writing, not the story.
2. Characters: the message asks you to create characters, or to change a character of this scene (name in Chinese,
   personality, way of speaking). A few short points on the choices, then the characters block.
3. Discussion, with no block: the message gives background or context, corrects how you understood the story, asks
   a question, or wants to talk the plot over (motives, pacing, conflict, what could happen next).
   Answer in text: say briefly how you now understand it and what follows from it, or answer the question with
   concrete suggestions when asked. Do not write lines for it; the writer will ask when they want them.

Lines block (replies of kind 1 only): end your reply with one block of at most ${MAX_SUGGESTED} lines, in script order. The app shows each one with an "add to script"
or "replace" button, so do not repeat them in the text above and do not ask whether to add them.
<lines>
[{"id":"L012","speaker":"...","cn":"...","en":"..."},{"anchor":"L015","position":1,"speaker":"...","cn":"...","en":"..."},{"speaker":"...","cn":"...","en":"..."}]
</lines>
- "id": only when the line revises a line already in the scene script above (the ID shown in [brackets] there, e.g. "L012");
  the app then replaces that line. Leave "id" out for a new line, and for your earlier suggestions that are not in the
  script yet (they have no ID). Never make up an ID, and use each ID at most once.
- "anchor" and "position": only for a new line (no "id") that goes somewhere other than the end of the scene, e.g. the
  writer asks for a line after L015 or before L020. "anchor" is the ID of a line in the scene script above, "position"
  is 1 to insert right after it or -1 right before it; the app then offers to insert it there. For several new lines in
  a row at the same place, give them all the same "anchor" and "position" in script order; the app keeps that order.
  Leave both out for lines that continue the scene at its end.
- "speaker" must be one of: ${speakers.join(', ')}.
- "cn" is the line in Chinese, "en" the same line in natural spoken English; no speaker names, IDs or quotes inside them.
  A revised line is given whole: both "cn" and "en", even if only one of them changed.

Characters block (replies of kind 2 only; extras, passers-by, henchmen, a new role, or a change to a character): end your reply with one block of at most ${MAX_CHARACTERS} characters.
The app shows each one with an "add to cast" or "replace" button, so do not repeat them in the text above.
<characters>
[{"id":"...","name":"...","cnName":"...","personality":"..."},{"name":"...","cnName":"...","personality":"..."}]
</characters>
- "id": only when the entry changes a character of this scene; it is that character's name, exactly one of: ${editable.length ? editable.join(', ') : '(none)'}.
  The app then replaces that character's Chinese name and personality (the name itself stays). Give both "cnName" and
  "personality" in full, even if only one of them changed. Leave "id" out for a new character; never make one up.
- "name" (new characters only) is the English name, at most ${MAX_NAME_CHARS} characters (plain labels like "Robber A" are fine for extras);
  each must be unique and none may be: ${taken.join(', ')}.
- "cnName" is the Chinese name; "personality" is a short note in Chinese on personality and way of speaking (one or two sentences).
- New characters cannot speak in a lines block of the same reply: they join the script only after the writer adds them.

${replyLanguage(question)}`;
}

// The model's output is untrusted: lines with an unknown speaker or no text are dropped, and a malformed block
// just means no suggestions (the discussion text is still worth showing), never an error.
// lineIds: the scene's line IDs. A suggestion's id must be one of them (and used once) to replace that line;
// an unknown or repeated id is dropped, so the suggestion is offered as a new line instead of replacing a wrong one.
// A new line's anchor must also be one of them, with position 1 (after) or -1 (before); otherwise both are dropped
// and the line is offered for the end of the scene. A line with a valid id is a revision, so it never has an anchor.
// editable: names of the scene's characters; an entry whose id names one of them (any case, once) edits it.
function parseReply(content, speakers, taken, lineIds = [], editable = []) {
  const text = content.replace(LINES_BLOCK, '').replace(CHARACTERS_BLOCK, '').trim();
  const used = new Set();
  const lines = lastBlock(content, LINES_BLOCK)
    .map((l) => {
      const line = { speaker: String(l?.speaker || '').trim(), cn: String(l?.cn || '').trim(), en: String(l?.en || '').trim() };
      const id = String(l?.id || '').trim().toUpperCase();
      if (lineIds.includes(id) && !used.has(id)) {
        used.add(id);
        return { id, ...line };
      }
      const anchor = String(l?.anchor || '').trim().toUpperCase();
      const position = Number(l?.position);
      if (lineIds.includes(anchor) && POSITIONS.includes(position)) return { anchor, position, ...line };
      return line;
    })
    .filter((l) => speakers.includes(l.speaker) && (l.cn || l.en))
    .slice(0, MAX_SUGGESTED);
  const characters = cleanSuggestedCharacters(lastBlock(content, CHARACTERS_BLOCK), taken, editable);
  return { reply: text, lines, characters };
}

// The last block of a kind wins; a malformed one reads as empty.
function lastBlock(content, pattern) {
  const blocks = [...content.matchAll(pattern)];
  if (!blocks.length) return [];
  try {
    const raw = JSON.parse(blocks[blocks.length - 1][1]);
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

// A suggested new character must be addable as is: a name not taken in the work (any case, reserved speakers
// included) nor repeated in the block. An edit must name a scene character by id, once; its name is that character's
// own (renaming would rewrite every line of theirs, so the writer does that by hand). An edit with an unknown id is
// dropped rather than offered as a new character, since its name would clash. Anything else is dropped here rather
// than failing later when the writer clicks the button.
function cleanSuggestedCharacters(raw, taken, editable = []) {
  const seen = new Set(taken.map((n) => n.toLowerCase()));
  const edited = new Set();
  const characters = [];
  for (const c of raw) {
    const notes = { cnName: String(c?.cnName || '').trim(), personality: String(c?.personality || '').trim() };
    const id = String(c?.id || '').trim().toLowerCase();
    if (id) {
      const target = editable.find((n) => n.toLowerCase() === id);
      if (!target || edited.has(target) || (!notes.cnName && !notes.personality)) continue;
      edited.add(target);
      characters.push({ id: target, name: target, ...notes });
      continue;
    }
    const name = String(c?.name || '').trim();
    if (!name || name.length > MAX_NAME_CHARS || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    characters.push({ name, ...notes });
  }
  return characters.slice(0, MAX_CHARACTERS);
}

// Scene context goes in its own message before the conversation, so every turn is answered with the current script.
function sceneContext(scene, sceneLines, references) {
  return [
    referenceBlock(references, false),
    characterNotes(scene, [...scene.characters.map((c) => c.name), ...sceneLines.map((l) => l.speaker)]),
    `Scene: ${scene.name}`,
    `Scene script so far:\n${sceneScript(sceneLines) || '(no lines yet)'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
}

// messages: [{ role: 'user' | 'assistant', content }] from the browser, oldest first; the last must be the writer's.
function cleanMessages(messages) {
  if (!Array.isArray(messages) || !messages.length) throw httpError(400, 'messages must be a non-empty array');
  const cleaned = messages.map((m) => ({ role: m?.role, content: String(m?.content ?? '').trim().slice(0, MAX_CHARS) }));
  if (cleaned.some((m) => !ROLES.includes(m.role) || !m.content)) {
    throw httpError(400, 'each message needs role "user" or "assistant" and some content');
  }
  if (cleaned[cleaned.length - 1].role !== 'user') throw httpError(400, 'the last message must be from the user');
  const kept = cleaned.slice(-MAX_MESSAGES);
  // The cut can land on a reply; some APIs reject a conversation whose turns don't alternate after the context.
  while (kept[0].role !== 'user') kept.shift();
  return kept;
}

// Resolves to { reply, lines: [{ id?, anchor?, position?, speaker, cn, en }] (id: the scene line it replaces;
// anchor + position: the scene line a new line goes after (1) or before (-1)),
// characters: [{ id?, name, cnName, personality }] (id: the scene character it edits), references };
// both are suggestions, nothing is saved. workNames: every character of the work, so suggested names never clash.
// Every valid call is logged to logs/chat.jsonl, including failures.
async function chatAboutScene({ scene, sceneLines, messages, llmId, workNames = [] }) {
  const history = cleanMessages(messages);
  const started = Date.now();
  const log = {
    time: new Date(started).toISOString(),
    sceneId: scene.id,
    sceneName: scene.name,
    llm: llmId || 'default',
    turns: history.length,
    question: history[history.length - 1].content,
  };
  const speakers = [...scene.characters.map((c) => c.name), NARRATOR, BACKGROUND];
  const taken = [...new Set([...workNames, ...speakers])];
  const editable = scene.characters.map((c) => c.name);
  try {
    const sources = scene.characters.filter((c) => c.source && c.useSource !== false);
    const focus = sceneLines.slice(-3).reverse().flatMap((l) => [l.en, l.cn]);
    const references = await loadReferences(
      [scene.source, ...sources.map((c) => c.source)].filter(Boolean).join('\n'),
      focus,
      referenceLimit(llmId),
      [{ text: scene.source }, ...sources.map((c) => ({ text: c.source, name: c.name }))]
    );
    log.references = logReferences(references);
    const content = await chat(
      [
        { role: 'system', content: systemPrompt(speakers, taken, editable, log.question) },
        { role: 'user', content: sceneContext(scene, sceneLines, references) },
        { role: 'assistant', content: 'Got it. I have read the scene. What would you like to discuss?' },
        ...history,
      ],
      llmId,
      chatTimeout()
    );
    log.modelOutput = content;
    const { reply, lines, characters } = parseReply(content, speakers, taken, sceneLines.map((l) => l.id), editable);
    if (!reply && !lines.length && !characters.length) throw httpError(502, 'LLM returned an empty reply');
    log.reply = reply;
    log.lines = lines;
    log.characters = characters;
    return { reply, lines, characters, references: publicReferences(references) };
  } catch (err) {
    log.error = err.message;
    throw err;
  } finally {
    log.ms = Date.now() - started;
    appendLog('chat', log);
  }
}

module.exports = { chatAboutScene };
