// Help-chat model providers. Each one is tried in order (gemini -> groq -> openrouter) until one answers.
// Nothing here logs: errors carry a short reason and a status, never a response body, message text or key.

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
export const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

const MAX_TOKENS = 700;

/**
 * A failed attempt. `scope` says what the router should do next:
 *  - 'attempt'  try the next model / provider
 *  - 'provider' skip the rest of this provider for this request (413, per-minute limits)
 *  - 'auth'     bad key: skip this provider for this request and log it
 *  - 'model-day' / 'provider-day'  daily quota used up: skip that model / provider until its day resets
 */
export class UpstreamError extends Error {
  constructor(reason, { status = 0, scope = 'attempt' } = {}) {
    super(reason);
    this.name = 'UpstreamError';
    this.status = status;
    this.scope = scope;
  }
}

/** YYYY-MM-DD of `ms` in an IANA time zone (provider quotas reset at that zone's midnight). */
export function dayKeyIn(timeZone) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (ms) => fmt.format(new Date(ms));
}
const utcDay = (ms) => new Date(ms).toISOString().slice(0, 10);

/** fetch with a timeout; network errors and timeouts become retryable UpstreamErrors. */
async function post(fetchImpl, url, headers, body, timeoutMs, read) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res;
    try {
      res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: ctrl.signal });
    } catch {
      throw new UpstreamError(ctrl.signal.aborted ? 'timeout' : 'network');
    }
    let data = null;
    try {
      data = await res.json();
    } catch {
      if (ctrl.signal.aborted) throw new UpstreamError('timeout', { status: res.status });
      if (res.ok) throw new UpstreamError('bad-json', { status: res.status });
    }
    return read(res, data);
  } finally {
    clearTimeout(timer);
  }
}

// ---- Gemini (Google AI Studio) -------------------------------------------------------------------------------

/**
 * Our messages -> Gemini's { systemInstruction, contents }. System text goes to systemInstruction; user/assistant
 * map to user/model. Gemini wants contents to start with a user turn and alternate, so same-role neighbours are
 * merged and a leading model turn gets a user turn in front. (buildChatMessages sends exactly [system, user].)
 */
export function toGeminiRequest(messages) {
  const system = messages.filter((m) => m.role === 'system').map((m) => m.content).join('\n\n');
  const contents = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    const role = m.role === 'assistant' ? 'model' : 'user';
    const prev = contents[contents.length - 1];
    if (prev && prev.role === role) prev.parts[0].text += `\n\n${m.content}`;
    else contents.push({ role, parts: [{ text: m.content }] });
  }
  if (contents[0]?.role === 'model') contents.unshift({ role: 'user', parts: [{ text: '(conversation so far)' }] });
  return { ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}), contents };
}

const isGemini3 = (model) => /^gemini-3/.test(model);

/** A Gemini 429 body: daily quota (per model) or a per-minute limit. Read in memory only. */
function geminiQuotaScope(data) {
  const details = Array.isArray(data?.error?.details) ? data.error.details : [];
  const ids = details.flatMap((d) => (Array.isArray(d?.violations) ? d.violations.map((v) => String(v?.quotaId ?? '')) : []));
  return ids.some((id) => /PerDay/i.test(id)) ? 'model-day' : 'attempt';
}

function geminiAuthFailed(status, data) {
  if (status === 401 || status === 403) return true;
  const details = Array.isArray(data?.error?.details) ? data.error.details : [];
  return status === 400 && details.some((d) => d?.reason === 'API_KEY_INVALID');
}

