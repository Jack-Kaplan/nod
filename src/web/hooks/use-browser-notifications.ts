import { onChanges } from '../lib/view';
import { computed, shallowRef } from 'vue';
import type { AccountPreferences } from '../../shared/account';
import type { AppState, Message } from '../../shared/contracts';
import {
  browserNotificationQuietTime,
  browserNotificationStatus,
  deliverBrowserNotification,
  subscribeBrowserNotifications,
  watchBrowserNotificationFocus,
} from '../lib/browser-notifications';
import { desktopSettingsAvailable } from '../lib/desktop';
import { sessionStore } from '../lib/session';
import { usePageData } from './use-page-data';
export function useBrowserNotifications(source: () => { ownerId: string; state: AppState | null }) {
  const inputs = computed(source);
  const pageData = usePageData<AccountPreferences>('/api/preferences');
  const owner = computed(() => inputs.value.ownerId);
  const thread = computed(() => inputs.value.state?.threadId);
  const scope = computed(() => ({
    ownerId: owner.value,
    threadId: thread.value,
    active: true,
    initialized: false,
    epoch: sessionStore.getSnapshot().epoch,
    consent: browserNotificationStatus(owner.value),
    consentGeneration: 0,
    pending: undefined as Message | undefined,
    seen: new Set<string>(),
    displayed: new Set<Notification>(),
  }));
  onChanges(
    () => [scope.value, inputs.value.ownerId],
    () => {
      const active = scope.value;
      const account = owner.value;
      active.active = true;
      botReplies.value = null;
      const stopFocus = watchBrowserNotificationFocus(account);
      const clear = () => {
        for (const notification of active.displayed) notification.close();
        active.displayed.clear();
      };
      const unsubscribe = subscribeBrowserNotifications(account, (revoked) => {
        const consent = browserNotificationStatus(account);
        if (revoked || !consent.enabled) {
          if (revoked || active.consent.enabled || active.consent.choice !== consent.choice)
            active.consentGeneration++;
          active.pending = undefined;
          clear();
        }
        active.consent = consent;
      });
      return () => {
        active.active = false;
        stopFocus();
        unsubscribe();
        clear();
      };
    },
  );
  onChanges(
    () => [scope.value, inputs.value.state?.messages, inputs.value.ownerId, pageData.value.data],
    () => {
      const active = scope.value;
      const account = owner.value;
      if (!inputs.value.state || desktopSettingsAvailable()) return;
      let newest;
      for (const message of inputs.value.state.messages) {
        if (active.initialized && !active.seen.has(message.id) && message.role === 'assistant')
          newest = message;
        active.seen.add(message.id);
      }
      active.initialized = true;
      while (active.seen.size > 1000) active.seen.delete(active.seen.values().next().value!);
      if (!browserNotificationStatus(account).enabled) active.pending = undefined;
      else if (newest) active.pending = newest;
      if (!active.pending || !pageData.value.data) return;
      const message = active.pending;
      active.pending = undefined;
      const consentGeneration = active.consentGeneration;
      const isCurrent = () =>
        active.active &&
        scope.value === active &&
        active.consentGeneration === consentGeneration &&
        sessionStore.getSnapshot().epoch === active.epoch &&
        sessionStore.getSnapshot().session?.user?.id === account;
      const canDeliver = () =>
        !!pageData.value.data && !browserNotificationQuietTime(pageData.value.data);
      void deliverBrowserNotification(
        account,
        inputs.value.state.threadId,
        message,
        isCurrent,
        canDeliver,
      )
        .then((notification) => {
          if (!notification) return;
          if (!isCurrent() || !browserNotificationStatus(account).enabled)
            return notification.close();
          active.displayed.add(notification);
          notification.onclose = () => active.displayed.delete(notification);
        })
        .catch(() => {});
    },
  );
  const botReplies = shallowRef<Map<string, string> | null>(null);
  const replies = computed(() =>
    (inputs.value.state?.bots ?? [])
      .filter((bot) => bot.latestReply)
      .map((bot) => `${bot.id}=${bot.latestReply!.at}`)
      .join(),
  );
  onChanges(
    () => [scope.value, replies.value, inputs.value.ownerId, pageData.value.data],
    () => {
      const active = scope.value;
      const account = owner.value;
      if (!inputs.value.state || desktopSettingsAvailable()) return;
      const latest = new Map(
        (inputs.value.state.bots ?? []).flatMap((bot) =>
          bot.latestReply ? [[bot.id, bot.latestReply.at] as const] : [],
        ),
      );
      const previous = botReplies.value;
      if (previous && !pageData.value.data) return;
      botReplies.value = latest;
      if (!previous || !browserNotificationStatus(account).enabled) return;
      const consentGeneration = active.consentGeneration;
      const isCurrent = () =>
        active.active &&
        scope.value === active &&
        active.consentGeneration === consentGeneration &&
        sessionStore.getSnapshot().epoch === active.epoch &&
        sessionStore.getSnapshot().session?.user?.id === account;
      for (const [botId, at] of latest) {
        if ((previous.get(botId) ?? '') >= at || window.location.pathname === `/bot/${botId}`)
          continue;
        void deliverBrowserNotification(
          account,
          inputs.value.state.threadId,
          {
            id: `${botId}:${at}`,
            createdAt: at,
          },
          isCurrent,
          () => !!pageData.value.data && !browserNotificationQuietTime(pageData.value.data),
          botId,
        )
          .then((notification) => {
            if (!notification) return;
            active.displayed.add(notification);
            notification.onclose = () => active.displayed.delete(notification);
          })
          .catch(() => {});
      }
    },
  );
}
