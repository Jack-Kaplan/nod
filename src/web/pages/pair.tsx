import { useEffect, useState } from 'react';
import { apiResponse, responseError } from '../lib/api';
import { replaceNavigation } from '../lib/navigation';
import { isStandaloneDisplay } from '../lib/pwa';
import { sessionStore } from '../lib/session';
import { shorten } from '../../shared/text.ts';
import { ServerAccess } from '../components/server-access';
import { SetupProgress } from '../components/setup-progress';

let pendingQrToken: string | null = null;
const redemptions = new Map<string, Promise<{ ok: boolean; error?: string }>>();

function takeQrToken(): string {
  const hash = window.location.hash.slice(1).trim();
  if (hash) {
    pendingQrToken = hash;
    window.history.replaceState(null, '', '/pair');
  }
  return pendingQrToken ?? '';
}

function redeemQrToken(qrToken: string) {
  let pending = redemptions.get(qrToken);
  if (!pending) {
    pending = (async () => {
      try {
        const response = await apiResponse('/api/access/pair', {
          method: 'POST',
          redirect: 'error',
          body: JSON.stringify({ qrToken, standalone: isStandaloneDisplay() }),
        });
        if (!response.ok) {
          const { message } = await responseError(response);
          return {
            ok: false,
            error:
              response.status === 401
                ? 'This QR link has expired or was already used. Generate a new code in Settings → Devices.'
                : response.status === 429
                  ? 'Too many pairing attempts. Wait a minute and try again.'
                  : `Could not pair device (HTTP ${response.status}): ${shorten(message, 200)}`,
          };
        }
        const connected = await sessionStore.refresh();
        if (!connected) {
          return {
            ok: false,
            error: 'This device paired, but the session could not be opened. Try again.',
          };
        }
        if (pendingQrToken === qrToken) pendingQrToken = null;
        replaceNavigation('/');
        return { ok: true };
      } catch {
        return { ok: false, error: 'Could not reach the server. Try again.' };
      }
    })();
    redemptions.set(qrToken, pending);
  }
  return pending;
}

export function Pair({
  onPaired,
  pairingOnly = false,
}: {
  onPaired(): Promise<boolean>;
  pairingOnly?: boolean;
}) {
  const [qrToken] = useState(() => takeQrToken());
  const [status, setStatus] = useState<'pairing' | 'manual'>(qrToken ? 'pairing' : 'manual');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!qrToken) return;
    let active = true;
    void redeemQrToken(qrToken).then((result) => {
      if (!active) return;
      if (!result.ok) {
        if (pendingQrToken === qrToken) pendingQrToken = null;
        setError(result.error || 'This QR link is invalid or has expired.');
        setStatus('manual');
      }
    });
    return () => {
      active = false;
    };
  }, [qrToken]);

  if (status === 'pairing') {
    return (
      <SetupProgress
        title="Connecting this device…"
        description="Completing one-time device pairing."
      />
    );
  }

  return (
    <ServerAccess
      initialMode="code"
      pairingOnly={pairingOnly}
      initialError={error}
      onConnected={onPaired}
    />
  );
}
