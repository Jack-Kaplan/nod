import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import type { DeviceListResponse, PairingCodeResponse } from '../../shared/devices';
import { api, errorMessage } from '../lib/api';
import { formatDateTime } from '../lib/date-format';
import { desktopSettingsAvailable } from '../lib/desktop';
import { unsubscribePushManager } from '../lib/pwa';
import { sessionStore } from '../lib/session';
import { usePageData } from '../hooks/use-page-data';
import { Check, Copy, QrCode, Smartphone, Trash2 } from './icons';
import { Button, Notice } from './ui';

function formatCountdown(ms: number) {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

export function DeviceSettings() {
  if (desktopSettingsAvailable())
    return (
      <section className="account-region">
        <p className="field-hint">
          Pair phones and browsers when you self-host Nod over the network.
        </p>
      </section>
    );
  return <RemoteDeviceSettings />;
}

function RemoteDeviceSettings() {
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
        {data && !data.currentDeviceId && (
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
          Rotating NOD_AUTH_TOKEN on the server revokes all paired devices immediately.
        </p>
      </section>
    </>
  );
}
