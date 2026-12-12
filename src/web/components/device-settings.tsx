import { useEffect, useRef, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { DeviceListResponse, PairingCodeResponse } from '../../shared/devices';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/date-format';
import {
  clientPlatform,
  desktopRemoteAccessAvailable,
  getDesktopRemoteAccess,
  saveDesktopRemoteAccess,
  type DesktopRemoteAccess,
} from '../lib/desktop';
import { unsubscribePushManager } from '../lib/pwa';
import { sessionStore } from '../lib/session';
import { usePageData } from '../hooks/use-page-data';
import { Check, Copy, QrCode, Smartphone, Trash2 } from './icons';
import { Button, Field, Input, Notice } from './ui';

function formatCountdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export function DeviceSettings() {
  const platform = clientPlatform();
  if (platform.kind === 'desktop-local') {
    if (desktopRemoteAccessAvailable()) return <DesktopDeviceSettings />;
    return (
      <section className="account-region">
        <p className="field-hint">
          Pair phones and browsers when remote access is enabled in the desktop app or on a
          self-hosted server.
        </p>
      </section>
    );
  }
  return <RemoteDeviceSettings allowBrowserSignOut={platform.kind === 'browser'} />;
}

function DesktopDeviceSettings() {
  const [status, setStatus] = useState<DesktopRemoteAccess | null>(null);
  const [url, setUrl] = useState('');
  const [portText, setPortText] = useState('4310');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setLoading(true);
    void getDesktopRemoteAccess()
      .then((value) => {
        if (!active) return;
        setStatus(value);
        setUrl(value.url);
        setPortText(String(value.port));
        setError('');
      })
      .catch((cause) => {
        if (!active) return;
        setError(errorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const parsedPort = /^\d+$/.test(portText.trim()) ? Number(portText.trim()) : NaN;
  const examplePort =
    Number.isInteger(parsedPort) && parsedPort >= 1024 && parsedPort <= 65535
      ? parsedPort
      : (status?.port ?? 4310);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const trimmedUrl = url.trim();
    if (!trimmedUrl) {
      setError('Enter the HTTPS address your phone will open.');
      return;
    }
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535) {
      setError('Choose a local port between 1024 and 65535.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const result = await saveDesktopRemoteAccess({ url: trimmedUrl, port: parsedPort });
      if (!result.restarted) {
        setStatus(result);
        setUrl(result.url);
        setPortText(String(result.port));
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  async function turnOff() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const result = await saveDesktopRemoteAccess(null);
      if (!result.restarted) {
        setStatus(result);
        setUrl(result.url);
        setPortText(String(result.port));
      }
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <section className="account-region" aria-label="Remote phone access">
        <div className="account-preference-row">
          <span className="device-remote-title">
            <Smartphone size={16} aria-hidden="true" />
            Remote phone access
            {status?.active && <span className="device-badge">Active</span>}
          </span>
        </div>
        <p className="field-hint">
          Let your phone open this desktop Nod over a private HTTPS tunnel such as Tailscale Serve
          and receive push notifications. Nod keeps listening only on{' '}
          <code>127.0.0.1:{examplePort}</code>, and remote connections require one-time device
          pairing.
        </p>
        {loading ? (
          <p className="field-hint">Loading remote access settings…</p>
        ) : (
          <form className="device-remote-form" onSubmit={(event) => void save(event)}>
            <div className="device-remote-fields">
              <Field
                label="HTTPS address"
                hint={`Point your tunnel at http://127.0.0.1:${examplePort} (for example: tailscale serve --https=${examplePort} http://127.0.0.1:${examplePort}).`}
              >
                <Input
                  type="url"
                  name="remoteAccessUrl"
                  placeholder={`https://mac.tailnet.ts.net:${examplePort}`}
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  disabled={saving}
                  required
                />
              </Field>
              <Field label="Local port" hint="Fixed loopback port on 127.0.0.1.">
                <Input
                  type="text"
                  inputMode="numeric"
                  className="device-remote-port"
                  name="remoteAccessPort"
                  value={portText}
                  onChange={(event) => setPortText(event.target.value)}
                  disabled={saving}
                  required
                />
              </Field>
            </div>
            {status?.error && <Notice>{status.error}</Notice>}
            {error && <Notice onDismiss={() => setError('')}>{error}</Notice>}
            <div className="account-settings-actions">
              <Button type="submit" size="sm" disabled={saving || !url.trim()}>
                {saving
                  ? 'Restarting…'
                  : status?.configured
                    ? 'Save and restart'
                    : 'Enable and restart'}
              </Button>
              {status?.configured && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  onClick={() => void turnOff()}
                >
                  Turn off and restart
                </Button>
              )}
            </div>
          </form>
        )}
      </section>
      {status?.active && <RemoteDeviceSettings allowBrowserSignOut={false} />}
    </>
  );
}

function RemoteDeviceSettings({ allowBrowserSignOut = true }: { allowBrowserSignOut?: boolean }) {
  const { data, error: loadError, refresh } = usePageData<DeviceListResponse>('/api/devices');
  const [pairing, setPairing] = useState<PairingCodeResponse | null>(null);
  const [remainingMs, setRemainingMs] = useState(0);
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const knownIds = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!pairing) return;
    const expiresAt = Date.parse(pairing.expiresAt);
    const update = () => {
      const left = expiresAt - Date.now();
      setRemainingMs(Math.max(0, left));
      if (left <= 0) setPairing(null);
    };
    update();
    const tick = window.setInterval(update, 1000);
    const poll = window.setInterval(() => {
      void refresh();
    }, 3000);
    return () => {
      window.clearInterval(tick);
      window.clearInterval(poll);
    };
  }, [pairing, refresh]);

  useEffect(() => {
    if (!data) return;
    const currentIds = new Set(data.devices.map((device) => device.id));
    if (pairing && data.devices.some((device) => !knownIds.current.has(device.id))) {
      setPairing(null);
      setNotice('Device paired.');
    }
    knownIds.current = currentIds;
  }, [data, pairing]);

  async function startPairing() {
    if (creating) return;
    setCreating(true);
    setError('');
    setNotice('');
    setCopied(false);
    try {
      knownIds.current = new Set((data?.devices ?? []).map((device) => device.id));
      const response = await api<PairingCodeResponse>('/api/devices/pairing', { method: 'POST' });
      setPairing(response);
      setRemainingMs(Math.max(0, Date.parse(response.expiresAt) - Date.now()));
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setCreating(false);
    }
  }

  async function copyCode() {
    if (!pairing) return;
    try {
      await navigator.clipboard.writeText(pairing.shortCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy the pairing code.');
    }
  }

  async function revokeDevice(id: string) {
    if (revokingId) return;
    setRevokingId(id);
    setError('');
    setNotice('');
    try {
      const current = data?.currentDeviceId === id;
      if (current) await unsubscribePushManager().catch(() => {});
      await api(`/api/devices/${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (current) {
        await sessionStore.refresh({ conceal: true });
        return;
      }
      await refresh();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRevokingId(null);
    }
  }

  async function signOutBrowser() {
    if (revokingId) return;
    setRevokingId('current');
    setError('');
    setNotice('');
    try {
      await unsubscribePushManager().catch(() => {});
      await api('/api/devices/sign-out', { method: 'POST' });
      await sessionStore.refresh({ conceal: true });
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <>
      <section className="account-region" aria-label="Pair a device">
        <div className="account-preference-row">
          <span>
            <QrCode size={16} aria-hidden="true" />
            Pair a phone or browser
          </span>
          <Button
            variant="secondary"
            size="sm"
            disabled={creating}
            onClick={() => void startPairing()}
          >
            {creating ? 'Generating…' : pairing ? 'New code' : 'Pair a device'}
          </Button>
        </div>
        <p className="field-hint">
          Scan a one-time QR code or enter an 8-character code on another browser or phone. Codes
          expire in 2 minutes.
        </p>
        {pairing && (
          <div className="device-pairing-card" data-analytics-private>
            <div className="device-pairing-qr">
              <QRCodeSVG
                value={pairing.url}
                size={168}
                marginSize={4}
                level="M"
                title="Pair device QR code"
              />
            </div>
            <div className="device-pairing-details">
              <p className="device-pairing-hint">
                Scan with your phone camera, or choose <strong>Pair with a code</strong> on the
                sign-in screen and enter:
              </p>
              <div className="device-pairing-code-row">
                <code className="device-pairing-code">{pairing.shortCode}</code>
                <Button variant="outline" size="sm" onClick={() => void copyCode()}>
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
              <p className="field-hint">Expires in {formatCountdown(remainingMs)}</p>
            </div>
          </div>
        )}
        {notice && <Notice kind="info">{notice}</Notice>}
        {error && <Notice>{error}</Notice>}
      </section>
      <section className="account-region" aria-label="Connected devices">
        <h3>Connected devices</h3>
        {loadError ? (
          <>
            <Notice>{loadError}</Notice>
            <div className="account-settings-actions">
              <Button variant="secondary" size="sm" onClick={() => void refresh()}>
                Try again
              </Button>
            </div>
          </>
        ) : !data ? (
          <p className="field-hint">Loading devices…</p>
        ) : data.devices.length === 0 ? (
          <p className="field-hint">No paired devices yet.</p>
        ) : (
          <ul className="device-list">
            {data.devices.map((device) => {
              const current = device.id === data.currentDeviceId;
              return (
                <li key={device.id} className="device-list-item">
                  <div className="device-list-info">
                    <span className="device-list-label">
                      <Smartphone size={15} aria-hidden="true" />
                      <strong>{device.label}</strong>
                      {current && <span className="device-badge">This device</span>}
                    </span>
                    <span className="field-hint">
                      Last active {formatDateTime(device.lastSeenAt)}
                      {device.pushEnabled ? ' · Push enabled' : ''}
                    </span>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={revokingId !== null}
                    onClick={() => void revokeDevice(device.id)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    {revokingId === device.id
                      ? current
                        ? 'Signing out…'
                        : 'Revoking…'
                      : current
                        ? 'Sign out'
                        : 'Revoke'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {allowBrowserSignOut && data && !data.currentDeviceId && !data.desktopRemote && (
          <div className="account-settings-actions">
            <Button
              variant="outline"
              size="sm"
              disabled={revokingId !== null}
              onClick={() => void signOutBrowser()}
            >
              {revokingId === 'current' ? 'Signing out…' : 'Sign out this browser'}
            </Button>
          </div>
        )}
        <p className="field-hint">
          {data?.desktopRemote
            ? 'Revoking a device signs it out immediately. Turning off remote access stops remote connections after Nod restarts.'
            : 'Rotating NOD_AUTH_TOKEN on the server revokes all paired devices immediately.'}
        </p>
      </section>
    </>
  );
}
