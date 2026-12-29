// "Translate only" (the translate icon on a one-language line): the LLM writes the missing language, with no restyling.
// Much shorter than a refine prompt: no skill, styles or references, just the cast's names and voices and the line.
const { chatJson, httpError, translateLlmId } = require('./llm.js');
const { characterNotes, parseJsonObject } = require('./prompt.js');

const LANGUAGES = { cn: 'Chinese', en: 'English' };

function systemPrompt(from, to) {
  return `Translate only: you translate one line of film or game dialogue from ${LANGUAGES[from]} into ${LANGUAGES[to]}.
- Keep the meaning, tone, length and the speaker's voice. Do not polish, restyle, explain or add anything.
- English must sound like natural spoken dialogue; Chinese must read like natural Chinese dialogue, not translationese.
- Use the characters' Chinese names in Chinese text and their own names in English text.
Return a single JSON object and nothing else: {"text":"..."} with the ${LANGUAGES[to]} line only (no speaker name, quotes or markdown).`;
}

// draft: the writer's edited { cn, en } in the dialog, used instead of the saved line.
// to: 'cn' | 'en', the language to write. Resolves to the full { cn, en } with the source language unchanged.
function parseTranslation(content) {
  const text = parseJsonObject(content).text;
  if (typeof text !== 'string' || !text.trim()) throw httpError(502, `LLM returned an unexpected format: ${content.slice(0, 300)}`);
  return text.trim();
}

async function translateLine({ scene, target, draft, to, llmId }) {
  if (!LANGUAGES[to]) throw httpError(400, 'to must be "cn" or "en"');
  const from = to === 'en' ? 'cn' : 'en';
  const line = draft || target;
  const source = String(line[from] || '').trim();
  if (!source) throw httpError(400, `the line has no ${LANGUAGES[from]} text to translate`);

  const user = [
    characterNotes(
      scene,
      scene.characters.map((c) => c.name),
      target.speaker
    ),
    `Speaker: ${target.speaker}`,
    `${LANGUAGES[from]} line: ${source}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  const text = await chatJson(
    [
      { role: 'system', content: systemPrompt(from, to) },
      { role: 'user', content: user },
    ],
    translateLlmId(llmId),
    parseTranslation
  );
  return { [from]: source, [to]: text };
}

function batchPrompt(count) {
  return `Batch translate: you translate ${count} lines of one film or game scene. The input is a JSON array in script order; write each item's "text" in the language named by its "to".
- Keep each line's meaning and the speaker's voice, and keep the lines consistent with each other. Do not merge, split, skip, explain or add lines.
- If the writer gives a style, follow it in wording, rhythm and length; otherwise keep the original tone and length without restyling.
- English must sound like natural spoken dialogue; Chinese must read like natural Chinese dialogue, not translationese.
- Use the characters' Chinese names in Chinese text and their own names in English text.
Return a single JSON object and nothing else: {"translations":[{"id":"...","text":"..."}]} with every input id exactly once; "text" is the translated line only (no speaker name, quotes or markdown).`;
}

// The language a one-language line lacks; null when it has both. Same rule as translationTarget() in the client.
function missingLanguage(line) {
  if (line.cn && !line.en) return 'en';
  if (line.en && !line.cn) return 'cn';
  return null;
}

// Every line in one request, which costs one call of the daily quota and lets the model see the lines together.
// lines: one-language lines in script order; instruction: the writer's style, may be ''.
// Resolves to [{ id, speaker, cn, en, to }] in the same order.
async function translateLines({ scene, lines, instruction, llmId }) {
  const done = lines.find((l) => !missingLanguage(l));
  if (done) throw httpError(400, `${done.id} already has both languages`);

  const input = lines.map((l) => {
    const to = missingLanguage(l);
    return { id: l.id, speaker: l.speaker, to: LANGUAGES[to], text: to === 'en' ? l.cn : l.en };
  });
  const user = [
    characterNotes(scene, lines.map((l) => l.speaker)),
    instruction && `Style from the writer: ${instruction}`,
    `Lines:\n${JSON.stringify(input, null, 1)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  // A missing or repeated line means texts may have slipped to the wrong ID, so the whole answer is rejected.
  function parse(content) {
    const { translations } = parseJsonObject(content);
    const texts = new Map(Array.isArray(translations) ? translations.map((r) => [r?.id, r?.text]) : []);
    const valid =
      texts.size === lines.length &&
      translations.length === lines.length &&
      lines.every((l) => typeof texts.get(l.id) === 'string' && texts.get(l.id).trim());
    if (!valid) throw httpError(502, `LLM returned an unexpected format: ${content.slice(0, 300)}`);
    return texts;
  }

  const texts = await chatJson(
    [
      { role: 'system', content: batchPrompt(lines.length) },
      { role: 'user', content: user },
    ],
    translateLlmId(llmId),
    parse
  );
  return lines.map((l) => {
    const to = missingLanguage(l);
    return { id: l.id, speaker: l.speaker, cn: l.cn, en: l.en, [to]: texts.get(l.id).trim(), to };
  });
}

module.exports = { translateLine, translateLines };
