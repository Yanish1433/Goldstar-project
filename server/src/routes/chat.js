import { Router } from 'express';
import { env } from '../config/env.js';
import { dbIsUp } from '../db.js';
import { ApiError } from '../lib/errors.js';
import { createLimiters } from '../middleware/rateLimit.js';
import { validate } from '../middleware/validate.js';
import { Product } from '../models/Product.js';
import { allowListFrom, sanitizeReply } from '../chat/links.js';
import { CONTACT } from '../chat/storeFacts.js';
import { buildChatMessages, buildSystemPrompt, cleanText, cpLength, cpSlice } from '../chat/prompt.js';
import { buildProviders } from '../chat/providers.js';
import { CHAT_LIMITS, chatBody } from '../schemas/chat.js';

const ATTEMPT_TIMEOUT_MS = 10_000;
const TOTAL_BUDGET_MS = 25_000;
const MIN_FALLBACK_MS = 3_000;
const PRODUCTS_TTL_MS = 5 * 60_000;

const CONTACT_LINE = `Call or WhatsApp ${CONTACT.phone}, or email ${CONTACT.email}.`;
const unavailable = () => new ApiError(503, 'CHAT_UNAVAILABLE', `The help chat can’t answer right now. ${CONTACT_LINE}`);
const disabled = () => new ApiError(503, 'CHAT_DISABLED', `The help chat is not available. ${CONTACT_LINE}`);

/** Active products for the prompt, lean, no stock counts. Empty when the database is down (facts-only answers). */
export async function loadActiveProducts() {
  if (!dbIsUp()) return [];
  return Product.find({ active: true })
    .select('slug name series categories description shortSpecs colourways.key colourways.name colourways.price colourways.regularPrice colourways.sizes colourways.inStock featured sortOrder')
    .sort({ featured: -1, sortOrder: 1, name: 1 })
    .limit(80)
    .lean()
    .maxTimeMS(3000);
}

// Nepal's calendar day, so the whole-site cap resets at local midnight. Provider caps use the provider's own day.
const dayKey = (ms) => new Date(ms + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10);

/**
 * POST /api/chat — the help chat. Everything it depends on can be injected, so tests need no MongoDB or network:
 * loadProducts, fetchImpl, now (the only clock), providers (see buildProviders), dailyCap, limiters.
 * Providers are tried in order; each HTTP attempt counts against both the provider's daily cap and the whole-site cap.
 * Never logs message contents, device ids, keys or provider bodies. Writes nothing to the database.
 */
export function createChatRouter({
  loadProducts = loadActiveProducts,
  fetchImpl = (...a) => fetch(...a),
  now = () => Date.now(),
  providers = buildProviders(env),
  dailyCap = env.CHAT_DAILY_CAP,
  limiters = createLimiters(),
  log = env.isTest ? () => {} : (msg) => console.warn(msg),
} = {}) {
  const router = Router();

  let cache = { at: -Infinity, products: [] };
  async function products() {
    if (now() - cache.at < PRODUCTS_TTL_MS) return cache.products;
    try {
      const list = await loadProducts();
      cache = { at: now(), products: Array.isArray(list) ? list : [] };
    } catch {
      // Keep the last good list; try again in a minute rather than on every message.
      cache = { at: now() - PRODUCTS_TTL_MS + 60_000, products: cache.products };
    }
    return cache.products;
  }

  const daily = { day: '', count: 0 };
  function takeDaily() {
    const day = dayKey(now());
    if (daily.day !== day) Object.assign(daily, { day, count: 0 });
    if (daily.count >= dailyCap) return false;
    daily.count += 1;
    return true;
  }

  // Per-provider attempt counters and daily-quota marks, both keyed by the provider's own day.
  const counters = new Map(); // provider name -> { day, count }
  const exhausted = new Map(); // "name" or "name/model" -> the provider day it was used up
  const isExhausted = (key, day) => exhausted.get(key) === day;
  function providerHasRoom(p, day) {
    const c = counters.get(p.name);
    return !c || c.day !== day || c.count < p.cap;
  }
  function countAttempt(p, day) {
    const c = counters.get(p.name);
    if (!c || c.day !== day) counters.set(p.name, { day, count: 1 });
    else c.count += 1;
  }

  /** Walk the chain until one model answers. Returns the reply text, or null when nothing answered. */
  async function answer(messages) {
    const started = now();
    const tried = [];
    const fail = (why) => {
      log(`chat fail tried=${tried.join(',') || 'none'}${why ? ` (${why})` : ''}`);
      return null;
    };
    for (const p of providers) {
      const day = p.dayKey(now());
      if (isExhausted(p.name, day)) continue;
      for (const model of p.models) {
        if (isExhausted(`${p.name}/${model}`, day) || !providerHasRoom(p, day)) continue;
        const left = TOTAL_BUDGET_MS - (now() - started);
        if (left < MIN_FALLBACK_MS) return fail('out of time');
        if (!takeDaily()) return fail('site daily cap');
        countAttempt(p, day);
        try {
          const content = await p.request({ fetchImpl, model, messages, timeoutMs: Math.min(left, ATTEMPT_TIMEOUT_MS) });
          log(`chat ok provider=${p.name} model=${model} ms=${now() - started}`);
          return content;
        } catch (err) {
          tried.push(`${p.name}/${model}:${err.status || err.message}`);
          const scope = err.scope ?? 'attempt';
          if (scope === 'auth') log(`chat provider ${p.name} auth failed`);
          if (scope === 'model-day') exhausted.set(`${p.name}/${model}`, day);
          if (scope === 'provider-day') exhausted.set(p.name, day);
          if (scope === 'auth' || scope === 'provider' || scope === 'provider-day') break;
        }
      }
    }
    return fail();
  }

  router.post(
    '/',
    limiters.chatMinute,
    limiters.chatDay,
    validate(chatBody),
    limiters.chatDevice,
    async (req, res, next) => {
      try {
        if (!providers.length) throw disabled();

        const all = req.valid.body.messages.map((m) => ({ role: m.role, content: cleanText(m.content) }));
        const last = all[all.length - 1];
        if (last.role !== 'user' || !last.content) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Send a message.', [{ path: 'messages', message: 'Send a message.' }]);
        }
        if (cpLength(last.content) > CHAT_LIMITS.user) {
          throw new ApiError(400, 'VALIDATION_ERROR', `Keep your message under ${CHAT_LIMITS.user} characters.`, [
            { path: 'messages', message: `Keep your message under ${CHAT_LIMITS.user} characters.` },
          ]);
        }
        // The last 6 turns (latest included); older text is cut, not refused.
        const history = all
          .slice(-CHAT_LIMITS.turns, -1)
          .filter((m) => m.content)
          .map((m) => ({ role: m.role, content: cpSlice(m.content, m.role === 'user' ? CHAT_LIMITS.user : CHAT_LIMITS.assistant) }));

        const list = await products();
        const messages = buildChatMessages({ system: buildSystemPrompt({ products: list }), history, latest: last.content });

        const content = await answer(messages);
        if (!content) throw unavailable();

        const { reply, links } = sanitizeReply(cpSlice(cleanText(content), CHAT_LIMITS.assistant), allowListFrom(list));
        if (!reply) throw unavailable();
        res.set('Cache-Control', 'no-store');
        res.json({ reply, links });
      } catch (err) {
        next(err);
      }
    },
  );

  return router;
}
