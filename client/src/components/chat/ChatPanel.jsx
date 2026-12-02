import { useEffect, useMemo, useRef, useState } from 'react';
import { Link as RouterLink } from 'react-router';
import Box from '@mui/material/Box';
import Modal from '@mui/material/Modal';
import InputBase from '@mui/material/InputBase';
import ButtonBase from '@mui/material/ButtonBase';
import { RotateCcw, SendHorizontal, X } from 'lucide-react';
import { apiFetch, apiState } from '../../api/client.js';
import { brand, shop } from '../../theme/tokens.js';
import ExternalLink from '../ExternalLink.jsx';
import {
  CONTACT, MAX_CHARS, charCount, clearConversation, errorReply, getDeviceId, loadConversation, parseReply, saveConversation, toRequest,
} from '../../lib/chatStore.js';

const GREETING = 'Namaste! I’m Goldstar Help. Ask me about our shoes, sizes and prices, store locations, delivery, exchanges or how to order. You can write in any language.';
const SUGGESTIONS = ['Which shoe for hiking?', 'Store locations', 'Delivery & exchange'];
const REQUEST_TIMEOUT_MS = 45_000;
const PHONE = '@media (max-width:599.95px)';
const REDUCED = '@media (prefers-reduced-motion: reduce)';

const iconBtn = {
  width: 44, height: 44, borderRadius: '50%', color: 'inherit', flex: 'none',
  '&:hover': { backgroundColor: 'rgba(255,255,255,0.12)' },
  '&:focus-visible': { outline: `3px solid ${brand.gold}`, outlineOffset: 1 },
};

function ReplyText({ text, onNavigate }) {
  const parts = useMemo(() => parseReply(text), [text]);
  return parts.map((p, i) => {
    if (!p.href) return <span key={i}>{p.text}</span>;
    if (p.kind === 'internal') {
      return (
        <Box key={i} component={RouterLink} to={p.href} onClick={onNavigate}
          sx={{ color: shop.blue, fontWeight: 600, textDecoration: 'underline', textUnderlineOffset: '3px', textDecorationThickness: '1.5px', '&:hover': { color: shop.blueHover } }}>
          {p.text}
        </Box>
      );
    }
    return <ExternalLink key={i} href={p.href} sx={{ minHeight: 0, color: shop.blue, fontWeight: 600, textUnderlineOffset: '3px', textDecorationThickness: '1.5px' }}>{p.text}</ExternalLink>;
  });
}

function ContactLinks() {
  const sx = { color: shop.blue, fontWeight: 600, fontSize: 14 };
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', columnGap: 2, mt: 0.5 }}>
      <ExternalLink href={CONTACT.tel} sx={sx}>Call</ExternalLink>
      <ExternalLink href={CONTACT.whatsapp} sx={sx}>WhatsApp</ExternalLink>
      <ExternalLink href={CONTACT.mailto} sx={sx}>Email</ExternalLink>
    </Box>
  );
}

function Bubble({ m, onNavigate }) {
  const mine = m.role === 'user';
  return (
    <Box
      sx={{
        alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '86%', px: 1.75, py: 1.25,
        borderRadius: '18px', [mine ? 'borderBottomRightRadius' : 'borderBottomLeftRadius']: '6px',
        backgroundColor: mine ? brand.navy : shop.surface, color: mine ? '#FFFFFF' : shop.ink,
        border: mine ? 0 : `1px solid ${m.error ? 'rgba(179,38,30,0.35)' : shop.line}`,
        fontSize: 15, lineHeight: 1.5, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
        animation: 'gsChatIn 220ms cubic-bezier(0.22,1,0.36,1) both',
        [REDUCED]: { animation: 'none' },
      }}
    >
      {mine ? m.content : <ReplyText text={m.content} onNavigate={onNavigate} />}
      {m.contacts ? <ContactLinks /> : null}
    </Box>
  );
}

function Typing() {
  return (
    <Box role="status" aria-label="Goldstar Help is typing" sx={{ alignSelf: 'flex-start', display: 'flex', gap: 0.75, px: 2, py: 1.75, borderRadius: '18px', borderBottomLeftRadius: '6px', backgroundColor: shop.surface, border: `1px solid ${shop.line}` }}>
      {[0, 1, 2].map((i) => (
        <Box key={i} sx={{ width: 7, height: 7, borderRadius: '50%', backgroundColor: shop.ink3, animation: `gsChatDot 1.1s ${i * 0.15}s ease-in-out infinite`, [REDUCED]: { animation: 'none', opacity: 0.7 } }} />
      ))}
    </Box>
  );
}

