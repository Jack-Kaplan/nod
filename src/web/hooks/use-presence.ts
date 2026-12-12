import { useEffect, useRef } from 'react';
import type { PresenceReport } from '../../shared/devices';
import { desktopRuntimeAvailable } from '../lib/desktop';

const HEARTBEAT_INTERVAL_MS = 20_000;

function createClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function postPresence(payload: PresenceReport, keepalive = false) {
  if (desktopRuntimeAvailable()) return;
  try {
    void fetch('/api/presence', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      keepalive,
    }).catch(() => {});
  } catch {}
}

export function usePresence(botId: string | null, active = true) {
  const clientIdRef = useRef<string | null>(null);
  if (clientIdRef.current === null) clientIdRef.current = createClientId();
  const stateRef = useRef({ botId, active });
  stateRef.current = { botId, active };

  useEffect(() => {
    if (
      typeof window === 'undefined' ||
      typeof document === 'undefined' ||
      desktopRuntimeAvailable()
    )
      return;
    const clientId = clientIdRef.current!;
    let intervalId: number | null = null;

    const send = (visible: boolean, focused: boolean, keepalive = false) => {
      const current = stateRef.current;
      postPresence(
        {
          clientId,
          visible: current.active && visible,
          focused: current.active && focused,
          botId: current.botId,
        },
        keepalive,
      );
    };

    const stopHeartbeat = () => {
      if (intervalId !== null) {
        window.clearInterval(intervalId);
        intervalId = null;
      }
    };

    const syncHeartbeat = (visible: boolean, focused: boolean) => {
      if (stateRef.current.active && visible && focused) {
        if (intervalId === null) {
          intervalId = window.setInterval(() => {
            const currentVisible = document.visibilityState === 'visible';
            const currentFocused = document.hasFocus();
            if (stateRef.current.active && currentVisible && currentFocused) {
              send(true, true);
            } else {
              stopHeartbeat();
            }
          }, HEARTBEAT_INTERVAL_MS);
        }
      } else {
        stopHeartbeat();
      }
    };

    const reportCurrent = () => {
      const visible = document.visibilityState === 'visible';
      const focused = visible && document.hasFocus();
      syncHeartbeat(visible, focused);
      send(visible, focused);
    };

    const handleFocus = () => {
      const visible = document.visibilityState === 'visible';
      syncHeartbeat(visible, true);
      send(visible, true);
    };

    const handleBlur = () => {
      const visible = document.visibilityState === 'visible';
      syncHeartbeat(visible, false);
      send(visible, false);
    };

    const handlePageHide = () => {
      stopHeartbeat();
      send(false, false, true);
    };

    syncHeartbeat(document.visibilityState === 'visible', document.hasFocus());
    window.addEventListener('focus', handleFocus);
    window.addEventListener('blur', handleBlur);
    document.addEventListener('visibilitychange', reportCurrent);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      stopHeartbeat();
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('blur', handleBlur);
      document.removeEventListener('visibilitychange', reportCurrent);
      window.removeEventListener('pagehide', handlePageHide);
      send(false, false, true);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined' || desktopRuntimeAvailable()) return;
    const visible = active && document.visibilityState === 'visible';
    const focused = visible && document.hasFocus();
    postPresence({
      clientId: clientIdRef.current!,
      visible,
      focused,
      botId,
    });
  }, [botId, active]);
}
