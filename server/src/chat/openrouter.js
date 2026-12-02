export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';

/** A failed attempt. `retry` says whether the fallback model is worth a try (rate limit, outage, timeout, empty). */
export class UpstreamError extends Error {
  constructor(reason, { status = 0, retry = true } = {}) {
    super(reason);
    this.name = 'UpstreamError';
    this.status = status;
    this.retry = retry;
  }
}

/**
 * One chat completion. `models` is [primary, fallback] (OpenRouter routes between them itself) or a single model.
 * Never logs or returns the response body on failure, and never touches the Authorization header outside the request.
 */
export async function complete({ fetchImpl, apiKey, models, messages, referer, timeoutMs, maxTokens = 700, temperature = 0.3 }) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  let res;
  try {
    res = await fetchImpl(OPENROUTER_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        ...(referer ? { 'HTTP-Referer': referer } : {}),
        'X-Title': 'Goldstar Help',
      },
      body: JSON.stringify({
        ...(models.length > 1 ? { models } : { model: models[0] }),
        messages,
        max_tokens: maxTokens,
        // reasoning models (Nemotron) would otherwise spend the budget thinking and return an empty answer
        reasoning: { effort: 'low', exclude: true },
        temperature,
      }),
      signal: ctrl.signal,
    });
  } catch {
    throw new UpstreamError(ctrl.signal.aborted ? 'timeout' : 'network');
  }
  try {
    if (!res.ok) {
      // 400/401/402/403: our request or key is wrong; another model will not fix it.
      const retry = res.status === 404 || res.status === 408 || res.status === 429 || res.status >= 500;
      throw new UpstreamError('status', { status: res.status, retry });
    }
    let data;
    try {
      data = await res.json();
    } catch {
      throw new UpstreamError(ctrl.signal.aborted ? 'timeout' : 'bad-json', { status: res.status });
    }
    if (data?.error) throw new UpstreamError('error-body', { status: Number(data.error.code) || res.status });
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) throw new UpstreamError('empty', { status: res.status });
    return content;
  } finally {
    clearTimeout(timer);
  }
}