export default function ChatPanel({ open, onClose }) {
  const [messages, setMessages] = useState(() => loadConversation());
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const deviceId = useMemo(() => getDeviceId(), []);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const abortRef = useRef(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Keep the newest message in view.
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, pending, open]);

  // Focus the box on open (not on touch screens, where it would throw up the keyboard over the answer).
  useEffect(() => {
    if (!open) return undefined;
    const coarse = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;
    if (coarse) return undefined;
    const t = setTimeout(() => inputRef.current?.focus(), 30);
    return () => clearTimeout(t);
  }, [open]);

  const commit = (next) => {
    setMessages(next);
    saveConversation(undefined, next);
  };

  async function send(textArg) {
    const text = (textArg ?? draft).trim();
    if (!text || pending) return;
    const withUser = [...messages.filter((m) => !m.error), { role: 'user', content: text }];
    commit(withUser);
    setDraft('');
    setPending(true);
    try {
      let reply;
      if (apiState.mock) {
        // A static showcase build has no API behind it: point to people instead.
        reply = { error: true, ...errorReply({ status: 503 }) };
      } else {
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        const data = await apiFetch('/chat', { method: 'POST', body: { deviceId, messages: toRequest(withUser) }, signal: ctrl.signal, timeout: REQUEST_TIMEOUT_MS });
        reply = { content: String(data?.reply || '').trim() };
        if (!reply.content) reply = { error: true, ...errorReply({ status: 503 }) };
      }
      commit([...withUser, { role: 'assistant', ...reply }]);
    } catch (err) {
      if (err?.name === 'AbortError') return;
      commit([...withUser, { role: 'assistant', error: true, ...errorReply(err) }]);
    } finally {
      setPending(false);
    }
  }

  const startOver = () => {
    abortRef.current?.abort();
    setPending(false);
    clearConversation();
    setMessages([]);
    setDraft('');
    inputRef.current?.focus();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  };

  const count = charCount(draft);
  const onChange = (e) => {
    const v = e.target.value;
    setDraft(charCount(v) > MAX_CHARS ? [...v].slice(0, MAX_CHARS).join('') : v);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      // Kept mounted so an answer still arrives (and is saved) if the panel is closed mid-question. Without a
      // transition child MUI leaves a kept-mounted modal visible when closed, so hide it here.
      keepMounted
      sx={open ? undefined : { visibility: 'hidden' }}
      aria-labelledby="gs-chat-title"
      slotProps={{ backdrop: { sx: { backgroundColor: 'rgba(22,18,14,0.18)', [PHONE]: { backgroundColor: shop.scrim } } } }}
    >
      <Box
        role="dialog"
        aria-modal="true"
        aria-labelledby="gs-chat-title"
        data-lenis-prevent=""
        sx={{
          position: 'fixed', right: 24, bottom: 24, width: 392, height: 'min(620px, calc(100dvh - 48px))',
          display: 'flex', flexDirection: 'column', overflow: 'hidden', outline: 'none',
          backgroundColor: shop.ground, color: shop.ink, borderRadius: '22px', boxShadow: shop.shadowFloat,
          animation: 'gsChatUp 260ms cubic-bezier(0.22,1,0.36,1) both',
          '@keyframes gsChatUp': { from: { opacity: 0, transform: 'translateY(16px) scale(0.98)' }, to: { opacity: 1, transform: 'none' } },
          '@keyframes gsChatIn': { from: { opacity: 0, transform: 'translateY(6px)' }, to: { opacity: 1, transform: 'none' } },
          '@keyframes gsChatDot': { '0%, 80%, 100%': { opacity: 0.35, transform: 'none' }, '40%': { opacity: 1, transform: 'translateY(-3px)' } },
          [REDUCED]: { animation: 'none' },
          [PHONE]: {
            left: 0, right: 0, bottom: 0, top: 'max(12px, env(safe-area-inset-top))', width: 'auto', height: 'auto',
            borderRadius: '20px 20px 0 0',
          },
          '@media (max-height:500px) and (orientation:landscape)': { top: 8, bottom: 8, height: 'auto' },
        }}
      >
        <Box component="header" sx={{ display: 'flex', alignItems: 'center', gap: 0.5, pl: 2.5, pr: 1, py: 1, backgroundColor: brand.navy, color: '#FFFFFF', flex: 'none' }}>
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Box component="h2" id="gs-chat-title" sx={{ m: 0, fontSize: 17, fontWeight: 700, letterSpacing: '0.01em' }}>Goldstar Help</Box>
            <Box sx={{ fontSize: 13, color: brand.onNight2, display: 'flex', alignItems: 'center', gap: 0.75 }}>
              <Box component="span" aria-hidden="true" sx={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#3DD68C' }} />
              Online 24/7
            </Box>
          </Box>
          <ButtonBase onClick={startOver} disabled={!messages.length && !draft} aria-label="New conversation"
            sx={{ ...iconBtn, width: 'auto', minWidth: 44, px: 1.5, borderRadius: 999, gap: 0.75, fontSize: 14, fontWeight: 600, '&.Mui-disabled': { opacity: 0.5, color: 'inherit' }, '@media (max-width:379.95px)': { px: 0, '& .gs-chat-new': { display: 'none' } } }}>
            <RotateCcw size={16} aria-hidden="true" />
            <span className="gs-chat-new" aria-hidden="true">New conversation</span>
          </ButtonBase>
          <ButtonBase onClick={onClose} aria-label="Close chat" sx={iconBtn}>
            <X size={22} aria-hidden="true" />
          </ButtonBase>
        </Box>

        <Box
          ref={listRef}
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-label="Conversation"
          data-lenis-prevent=""
          sx={{ flex: 1, minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', display: 'flex', flexDirection: 'column', gap: 1.25, px: 2, py: 2.25 }}
        >
          <Bubble m={{ role: 'assistant', content: GREETING }} />
          {!messages.length ? (
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mt: 0.5 }}>
              {SUGGESTIONS.map((s) => (
                <ButtonBase key={s} onClick={() => send(s)}
                  sx={{ minHeight: 44, px: 2, borderRadius: 999, border: `1px solid ${shop.lineStrong}`, backgroundColor: shop.surface, color: shop.ink, fontSize: 14, fontWeight: 600, '&:hover': { borderColor: brand.navy, color: brand.navy }, '&:focus-visible': { outline: `3px solid ${shop.blue}`, outlineOffset: 2 } }}>
                  {s}
                </ButtonBase>
              ))}
            </Box>
          ) : null}
          {messages.map((m, i) => <Bubble key={i} m={m} onNavigate={onClose} />)}
          {pending ? <Typing /> : null}
        </Box>

        <Box
          component="form"
          onSubmit={(e) => { e.preventDefault(); send(); }}
          sx={{ flex: 'none', display: 'flex', alignItems: 'flex-end', gap: 1, p: 1.5, pb: 'max(12px, env(safe-area-inset-bottom))', borderTop: `1px solid ${shop.line}`, backgroundColor: shop.surface }}
        >
          <Box sx={{ flex: 1, minWidth: 0, position: 'relative' }}>
            <InputBase
              inputRef={inputRef}
              value={draft}
              onChange={onChange}
              onKeyDown={onKeyDown}
              multiline
              maxRows={4}
              placeholder="Ask about shoes, stores, delivery…"
              inputProps={{ 'aria-label': 'Message', maxLength: MAX_CHARS * 2, enterKeyHint: 'send' }}
              sx={{ width: '100%', minHeight: 44, px: 1.75, py: 1.1, borderRadius: '22px', backgroundColor: shop.ground, border: `1px solid ${shop.lineStrong}`, fontSize: 16, lineHeight: 1.4, '&.Mui-focused': { borderColor: shop.blue } }}
            />
            {count > MAX_CHARS - 100 ? (
              <Box aria-live="polite" sx={{ position: 'absolute', right: 14, top: -20, fontSize: 12, color: count >= MAX_CHARS ? shop.error : shop.ink3 }}>
                {count}/{MAX_CHARS}
              </Box>
            ) : null}
          </Box>
          <ButtonBase type="submit" aria-label="Send" disabled={!draft.trim() || pending}
            sx={{ width: 44, height: 44, borderRadius: '50%', flex: 'none', backgroundColor: brand.navy, color: '#FFFFFF', '&:hover': { backgroundColor: brand.indigo }, '&.Mui-disabled': { backgroundColor: shop.sunk, color: shop.ink3 }, '&:focus-visible': { outline: `3px solid ${shop.blue}`, outlineOffset: 2 } }}>
            <SendHorizontal size={20} aria-hidden="true" />
          </ButtonBase>
        </Box>
      </Box>
    </Modal>
  );
}
