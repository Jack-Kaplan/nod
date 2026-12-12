import { useEffect } from 'react';

const MOBILE_VIEWPORT_QUERY = '(pointer: coarse), (max-width: 760px)';
const KEYBOARD_THRESHOLD_PX = 120;

export function useVisualViewport() {
  useEffect(() => {
    if (typeof window === 'undefined' || !window.visualViewport) return;
    const vv = window.visualViewport;
    const media = window.matchMedia(MOBILE_VIEWPORT_QUERY);
    let listening = false;

    const clear = () => {
      document.documentElement.style.removeProperty('--app-viewport-height');
      delete document.documentElement.dataset.keyboardOpen;
    };

    const update = () => {
      if (!media.matches) {
        clear();
        return;
      }
      document.documentElement.style.setProperty(
        '--app-viewport-height',
        `${Math.round(vv.height)}px`,
      );
      document.documentElement.dataset.keyboardOpen =
        window.innerHeight - vv.height > KEYBOARD_THRESHOLD_PX ? 'true' : 'false';
    };

    const sync = () => {
      if (media.matches) {
        if (!listening) {
          vv.addEventListener('resize', update);
          vv.addEventListener('scroll', update);
          listening = true;
        }
        update();
      } else {
        if (listening) {
          vv.removeEventListener('resize', update);
          vv.removeEventListener('scroll', update);
          listening = false;
        }
        clear();
      }
    };

    sync();
    media.addEventListener('change', sync);
    return () => {
      media.removeEventListener('change', sync);
      if (listening) {
        vv.removeEventListener('resize', update);
        vv.removeEventListener('scroll', update);
      }
      clear();
    };
  }, []);
}
