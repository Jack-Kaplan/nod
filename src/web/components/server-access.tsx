import { useState, type FormEvent } from 'react';
import { apiResponse, responseError } from '../lib/api';
import { isStandaloneDisplay } from '../lib/pwa';
import { shorten } from '../../shared/text.ts';
import { NodGlyph } from './motion';
import { Button, Field, Input, Notice } from './ui';

export function ServerAccess({
  onConnected,
  initialMode = 'token',
  initialError = '',
}: {
  onConnected(): Promise<boolean>;
  initialMode?: 'token' | 'code';
  initialError?: string;
}) {
  const [mode, setMode] = useState<'token' | 'code'>(initialMode);
  const [key, setKey] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);
  const value = mode === 'token' ? key : code;

  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !value.trim()) return;
    setBusy(true);
    setError('');
    try {
      const response =
        mode === 'token'
          ? await apiResponse('/api/access', {
              method: 'POST',
              redirect: 'error',
              body: JSON.stringify({ key: key.trim(), standalone: isStandaloneDisplay() }),
            })
          : await apiResponse('/api/access/pair', {
              method: 'POST',
              redirect: 'error',
              body: JSON.stringify({ shortCode: code.trim(), standalone: isStandaloneDisplay() }),
            });
      if (!response.ok) {
        const { message } = await responseError(response);
        setError(
          mode === 'token'
            ? response.status === 401
              ? 'Check your token and try again.'
              : `Could not connect (HTTP ${response.status}): ${shorten(message, 200)}`
            : response.status === 401
              ? 'This pairing code is invalid or has expired.'
              : response.status === 429
                ? 'Too many pairing attempts. Wait a minute and try again.'
                : `Could not pair device (HTTP ${response.status}): ${shorten(message, 200)}`,
        );
        return;
      }
      if (!(await onConnected())) throw new Error('The server session could not be opened.');
      setKey('');
      setCode('');
    } catch {
      setError('Could not connect. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="server-access-page">
      <form
        className="server-access"
        aria-labelledby="server-access-title"
        onSubmit={(event) => void connect(event)}
      >
        <header className="server-access-header">
          <NodGlyph size={72} mode="still" />
          <h1 id="server-access-title">Connect to Nod</h1>
          <p>
            This server runs your assistant. Every browser and app you connect to it shares the same
            chats, files and connected apps.
          </p>
        </header>
        {mode === 'token' ? (
          <Field
            label="Authentication token"
            hint="On a self-hosted server, find NOD_AUTH_TOKEN in its .env file. For a local source install, use the access link printed when Nod starts."
          >
            <Input
              type="password"
              autoComplete="current-password"
              name="token"
              value={key}
              onChange={(event) => setKey(event.target.value)}
              required
              disabled={busy}
            />
          </Field>
        ) : (
          <Field
            label="Pairing code"
            hint="In Nod on another device, open Settings → Devices and choose Pair a device to get an 8-character code."
          >
            <Input
              type="text"
              className="server-access-code"
              autoComplete="one-time-code"
              autoCapitalize="characters"
              spellCheck={false}
              name="pairingCode"
              placeholder="ABCD-2345"
              maxLength={12}
              value={code}
              onChange={(event) => setCode(event.target.value)}
              required
              disabled={busy}
            />
          </Field>
        )}
        {error && <Notice>{error}</Notice>}
        <Button type="submit" disabled={busy || !value.trim()}>
          {busy
            ? mode === 'code'
              ? 'Pairing…'
              : 'Connecting…'
            : mode === 'code'
              ? 'Pair device'
              : 'Connect'}
        </Button>
        <div className="server-access-switch">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setMode((current) => (current === 'token' ? 'code' : 'token'));
              setError('');
            }}
          >
            {mode === 'token' ? 'Pair with a code' : 'Use authentication token'}
          </Button>
        </div>
        <p className="server-access-note">
          {mode === 'token'
            ? 'Keep this token private. It gives full access to your assistant.'
            : 'Pairing creates a device session you can revoke at any time in Settings → Devices.'}{' '}
          <a
            className="ob-link"
            href="https://nod.n8n.io/docs/deploy/self-host/"
            target="_blank"
            rel="noreferrer"
          >
            Read the self-host guide
          </a>
        </p>
      </form>
    </main>
  );
}
