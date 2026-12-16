import { useEffect } from 'react';

const MOBILE_VIEWPORT_QUERY = '(pointer: coarse), (max-width: 760px)';
const KEYBOARD_THRESHOLD_PX = 120;
const KEYBOARD_SETTLE_MS = 400;

export function isMobileViewport() {
  return window.matchMedia(MOBILE_VIEWPORT_QUERY).matches;
}

export function useVisualViewport() {
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const root = document.documentElement;
    const media = window.matchMedia(MOBILE_VIEWPORT_QUERY);
    let settleTimer: number | undefined;

    const update = () => {
      const { height, offsetTop, pageTop } = vv;
      const layoutHeight = Math.max(root.clientHeight, window.innerHeight);
      const keyboardOpen = layoutHeight - height > KEYBOARD_THRESHOLD_PX;
      root.style.setProperty('--app-viewport-height', `${Math.round(height)}px`);
      root.style.setProperty('--app-viewport-top', `${Math.round(offsetTop)}px`);
      root.style.setProperty(
        '--app-viewport-page-top',
        `${keyboardOpen ? Math.round(pageTop) : 0}px`,
      );
      root.dataset.keyboardOpen = String(keyboardOpen);
    };

    const resize = () => {
      update();
      window.clearTimeout(settleTimer);
      if (root.dataset.keyboardOpen === 'true')
        settleTimer = window.setTimeout(update, KEYBOARD_SETTLE_MS);
    };

    const clear = () => {
      window.clearTimeout(settleTimer);
      vv.removeEventListener('resize', resize);
      vv.removeEventListener('scroll', update);
      window.removeEventListener('scroll', update);
      root.style.removeProperty('--app-viewport-height');
      root.style.removeProperty('--app-viewport-top');
      root.style.removeProperty('--app-viewport-page-top');
      delete root.dataset.keyboardOpen;
    };

    const sync = () => {
      if (!media.matches) return clear();
      vv.addEventListener('resize', resize);
      vv.addEventListener('scroll', update);
      window.addEventListener('scroll', update);
      resize();
    };

    sync();
    media.addEventListener('change', sync);
    return () => {
      media.removeEventListener('change', sync);
      clear();
    };
  }, []);
}
