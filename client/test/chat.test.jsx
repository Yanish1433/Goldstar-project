import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { ThemeProvider } from '@mui/material/styles';
import { shopTheme } from '../src/theme/shopTheme.js';
import {
  CONVO_KEY, DEVICE_KEY, EXPIRE_MS, MAX_STORED, charCount, checkHref, clearConversation, errorReply, getDeviceId,
  loadConversation, parseReply, saveConversation, toRequest,
} from '../src/lib/chatStore.js';
import { chatLauncherHidden } from '../src/lib/paths.js';
import { useUi } from '../src/store/ui.js';
import ChatLauncher from '../src/components/chat/ChatLauncher.jsx';

function fakeStorage(init = {}) {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
    map: m,
  };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('chat storage (device memory)', () => {
  it('device id: made once, reused, and still made without crypto.randomUUID or storage', () => {
    const s = fakeStorage();
    const id = getDeviceId(s);
    expect(id).toMatch(UUID);
    expect(getDeviceId(s)).toBe(id);
    expect(getDeviceId(fakeStorage(), { getRandomValues: (b) => b.fill(7) })).toMatch(UUID);
    expect(getDeviceId(fakeStorage(), {})).toMatch(UUID);
    expect(getDeviceId(null)).toMatch(UUID);
    expect(getDeviceId(fakeStorage({ [DEVICE_KEY]: 'junk' }))).toMatch(UUID);
    const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() {} };
    expect(getDeviceId(blocked)).toMatch(UUID);
  });

  it('saves user/assistant turns only (no error bubbles), the last 30, and restores them', () => {
    const s = fakeStorage();
    const msgs = [];
    for (let i = 0; i < 20; i += 1) msgs.push({ role: 'user', content: `q${i}` }, { role: 'assistant', content: `a${i}` });
    msgs.push({ role: 'assistant', content: 'oops', error: true, contacts: true });
    saveConversation(s, msgs, 1000);
    const back = loadConversation(s, 2000);
    expect(back).toHaveLength(MAX_STORED);
    expect(back.at(-1)).toEqual({ role: 'assistant', content: 'a19' });
    expect(back.some((m) => m.content === 'oops')).toBe(false);
  });

  it('expires after 30 days and drops the stored copy', () => {
    const s = fakeStorage();
    saveConversation(s, [{ role: 'user', content: 'hi' }], 0);
    expect(loadConversation(s, EXPIRE_MS - 1)).toHaveLength(1);
    expect(loadConversation(s, EXPIRE_MS + 1)).toEqual([]);
    expect(s.map.has(CONVO_KEY)).toBe(false);
  });

  it('bad data is ignored: not JSON, wrong shape, bad messages, a future date', () => {
    expect(loadConversation(fakeStorage({ [CONVO_KEY]: '{oops' }), 1)).toEqual([]);
    expect(loadConversation(fakeStorage({ [CONVO_KEY]: '[]' }), 1)).toEqual([]);
    expect(loadConversation(fakeStorage({ [CONVO_KEY]: JSON.stringify({ updatedAt: 'x', messages: [] }) }), 1)).toEqual([]);
    expect(loadConversation(fakeStorage({ [CONVO_KEY]: JSON.stringify({ updatedAt: 10 ** 13, messages: [{ role: 'user', content: 'x' }] }) }), 1)).toEqual([]);
    const mixed = { updatedAt: 1, messages: [{ role: 'system', content: 'x' }, { role: 'user', content: 5 }, null, { role: 'user', content: 'ok', extra: '<b>' }] };
    expect(loadConversation(fakeStorage({ [CONVO_KEY]: JSON.stringify(mixed) }), 2)).toEqual([{ role: 'user', content: 'ok' }]);
  });

  it('New conversation clears the messages but keeps the device id', () => {
    const s = fakeStorage();
    const id = getDeviceId(s);
    saveConversation(s, [{ role: 'user', content: 'hi' }], 1);
    clearConversation(s);
    expect(loadConversation(s, 2)).toEqual([]);
    expect(getDeviceId(s)).toBe(id);
  });

  it('request: last 12 real turns, no error bubbles; counts in code points', () => {
    const msgs = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? 'assistant' : 'user', content: `m${i}` }));
    msgs.splice(5, 0, { role: 'assistant', content: 'err', error: true });
    const req = toRequest(msgs);
    expect(req).toHaveLength(12);
    expect(req.some((m) => m.content === 'err')).toBe(false);
    expect(charCount('नमस्ते')).toBe(6);
    expect(charCount('👍a')).toBe(2);
  });
});

describe('chat replies', () => {
  it('only allowed markdown links become links; everything is text', () => {
    const parts = parseReply('See [G10](/product/g10-401?colour=black), [x](javascript:alert(1)), [y](//evil.com), [z](/admin), [w](https://evil.com) and **[call](tel:+9779801235097)**. <img src=x>');
    const links = parts.filter((p) => p.href);
    expect(links).toEqual([
      { text: 'G10', href: '/product/g10-401?colour=black', kind: 'internal' },
      { text: 'call', href: 'tel:+9779801235097', kind: 'external' },
    ]);
    expect(parts.map((p) => p.text).join('')).toContain('<img src=x>'); // shown as text, never parsed
  });

  it('checkHref', () => {
    expect(checkHref('/shop')).toEqual({ kind: 'internal', href: '/shop' });
    expect(checkHref('/v2')).toBeNull();
    expect(checkHref('/\\evil')).toBeNull();
    expect(checkHref('https://www.instagram.com/goldstar_shoes/')).toMatchObject({ kind: 'external' });
  });

  it('error replies: 429 asks to wait, 503 / offline give the contacts', () => {
    expect(errorReply({ status: 429 }).content).toMatch(/try again in a minute/);
    expect(errorReply({ status: 503 })).toMatchObject({ contacts: true });
    expect(errorReply({ status: 0, code: 'OFFLINE' }).content).toMatch(/9801235097/);
  });
});

