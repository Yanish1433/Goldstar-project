// Help chat: what the browser keeps (an anonymous device id and the conversation, nothing on the server), the
// launcher's hide rules, and the reply parser. Pure functions; the storage is passed in so tests can fake it.

export const DEVICE_KEY = 'gs-chat-device';
export const CONVO_KEY = 'gs-chat-v1';
export const MAX_STORED = 30;
export const MAX_SENT = 12;
export const MAX_CHARS = 500;
export const EXPIRE_MS = 30 * 24 * 60 * 60 * 1000;

export const CONTACT = {
  phone: '+977-9801235097',
  email: 'inquiries@goldstarshoes.com',
  tel: 'tel:+9779801235097',
  whatsapp: 'https://wa.me/9779801235097',
  mailto: 'mailto:inquiries@goldstarshoes.com',
};

/** Length in code points (a Devanagari letter or an emoji counts once), the same as the server. */
export const charCount = (s) => [...String(s ?? '')].length;

const storageOf = (storage) => {
  if (storage !== undefined) return storage;
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function randomUuid(cryptoObj) {
  if (cryptoObj?.randomUUID) return cryptoObj.randomUUID();
  const b = new Uint8Array(16);
  if (cryptoObj?.getRandomValues) cryptoObj.getRandomValues(b);
  else for (let i = 0; i < 16; i += 1) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; // version 4
  b[8] = (b[8] & 0x3f) | 0x80; // RFC 4122 variant
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** The anonymous device id: made once, kept in localStorage. Works (unsaved) when storage is blocked. */
export function getDeviceId(storage, cryptoObj = typeof crypto !== 'undefined' ? crypto : undefined) {
  const s = storageOf(storage);
  try {
    const v = s?.getItem(DEVICE_KEY);
    if (v && UUID.test(v)) return v;
  } catch { /* storage blocked */ }
  const id = randomUuid(cryptoObj);
  try {
    s?.setItem(DEVICE_KEY, id);
  } catch { /* storage full or blocked */ }
  return id;
}

const validMessage = (m) =>
  m && typeof m === 'object' && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.length > 0 && m.content.length <= 6000;

/** The saved conversation, or [] when there is none, it is older than 30 days, or it is not what we wrote. */
export function loadConversation(storage, now = Date.now()) {
  const s = storageOf(storage);
  let raw;
  try {
    raw = s?.getItem(CONVO_KEY);
  } catch {
    return [];
  }
  if (!raw) return [];
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }
  const ok = data && typeof data === 'object' && Number.isFinite(data.updatedAt) && Array.isArray(data.messages);
  if (!ok || now - data.updatedAt > EXPIRE_MS || data.updatedAt > now + 60_000) {
    clearConversation(s);
    return [];
  }
  return data.messages.filter(validMessage).slice(-MAX_STORED).map(({ role, content }) => ({ role, content }));
}

/** Saves user and assistant turns only (never error bubbles or the greeting), the last 30. */
export function saveConversation(storage, messages, now = Date.now()) {
  const s = storageOf(storage);
  const keep = (messages || []).filter((m) => validMessage(m) && !m.error && !m.local).slice(-MAX_STORED).map(({ role, content }) => ({ role, content }));
  try {
    if (!keep.length) s?.removeItem(CONVO_KEY);
    else s?.setItem(CONVO_KEY, JSON.stringify({ updatedAt: now, messages: keep }));
  } catch { /* storage full or blocked: the chat still works for this visit */ }
  return keep;
}

/** "New conversation": forgets the messages, keeps the device id. */
export function clearConversation(storage) {
  const s = storageOf(storage);
  try {
    s?.removeItem(CONVO_KEY);
  } catch { /* ignore */ }
}

/** What goes to the server: real turns only, the last 12, ending with the new user message. */
export function toRequest(messages) {
  return messages.filter((m) => validMessage(m) && !m.error && !m.local).slice(-MAX_SENT).map(({ role, content }) => ({ role, content }));
}

// Links a reply may carry (the server checks too). Same-site paths match exactly.
const PAGES = new Set(['/', '/shop', '/g10', '/account', '/login']);
const EXTERNAL = new Set([
  CONTACT.tel,
  CONTACT.mailto,
  CONTACT.whatsapp,
  'https://www.facebook.com/Goldstarnepal/',
  'https://www.instagram.com/goldstar_shoes/',
  'https://www.tiktok.com/@goldstarshoes.official',
]);

/** { kind: 'internal' | 'external', href } or null. */
export function checkHref(href) {
  if (typeof href !== 'string') return null;
  if (EXTERNAL.has(href)) return { kind: 'external', href };
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null;
  if (PAGES.has(href) || /^\/product\/[a-z0-9-]+(\?colour=[a-z0-9-]+)?$/.test(href)) return { kind: 'internal', href };
  return null;
}

const LINK = /\[([^\]\n]{1,100})\]\(([^()\s]{1,300})\)/g;

/** Reply text -> [{ text } | { text, href, kind }]. Only allowed markdown links become links; the rest stays text. */
export function parseReply(text) {
  const out = [];
  const s = String(text ?? '').replace(/\*\*(.+?)\*\*/g, '$1');
  let last = 0;
  for (const m of s.matchAll(LINK)) {
    const ok = checkHref(m[2]);
    if (!ok) continue;
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    out.push({ text: m[1].trim(), href: ok.href, kind: ok.kind });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}

/** An API error -> what the chat says (and whether to show the contact links). */
export function errorReply(err) {
  if (err?.status === 429) return { content: 'You’re sending messages fast. Please try again in a minute.', contacts: false };
  if (err?.status === 400) return { content: err.message || 'That message could not be sent.', contacts: false };
  return {
    content: `Sorry, the help chat can’t answer right now. You can reach us by phone or WhatsApp on ${CONTACT.phone}, or by email at ${CONTACT.email}.`,
    contacts: true,
  };
}
