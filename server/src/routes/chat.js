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
import { complete } from '../chat/openrouter.js';
import { CHAT_LIMITS, chatBody } from '../schemas/chat.js';

const PRIMARY_TIMEOUT_MS = 15_000;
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

// Nepal's calendar day, so the daily cap resets at local midnight.
const dayKey = (ms) => new Date(ms + (5 * 60 + 45) * 60_000).toISOString().slice(0, 10);

/**
 * POST /api/chat — the help chat. Everything it depends on can be injected, so tests need no MongoDB or network:
 * loadProducts, fetchImpl (OpenRouter), now (clock), apiKey/models/dailyCap, limiters.
 * Never logs message contents, device ids or OpenRouter bodies. Writes nothing to the database.
 */
export function createChatRouter({
  loadProducts = loadActiveProducts,
  fetchImpl = (...a) => fetch(...a),
  now = () => Date.now(),
  apiKey = env.OPENROUTER_API_KEY,
  models = [env.OPENROUTER_MODEL, env.OPENROUTER_FALLBACK_MODEL],
  dailyCap = env.CHAT_DAILY_CAP,
  referer = env.CLIENT_ORIGINS[0],
  limiters = createLimiters(),
  log = env.isTest ? () => {} : (msg) => console.warn(msg),
} = {}) {
  const router = Router();
  const [primary, fallback] = models;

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

  router.post(
    '/',
    limiters.chatMinute,
    limiters.chatDay,
    validate(chatBody),
    limiters.chatDevice,
    async (req, res, next) => {
      try {
        if (!apiKey) throw disabled();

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

        if (!takeDaily()) throw unavailable();
        const started = now();
        let content;
        try {
          content = await complete({ fetchImpl, apiKey, models: fallback ? [primary, fallback] : [primary], messages, referer, timeoutMs: PRIMARY_TIMEOUT_MS });
        } catch (err) {
          log(`[chat] primary attempt failed: ${err.message}${err.status ? ` ${err.status}` : ''}`);
          const left = TOTAL_BUDGET_MS - (now() - started);
          if (!fallback || !err.retry || left < MIN_FALLBACK_MS || !takeDaily()) throw unavailable();
          try {
            content = await complete({ fetchImpl, apiKey, models: [fallback], messages, referer, timeoutMs: Math.min(left, PRIMARY_TIMEOUT_MS) });
          } catch (err2) {
            log(`[chat] fallback attempt failed: ${err2.message}${err2.status ? ` ${err2.status}` : ''}`);
            throw unavailable();
          }
        }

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