describe('chat launcher', () => {
  it('hides for the cart, the phone menu, checkout and admin', () => {
    expect(chatLauncherHidden({ pathname: '/' })).toBe(false);
    expect(chatLauncherHidden({ pathname: '/shop' })).toBe(false);
    expect(chatLauncherHidden({ pathname: '/product/g10-401' })).toBe(false);
    expect(chatLauncherHidden({ pathname: '/checkout' })).toBe(true);
    expect(chatLauncherHidden({ pathname: '/admin/orders' })).toBe(true);
    expect(chatLauncherHidden({ pathname: '/shop', cartOpen: true })).toBe(true);
    expect(chatLauncherHidden({ pathname: '/shop', menuOpen: true })).toBe(true);
  });

  describe('panel', () => {
    beforeEach(() => {
      localStorage.clear();
      useUi.setState({ cartOpen: false, menuOpen: false });
    });
    afterEach(() => vi.unstubAllGlobals());

    const mount = (path = '/shop') => {
      const router = createMemoryRouter([{ path: '*', element: <ThemeProvider theme={shopTheme}><ChatLauncher /></ThemeProvider> }], { initialEntries: [path] });
      return render(<RouterProvider router={router} />);
    };

    it('opens on click, sends, shows the reply with a router link, remembers it after a remount, and New conversation clears it', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify({ reply: 'Try the [G10-401](/product/g10-401).', links: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      vi.stubGlobal('fetch', fetchMock);
      const view = mount();
      fireEvent.click(screen.getByRole('button', { name: 'Open Goldstar Help chat' }));
      const dialog = await screen.findByRole('dialog', { name: 'Goldstar Help' });
      expect(dialog).toHaveAttribute('data-lenis-prevent');
      expect(dialog.textContent).not.toMatch(/concept|not official|imperfect|mockup/i);
      fireEvent.click(screen.getByRole('button', { name: 'Which shoe for hiking?' }));
      const link = await screen.findByRole('link', { name: 'G10-401' });
      expect(link).toHaveAttribute('href', '/product/g10-401');
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      expect(body.messages).toEqual([{ role: 'user', content: 'Which shoe for hiking?' }]);
      expect(body.deviceId).toMatch(UUID);
      view.unmount();

      mount();
      fireEvent.click(screen.getByRole('button', { name: 'Open Goldstar Help chat' }));
      expect(await screen.findByRole('link', { name: 'G10-401' })).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'New conversation' }));
      await waitFor(() => expect(screen.queryByRole('link', { name: 'G10-401' })).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'Which shoe for hiking?' })).toBeInTheDocument(); // the chips are back
      expect(loadConversation(localStorage)).toEqual([]);
      expect(localStorage.getItem(DEVICE_KEY)).toBe(body.deviceId);
    });

    it('503 shows a friendly message with phone, WhatsApp and email; Enter sends, Shift+Enter does not', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'CHAT_UNAVAILABLE', message: 'x' } }), { status: 503, headers: { 'Content-Type': 'application/json' } })));
      mount();
      fireEvent.click(screen.getByRole('button', { name: 'Open Goldstar Help chat' }));
      const box = await screen.findByRole('textbox', { name: 'Message' });
      fireEvent.change(box, { target: { value: 'where are you?' } });
      fireEvent.keyDown(box, { key: 'Enter', shiftKey: true });
      expect(fetch).not.toHaveBeenCalled();
      fireEvent.keyDown(box, { key: 'Enter' });
      expect(await screen.findByText(/can’t answer right now/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: /WhatsApp/ })).toHaveAttribute('href', 'https://wa.me/9779801235097');
      expect(screen.getByRole('link', { name: /Call/ })).toHaveAttribute('href', 'tel:+9779801235097');
      expect(screen.getByRole('link', { name: /Email/ })).toHaveAttribute('href', 'mailto:inquiries@goldstarshoes.com');
      // error bubbles are not remembered
      expect(loadConversation(localStorage)).toEqual([{ role: 'user', content: 'where are you?' }]);
    });

    it('closing hides the kept-mounted panel and puts focus back on the launcher', async () => {
      mount();
      const launcher = screen.getByRole('button', { name: 'Open Goldstar Help chat' });
      fireEvent.click(launcher);
      const dialog = await screen.findByRole('dialog', { name: 'Goldstar Help' });
      fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
      await waitFor(() => expect(getComputedStyle(dialog.closest('.MuiModal-root')).visibility).toBe('hidden'));
      await waitFor(() => expect(document.activeElement).toBe(launcher));
      expect(launcher).toHaveAttribute('aria-expanded', 'false');
    });

    it('is not shown on checkout or while the cart is open', () => {
      mount('/checkout');
      expect(screen.queryByRole('button', { name: 'Open Goldstar Help chat' })).toBeNull();
    });
  });
});
