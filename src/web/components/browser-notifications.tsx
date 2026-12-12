import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PushConfigResponse } from '../../shared/devices';
import {
  browserNotificationStatus,
  disableWebPush,
  dismissBrowserNotifications,
  enableWebPush,
  sendTestWebPush,
  setBrowserNotifications,
  subscribeBrowserNotifications,
  syncWebPushActive,
  updateWebPushPreview,
} from '../lib/browser-notifications';
import { errorMessage } from '../lib/api';
import { desktopSettingsAvailable } from '../lib/desktop';
import {
  canPromptInstall,
  getExistingPushSubscription,
  isIosDevice,
  isPushSupported,
  isStandaloneDisplay,
  promptInstall,
  subscribeInstallPrompt,
} from '../lib/pwa';
import { sessionStore } from '../lib/session';
import { Button, Notice, Switch } from './ui';
import { analyticsForCurrentSession } from '../lib/analytics';

export function useNotificationChoice(ownerId: string) {
  const [, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scope = useMemo(
    () => ({
      active: true,
      pending: false,
      epoch: sessionStore.getSnapshot().epoch,
      consent: browserNotificationStatus(ownerId),
      consentGeneration: 0,
      confirmations: new Set<Notification>(),
    }),
    [ownerId],
  );
  const current = useRef(scope);
  current.current = scope;
  const isCurrent = () =>
    scope.active &&
    current.current === scope &&
    sessionStore.getSnapshot().epoch === scope.epoch &&
    sessionStore.getSnapshot().session?.user?.id === ownerId;
  useEffect(() => {
    scope.active = true;
    setBusy(false);
    setError('');
    const unsubscribe = subscribeBrowserNotifications(ownerId, (revoked) => {
      const consent = browserNotificationStatus(ownerId);
      if (revoked || !consent.enabled) {
        if (revoked || scope.consent.enabled || scope.consent.choice !== consent.choice)
          scope.consentGeneration++;
        for (const notification of scope.confirmations) notification.close();
        scope.confirmations.clear();
      }
      scope.consent = consent;
      refresh((value) => value + 1);
    });
    return () => {
      scope.active = false;
      for (const notification of scope.confirmations) notification.close();
      unsubscribe();
    };
  }, [scope]);
  async function change(enabled: boolean) {
    if (scope.pending || !isCurrent()) return;
    const previous = browserNotificationStatus(ownerId).choice;
    const capture = analyticsForCurrentSession();
    scope.pending = true;
    setBusy(true);
    setError('');
    const consentGeneration = scope.consentGeneration;
    const isAllowed = () => isCurrent() && scope.consentGeneration === consentGeneration;
    try {
      if (enabled && isPushSupported()) {
        const pushConfig = await syncWebPushActive(ownerId);
        if (pushConfig?.supported && pushConfig.publicKey && pushConfig.deviceId) {
          await enableWebPush(ownerId, pushConfig.publicKey, pushConfig.showPreview);
          if (isCurrent() && previous !== 'enabled')
            capture('local_setting_changed', {
              setting: 'browser_notifications',
              value: 'enabled',
            });
          return;
        }
      }
      const notification = await setBrowserNotifications(ownerId, enabled, isAllowed);
      const saved = browserNotificationStatus(ownerId).choice;
      if (isCurrent() && saved !== previous && saved === (enabled ? 'enabled' : 'disabled'))
        capture('local_setting_changed', { setting: 'browser_notifications', value: saved });
      if (notification) {
        if (!isAllowed()) notification.close();
        else {
          scope.confirmations.add(notification);
          notification.onclose = () => scope.confirmations.delete(notification);
        }
      }
      if (!enabled) {
        for (const notification of scope.confirmations) notification.close();
        scope.confirmations.clear();
      }
    } catch (cause) {
      if (isCurrent()) setError(errorMessage(cause));
    } finally {
      scope.pending = false;
      if (isCurrent()) setBusy(false);
    }
  }
  function dismiss() {
    if (!isCurrent()) return;
    const previous = browserNotificationStatus(ownerId).choice;
    const capture = analyticsForCurrentSession();
    try {
      dismissBrowserNotifications(ownerId);
      if (previous !== 'dismissed' && browserNotificationStatus(ownerId).choice === 'dismissed')
        capture('local_setting_changed', {
          setting: 'browser_notifications',
          value: 'dismissed',
        });
      setError('');
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }
  return { ...browserNotificationStatus(ownerId), busy, error, change, dismiss };
}

export function BrowserNotificationSettings({ ownerId }: { ownerId: string }) {
  const desktop = desktopSettingsAvailable();
  const choice = useNotificationChoice(ownerId);
  const [pushConfig, setPushConfig] = useState<PushConfigResponse | null>(null);
  const [localSubscribed, setLocalSubscribed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [testBusy, setTestBusy] = useState(false);
  const [pushNotice, setPushNotice] = useState('');
  const [pushError, setPushError] = useState('');
  const [installable, setInstallable] = useState(() => canPromptInstall());
  const [installing, setInstalling] = useState(false);

  const iosBrowser = isIosDevice() && !isStandaloneDisplay();
  const pushCapable = isPushSupported();

  const reloadPush = useCallback(async () => {
    if (desktop) return;
    const config = await syncWebPushActive(ownerId);
    setPushConfig(config);
    if (config?.supported && config.subscribed && isPushSupported()) {
      const existing = await getExistingPushSubscription();
      setLocalSubscribed(Boolean(existing) && window.Notification.permission === 'granted');
    } else {
      setLocalSubscribed(false);
    }
  }, [desktop, ownerId]);

  useEffect(() => {
    if (desktop) return;
    void reloadPush();
  }, [desktop, reloadPush]);

  useEffect(() => {
    if (desktop) return;
    setInstallable(canPromptInstall());
    return subscribeInstallPrompt(() => setInstallable(canPromptInstall()));
  }, [desktop]);

  if (desktop) return null;

  const canUseWebPush = Boolean(
    pushCapable && pushConfig?.supported && pushConfig.publicKey && pushConfig.deviceId,
  );
  const pushSubscribed = Boolean(canUseWebPush && pushConfig?.subscribed && localSubscribed);
  const permission = pushCapable ? window.Notification.permission : choice.permission;

  async function togglePush(enabled: boolean) {
    if (pushBusy || !pushConfig?.publicKey) return;
    setPushBusy(true);
    setPushError('');
    setPushNotice('');
    try {
      if (enabled) {
        const saved = await enableWebPush(ownerId, pushConfig.publicKey, pushConfig.showPreview);
        setPushConfig((current) =>
          current ? { ...current, subscribed: true, showPreview: saved.showPreview } : current,
        );
        setLocalSubscribed(true);
        setPushNotice('Push notifications are on for this device.');
      } else {
        await disableWebPush(ownerId);
        setPushConfig((current) => (current ? { ...current, subscribed: false } : current));
        setLocalSubscribed(false);
      }
    } catch (cause) {
      setPushError(errorMessage(cause));
      await reloadPush();
    } finally {
      setPushBusy(false);
    }
  }

  async function togglePreview(showPreview: boolean) {
    if (previewBusy || !pushSubscribed) return;
    setPreviewBusy(true);
    setPushError('');
    setPushNotice('');
    try {
      await updateWebPushPreview(showPreview);
      setPushConfig((current) => (current ? { ...current, showPreview } : current));
    } catch (cause) {
      setPushError(errorMessage(cause));
    } finally {
      setPreviewBusy(false);
    }
  }

  async function sendTest() {
    if (testBusy || !pushSubscribed) return;
    setTestBusy(true);
    setPushError('');
    setPushNotice('');
    try {
      await sendTestWebPush();
      setPushNotice('Test notification sent.');
    } catch (cause) {
      setPushError(errorMessage(cause));
      await reloadPush();
    } finally {
      setTestBusy(false);
    }
  }

  async function installApp() {
    if (installing) return;
    setInstalling(true);
    try {
      await promptInstall();
      setInstallable(canPromptInstall());
    } finally {
      setInstalling(false);
    }
  }

  const installCard = iosBrowser ? (
    <div className="pwa-install-card">
      <p>
        <strong>Install Nod on iPhone or iPad for push notifications</strong>
      </p>
      <ol>
        <li>Tap the Share button in Safari.</li>
        <li>Choose Add to Home Screen.</li>
        <li>Open Nod from your Home Screen, then come back here to turn on notifications.</li>
      </ol>
    </div>
  ) : !isStandaloneDisplay() && installable ? (
    <div className="pwa-install-card">
      <p>
        <strong>Install Nod as an app</strong> for full-screen mobile chat, quick switching and
        reliable notifications.
      </p>
      <div className="account-settings-actions">
        <Button
          size="sm"
          variant="secondary"
          disabled={installing}
          onClick={() => void installApp()}
        >
          {installing ? 'Opening prompt…' : 'Install Nod app'}
        </Button>
      </div>
    </div>
  ) : null;

  if (canUseWebPush) {
    return (
      <section className="account-region" aria-label="Notifications">
        <div className="account-preference-row">
          <span>Push notifications</span>
          <Switch
            checked={pushSubscribed}
            disabled={pushBusy || permission === 'denied'}
            aria-label="Push notifications"
            onCheckedChange={(enabled) => void togglePush(enabled)}
          />
        </div>
        <p className="field-hint">
          {permission === 'denied'
            ? 'Blocked by your browser. Allow notifications for this site in your browser settings.'
            : pushSubscribed
              ? 'Replies, approvals and task updates arrive on this device even when Nod is closed.'
              : 'Get notified about replies, approvals and task updates even when Nod is closed.'}
        </p>
        {pushSubscribed && (
          <>
            <div className="account-preference-row">
              <span>Show message preview on lock screen</span>
              <Switch
                checked={pushConfig?.showPreview ?? true}
                disabled={previewBusy}
                aria-label="Show message preview on lock screen"
                onCheckedChange={(value) => void togglePreview(value)}
              />
            </div>
            <p className="field-hint">
              When off, notifications only show the sender and type, such as Needs your approval.
            </p>
            <div className="account-settings-actions">
              <Button
                size="sm"
                variant="outline"
                disabled={testBusy || pushBusy}
                onClick={() => void sendTest()}
              >
                {testBusy ? 'Sending…' : 'Send test notification'}
              </Button>
            </div>
          </>
        )}
        {installCard}
        {pushNotice && <Notice kind="info">{pushNotice}</Notice>}
        {pushError && <Notice>{pushError}</Notice>}
      </section>
    );
  }

  return (
    <section className="account-region" aria-label="Notifications">
      <div className="account-preference-row">
        <span>Notifications</span>
        <Switch
          checked={choice.enabled}
          disabled={choice.busy || !choice.available || choice.permission === 'denied'}
          aria-label="Notifications"
          onCheckedChange={(enabled) => void choice.change(enabled)}
        />
      </div>
      <p className="field-hint">
        {iosBrowser
          ? 'Add Nod to your Home Screen to enable push notifications on iOS.'
          : !choice.available
            ? 'Notifications need a supported browser and a secure connection.'
            : choice.permission === 'denied'
              ? 'Blocked by your browser. Allow notifications for this site in your browser settings.'
              : choice.permission === 'default'
                ? 'Allow notifications for new replies.'
                : choice.enabled
                  ? 'New replies appear while you’re away. Keep this tab open.'
                  : 'Get notified about new replies. Keep this tab open.'}
      </p>
      {pushConfig && !pushConfig.supported && pushConfig.reason && !iosBrowser && (
        <p className="field-hint">{pushConfig.reason}</p>
      )}
      {pushConfig?.supported && !pushConfig.deviceId && !iosBrowser && (
        <p className="field-hint">
          Sign in again or pair this device in Settings → Devices to turn on background push
          notifications.
        </p>
      )}
      {choice.enabled && (
        <div className="account-settings-actions">
          <Button
            size="sm"
            variant="outline"
            disabled={choice.busy}
            onClick={() => void choice.change(true)}
          >
            Send test notification
          </Button>
        </div>
      )}
      {installCard}
      {choice.error && <Notice>{choice.error}</Notice>}
    </section>
  );
}
