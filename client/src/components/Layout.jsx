import { Suspense, lazy, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Navigate, Outlet, ScrollRestoration, useLocation } from 'react-router';
import Box from '@mui/material/Box';
import Snackbar from '@mui/material/Snackbar';
import Button from '@mui/material/Button';
import GlobalStyles from '@mui/material/GlobalStyles';
import { ThemeProvider } from '@mui/material/styles';
import { shopTheme } from '../theme/shopTheme.js';
import { theme as storyTheme } from '../theme/theme.js';
import { shop } from '../theme/tokens.js';
import AppBar from './AppBar.jsx';
import Footer from './Footer.jsx';
import RouteScrollTop from './RouteScrollTop.jsx';
import ChatLauncher from './chat/ChatLauncher.jsx';
import { useUi } from '../store/ui.js';
import { useMe } from '../api/hooks.js';
import { visuallyHidden } from './Page.jsx';
import { ADMIN_HOME, isStoryPath } from '../lib/paths.js';

const CartDrawer = lazy(() => import('./CartDrawer.jsx'));

// The cart drawer (with motion and the MUI drawer/modal) is not part of first paint: it mounts on the first sign of
// intent (touch, press, key) or when the cart opens, so it is ready by the time anyone reaches for the bag.
function LazyCartDrawer() {
  const cartOpen = useUi((s) => s.cartOpen);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (ready) return undefined;
    const evs = ['pointerdown', 'touchstart', 'keydown'];
    const go = () => setReady(true);
    evs.forEach((e) => window.addEventListener(e, go, { once: true, passive: true }));
    return () => evs.forEach((e) => window.removeEventListener(e, go));
  }, [ready]);
  return ready || cartOpen ? <Suspense fallback={null}><CartDrawer /></Suspense> : null;
}

const RouteTransition = lazy(() => import('./RouteTransition.jsx'));

function Toasts() {
  const snackbar = useUi((s) => s.snackbar);
  const hide = useUi((s) => s.hideSnackbar);
  return (
    <Snackbar
      open={!!snackbar}
      autoHideDuration={4000}
      onClose={(_, reason) => reason !== 'clickaway' && hide()}
      message={snackbar?.message}
      anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      // Phones: full width at the bottom, lifted above the landing's Buy bar when it shows (--gs-bottom-ui).
      sx={{ '@media (max-width:599.95px)': { left: 0, right: 0, bottom: 'var(--gs-bottom-ui, 0px)', '& .MuiSnackbarContent-root': { width: '100%', minWidth: 0 } } }}
      action={
        snackbar?.actionLabel ? (
          <Button size="small" onClick={() => { snackbar.onAction?.(); hide(); }} sx={{ minHeight: 44, color: shop.saffron, '&:hover': { color: shop.saffron } }}>{snackbar.actionLabel}</Button>
        ) : null
      }
    />
  );
}

function Announcer() {
  const text = useUi((s) => s.announcement);
  return (
    <Box role="status" aria-live="polite" aria-atomic="true" sx={visuallyHidden}>
      {text}
    </Box>
  );
}

// Commerce routes (and the landing, which paints its own dark and light bands) use the light shop theme; the G10
// story (/g10) keeps its own grounds; the admin has its own shell.
export const isAdminPath = (pathname) => pathname === '/admin' || pathname.startsWith('/admin/');
// (A non-admin on /admin sees the store's light 404 page.)
export const isLightRoute = (pathname) => !isStoryPath(pathname);

// Hash targets land below the fixed bar, not under it.
const anchorGlobals = <GlobalStyles styles={{ 'main [id]': { scrollMarginTop: 'var(--appbar-h, 64px)' } }} />;

const lightGlobals = (
  <GlobalStyles
    styles={{
      html: { colorScheme: 'light' },
      body: { backgroundColor: shop.ground, color: shop.ink },
      '::selection': { backgroundColor: shop.blue, color: '#FFFFFF' },
      ':focus-visible': { outline: `3px solid ${shop.blue}`, outlineOffset: 2 },
      'input:-webkit-autofill': { WebkitBoxShadow: `0 0 0 100px ${shop.surface} inset`, WebkitTextFillColor: shop.ink, caretColor: shop.ink },
      '@keyframes gsFade': { from: { opacity: 0 }, to: { opacity: 1 } },
      '@keyframes gsRise': { from: { opacity: 0, transform: 'translateY(8px)' }, to: { opacity: 1, transform: 'none' } },
    }}
  />
);

