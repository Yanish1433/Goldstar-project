import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import Box from '@mui/material/Box';
import { brand } from '../../theme/tokens.js';
import { useUi } from '../../store/ui.js';
import { chatLauncherHidden } from '../../lib/paths.js';
import { useStepAside, WA_AVOID_QUERY } from '../Footer.jsx';

// The chat panel (MUI modal, message list, API calls) is its own chunk: it loads on the first click, so the
// always-mounted part is this button and an inline icon.
const ChatPanel = lazy(() => import('./ChatPanel.jsx'));

const EASE = 'cubic-bezier(0.22,1,0.36,1)';

function ChatIcon() {
  return (
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M21 11.5a8.4 8.4 0 0 1-9 8.4 9 9 0 0 1-3.9-.9L3 20.5l1.6-4.6A8.2 8.2 0 0 1 3 11.5 8.6 8.6 0 0 1 12 3a8.6 8.6 0 0 1 9 8.5Z" />
      <path d="M8.5 11.5h.01M12 11.5h.01M15.5 11.5h.01" strokeWidth="2.6" />
    </svg>
  );
}

// Bottom-right, stacked above the floating WhatsApp button (56px at 16px / 24px from the edge, 48px in landscape).
export default function ChatLauncher() {
  const loc = useLocation();
  const cartOpen = useUi((s) => s.cartOpen);
  const menuOpen = useUi((s) => s.menuOpen);
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const ref = useRef(null);
  useStepAside(ref);
  const hidden = chatLauncherHidden({ pathname: loc.pathname, cartOpen, menuOpen });

  // The cart, the phone menu or checkout take over: close the panel too.
  useEffect(() => {
    if (hidden) setOpen(false);
  }, [hidden]);

  // Focus goes back to the button (after the modal has let go of it).
  const close = useCallback(() => {
    setOpen(false);
    requestAnimationFrame(() => ref.current?.focus({ preventScroll: true }));
  }, []);
  const onClick = () => {
    setLoaded(true);
    setOpen((o) => !o);
  };

  return (
    <>
      <Box
        ref={ref}
        component="button"
        type="button"
        onClick={onClick}
        onPointerEnter={() => import('./ChatPanel.jsx')}
        aria-label={open ? 'Close Goldstar Help chat' : 'Open Goldstar Help chat'}
        aria-haspopup="dialog"
        aria-expanded={open}
        hidden={hidden}
        data-chat-launcher=""
        sx={{
          position: 'fixed', zIndex: 1150, right: { xs: 16, md: 24 },
          bottom: { xs: 'calc(84px + env(safe-area-inset-bottom) + var(--gs-bottom-ui, 0px))', md: 92 },
          width: 56, height: 56, p: 0, m: 0, border: 0, borderRadius: '50%', cursor: 'pointer',
          display: hidden ? 'none' : 'grid', placeItems: 'center',
          backgroundColor: brand.navy, color: '#FFFFFF',
          boxShadow: `0 10px 28px rgba(10,12,40,0.35), 0 2px 6px rgba(10,12,40,0.25), inset 0 0 0 2px ${brand.gold}`,
          transition: `transform 200ms ${EASE}, bottom 280ms ${EASE}, background-color 180ms ease`,
          '&:hover': { transform: 'translateY(-2px) scale(1.04)', backgroundColor: brand.indigo },
          '&:focus-visible': { outline: `3px solid ${brand.gold}`, outlineOffset: 3 },
          '@media print': { display: 'none' },
          '@media (max-height:500px) and (orientation:landscape)': {
            width: 48, height: 48, right: 'max(12px, env(safe-area-inset-right))',
            bottom: 'calc(70px + env(safe-area-inset-bottom) + var(--gs-bottom-ui, 0px))',
            '& svg': { width: 22, height: 22 },
          },
          [`@media ${WA_AVOID_QUERY}`]: {
            transition: `transform 200ms ${EASE}, opacity 180ms ease, visibility 0s linear 0s, bottom 280ms ${EASE}`,
            '&:hover': { transform: 'none' },
            '&[data-aside]': { opacity: 0, visibility: 'hidden', pointerEvents: 'none', transition: 'opacity 180ms ease, visibility 0s linear 180ms' },
          },
          '@media (prefers-reduced-motion: reduce)': { transition: 'none', '&:hover': { transform: 'none' } },
        }}
      >
        <ChatIcon />
      </Box>
      {loaded ? (
        <Suspense fallback={null}>
          <ChatPanel open={open && !hidden} onClose={close} />
        </Suspense>
      ) : null}
    </>
  );
}
