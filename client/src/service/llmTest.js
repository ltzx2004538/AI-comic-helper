// Turns a connection test result into what the LLM test page shows: a tone (for the colour) and a translation key.

// Above this a model still works, but refining or predicting with it will feel stuck.
export const SLOW_MS = 10000;

// Causes the server reports (server/llm.js testLlm); anything else is shown as a generic failure.
const FAILURE_KINDS = ['quota', 'busy', 'auth', 'notFound', 'timeout', 'network', 'badResponse'];

const toSeconds = (ms) => (ms / 1000).toFixed(1);

// result: undefined (not tested yet), { testing: true }, or { ok, kind, ms, status?, error? } from /api/llms/test.
// Resolves to { tone: 'idle' | 'testing' | 'ok' | 'slow' | 'fail', key, params }.
export function connectionStatus(result) {
  if (!result) return { tone: 'idle', key: 'llmTest.idle', params: {} };
  if (result.testing) return { tone: 'testing', key: 'llmTest.testing', params: {} };
  const params = { seconds: toSeconds(result.ms || 0), status: result.status ?? '' };
  if (result.ok) return { tone: result.ms > SLOW_MS ? 'slow' : 'ok', key: result.ms > SLOW_MS ? 'llmTest.slow' : 'llmTest.ok', params };
  const kind = FAILURE_KINDS.includes(result.kind) ? result.kind : 'error';
  return { tone: 'fail', key: `llmTest.kind.${kind}`, params };
}
