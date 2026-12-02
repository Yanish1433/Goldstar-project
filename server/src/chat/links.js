import { EXTERNAL_LINKS, SITE_PAGES } from './storeFacts.js';

const PAGE_PATHS = new Set(SITE_PAGES.map((p) => p.path));
const EXTERNAL = new Set(EXTERNAL_LINKS);
const BASE = 'https://chat.invalid';

/**
 * products: [{ slug, colourways: [{ key }] }] -> Map(slug -> Set(colour keys)).
 */
export function allowListFrom(products = []) {
  const map = new Map();
  for (const p of products) {
    if (p?.slug) map.set(p.slug, new Set((p.colourways || []).map((c) => c.key).filter(Boolean)));
  }
  return map;
}

/**
 * The href as it may be shown, or null when it is not allowed. Same-site paths only match exactly (no `//host`,
 * no backslash, no scheme); product pages must be real active slugs, with at most a real `?colour=` key.
 */
export function allowedHref(raw, productMap = new Map()) {
  const href = String(raw ?? '').trim();
  if (!href) return null;
  if (EXTERNAL.has(href)) return href;
  if (!href.startsWith('/') || href.startsWith('//') || href.includes('\\')) return null;
  let url;
  try {
    url = new URL(href, BASE);
  } catch {
    return null;
  }
  if (url.origin !== BASE || url.username || url.password) return null;
  const path = url.pathname.length > 1 ? url.pathname.replace(/\/$/, '') : url.pathname;
  const params = [...url.searchParams.keys()];
  if (PAGE_PATHS.has(path)) return params.length ? null : path;
  const m = /^\/product\/([a-z0-9-]+)$/.exec(path);
  if (!m || !productMap.has(m[1])) return null;
  if (!params.length) return path;
  const colour = url.searchParams.get('colour');
  if (params.length !== 1 || params[0] !== 'colour' || !productMap.get(m[1]).has(colour)) return path;
  return `${path}?colour=${colour}`;
}

const MD_LINK = /\[([^\]\n]{1,100})\]\(([^()\s]{1,300})\)/g;
const BARE_URL = /\b(?:https?:\/\/|www\.)[^\s<>()\]]+/gi;
const BARE_CONTACT = /\b(tel:|mailto:)(\+?[\d\s\-‐-―()]{7,24}\d|[^\s<>()[\]]+@[^\s<>()[\]]+)/gi;
const PLACEHOLDER =/\u0000(\d+)\u0000/g;
// Link-shaped leftovers the strict pattern did not take (a target with brackets or spaces, e.g. javascript:f(1)).
const LOOSE_LINK = /\[([^\]\n]{1,100})\]\([^\n]*?\)+/g;
const SCHEME = /\b(?:javascript|data|vbscript|file):/gi;

/**
 * Keeps only allowed markdown links; any other link becomes its label. Bare web addresses that are not allowed
 * are removed. Returns the text and the list of links it kept.
 */
export function sanitizeReply(text, productMap) {
  const links = [];
  const kept = [];
  const keep = (label, href) => {
    if (!links.some((l) => l.href === href && l.label === label)) links.push({ label, href });
    kept.push(`[${label}](${href})`);
    return `\u0000${kept.length - 1}\u0000`;
  };
  let out = String(text ?? '').replace(MD_LINK, (_all, label, href) => {
    const cleanLabel = label.trim();
    const ok = allowedHref(href, productMap);
    if (!ok || !cleanLabel) return cleanLabel;
    return keep(cleanLabel, ok);
  });
  out = out.replace(LOOSE_LINK, (_all, label) => label.trim()).replace(SCHEME, '');
  // Bare "tel:+977-980..." / "mailto:..." written without markdown: our own contacts become tappable links,
  // anything else loses the scheme and stays plain text.
  out = out.replace(BARE_CONTACT, (_u, scheme, rest) => {
    if (scheme.toLowerCase() === 'tel:') {
      const digits = rest.replace(/[^\d+]/g, '');
      const href = `tel:${digits.startsWith('+') ? digits : `+${digits}`}`;
      return EXTERNAL.has(href) ? keep(rest.trim(), href) : rest;
    }
    const addr = rest.replace(/[.,;:!?'"]+$/, '');
    return EXTERNAL.has(`mailto:${addr}`) ? keep(addr, `mailto:${addr}`) + rest.slice(addr.length) : rest;
  });
  out = out.replace(BARE_URL, (u) => {
    const trimmed = u.replace(/[.,;:!?'"]+$/, '');
    if (!EXTERNAL.has(trimmed)) return u.slice(trimmed.length);
    const label = trimmed.includes('wa.me') ? 'WhatsApp' : trimmed.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');
    return keep(label, trimmed) + u.slice(trimmed.length);
  });
  out = out.replace(PLACEHOLDER, (_m, i) => kept[Number(i)]);
  return { reply: out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim(), links };
}