// One provider whose theme swaps (not a conditional wrapper), so the header and main never remount on navigation.
function Themed({ light, children }) {
  return <ThemeProvider theme={light ? shopTheme : storyTheme}>{children}</ThemeProvider>;
}

export default function Layout() {
  const headRef = useRef(null);
  const loc = useLocation();
  const light = isLightRoute(loc.pathname);
  const me = useMe();
  // Admins on /admin get the console shell alone (no store header, footer or cart). Anyone else keeps the store
  // chrome, so a non-admin sees the ordinary store 404 there and the panel is not advertised.
  const bare = isAdminPath(loc.pathname) && (me.isLoading || me.data?.role === 'admin');

  // The header is fixed (it stays readable at every scroll position): expose its height as --appbar-h so the spacer
  // below, sticky frames and pinned scenes can clear it. A layout effect, so it is set before the first paint.
  useLayoutEffect(() => {
    const el = headRef.current?.querySelector('header');
    if (!el) return undefined;
    const set = () => document.documentElement.style.setProperty('--appbar-h', `${el.getBoundingClientRect().height}px`);
    set();
    const ro = new ResizeObserver(set);
    ro.observe(el);
    return () => ro.disconnect();
  }, [bare]);

  // Hash links (e.g. /#story-explode, /#credits).
  useEffect(() => {
    if (!loc.hash) return undefined;
    const id = decodeURIComponent(loc.hash.slice(1));
    let tries = 0;
    const t = setInterval(() => {
      const el = document.getElementById(id);
      tries += 1;
      if (el) {
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
        clearInterval(t);
      } else if (tries > 40) clearInterval(t);
    }, 100);
    return () => clearInterval(t);
  }, [loc.hash, loc.pathname]);

  // Admins only use the panel: any store page sends them back to it.
  if (me.data?.role === 'admin' && !isAdminPath(loc.pathname)) return <Navigate to={ADMIN_HOME} replace />;

  if (bare) {
    return (
      <>
        <Outlet />
        <Announcer />
        <ScrollRestoration />
        <RouteScrollTop />
      </>
    );
  }

  return (
    <Box ref={headRef}>
      <Box
        component="a"
        href="#content"
        sx={{ ...visuallyHidden, '&:focus': { position: 'fixed', top: 8, left: 8, width: 'auto', height: 'auto', margin: 0, clip: 'auto', zIndex: 2000, backgroundColor: 'primary.main', color: 'primary.contrastText', p: 2, fontWeight: 600 } }}
      >
        Skip to content
      </Box>
      <Themed light={light}>
        {anchorGlobals}
        {light ? lightGlobals : null}
        <AppBar />
        {/* Holds the fixed bar's place in the flow (it was sticky before). The landing and the /g10 story pull up
            under it on purpose with a negative margin of the same height. */}
        <Box aria-hidden="true" data-appbar-spacer sx={{ height: 'var(--appbar-h, 64px)', flex: 'none' }} />
        <Box component="main" id="content" tabIndex={-1} sx={{ outline: 'none', minHeight: '60vh', ...(light ? { backgroundColor: shop.ground, color: shop.ink } : null) }}>
          <Suspense fallback={<Box sx={{ minHeight: '70vh' }} />}>
            {/* No transformed wrapper on the story or the landing: their fixed/sticky stages must not sit inside one. */}
            {isStoryPath(loc.pathname) || loc.pathname === '/' ? <Outlet /> : <RouteTransition />}
          </Suspense>
        </Box>
      </Themed>
      <Footer />
      <ThemeProvider theme={shopTheme}>
        <LazyCartDrawer />
        {/* Help chat: a small button; the panel loads on the first click. Store pages only (the admin shell is bare). */}
        <ChatLauncher />
        <Toasts />
      </ThemeProvider>
      <Announcer />
      {/* Keyed by history entry (the default), not by URL: only Back/Forward restores a position. Keyed by URL, a
          colour switch (?colour=) or a second visit to a shoe jumped to wherever that URL was last scrolled. */}
      <ScrollRestoration />
      <RouteScrollTop />
    </Box>
  );
}
