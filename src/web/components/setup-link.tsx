import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { nextTick, computed, shallowRef, defineAsyncComponent } from 'vue';
import { setter, onChanges, defineView, Suspense } from '../lib/view';

import { Tooltip } from '../design/tooltip';
import { Globe2, KeyRound, Link2 } from '../design/icons';
import type { AppSetupStatus } from '../../shared/contracts';
import { api, ApiError } from '../lib/api';
import { appConnectionAnalytics, captureAnalytics } from '../lib/analytics';
import type { SetupKind } from '../lib/message-links';
import { setupLinkHash } from '../lib/connection-url';
import { desktopLinksAvailable, openConnection } from '../lib/desktop';
import { AppConnectionDialog, type AppSignIn } from './app-connection-dialog';
import { ServiceLogo } from './service-logo';
import { usePrivateEntry } from './private-entry';
import { Button } from '../design/ui';
const AppDiscoveryDialog = defineAsyncComponent(() =>
  import('./app-discovery-dialog').then((m) => m.AppDiscoveryDialog),
);
const icons = {
  vault: KeyRound,
  website: Globe2,
  app: Link2,
};
const paymentLink = /^\/payments\/([a-f0-9-]{36})\/?$/i;
const appLink = /^\/apps\?connect=([a-f0-9-]{36})$/i;
async function readAppLinks(links: string[], signal: AbortSignal, pairingUrl?: string) {
  const fingerprints = await Promise.all(
    links.map(async (href) => {
      const connectionId = appLink.exec(href)?.[1].toLowerCase();
      const hash = await setupLinkHash(connectionId ? `/apps?connect=${connectionId}` : href);
      return {
        href,
        hash,
        connectionId,
      };
    }),
  );
  const result = await api<AppSetupStatus>('/api/apps/setup-status', {
    method: 'POST',
    body: JSON.stringify({
      hashes: fingerprints.map((link) => link.hash),
      connectionIds: fingerprints.flatMap((link) => link.connectionId ?? []),
      ...(pairingUrl
        ? {
            pairingUrl,
          }
        : {}),
    }),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    cache: 'no-store',
  });
  signal.throwIfAborted();
  return {
    completed: fingerprints
      .filter((link) => result.completed.includes(link.hash))
      .map((link) => link.href),
    apps: new Map(
      fingerprints.flatMap(({ href, hash }) => {
        const app = result.apps.find((item) => item.hash === hash);
        return app ? [[href, app] as const] : [];
      }),
    ),
  };
}
function useAppLinks(source: () => string[]) {
  const links = computed(source);
  const completed = shallowRef<Set<string>>(new Set());
  const setCompleted = setter(completed);
  const apps = shallowRef<Map<string, AppSetupStatus['apps'][number]>>(new Map());

  const key = computed(() => JSON.stringify(links.value));
  onChanges(
    () => [key.value],
    () => {
      const links = JSON.parse(key.value) as string[];
      if (!links.length) return;
      const controller = new AbortController();
      const check = async () => {
        if (document.visibilityState !== 'visible') return;
        try {
          const result = await readAppLinks(links, controller.signal);
          setCompleted((current) => new Set([...current, ...result.completed]));
          apps.value = result.apps;
        } catch {}
      };
      void check();
      window.addEventListener('focus', check);
      document.addEventListener('visibilitychange', check);
      return () => {
        controller.abort();
        window.removeEventListener('focus', check);
        document.removeEventListener('visibilitychange', check);
      };
    },
  );
  const complete = (href: string) => {
    setCompleted((current) => new Set([...current, href]));
  };
  return computed(() => ({
    completed: completed.value,
    apps: apps.value,
    complete,
  }));
}
function usePrivateLinks(source: () => string[]) {
  const links = computed(source);
  const completed = shallowRef<Set<string>>(new Set());
  const setCompleted = setter(completed);
  const key = computed(() => JSON.stringify(links.value));
  onChanges(
    () => [key.value],
    () => {
      const links = (JSON.parse(key.value) as string[]).filter((href) => paymentLink.test(href));
      if (!links.length) return;
      const controller = new AbortController();
      const settled = new Set<string>();
      const deadline = Date.now() + 10 * 60_000;
      let checking = false;
      const check = async () => {
        if (checking || document.visibilityState !== 'visible') return;
        checking = true;
        try {
          await Promise.allSettled(
            links
              .filter((href) => !settled.has(href))
              .map(async (href) => {
                try {
                  const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]);
                  const { status } = await api<{
                    status: string;
                  }>(`/api/payment-requests/${paymentLink.exec(href)![1]}/status`, {
                    signal,
                    cache: 'no-store',
                  });
                  if (controller.signal.aborted) return;
                  if (['submitted', 'uncertain', 'expired'].includes(status)) settled.add(href);
                  if (status === 'submitted')
                    setCompleted((current) => new Set([...current, href]));
                } catch (error) {
                  if (
                    !controller.signal.aborted &&
                    error instanceof ApiError &&
                    [404, 410].includes(error.status)
                  )
                    settled.add(href);
                }
              }),
          );
        } finally {
          checking = false;
          if (settled.size === links.length) window.clearInterval(timer);
        }
      };
      const timer = window.setInterval(() => {
        if (Date.now() >= deadline) window.clearInterval(timer);
        else void check();
      }, 5000);
      void check();
      window.addEventListener('focus', check);
      document.addEventListener('visibilitychange', check);
      return () => {
        controller.abort();
        window.clearInterval(timer);
        window.removeEventListener('focus', check);
        document.removeEventListener('visibilitychange', check);
      };
    },
  );
  return computed(() => completed.value);
}
const SetupAction = defineView(function SetupAction(props: {
  href: string;
  setup: SetupKind;
  label: string;
  app?: AppSetupStatus['apps'][number];
  onConnect(href: string, trigger: HTMLButtonElement): void;
}) {
  const Icon = computed(() => icons[props.setup]);
  const entry = usePrivateEntry();
  return () => {
    const activeHref = props.href;
    if (props.setup === 'app')
      return (
        <div class="setup-app-card">
          {props.app ? (
            <ServiceLogo slug={props.app.slug} logoUrl={props.app.logoUrl} size={28} />
          ) : (
            <Icon.value size={28} aria-hidden="true" />
          )}
          <span class="setup-app-name">
            {props.app?.name ?? props.label.replace(/^Connect\s+/i, '')}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-setup={props.setup}
            className="setup-app-action"
            disabled={props.app?.available === false}
            aria-label={`${props.app?.available === false ? commonText.expired : commonText.connect} ${props.app?.name ?? props.label.replace(/^Connect\s+/i, '')}`}
            onClick={(event) => {
              captureAnalytics('setup_link_clicked', {
                setup: props.setup,
              });
              props.onConnect(activeHref, event.currentTarget as HTMLButtonElement);
            }}
          >
            {props.app?.available === false ? commonText.expired : commonText.connect}
          </Button>
        </div>
      );
    return (
      <Tooltip content={activeHref.startsWith('https://') ? new URL(activeHref).host : undefined}>
        <a
          data-setup={props.setup}
          href={activeHref}
          target={activeHref.startsWith('/apps?connect=') ? undefined : '_blank'}
          rel={
            props.setup === 'vault' && paymentLink.test(activeHref)
              ? 'opener'
              : 'noopener noreferrer'
          }
          referrerpolicy="no-referrer"
          onClick={(event) => {
            captureAnalytics('setup_link_clicked', {
              setup: props.setup,
            });
            if (
              props.setup === 'vault' &&
              !event.button &&
              !event.metaKey &&
              !event.ctrlKey &&
              !event.shiftKey &&
              !event.altKey &&
              entry.value?.open(activeHref, event.currentTarget as HTMLAnchorElement)
            )
              event.preventDefault();
          }}
        >
          <Icon.value size={16} aria-hidden="true" />
          {props.label}
        </a>
      </Tooltip>
    );
  };
});
export const SetupActions = defineView(function SetupActions(props: {
  actions: {
    href: string;
    setup: SetupKind;
    label: string;
  }[];
}) {
  const appLinks = useAppLinks(() =>
    props.actions.filter((action) => action.setup === 'app').map((action) => action.href),
  );
  const privateCompleted = usePrivateLinks(() =>
    props.actions.filter((action) => action.setup === 'vault').map((action) => action.href),
  );
  const signIn = shallowRef<AppSignIn>();
  const setSignIn = setter(signIn);
  const discoveryHref = shallowRef<string | null>(null);

  const opening = shallowRef(false);

  const error = shallowRef('');

  const announcement = shallowRef('');

  const request = shallowRef<AbortController | null>(null);
  const completion = shallowRef<
    | {
        href: string;
        complete(): void;
      }
    | undefined
  >(undefined);
  const timer = shallowRef<number | undefined>(undefined);
  const opened = shallowRef(new Set<string>());
  const trigger = shallowRef<HTMLButtonElement | null>(null);
  const key = computed(() => JSON.stringify(props.actions.map((action) => action.href)));
  function close() {
    request.value?.abort();
    request.value = null;
    completion.value = undefined;
    window.clearTimeout(timer.value);
    if (signIn.value?.outcome === 'connected')
      announcement.value = chatText.valueConnected(String(signIn.value.name));
    setSignIn(undefined);
    discoveryHref.value = null;
    opening.value = false;
    error.value = '';
  }
  function confirmed(href: string) {
    if (completion.value?.href === href) completion.value.complete();
    request.value?.abort();
    request.value = null;
    window.clearTimeout(timer.value);
    opening.value = false;
    error.value = '';
    setSignIn((value) =>
      value?.url === href && value.outcome !== 'connected'
        ? {
            ...value,
            outcome: 'connected',
          }
        : value,
    );
  }
  onChanges(
    () => [key.value],
    () => {
      close();
      announcement.value = '';
      return () => {
        request.value?.abort();
        window.clearTimeout(timer.value);
      };
    },
  );
  onChanges(
    () => [appLinks.value.completed, signIn.value?.url],
    () => {
      if (signIn.value?.url && appLinks.value.completed.has(signIn.value.url))
        confirmed(signIn.value.url);
    },
  );
  return () => {
    const activeDiscoveryHref = discoveryHref.value;
    const activeAppLinks = appLinks.value;
    async function connect(href: string) {
      const navigate = appLink.test(href);
      if (!navigate && request.value) return;
      announcement.value = '';
      captureAnalytics('app_connect_clicked', {
        entry: 'chat',
        result: 'opened',
      });
      const analytics = appConnectionAnalytics('chat');
      completion.value = {
        href,
        complete: analytics.complete,
      };
      if (navigate) {
        analytics.transfer(appLink.exec(href)![1]);
        discoveryHref.value = href;
        return;
      }
      const controller = new AbortController();
      request.value = controller;
      const current = () => request.value === controller && !controller.signal.aborted;
      const external = desktopLinksAvailable();
      const popup =
        external || opened.value.has(href)
          ? null
          : window.open('', '_blank', 'popup,width=520,height=720');
      let handedOff = false;
      controller.signal.addEventListener(
        'abort',
        () => {
          if (!handedOff) popup?.close();
        },
        {
          once: true,
        },
      );
      try {
        if (popup) {
          popup.opener = null;
          popup.document.title = chatText.connectToNod;
          popup.document.body.textContent = chatText.preparingSecureSignIn;
        }
      } catch {}
      const previous = activeAppLinks.apps.get(href);
      setSignIn({
        service: previous?.slug ?? '',
        name: previous?.name ?? 'app',
        logoUrl: previous?.logoUrl,
        url: href,
        opened: opened.value.has(href),
      });
      opening.value = true;
      error.value = '';
      const deadline = Date.now() + 10 * 60_000;
      const fail = (message: string) => {
        if (!current()) return;
        controller.abort();
        request.value = null;
        window.clearTimeout(timer.value);
        opening.value = false;
        error.value = message;
      };
      const check = async () => {
        if (!current()) return;
        try {
          const result = await readAppLinks([href], controller.signal, href);
          if (!current()) return;
          if (result.completed.includes(href)) {
            activeAppLinks.complete(href);
            confirmed(href);
            return;
          }
          const app = result.apps.get(href);
          if (!app || app.available === false) {
            fail(app?.error ?? chatText.thisSignInLinkIsNoLongerAvailable);
            return;
          }
          if (app.pairingConfirmed === true) {
            setSignIn((value) =>
              current() && value?.url === href && !value.pairingConfirmed
                ? {
                    ...value,
                    pairingConfirmed: true,
                  }
                : value,
            );
          }
        } catch {
          if (!current()) return;
        }
        if (Date.now() >= deadline) {
          fail(chatText.theSignInLinkExpiredAskNodTo);
          return;
        }
        timer.value = window.setTimeout(() => void check(), 5000);
      };
      try {
        const result = await readAppLinks([href], controller.signal, href);
        if (!current()) return;
        if (result.completed.includes(href)) {
          popup?.close();
          activeAppLinks.complete(href);
          confirmed(href);
          return;
        }
        const app = result.apps.get(href);
        if (!app || app.available === false) {
          popup?.close();
          fail(app?.error ?? chatText.thisSignInLinkCouldNotBeOpened);
          return;
        }
        const pairingConfirmed = app.pairingConfirmed === true;
        if (pairingConfirmed) {
          popup?.close();
          opened.value.add(href);
        }
        const pending = {
          service: app.slug,
          name: app.name,
          logoUrl: app.logoUrl,
          url: href,
          opened: opened.value.has(href),
          reopened: opened.value.has(href),
          pairingConfirmed,
        };
        setSignIn(pending);
        await nextTick();
        timer.value = window.setTimeout(() => void check(), 5000);
        if (!pending.opened) {
          if (external) {
            try {
              await api('/api/apps/setup-return', {
                method: 'POST',
                body: JSON.stringify({
                  hash: app.hash,
                  returnTo: 'desktop',
                }),
                signal: controller.signal,
              });
            } catch (cause) {
              if (cause instanceof ApiError && cause.status === 409) {
                const latest = await readAppLinks([href], controller.signal);
                if (!current()) return;
                if (latest.completed.includes(href)) {
                  activeAppLinks.complete(href);
                  confirmed(href);
                  return;
                }
                if (latest.apps.get(href)?.available) {
                  setSignIn((value) =>
                    value?.url === href
                      ? {
                          ...value,
                          opened: true,
                          reopened: true,
                        }
                      : value,
                  );
                  opening.value = false;
                  return;
                }
              }
              throw cause;
            }
            if (!current()) return;
            await openConnection(href);
            opened.value.add(href);
          } else if (popup && !popup.closed) {
            popup.location.href = href;
            handedOff = true;
            opened.value.add(href);
          }
        }
        if (!current()) return;
        setSignIn((value) =>
          current() && value?.url === href
            ? {
                ...value,
                opened: opened.value.has(href),
              }
            : value,
        );
        opening.value = false;
      } catch {
        popup?.close();
        if (!current()) return;
        fail(chatText.thisSignInLinkCouldNotBeOpened);
      }
    }
    const pending = props.actions.filter(
      (action) =>
        !activeAppLinks.completed.has(action.href) && !privateCompleted.value.has(action.href),
    );
    if (!pending.length && !signIn.value && !activeDiscoveryHref && !announcement.value)
      return null;
    return (
      <>
        <div class="sr-only" role="status" aria-live="polite">
          {announcement.value}
        </div>
        {pending.length > 0 && (
          <div class="setup-group">
            {pending.map((action) => (
              <SetupAction
                key={action.href}
                {...action}
                app={activeAppLinks.apps.get(action.href)}
                onConnect={(href, button) => {
                  trigger.value = button;
                  void connect(href);
                }}
              />
            ))}
          </div>
        )}
        {activeDiscoveryHref && (
          <Suspense fallback={null}>
            <AppDiscoveryDialog
              key={activeDiscoveryHref}
              id={appLink.exec(activeDiscoveryHref)![1]}
              onClose={() => {
                discoveryHref.value = null;
              }}
              onConnected={(name) => {
                announcement.value = chatText.valueConnected(String(name));
                activeAppLinks.complete(activeDiscoveryHref);
                discoveryHref.value = null;
              }}
              returnFocus={() => trigger.value}
            />
          </Suspense>
        )}
        <AppConnectionDialog
          signIn={signIn.value}
          opening={opening.value}
          error={error.value}
          onClose={close}
          onOpened={() => {
            if (!signIn.value?.url) return;
            opened.value.add(signIn.value.url);
            setSignIn((value) =>
              value && value === signIn.value
                ? {
                    ...value,
                    opened: true,
                  }
                : value,
            );
          }}
          finalFocus={() => (trigger.value?.isConnected ? trigger.value : true)}
        />
      </>
    );
  };
});
