// Minimal client for any OpenAI-compatible chat API (Gemini, Groq, OpenRouter, Ollama, LM Studio…).
// Configured in .env: LLM_PROVIDERS plus LLM_<NAME>_BASE_URL / _API_KEY / _MODELS per provider (see .env.example).

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function splitList(value) {
  return (value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

// Every configured model, in .env order. id = "<provider>/<model>".
function listLlms() {
  return splitList(process.env.LLM_PROVIDERS).flatMap((provider) => {
    const prefix = `LLM_${provider.toUpperCase()}_`;
    const baseUrl = process.env[prefix + 'BASE_URL'];
    if (!baseUrl) return [];
    return splitList(process.env[prefix + 'MODELS']).map((model) => ({
      id: `${provider}/${model}`,
      provider,
      model,
      baseUrl: baseUrl.replace(/\/+$/, ''),
      apiKey: process.env[prefix + 'API_KEY'],
      // Long-context models (e.g. Gemini) can take a whole transcript and find the scene themselves.
      referenceMaxChars: Number(process.env[prefix + 'REFERENCE_MAX_CHARS']) || undefined,
    }));
  });
}

// Missing llmId means the default model. Throws 503 / 400 like chat().
function findLlm(llmId) {
  const llms = listLlms();
  if (!llms.length) {
    throw httpError(503, 'No LLM configured: set LLM_PROVIDERS and its LLM_<NAME>_* values in .env, then restart the server');
  }
  const llm = llmId ? llms.find((l) => l.id === llmId) : llms[0];
  if (!llm) throw httpError(400, `Unknown LLM ${llmId}`);
  return llm;
}

// Max characters per reference page for this model; undefined falls back to REFERENCE_MAX_CHARS.
function referenceLimit(llmId) {
  return findLlm(llmId).referenceMaxChars;
}

// Translating one line doesn't need the best model, so LLM_TRANSLATE_MODEL (a cheap one) wins over the
// dropdown choice; a name that isn't configured is ignored rather than breaking translation.
function translateLlmId(llmId) {
  const preferred = (process.env.LLM_TRANSLATE_MODEL || '').trim();
  if (preferred && listLlms().some((l) => l.id === preferred)) return preferred;
  return llmId;
}

// Safe to send to the browser: no URLs or keys.
function publicLlms() {
  return listLlms().map(({ id, provider, model }) => ({ id, provider, model }));
}

function postCompletion(llm, body, timeoutMs) {
  return fetch(`${llm.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(llm.apiKey && { Authorization: `Bearer ${llm.apiKey}` }),
    },
    body: JSON.stringify({ model: llm.model, ...body }),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

// timeoutMs: overrides LLM_TIMEOUT_MS for this call.
async function chat(messages, llmId, timeoutMs) {
  const llm = findLlm(llmId);

  let res;
  try {
    // Local models can be slow on first load.
    res = await postCompletion(llm, { messages, temperature: 0.8 }, timeoutMs || Number(process.env.LLM_TIMEOUT_MS) || 120000);
  } catch (err) {
    throw httpError(502, `Cannot reach ${llm.id}: ${err.message}`);
  }

  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw httpError(502, `${llm.id} request failed (${res.status}): ${detail}`);
  }
  const data = await res.json();
  return data.choices?.[0]?.message?.content ?? '';
}

// Small models now and then slip a stray character into otherwise good JSON, so an answer that parse() rejects
// is asked for once more. Request errors (429 quota, 503 busy) come from chat() and are not retried: that would
// only spend quota. onOutput(content, attempt) sees every raw answer, for the logs.
async function chatJson(messages, llmId, parse, onOutput) {
  let lastError;
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const content = await chat(messages, llmId);
    if (onOutput) onOutput(content, attempt);
    try {
      return parse(content);
    } catch (err) {
      if (err.status !== 502) throw err;
      lastError = err;
    }
  }
  throw lastError;
}

// Groups an HTTP status into a cause the page can explain: the fix differs (key, model name, quota, wait).
function failureKind(status) {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'notFound';
  if (status === 429) return 'quota';
  if (status >= 500) return 'busy';
  return 'error';
}

// One tiny request to see whether a model answers at all. A failure is the result, not an error, so the page can
// show every model's state side by side; only a missing or unknown model id throws (400 / 503 like chat()).
// Resolves to { id, ok, kind, ms, status?, error? }.
async function testLlm(llmId) {
  if (!llmId) throw httpError(400, 'llm is required');
  const llm = findLlm(llmId);
  const started = Date.now();
  const result = (fields) => ({ id: llm.id, ...fields, ms: Date.now() - started });
  // Shorter than LLM_TIMEOUT_MS: a model that needs minutes to say "OK" is worth reporting as unusable.
  const timeoutMs = Number(process.env.LLM_TEST_TIMEOUT_MS) || 30000;

  let res;
  try {
    // Thinking models may spend the whole token budget before answering; a 200 is all this checks.
    res = await postCompletion(llm, { messages: [{ role: 'user', content: 'Reply with OK.' }], max_tokens: 16 }, timeoutMs);
  } catch (err) {
    if (err.name === 'TimeoutError') return result({ ok: false, kind: 'timeout', error: `No answer within ${timeoutMs} ms` });
    return result({ ok: false, kind: 'network', error: [err.message, err.cause?.code].filter(Boolean).join(': ') });
  }

  const text = await res.text();
  if (!res.ok) return result({ ok: false, kind: failureKind(res.status), status: res.status, error: text.slice(0, 300) });
  try {
    if (!Array.isArray(JSON.parse(text).choices)) throw new Error('no choices');
  } catch {
    // A 200 that isn't a chat completion usually means BASE_URL points at a web page rather than the API.
    return result({ ok: false, kind: 'badResponse', status: res.status, error: text.slice(0, 300) });
  }
  return result({ ok: true, kind: 'ok' });
}

module.exports = { chat, chatJson, httpError, publicLlms, referenceLimit, testLlm, translateLlmId };