export function geminiProvider({ apiKey, models, cap }) {
  return {
    name: 'gemini',
    models,
    cap,
    dayKey: dayKeyIn('America/Los_Angeles'), // AI Studio free quotas reset at Pacific midnight
    request({ fetchImpl, model, messages, timeoutMs }) {
      const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent`;
      const body = {
        ...toGeminiRequest(messages),
        // Gemini 3.x is tuned for its default temperature (1.0); older models get the low one we use elsewhere.
        generationConfig: { maxOutputTokens: MAX_TOKENS, ...(isGemini3(model) ? {} : { temperature: 0.3 }) },
      };
      return post(fetchImpl, url, { 'x-goog-api-key': apiKey }, body, timeoutMs, (res, data) => {
        if (!res.ok) {
          if (geminiAuthFailed(res.status, data)) throw new UpstreamError('auth', { status: res.status, scope: 'auth' });
          if (res.status === 429) throw new UpstreamError('quota', { status: 429, scope: geminiQuotaScope(data) });
          throw new UpstreamError('status', { status: res.status });
        }
        const cand = data?.candidates?.[0];
        if (!cand) throw new UpstreamError(data?.promptFeedback?.blockReason ? 'blocked' : 'empty', { status: res.status });
        const parts = Array.isArray(cand.content?.parts) ? cand.content.parts : [];
        const text = parts.filter((p) => !p?.thought && typeof p?.text === 'string').map((p) => p.text).join('');
        // MAX_TOKENS with text is a (long) answer; no text with any finish reason is a failure.
        if (!text.trim()) throw new UpstreamError(cand.finishReason && !['STOP', 'MAX_TOKENS'].includes(cand.finishReason) ? 'blocked' : 'empty', { status: res.status });
        return text;
      });
    },
  };
}

// ---- OpenAI-compatible (Groq, OpenRouter) --------------------------------------------------------------------

function openAiContent(res, data, dailyPattern) {
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new UpstreamError('auth', { status: res.status, scope: 'auth' });
    if (res.status === 413) throw new UpstreamError('too-large', { status: 413, scope: 'provider' });
    if (res.status === 429) {
      const msg = String(data?.error?.message ?? '');
      throw new UpstreamError('quota', { status: 429, scope: dailyPattern.test(msg) ? 'provider-day' : 'provider' });
    }
    throw new UpstreamError('status', { status: res.status });
  }
  if (data?.error) {
    const code = Number(data.error.code) || res.status;
    if (code === 429 && dailyPattern.test(String(data.error.message ?? ''))) throw new UpstreamError('quota', { status: 429, scope: 'provider-day' });
    throw new UpstreamError('error-body', { status: code });
  }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new UpstreamError('empty', { status: res.status });
  return content;
}

export function groqProvider({ apiKey, model, cap }) {
  return {
    name: 'groq',
    models: [model],
    cap,
    dayKey: utcDay,
    request({ fetchImpl, model: m, messages, timeoutMs }) {
      const body = {
        model: m,
        messages,
        max_completion_tokens: MAX_TOKENS,
        // gpt-oss reasons first: keep it short and out of the reply so the 700 tokens leave room for the answer
        reasoning_effort: 'low',
        include_reasoning: false,
        temperature: 0.3,
      };
      return post(fetchImpl, GROQ_URL, { Authorization: `Bearer ${apiKey}` }, body, timeoutMs, (res, data) =>
        // "... tokens per day (TPD)" / "requests per day (RPD)" vs per-minute limits
        openAiContent(res, data, /per day|\((RPD|TPD)\)/i),
      );
    },
  };
}

export function openRouterProvider({ apiKey, models, cap, referer }) {
  const [primary, fallback] = models;
  return {
    name: 'openrouter',
    // One attempt: OpenRouter itself routes between the primary and fallback model.
    models: [primary],
    cap,
    dayKey: utcDay, // free-model daily limit resets at 00:00 UTC
    request({ fetchImpl, messages, timeoutMs }) {
      const headers = { Authorization: `Bearer ${apiKey}`, ...(referer ? { 'HTTP-Referer': referer } : {}), 'X-Title': 'Goldstar Help' };
      const body = {
        ...(fallback ? { models: [primary, fallback] } : { model: primary }),
        messages,
        max_tokens: MAX_TOKENS,
        // reasoning models (Nemotron) would otherwise spend the budget thinking and return an empty answer
        reasoning: { effort: 'low', exclude: true },
        temperature: 0.3,
      };
      return post(fetchImpl, OPENROUTER_URL, headers, body, timeoutMs, (res, data) =>
        openAiContent(res, data, /free-models-per-day/i),
      );
    },
  };
}

/** The chain from env, in order gemini -> groq -> openrouter; a provider is in it only when its key is set. */
export function buildProviders(env) {
  const list = [];
  if (env.GEMINI_API_KEY) {
    list.push(geminiProvider({ apiKey: env.GEMINI_API_KEY, models: [env.GEMINI_MODEL, env.GEMINI_FALLBACK_MODEL].filter(Boolean), cap: env.CHAT_DAILY_CAP_GEMINI }));
  }
  if (env.GROQ_API_KEY) list.push(groqProvider({ apiKey: env.GROQ_API_KEY, model: env.GROQ_MODEL, cap: env.CHAT_DAILY_CAP_GROQ }));
  if (env.OPENROUTER_API_KEY) {
    list.push(openRouterProvider({ apiKey: env.OPENROUTER_API_KEY, models: [env.OPENROUTER_MODEL, env.OPENROUTER_FALLBACK_MODEL].filter(Boolean), cap: env.CHAT_DAILY_CAP_OPENROUTER, referer: env.CLIENT_ORIGINS?.[0] }));
  }
  return list;
}
