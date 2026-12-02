import rateLimit from 'express-rate-limit';
import { body } from './error.js';

const WINDOW_MS = 15 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function make(max, { windowMs = WINDOW_MS, keyGenerator, message = 'Too many requests. Please try again later.' } = {}) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler(_req, res) {
      // express-rate-limit has already set Retry-After by now.
      res.status(429).json(body('RATE_LIMITED', message));
    },
  });
}

// The chat's device id comes from the browser, so the per-device limit is only a courtesy (one tab hammering Send);
// the real limits are per IP (TRUST_PROXY makes that the visitor's IP on Render) plus the chat's global daily cap.
// It runs after validation, so the id is a UUID; without one it falls back to the IP.
const deviceKey = (req) => {
  const id = req.valid?.body?.deviceId;
  return id ? `device:${id}` : `ip:${req.ip}`;
};

const CHAT_FAST = 'You’re sending messages fast. Try again in a minute.';
const CHAT_DAY = 'That’s a lot of messages for one day. Try again tomorrow, or call us.';

/**
 * SPEC §3.6: auth 10 / 15 min / IP, whole API 300 / 15 min / IP.
 * Help chat: 10 / minute per IP and per device, 100 / day per IP.
 */
export function createLimiters({ global = 300, auth = 10, chatMinute = 10, chatDay = 100, chatDevice = 10 } = {}) {
  return {
    global: make(global),
    // separate counters so login attempts do not eat the register budget
    login: make(auth),
    register: make(auth),
    chatMinute: make(chatMinute, { windowMs: MINUTE_MS, message: CHAT_FAST }),
    chatDay: make(chatDay, { windowMs: DAY_MS, message: CHAT_DAY }),
    chatDevice: make(chatDevice, { windowMs: MINUTE_MS, keyGenerator: deviceKey, message: CHAT_FAST }),
  };
}
