import { settingsText } from '../strings/settings';
import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import {
  browserNotificationStatus,
  dismissBrowserNotifications,
  setBrowserNotifications,
  subscribeBrowserNotifications,
} from '../lib/browser-notifications';
import { errorMessage } from '../lib/api';
import { desktopSettingsAvailable } from '../lib/desktop';
import { sessionStore } from '../lib/session';
import { Button, Notice, Switch } from '../design/ui';
import { analyticsForCurrentSession } from '../lib/analytics';
export function useNotificationChoice(source: () => string) {
  const ownerId = computed(source);
  const status = shallowRef(browserNotificationStatus(ownerId.value));
  const busy = shallowRef(false);

  const error = shallowRef('');

  const scope = computed(() => ({
    active: true,
    pending: false,
    epoch: sessionStore.getSnapshot().epoch,
    consent: browserNotificationStatus(ownerId.value),
    consentGeneration: 0,
    confirmations: new Set<Notification>(),
  }));

  const isCurrent = (active = scope.value) =>
    active.active &&
    active === scope.value &&
    sessionStore.getSnapshot().epoch === active.epoch &&
    sessionStore.getSnapshot().session?.user?.id === ownerId.value;
  onChanges(
    () => [scope.value],
    () => {
      const active = scope.value;
      status.value = active.consent;
      active.active = true;
      busy.value = false;
      error.value = '';
      const unsubscribe = subscribeBrowserNotifications(ownerId.value, (revoked) => {
        const consent = browserNotificationStatus(ownerId.value);
        if (revoked || !consent.enabled) {
          if (revoked || active.consent.enabled || active.consent.choice !== consent.choice)
            active.consentGeneration++;
          for (const notification of active.confirmations) notification.close();
          active.confirmations.clear();
        }
        active.consent = consent;
        status.value = consent;
      });
      return () => {
        active.active = false;
        for (const notification of active.confirmations) notification.close();
        unsubscribe();
      };
    },
  );
  async function change(enabled: boolean) {
    const active = scope.value;
    if (active.pending || !isCurrent(active)) return;
    const previous = browserNotificationStatus(ownerId.value).choice;
    const capture = analyticsForCurrentSession();
    active.pending = true;
    busy.value = true;
    error.value = '';
    const consentGeneration = active.consentGeneration;
    const isAllowed = () => isCurrent(active) && active.consentGeneration === consentGeneration;
    try {
      const notification = await setBrowserNotifications(ownerId.value, enabled, isAllowed);
      const saved = browserNotificationStatus(ownerId.value).choice;
      if (isCurrent(active) && saved !== previous && saved === (enabled ? 'enabled' : 'disabled'))
        capture('local_setting_changed', {
          setting: 'browser_notifications',
          value: saved,
        });
      if (notification) {
        if (!isAllowed()) notification.close();
        else {
          active.confirmations.add(notification);
          notification.onclose = () => active.confirmations.delete(notification);
        }
      }
      if (!enabled) {
        for (const notification of active.confirmations) notification.close();
        active.confirmations.clear();
      }
    } catch (cause) {
      if (isCurrent(active)) error.value = errorMessage(cause);
    } finally {
      active.pending = false;
      if (isCurrent(active)) busy.value = false;
    }
  }
  function dismiss() {
    if (!isCurrent()) return;
    const previous = browserNotificationStatus(ownerId.value).choice;
    const capture = analyticsForCurrentSession();
    try {
      dismissBrowserNotifications(ownerId.value);
      if (
        previous !== 'dismissed' &&
        browserNotificationStatus(ownerId.value).choice === 'dismissed'
      )
        capture('local_setting_changed', {
          setting: 'browser_notifications',
          value: 'dismissed',
        });
      error.value = '';
    } catch (cause) {
      error.value = errorMessage(cause);
    }
  }
  return computed(() => ({
    ...status.value,
    busy: busy.value,
    error: error.value,
    change,
    dismiss,
  }));
}
export const BrowserNotificationSettings = defineView(function BrowserNotificationSettings(props: {
  ownerId: string;
}) {
  const choice = useNotificationChoice(() => props.ownerId);
  return () => {
    if (desktopSettingsAvailable()) return null;
    return (
      <section class="account-region" aria-label={settingsText.notifications}>
        <div class="account-preference-row">
          <span>{settingsText.notifications}</span>
          <Switch
            checked={choice.value.enabled}
            disabled={
              choice.value.busy || !choice.value.available || choice.value.permission === 'denied'
            }
            aria-label={settingsText.notifications}
            onCheckedChange={(enabled) => void choice.value.change(enabled)}
          />
        </div>
        <p class="field-hint">
          {!choice.value.available
            ? settingsText.notificationsNeedASupportedBrowserAndA
            : choice.value.permission === 'denied'
              ? settingsText.blockedByYourBrowserAllowNotificationsFor
              : choice.value.permission === 'default'
                ? settingsText.allowNotificationsForNewReplies
                : choice.value.enabled
                  ? settingsText.newRepliesAppearWhileYoureAwayKeep
                  : settingsText.getNotifiedAboutNewRepliesKeepThis}
        </p>
        {choice.value.enabled && (
          <div class="account-settings-actions">
            <Button
              size="sm"
              variant="outline"
              disabled={choice.value.busy}
              onClick={() => void choice.value.change(true)}
            >
              {settingsText.sendTestNotification}
            </Button>
          </div>
        )}
        {choice.value.error && <Notice>{choice.value.error}</Notice>}
      </section>
    );
  };
});
