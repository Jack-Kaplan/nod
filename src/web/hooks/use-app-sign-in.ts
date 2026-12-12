import { workspaceText } from '../strings/workspace';
import { nextTick, computed, shallowRef, watchEffect } from 'vue';
import { setter, onMount, onChanges } from '../lib/view';

import { api, ApiError, errorMessage } from '../lib/api';
import { analyticsForCurrentSession, appConnectionAnalytics } from '../lib/analytics';
import { cancelSetup, connectionUrl, readSetup, setupLinkHash } from '../lib/connection-url';
import { desktopLinksAvailable, openConnection } from '../lib/desktop';
const outcomes = ['connected', 'continued', 'cancelled', 'failed', 'expired'];
type SignInTarget = {
  service: string;
  connectionId?: string;
  managed?: boolean;
};
function outcomeMessage(name: string, result?: string) {
  if (result === 'cancelled') return workspaceText.signInCancelledYouCanTryAgain;
  if (result === 'expired') return workspaceText.thisSignInLinkIsNoLongerActive;
  if (result === 'failed') return `${name} didn’t connect. Try again with a new sign-in window.`;
  return '';
}
export function useAppSignIn(
  source: () => {
    entry: 'onboarding' | 'chat' | 'suggestions';
    name(service: string): string;
    onSettled(): void;
    onSetup?(url: string): void;
  },
) {
  const options = computed(source);
  const service = shallowRef<string>();
  const setService = setter(service);
  const pending = shallowRef<'opening' | 'waiting'>();
  const setPending = setter(pending);
  const pairingConfirmed = shallowRef(false);

  const signInUrl = shallowRef<string>();

  const signInOpened = shallowRef(false);
  const setSignInOpened = setter(signInOpened);
  const stale = shallowRef(false);

  const pollFailing = shallowRef(false);

  const error = shallowRef('');
  const setError = setter(error);
  const completed = shallowRef<SignInTarget>();
  const setCompleted = setter(completed);
  const request = shallowRef<AbortController | null>(null);
  const signInWindow = shallowRef<Window | null>(null);
  const attempt = shallowRef<
    | (SignInTarget & {
        id: string;
        url: string;
        report(): void;
      })
    | undefined
  >(undefined);
  const active = shallowRef(false);
  const latest = shallowRef({
    name: options.value.name,
    onSettled: options.value.onSettled,
    onSetup: options.value.onSetup,
  });
  watchEffect(() => {
    latest.value = {
      name: options.value.name,
      onSettled: options.value.onSettled,
      onSetup: options.value.onSetup,
    };
  });
  function clearAttempt() {
    signInWindow.value?.close();
    signInWindow.value = null;
    setCompleted(undefined);
    attempt.value = undefined;
    signInUrl.value = undefined;
    setSignInOpened(false);
    stale.value = false;
    pollFailing.value = false;
  }
  onMount(() => {
    active.value = true;
    const channel =
      typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('nod.apps');
    if (channel)
      channel.onmessage = (
        event: MessageEvent<{
          connection?: string;
          service?: string;
          attempt?: string;
        } | null>,
      ) => {
        const { connection, service: value, attempt: id } = event.data ?? {};
        if (
          !attempt.value ||
          value !== attempt.value.service ||
          !id ||
          attempt.value.id !== id ||
          !outcomes.includes(connection ?? '')
        )
          return;
        const selected = attempt.value;
        const message = outcomeMessage(latest.value.name(selected.service), connection);
        if (connection === 'connected' || connection === 'failed') {
          void (async () => {
            try {
              const { completed, app } = await readSetup(selected.url);
              if (connection === 'connected' && completed) selected.report();
              const reason = connection === 'failed' && app?.error;
              if (reason) setError((current) => (current === message ? reason : current));
            } catch {}
          })();
        }
        clearAttempt();
        const success = connection === 'connected' || connection === 'continued';
        setCompleted(success ? selected : undefined);
        setError(message);
        setPending((current) => (current === 'waiting' ? undefined : current));
        latest.value.onSettled();
      };
    return () => {
      active.value = false;
      channel?.close();
      request.value?.abort();
      signInWindow.value?.close();
      attempt.value = undefined;
    };
  });
  onChanges(
    () => [signInUrl.value],
    () => {
      const currentAttempt = attempt.value;
      const url = signInUrl.value;
      if (!url || !currentAttempt) return;
      const controller = new AbortController();
      let checking: Promise<boolean> | undefined;
      let poll: number | undefined;
      let grace: number | undefined;
      let failures = 0;
      let confirmed = false;
      const current = () => !controller.signal.aborted && attempt.value === currentAttempt;
      const settle = (result: 'connected' | 'failed' | 'expired', reason?: string) => {
        if (!current()) return;
        controller.abort();
        window.clearTimeout(poll);
        window.clearTimeout(grace);
        clearAttempt();
        if (result === 'connected') currentAttempt.report();
        setCompleted(result === 'connected' ? currentAttempt : undefined);
        setPending(undefined);
        setError(reason || outcomeMessage(latest.value.name(currentAttempt.service), result));
        latest.value.onSettled();
      };
      const read = async () => {
        try {
          const { completed, app } = await readSetup(url, controller.signal);
          if (!current()) return false;
          failures = 0;
          pollFailing.value = false;
          if (completed) {
            settle('connected');
            return true;
          }
          if (!app || app.available === false) {
            settle(app?.error ? 'failed' : 'expired', app?.error);
            return true;
          }
          if (app.pairingConfirmed === true && !confirmed) {
            confirmed = true;
            pairingConfirmed.value = true;
          }
        } catch {
          if (current() && ++failures >= 3) pollFailing.value = true;
        }
        return false;
      };
      const check = () => {
        if (!current()) return Promise.resolve(false);
        checking ??= read().finally(() => {
          checking = undefined;
        });
        return checking;
      };
      const schedule = () => {
        poll = window.setTimeout(() => {
          void check().finally(() => {
            if (current()) schedule();
          });
        }, 5000);
      };
      const returned = () => {
        if (document.visibilityState !== 'visible') return;
        void check();
        window.clearTimeout(grace);
        grace = window.setTimeout(() => {
          if (current()) stale.value = true;
        }, 4000);
      };
      if (document.visibilityState === 'visible') void check();
      schedule();
      window.addEventListener('focus', returned);
      document.addEventListener('visibilitychange', returned);
      const timer = window.setTimeout(() => {
        void check().then((settled) => {
          if (!settled) settle('expired');
        });
      }, 10 * 60_000);
      return () => {
        controller.abort();
        window.clearTimeout(poll);
        window.clearTimeout(grace);
        window.clearTimeout(timer);
        window.removeEventListener('focus', returned);
        document.removeEventListener('visibilitychange', returned);
      };
    },
  );
  async function connect(target: SignInTarget) {
    if (request.value) return;
    const { service: slug, connectionId } = target;
    const capture = analyticsForCurrentSession();
    const completion = appConnectionAnalytics(options.value.entry);
    capture('app_connect_clicked', {
      entry: options.value.entry,
      result: 'opened',
    });
    const previous = attempt.value;
    const restarting =
      previous?.service === slug && previous.connectionId === connectionId ? previous : undefined;
    if (!restarting) clearAttempt();
    const external = desktopLinksAvailable();
    const popup = external
      ? null
      : window.open(
          `/connection-loading.html?service=${encodeURIComponent(slug)}`,
          restarting ? '_blank' : `nod-connect-${slug}`,
          'popup,width=520,height=720',
        );
    try {
      if (popup) popup.opener = null;
    } catch {}
    const controller = new AbortController();
    request.value = controller;
    controller.signal.addEventListener('abort', () => popup?.close(), {
      once: true,
    });
    setService(slug);
    setPending('opening');
    pairingConfirmed.value = false;
    setError('');
    let next: 'waiting' | undefined;
    let ownedAttempt = restarting;
    try {
      if (previous && !restarting)
        await api('/api/apps/setup-cancel', {
          method: 'POST',
          body: JSON.stringify({
            hash: await setupLinkHash(previous.url),
          }),
          signal: controller.signal,
        });
      const response = await api<{
        url: string;
        attempt?: string;
      }>(`/api/apps/${encodeURIComponent(slug)}/connect`, {
        method: 'POST',
        body: JSON.stringify({
          returnTo: external ? 'desktop' : 'window',
          connectionId,
          restartAttempt: restarting?.id,
        }),
      });
      if (controller.signal.aborted) {
        cancelSetup(connectionUrl(response.url, window.location.origin));
        throw new DOMException('Cancelled.', 'AbortError');
      }
      const url = connectionUrl(response.url, window.location.origin);
      clearAttempt();
      signInWindow.value = popup;
      const setup = new URL(url);
      if (
        latest.value.onSetup &&
        setup.origin === window.location.origin &&
        setup.pathname === '/apps' &&
        setup.searchParams.has('connect')
      ) {
        popup?.close();
        completion.transfer(setup.searchParams.get('connect')!);
        latest.value.onSetup(`${setup.pathname}${setup.search}`);
        return;
      }
      if (!response.attempt || !/^[A-Za-z0-9_-]{43}$/.test(response.attempt))
        throw new Error(outcomeMessage(latest.value.name(slug), 'failed'));
      attempt.value = {
        ...target,
        id: response.attempt,
        url,
        report: completion.complete,
      };
      ownedAttempt = attempt.value;
      signInUrl.value = url;
      await nextTick();
      next = 'waiting';
      if (external) await openConnection(url);
      else if (popup && !popup.closed) popup.location.href = url;
      if (!controller.signal.aborted && attempt.value?.id === response.attempt)
        setSignInOpened(external || Boolean(popup && !popup.closed));
    } catch (cause) {
      popup?.close();
      if (
        controller.signal.aborted ||
        request.value !== controller ||
        (ownedAttempt && attempt.value !== ownedAttempt)
      )
        return;
      if (
        restarting &&
        attempt.value === restarting &&
        cause instanceof ApiError &&
        cause.status === 409
      )
        next = 'waiting';
      else clearAttempt();
      setError(errorMessage(cause));
      capture('ui_error', {
        area: options.value.entry === 'suggestions' ? 'chat' : options.value.entry,
        action: 'connect',
      });
    } finally {
      if (request.value === controller) {
        request.value = null;
        if (active.value) setPending(attempt.value ? next : undefined);
      }
    }
  }
  function cancel() {
    if (signInUrl.value) cancelSetup(signInUrl.value);
    request.value?.abort();
    request.value = null;
    clearAttempt();
    setPending(undefined);
  }
  function openSignIn() {
    if (!signInUrl.value || !service.value) return;
    const popup = window.open(
      signInUrl.value,
      `nod-connect-${service.value}`,
      'popup,width=520,height=720',
    );
    if (popup) popup.opener = null;
    signInWindow.value = popup;
    setSignInOpened(Boolean(popup && !popup.closed));
  }
  return computed(() => ({
    service: service.value,
    setService,
    pending: pending.value,
    pairingConfirmed: pairingConfirmed.value,
    signInUrl: signInUrl.value,
    signInOpened: signInOpened.value,
    setSignInOpened,
    stale: stale.value,
    pollFailing: pollFailing.value,
    error: error.value,
    setError,
    completed: completed.value,
    setCompleted,
    attempt,
    connect,
    cancel,
    openSignIn,
  }));
}
