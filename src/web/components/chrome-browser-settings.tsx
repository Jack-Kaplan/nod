import { useEffect, useState } from 'react';
import { KeepOutList } from './keep-out-list';
import { Button, Notice, Switch } from './ui';
import { api, errorMessage, post } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';

export type ChromeBrowserStatus = {
  available: boolean;
  enabled: boolean;
  allowAllSites: boolean;
  chromeInstalled: boolean;
  nativeHostRegistered: boolean;
  connected: boolean;
  extensionVersion: string | null;
  profileName: string | null;
  activeTab: { tabId: number; url: string; host: string; title: string } | null;
  installUrl: string | null;
  allowedHosts: string[];
  onceHosts: string[];
};

const path = '/api/chrome-browser';

export function ChromeBrowserSettings() {
  const { data, error: loadError, update, refresh } = usePageData<ChromeBrowserStatus>(path);
  const [busy, setBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [hostInput, setHostInput] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!connecting || data?.connected) {
      if (data?.connected && connecting) setConnecting(false);
      return;
    }
    const timer = window.setInterval(() => {
      void refresh();
    }, 2000);
    return () => window.clearInterval(timer);
  }, [connecting, data?.connected, refresh]);

  if (!data) {
    return loadError ? (
      <section className="account-region">
        <Notice>{loadError}</Notice>
        <Button variant="secondary" size="sm" onClick={() => void refresh()}>
          Try again
        </Button>
      </section>
    ) : null;
  }

  if (!data.available) {
    return (
      <section className="account-region">
        <p className="field-hint">Personal Chrome access works in the Nod desktop app.</p>
      </section>
    );
  }

  async function save(request: () => Promise<ChromeBrowserStatus>) {
    setBusy(true);
    setError('');
    try {
      const saved = await request();
      update(() => saved);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function addHost() {
    const trimmed = hostInput.trim();
    if (!trimmed) return;
    await save(() =>
      post<ChromeBrowserStatus>(`${path}/allow-host`, { host: trimmed, mode: 'always' }),
    );
    setHostInput('');
  }

  const connectionSummary = data.connected
    ? `Connected (${data.profileName || 'Chrome'}${data.extensionVersion ? `, v${data.extensionVersion}` : ''})`
    : connecting
      ? 'Waiting for the Chrome extension to connect...'
      : data.chromeInstalled
        ? 'Not connected'
        : 'Google Chrome not detected';

  return (
    <>
      <section className="account-region">
        <div className="account-preference-row">
          <span>Use your Chrome browser</span>
          <Switch
            checked={data.enabled}
            disabled={busy}
            aria-label="Use your Chrome browser"
            onCheckedChange={(enabled) =>
              void save(() =>
                api<ChromeBrowserStatus>(path, {
                  method: 'PATCH',
                  body: JSON.stringify({ enabled }),
                }),
              )
            }
          />
        </div>
        <p className="field-hint">
          Let Nod work on websites you are already signed into in Chrome. Nod opens tabs in its own
          tab group, never reads password fields, and asks before sending, submitting or changing
          anything.
        </p>
      </section>

      {data.enabled && (
        <section className="account-region">
          <div className="account-preference-row">
            <span>{connectionSummary}</span>
            {data.connected ? (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => void save(() => post<ChromeBrowserStatus>(`${path}/disconnect`, {}))}
              >
                Disconnect
              </Button>
            ) : (
              <Button
                variant="secondary"
                size="sm"
                disabled={busy || !data.chromeInstalled}
                onClick={() => {
                  setConnecting(true);
                  void save(() => post<ChromeBrowserStatus>(`${path}/connect`, {}));
                }}
              >
                {connecting ? 'Connecting...' : 'Connect Chrome'}
              </Button>
            )}
          </div>
          <p className="field-hint">
            {data.connected
              ? 'Nod Desktop pairs with the Chrome extension automatically.'
              : 'Install the Nod Chrome extension once. It connects to Nod Desktop automatically with no pairing code.'}
          </p>
        </section>
      )}

      {data.enabled && data.activeTab && (
        <section className="account-region">
          <div className="account-preference-row">
            <span>Active tab: {data.activeTab.host || data.activeTab.url}</span>
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void save(() => post<ChromeBrowserStatus>(`${path}/stop`, {}))}
            >
              Stop
            </Button>
          </div>
        </section>
      )}

      {data.enabled && (
        <section className="account-region">
          <div className="account-preference-row">
            <span>Allow all public websites</span>
            <Switch
              checked={data.allowAllSites}
              disabled={busy}
              aria-label="Allow all public websites"
              onCheckedChange={(allowAllSites) =>
                void save(() =>
                  api<ChromeBrowserStatus>(path, {
                    method: 'PATCH',
                    body: JSON.stringify({ allowAllSites }),
                  }),
                )
              }
            />
          </div>
          <p className="field-hint">
            {data.allowAllSites
              ? 'Nod can open and read any public website in Chrome while still asking before clicking, typing, or submitting. Turn off to limit Chrome access to specific domains. Local and private network addresses are always blocked.'
              : 'Only public websites on your allowlist below can be opened in Chrome. Local and private network addresses are always blocked.'}
          </p>
        </section>
      )}

      {data.enabled && !data.allowAllSites && (
        <section className="account-region">
          <div className="account-preference-row">
            <input
              type="text"
              value={hostInput}
              disabled={busy}
              placeholder="vercel.com"
              aria-label="Website domain to allow"
              onChange={(event) => setHostInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') void addHost();
              }}
              style={{
                flex: 1,
                minWidth: 0,
                marginRight: 8,
                padding: '6px 10px',
                borderRadius: 6,
                border: '1px solid var(--border-subtle, #e4e4e7)',
                background: 'var(--bg-surface, transparent)',
                color: 'inherit',
                fontSize: 13,
              }}
            />
            <Button
              variant="secondary"
              size="sm"
              disabled={busy || !hostInput.trim()}
              onClick={() => void addHost()}
            >
              Allow site
            </Button>
          </div>
          <p className="field-hint">
            Add domains Nod is allowed to open and read in your Chrome browser.
          </p>
        </section>
      )}

      {data.enabled && !data.allowAllSites && data.allowedHosts.length > 0 && (
        <section className="account-region">
          <KeepOutList
            title="Allowed websites in Chrome"
            hint="Nod can open and read these websites in your Chrome browser during requests you start."
            items={data.allowedHosts}
            removeLabel={(host) => `Remove Chrome access for ${host}`}
            disabled={busy}
            onRemove={(host) =>
              void save(() =>
                api<ChromeBrowserStatus>(`${path}/allow-host`, {
                  method: 'DELETE',
                  body: JSON.stringify({ host }),
                }),
              )
            }
          />
        </section>
      )}

      {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
    </>
  );
}
