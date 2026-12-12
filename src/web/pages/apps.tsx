import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { nextTick, useId, shallowRef, computed } from 'vue';
import { setter, onMount, onChanges, defineView } from '../lib/view';

import { AlertCircle, ListFilter, MessageCircle, Plus, Users, X } from '../design/icons';
import type { Configuration, Connection } from '../../shared/contracts';
import { SetupNotice } from '../components/setup-notice';
import { ServiceLogo } from '../components/service-logo';
import { AppConnectionDialog, type AppSignIn } from '../components/app-connection-dialog';
import { AppDiscoveryDialog } from '../components/app-discovery-dialog';
import { ManualMcpDialog } from '../components/manual-mcp-dialog';
import { IntegrationCard } from '../components/integration-card';
import { SearchPicker } from '../design/search-picker';
import { Tabs } from '../design/tabs';
import { Tooltip } from '../design/tooltip';
import { AppAccountManager } from '../components/app-account-manager';
import { api, ApiError, errorMessage } from '../lib/api';
import { connectionUrl, readSetup } from '../lib/connection-url';
import { searchApps } from '../lib/app-search';
import { navigate } from '../lib/navigation';
import { desktopLinksAvailable, openConnection } from '../lib/desktop';
import {
  connectionGroups,
  connectionIdentity,
  connectionIssue,
  removeConnection,
} from '../lib/secondary-pages';
import { usePageData } from '../hooks/use-page-data';
import {
  analyticsForCurrentSession,
  appConnectionAnalytics,
  captureAnalytics,
} from '../lib/analytics';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Loading,
  Notice,
  SearchField,
} from '../design/ui';
function accountLabel(account: Connection) {
  const identity = connectionIdentity(account);
  return account.slug === 'notion' && identity.secondary
    ? `${identity.primary} · ${identity.secondary}`
    : (identity.secondary ?? identity.primary);
}
function categoryKey(value: string) {
  const key = value.trim().toLocaleLowerCase();
  if (key === 'calendar' || key === 'scheduling & booking') return 'calendar & scheduling';
  if (key === 'commerce' || key === 'e-commerce' || key === 'ecommerce') return 'commerce';
  return key;
}
function categoryLabel(value: string) {
  const label = value.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
  if (label === 'model context protocol') return appsText.mcpServers;
  return `${label.charAt(0).toLocaleUpperCase()}${label.slice(1)}`.replace(
    /\b(ai|api|crm|erp|hr|it|llm|mcp|pdf|seo|sms|sql|ui|url|ux)\b/gi,
    (word) => word.toUpperCase(),
  );
}
function hasCurrentAccount(group: { accounts: Connection[] }) {
  return group.accounts.some((account) => account.slug !== 'notion_mcp');
}
export const Apps = defineView(function Apps(props: {
  configuration?: Configuration;
  onAsk(text: string): void;
}) {
  const pageData = usePageData<Connection[]>('/api/apps');
  const catalogRequest = usePageData<Connection[]>('/api/apps/catalog');
  const tabsId = useId();
  const view = shallowRef<'all' | 'connected'>('all');

  const seen = shallowRef(false);
  onMount(() => {
    if (seen.value) return;
    seen.value = true;
    captureAnalytics('tab_viewed', {
      page: 'apps',
      tab: view.value,
    });
  });
  const selectView = (next: typeof view.value) => {
    if (next !== view.value)
      captureAnalytics('tab_viewed', {
        page: 'apps',
        tab: next,
      });
    view.value = next;
  };
  onChanges(
    () => [pageData.value.error, catalogRequest.value.error, catalogRequest.value.status],
    () => {
      if (
        pageData.value.error ||
        (catalogRequest.value.error && catalogRequest.value.status !== 403)
      )
        captureAnalytics('ui_error', {
          area: 'apps',
          action: 'load',
        });
    },
  );
  const query = shallowRef('');

  const selectedCategories = shallowRef<string[]>([]);
  const setSelectedCategories = setter(selectedCategories);
  const visibleCount = shallowRef(24);
  const setVisibleCount = setter(visibleCount);
  const error = shallowRef('');

  const announcement = shallowRef('');

  const connectedApp = shallowRef('');

  const busy = shallowRef('');

  const channelChoice = shallowRef<Connection | null>(null);
  const setChannelChoice = setter(channelChoice);
  const signIn = shallowRef<
    AppSignIn & {
      attempt?: string;
      error?: string;
      connection: Connection;
      entry: 'apps' | 'manage';
      addAccount: boolean;
      report(): void;
    }
  >();
  const setSignIn = setter(signIn);
  const manualMcp = shallowRef(false);

  const manualMcpTrigger = shallowRef<HTMLButtonElement | null>(null);
  const manualMcpOrigin = shallowRef<HTMLButtonElement | null>(null);
  const manualMcpAnalytics = shallowRef<ReturnType<typeof appConnectionAnalytics> | null>(null);
  function openManualMcp(trigger: HTMLButtonElement) {
    connectedApp.value = '';
    captureAnalytics('app_connect_clicked', {
      entry: 'apps',
      result: 'opened',
    });
    manualMcpAnalytics.value = appConnectionAnalytics('apps');
    manualMcpOrigin.value = trigger;
    manualMcp.value = true;
  }
  const manageService = shallowRef<string | null>(null);

  const pointerRestoredService = shallowRef<string | null>(null);

  const discoveryId = shallowRef(new URLSearchParams(window.location.search).get('connect'));

  onMount(() => {
    const sync = () => {
      discoveryId.value = new URLSearchParams(window.location.search).get('connect');
    };
    window.addEventListener('popstate', sync);
    return () => window.removeEventListener('popstate', sync);
  });
  const page = shallowRef<HTMLDivElement | null>(null);
  const catalogEnd = shallowRef<HTMLDivElement | null>(null);
  const appSearch = shallowRef<HTMLInputElement | null>(null);
  const manageTitle = shallowRef<HTMLHeadingElement | null>(null);
  const manageKeyboard = shallowRef(false);
  const dialogService = shallowRef('');
  const actionRequest = shallowRef<AbortController | null>(null);
  const locked = computed(() => Boolean(busy.value));
  const groups = computed(() =>
    connectionGroups(pageData.value.data ?? [], catalogRequest.value.data ?? []).map((group) => ({
      ...group,
      name: group.service.name,
      slug: group.service.slug,
      description: group.service.description ?? '',
      category: (group.service.categories ?? []).join(' '),
    })),
  );
  const managed = computed(() => groups.value.find((group) => group.key === manageService.value));
  const categories = computed(() =>
    [
      ...new Set(
        groups.value.flatMap(({ service }) => (service.categories ?? []).map(categoryKey)),
      ),
    ].sort((left, right) => categoryLabel(left).localeCompare(categoryLabel(right))),
  );
  const search = computed(() => query.value.trim().toLocaleLowerCase());
  const filtered = computed(() =>
    searchApps(groups.value, query.value).filter(
      (group) =>
        !selectedCategories.value.length ||
        group.service.categories?.some((category) =>
          selectedCategories.value.includes(categoryKey(category)),
        ),
    ),
  );
  const connected = computed(() => filtered.value.filter(hasCurrentAccount));
  const available = computed(() => filtered.value.filter((group) => !hasCurrentAccount(group)));
  const connectedCount = computed(() => groups.value.filter(hasCurrentAccount).length);
  const hasFilters = computed(() => Boolean(search.value || selectedCategories.value.length));
  const empty = computed(() =>
    view.value === 'connected'
      ? !connected.value.length
      : !filtered.value.length && !catalogRequest.value.loading && !catalogRequest.value.error,
  );
  function toggleCategory(category: string) {
    setSelectedCategories((current) =>
      current.includes(category)
        ? current.filter((value) => value !== category)
        : [...current, category],
    );
    setVisibleCount(24);
  }
  function clearCategories() {
    setSelectedCategories([]);
    setVisibleCount(24);
  }
  function closeSignIn() {
    actionRequest.value?.abort();
    actionRequest.value = null;
    busy.value = '';
    if (signIn.value?.outcome === 'connected') connectedApp.value = signIn.value.name;
    setSignIn(undefined);
  }
  onChanges(
    () => [
      available.value.length,
      visibleCount.value,
      query.value,
      selectedCategories.value,
      view.value,
      pageData.value.data,
    ],
    () => {
      const target = catalogEnd.value;
      if (view.value !== 'all' || !target || visibleCount.value >= available.value.length) return;
      if (typeof IntersectionObserver === 'undefined') {
        setVisibleCount(available.value.length);
        return;
      }
      const observer = new IntersectionObserver(
        (entries) => {
          if (!entries.some((entry) => entry.isIntersecting)) return;
          observer.disconnect();
          setVisibleCount((count) => Math.min(count + 24, available.value.length));
        },
        {
          rootMargin: '200px',
        },
      );
      observer.observe(target);
      return () => observer.disconnect();
    },
  );
  onMount(() => {
    const url = new URL(window.location.href);
    const outcome = url.searchParams.get('connection');
    if (!outcome) return;
    if (outcome !== 'connected' && outcome !== 'continued')
      error.value =
        outcome === 'cancelled'
          ? appsText.connectionCancelledTryAgain
          : appsText.theAppCouldNotConnectTryAgain;
    url.searchParams.delete('connection');
    url.searchParams.delete('service');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  });
  onMount(() => () => actionRequest.value?.abort());
  onChanges(
    () => [
      signIn.value?.url,
      signIn.value?.service,
      signIn.value?.attempt,
      signIn.value?.outcome,
      pageData.value.refresh,
    ],
    () => {
      const activeSignIn = signIn.value;
      if (!activeSignIn?.url || activeSignIn.outcome) return;
      const url = activeSignIn.url;
      const controller = new AbortController();
      let checking: Promise<boolean> | undefined;
      let poll: number | undefined;
      let pairingConfirmed = activeSignIn.pairingConfirmed === true;
      let failed = false;
      const settle = (outcome: NonNullable<AppSignIn['outcome']>, error?: string) => {
        if (controller.signal.aborted) return;
        controller.abort();
        if (outcome === 'connected') activeSignIn.report();
        actionRequest.value?.abort();
        actionRequest.value = null;
        busy.value = '';
        setSignIn((current) =>
          current?.url === url &&
          current.service === activeSignIn.service &&
          current.attempt === activeSignIn.attempt
            ? {
                ...current,
                outcome,
                ...(error
                  ? {
                      error,
                    }
                  : {}),
              }
            : current,
        );
        void pageData.value.refresh();
      };
      const read = async () => {
        try {
          const { completed, app } = await readSetup(url, controller.signal);
          if (controller.signal.aborted) return false;
          if (!completed) {
            if (app && app.available !== false) {
              if (app.pairingConfirmed === true && !pairingConfirmed) {
                pairingConfirmed = true;
                setSignIn((current) =>
                  !controller.signal.aborted &&
                  current?.url === url &&
                  current.service === activeSignIn.service &&
                  current.attempt === activeSignIn.attempt
                    ? {
                        ...current,
                        pairingConfirmed: true,
                      }
                    : current,
                );
              }
              return false;
            }
            settle(app?.error || failed ? 'failed' : 'unavailable', app?.error);
            return true;
          }
          settle('connected');
          return true;
        } catch {
          return false;
        }
      };
      const check = () => {
        if (controller.signal.aborted) return Promise.resolve(false);
        checking ??= read().finally(() => {
          checking = undefined;
        });
        return checking;
      };
      const schedule = () => {
        poll = window.setTimeout(() => {
          void check().finally(() => {
            if (!controller.signal.aborted) schedule();
          });
        }, 5000);
      };
      const visible = () => {
        if (document.visibilityState === 'visible') void check();
      };
      visible();
      schedule();
      window.addEventListener('focus', visible);
      document.addEventListener('visibilitychange', visible);
      const timeout = window.setTimeout(() => {
        void check().then((completed) => {
          if (completed || controller.signal.aborted) return;
          settle('unavailable');
        });
      }, 10 * 60_000);
      const channel =
        typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('nod.apps');
      if (channel)
        channel.onmessage = (
          event: MessageEvent<{
            service?: string;
            attempt?: string;
            connection?: string;
          } | null>,
        ) => {
          if (
            controller.signal.aborted ||
            !activeSignIn.attempt ||
            event.data?.attempt !== activeSignIn.attempt ||
            event.data.service !== activeSignIn.service ||
            !['connected', 'cancelled', 'failed', 'expired'].includes(event.data.connection ?? '')
          )
            return;
          if (event.data.connection === 'connected') {
            void check();
            return;
          }
          if (event.data.connection === 'failed') {
            failed = true;
            void read().then((settled) => settled || settle('failed'));
            return;
          }
          settle(event.data.connection === 'cancelled' ? 'cancelled' : 'unavailable');
        };
      return () => {
        controller.abort();
        window.clearTimeout(poll);
        window.clearTimeout(timeout);
        window.removeEventListener('focus', visible);
        document.removeEventListener('visibilitychange', visible);
        channel?.close();
      };
    },
  );
  return () => {
    const activeSelectedCategories = selectedCategories.value;
    async function connect(
      connection: Connection,
      entry: 'apps' | 'manage',
      addAccount = false,
      restarting?: typeof signIn.value,
    ) {
      if (actionRequest.value || locked.value) return;
      const capture = analyticsForCurrentSession();
      const completion = appConnectionAnalytics(entry);
      capture('app_connect_clicked', {
        entry,
        result: 'opened',
      });
      const request = new AbortController();
      const external = desktopLinksAvailable();
      const popup = external
        ? null
        : window.open('', 'nod-connect-app', 'popup,width=520,height=720');
      try {
        if (popup) {
          popup.opener = null;
          popup.document.title = appsText.connectToNod;
          popup.document.body.textContent = appsText.preparingSecureSignIn;
        }
      } catch {}
      request.signal.addEventListener('abort', () => popup?.close(), {
        once: true,
      });
      actionRequest.value = request;
      dialogService.value = connection.slug.replace(/_mcp$/, '');
      busy.value =
        !addAccount && connection.connectionId
          ? `reconnect:${connection.connectionId}`
          : `connect:${connection.slug}`;
      error.value = '';
      announcement.value = '';
      connectedApp.value = '';
      const context = {
        service: connection.slug,
        name: connection.name,
        logoUrl: connection.logoUrl,
        broker: !connection.direct && !connection.accessPaths?.length,
        accountLabel: !addAccount && connection.connectionId ? accountLabel(connection) : undefined,
        connection,
        entry,
        addAccount,
        opened: false,
        report: completion.complete,
      };
      setSignIn(context);
      try {
        const result = await api<{
          url: string;
          attempt?: string;
        }>(`/api/apps/${encodeURIComponent(connection.slug)}/connect`, {
          method: 'POST',
          body: JSON.stringify({
            returnTo: external ? 'desktop' : 'window',
            ...(restarting?.attempt
              ? {
                  restartAttempt: restarting.attempt,
                }
              : {}),
            ...(addAccount && connection.accessPaths?.length
              ? {
                  newAccount: true,
                }
              : {}),
            ...(!addAccount || connection.accessPaths?.length
              ? {
                  connectionId: connection.connectionId,
                }
              : {}),
          }),
          signal: request.signal,
        });
        if (request.signal.aborted) throw new DOMException(appsText.cancelled, 'AbortError');
        const url = connectionUrl(result.url, window.location.origin);
        const proposal = new URL(url);
        if (
          proposal.origin === window.location.origin &&
          proposal.pathname === '/apps' &&
          proposal.searchParams.has('connect')
        ) {
          if (
            proposal.hash ||
            proposal.searchParams.size !== 1 ||
            !/^[a-f\d]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}$/i.test(
              proposal.searchParams.get('connect')!,
            )
          )
            throw new Error(appsText.theAppSignInCouldNotBeOpened);
          popup?.close();
          completion.transfer(proposal.searchParams.get('connect')!);
          window.history.pushState(null, '', `${proposal.pathname}${proposal.search}`);
          discoveryId.value = proposal.searchParams.get('connect');
          manageService.value = null;
          setSignIn(undefined);
          busy.value = '';
          return;
        }
        if (result.attempt !== undefined && !/^[A-Za-z0-9_-]{43}$/.test(result.attempt))
          throw new Error(appsText.theAppSignInCouldNotBeOpened);
        const pending = {
          ...context,
          url,
          attempt: result.attempt,
        };
        setSignIn(pending);
        await nextTick();
        let opened = false;
        if (external) {
          await openConnection(url);
          opened = true;
        } else if (popup && !popup.closed) {
          popup.location.href = url;
          opened = true;
        }
        if (request.signal.aborted) throw new DOMException(appsText.cancelled, 'AbortError');
        setSignIn((current) =>
          !request.signal.aborted &&
          current?.url === pending.url &&
          current.attempt === pending.attempt
            ? {
                ...current,
                opened,
              }
            : current,
        );
        busy.value = '';
      } catch (cause) {
        popup?.close();
        if (request.signal.aborted || actionRequest.value !== request) return;
        setSignIn(
          restarting && cause instanceof ApiError && cause.status === 409
            ? restarting
            : {
                ...context,
                outcome: 'failed',
                error: errorMessage(cause),
              },
        );
        capture('ui_error', {
          area: 'apps',
          action: 'connect',
        });
        busy.value = '';
      } finally {
        if (actionRequest.value === request) actionRequest.value = null;
      }
    }
    async function disconnect(connection: Connection) {
      if (!connection.connectionId || actionRequest.value || busy.value) return;
      connectedApp.value = '';
      const capture = analyticsForCurrentSession();
      const request = new AbortController();
      actionRequest.value = request;
      busy.value = `disconnect:${connection.connectionId}`;
      try {
        await api(
          `/api/apps/${encodeURIComponent(connection.slug)}/accounts/${encodeURIComponent(connection.connectionId)}/disconnect`,
          {
            method: 'POST',
            body: '{}',
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(15000)]),
          },
        );
        if (request.signal.aborted) return;
        pageData.value.update((current) =>
          current ? removeConnection(current, connection.connectionId!) : current,
        );
        if (managed.value?.accounts.length === 1) manageService.value = null;
        void pageData.value.refresh();
      } catch (cause) {
        if (request.signal.aborted) return;
        capture('ui_error', {
          area: 'apps',
          action: 'disconnect',
        });
        void pageData.value.refresh();
        throw cause;
      } finally {
        if (actionRequest.value === request) actionRequest.value = null;
        if (!request.signal.aborted) busy.value = '';
      }
    }
    async function rename(service: string, name: string) {
      const renamed = await api<{
        name: string;
      }>(`/api/apps/mcp/${encodeURIComponent(service)}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
        }),
        signal: AbortSignal.timeout(15000),
      });
      pageData.value.update(
        (current) =>
          current?.map((connection) =>
            connection.slug === service && connection.canRename
              ? {
                  ...connection,
                  name: renamed.name,
                }
              : connection,
          ) ?? null,
      );
      void pageData.value.refresh();
    }
    function restoreAppFocus() {
      const button = Array.from(
        page.value?.querySelectorAll<HTMLButtonElement>(
          '[data-manage-service],[data-connect-service]',
        ) ?? [],
      ).find(
        (candidate) =>
          candidate.dataset.manageService === dialogService.value ||
          candidate.dataset.connectService === dialogService.value,
      );
      pointerRestoredService.value =
        !manageKeyboard.value && button?.dataset.manageService ? dialogService.value : null;
      (button ?? appSearch.value)?.focus({
        preventScroll: true,
      });
    }
    function cards(items: typeof groups.value, catalogCards = false) {
      return (
        <div class={catalogCards ? 'app-grid app-catalog-grid' : 'app-grid'}>
          {items.map(({ key, service, accounts }) => {
            const usableNotion =
              service.slug === 'notion' &&
              accounts.some((account) => account.slug === 'notion' && !connectionIssue(account));
            const issue = accounts.some(
              (account) =>
                !(usableNotion && account.slug === 'notion_mcp') && connectionIssue(account),
            );
            return (
              <IntegrationCard
                key={key}
                id={`app-${key}`}
                className="app-card"
                name={service.name}
                logo={<ServiceLogo {...service} />}
                description={service.description}
                badge={
                  service.status === 'not_configured' && (
                    <Tooltip content={appsText.signInUnavailable}>
                      <span class="app-card-attention">
                        <AlertCircle size={14} aria-label={appsText.signInUnavailable} />
                      </span>
                    </Tooltip>
                  )
                }
                actions={
                  accounts.length ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      className="app-manage"
                      data-manage-service={key}
                      data-pointer-restored={pointerRestoredService.value === key || undefined}
                      aria-label={appsText.manageValueAccountsLengthValue3(
                        String(service.name),
                        String(accounts.length),
                        String(issue ? ', sign-in required' : ''),
                      )}
                      title={appsText.lengthValueValue3ManageAccounts(
                        String(accounts.length),
                        String(accounts.length === 1 ? 'account' : 'accounts'),
                        String(issue ? ' · Sign-in required' : ''),
                      )}
                      onKeydown={() => {
                        pointerRestoredService.value = null;
                      }}
                      onBlur={() => {
                        pointerRestoredService.value = null;
                      }}
                      onClick={(event) => {
                        dialogService.value = key;
                        manageKeyboard.value = event.detail === 0;
                        pointerRestoredService.value = null;
                        error.value = '';
                        manageService.value = key;
                      }}
                    >
                      <Users size={16} aria-hidden="true" />
                      <span class="app-account-count" aria-hidden="true">
                        {accounts.length > 99 ? '99+' : accounts.length}
                      </span>
                      {issue && <span class="app-account-attention" aria-hidden="true" />}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      className="app-connect"
                      data-connect-service={key}
                      aria-label={commonText.connectValue(String(service.name))}
                      aria-busy={busy.value === `connect:${service.slug}`}
                      disabled={service.status === 'not_configured' || locked.value}
                      onClick={() =>
                        service.slug === 'whatsapp'
                          ? setChannelChoice(service)
                          : void connect(service, 'apps')
                      }
                    >
                      {busy.value === `connect:${service.slug}`
                        ? appsText.opening
                        : commonText.connect}
                    </Button>
                  )
                }
              />
            );
          })}
        </div>
      );
    }
    return (
      <div class="content-page secondary-page apps-page" ref={page}>
        <div class="sr-only" role="status" aria-live="polite">
          {announcement.value}
        </div>
        <header class="page-heading secondary-heading">
          <Button
            elementRef={manualMcpTrigger}
            variant="outline"
            size="sm"
            onClick={(event) => openManualMcp(event.currentTarget as HTMLButtonElement)}
          >
            <Plus size={16} aria-hidden="true" />
            {appsText.connectMcp}
          </Button>
        </header>
        {props.configuration && <SetupNotice configuration={props.configuration} />}
        {connectedApp.value && (
          <Notice
            kind="success"
            onDismiss={() => {
              connectedApp.value = '';
            }}
          >
            {connectedApp.value}
            {appsText.connected}
            <div class="notice-actions">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  captureAnalytics('app_connection_chat_requested');
                  navigate('/');
                }}
              >
                {appsText.openChat}
              </Button>
            </div>
          </Notice>
        )}
        {error.value && (
          <Notice
            onDismiss={() => {
              error.value = '';
            }}
          >
            {error.value}
          </Notice>
        )}
        {pageData.value.error && (
          <Notice>
            {pageData.value.error}{' '}
            {!pageData.value.data && (
              <Button
                variant="ghost"
                size="sm"
                disabled={pageData.value.loading}
                onClick={() => void pageData.value.refresh()}
              >
                {commonText.retry}
              </Button>
            )}
          </Notice>
        )}
        {!pageData.value.data ? (
          pageData.value.loading ? (
            <Loading label={appsText.checkingApps} />
          ) : null
        ) : (
          <>
            <Tabs
              id={tabsId}
              panelId={`${tabsId}-panel`}
              className="apps-views"
              label={appsText.appViews}
              value={view.value}
              items={[
                {
                  value: 'all',
                  label: commonText.all,
                  count: groups.value.length,
                },
                {
                  value: 'connected',
                  label: commonText.connected,
                  count: connectedCount.value,
                },
              ]}
              onValueChange={(value) => {
                selectView(value);
                setVisibleCount(24);
              }}
            />
            <div class="app-catalog-search">
              <SearchField
                inputRef={appSearch}
                type="search"
                aria-label={appsText.searchApps}
                placeholder={appsText.searchApps}
                value={query.value}
                onInput={(event) => {
                  query.value = event.target.value;
                  setVisibleCount(24);
                }}
                onClear={() => {
                  query.value = '';
                  setVisibleCount(24);
                }}
              />
              <SearchPicker
                multiple
                triggerLabel={appsText.categories}
                icon={<ListFilter size={16} aria-hidden="true" />}
                className="app-category-trigger"
                value={activeSelectedCategories}
                options={categories.value.map((value) => ({
                  value,
                  label: categoryLabel(value),
                }))}
                labels={{
                  choose: appsText.filterByCategories,
                  search: appsText.searchCategories,
                  placeholder: appsText.searchCategories,
                  clear: appsText.clearCategorySearch,
                  list: appsText.appCategories,
                  empty: appsText.noMatchingCategories,
                }}
                onChange={(values) => {
                  setSelectedCategories(values);
                  setVisibleCount(24);
                }}
              />
            </div>
            {activeSelectedCategories.length > 0 && (
              <div class="app-category-filters" aria-label={appsText.selectedCategories}>
                {activeSelectedCategories.map((name) => (
                  <Button
                    key={name}
                    variant="secondary"
                    size="sm"
                    className="app-category-chip"
                    aria-label={appsText.removeValueFilter(String(categoryLabel(name)))}
                    onClick={() => toggleCategory(name)}
                  >
                    <span>{categoryLabel(name)}</span>
                    <X size={14} aria-hidden="true" />
                  </Button>
                ))}
                <Button variant="ghost" size="sm" onClick={clearCategories}>
                  {commonText.clearAll}
                </Button>
              </div>
            )}
            <div
              class="apps-results"
              role="tabpanel"
              id={`${tabsId}-panel`}
              aria-labelledby={`${tabsId}-${view.value}`}
              tabindex={0}
            >
              {view.value === 'all' && catalogRequest.value.error && (
                <Notice>
                  {appsText.moreAppsCouldNotBeLoaded}
                  {catalogRequest.value.error}{' '}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={catalogRequest.value.loading || catalogRequest.value.refreshing}
                    onClick={() => void catalogRequest.value.refresh()}
                  >
                    {commonText.retry}
                  </Button>
                </Notice>
              )}
              {connected.value.length > 0 && (
                <section class="apps-group" aria-label={appsText.connectedApps}>
                  {view.value === 'all' && <h2 id="apps-connected">{commonText.connected}</h2>}
                  {cards(connected.value)}
                </section>
              )}
              {view.value === 'all' && available.value.length > 0 && (
                <section class="apps-group" aria-labelledby="apps-available">
                  <h2 id="apps-available">{commonText.more}</h2>
                  {cards(available.value.slice(0, visibleCount.value), true)}
                  {available.value.length > visibleCount.value && (
                    <div class="app-catalog-end" ref={catalogEnd} aria-hidden="true" />
                  )}
                </section>
              )}
              {view.value === 'all' && catalogRequest.value.loading && !available.value.length && (
                <Loading label={appsText.loadingMoreApps} />
              )}
              {empty.value && (
                <div class="apps-empty">
                  <h2>
                    {hasFilters.value
                      ? view.value === 'connected'
                        ? appsText.noConnectedAppsFound
                        : appsText.noAppsFound
                      : view.value === 'connected'
                        ? appsText.noConnectedAppsYet
                        : appsText.noAppsAvailable}
                  </h2>
                  <p>
                    {hasFilters.value
                      ? appsText.tryADifferentSearchOrClearYour
                      : view.value === 'connected'
                        ? appsText.connectYourFirstAppToUseIt
                        : appsText.reloadTheCatalogToCheckForAvailable}
                  </p>
                  <Button
                    variant="outline"
                    disabled={
                      view.value === 'all' && !hasFilters.value && catalogRequest.value.refreshing
                    }
                    onClick={() => {
                      if (hasFilters.value) {
                        query.value = '';
                        clearCategories();
                        appSearch.value?.focus();
                      } else if (view.value === 'connected') {
                        view.value = 'all';
                        setVisibleCount(24);
                        document.getElementById(`${tabsId}-all`)?.focus();
                      } else {
                        void catalogRequest.value.refresh();
                        appSearch.value?.focus();
                      }
                    }}
                  >
                    {hasFilters.value
                      ? activeSelectedCategories.length
                        ? commonText.clearFilters
                        : appsText.clearSearch
                      : view.value === 'connected'
                        ? appsText.browseApps
                        : catalogRequest.value.refreshing
                          ? appsText.reloading
                          : appsText.reloadApps}
                  </Button>
                </div>
              )}
              {view.value === 'all' &&
                !catalogRequest.value.loading &&
                !catalogRequest.value.error && (
                  <IntegrationCard
                    id="app-connection-help"
                    className="app-connection-help"
                    name="Connect another tool"
                    logo={<MessageCircle aria-hidden="true" />}
                    description={appsText.tellNodWhatYouUseAndGet}
                    actions={
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          props.onAsk(
                            query.value.trim()
                              ? `Help me connect ${query.value.trim()}. Guide me through setting it up.`
                              : appsText.helpMeConnectAToolAskMeWhich,
                          )
                        }
                      >
                        {commonText.askNod}
                      </Button>
                    }
                  />
                )}
            </div>
          </>
        )}
        <Dialog
          open={Boolean(channelChoice.value)}
          onOpenChange={(open) => !open && setChannelChoice(null)}
        >
          <DialogContent className="app-connect-dialog">
            <div class="app-connect-heading">
              <span class="app-connect-logo" aria-hidden="true">
                <img src="/logos/whatsapp.svg" alt="" width={36} height={36} />
              </span>
              <DialogTitle>{appsText.chatWithNodOnWhatsapp}</DialogTitle>
              <DialogDescription>{appsText.toMessageNodFromYourOwnWhatsapp}</DialogDescription>
            </div>
            <div class="app-connect-actions">
              <Button
                variant="outline"
                onClick={() => {
                  const connection = channelChoice.value;
                  setChannelChoice(null);
                  if (connection) void connect(connection, 'apps');
                }}
              >
                {appsText.connectABusinessAccount}
              </Button>
              <Button
                onClick={() => {
                  analyticsForCurrentSession()('app_connect_clicked', {
                    entry: 'apps',
                    result: 'channels',
                  });
                  setChannelChoice(null);
                  navigate('/channels?connect=whatsapp');
                }}
              >
                {appsText.openChannels}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
        <AppConnectionDialog
          signIn={signIn.value}
          opening={Boolean(busy.value)}
          error={signIn.value?.error}
          onClose={closeSignIn}
          onRetry={() => {
            if (!signIn.value) return;
            const { connection, entry, addAccount } = signIn.value;
            closeSignIn();
            void connect(
              connection,
              entry,
              addAccount,
              signIn.value.outcome ? undefined : signIn.value,
            );
          }}
          onOpened={() =>
            setSignIn((current) =>
              current && current === signIn.value
                ? {
                    ...current,
                    opened: true,
                  }
                : current,
            )
          }
          finalFocus={false}
          onClosed={() => {
            if (!managed.value?.accounts.length) restoreAppFocus();
          }}
        />
        <AppAccountManager
          group={managed.value}
          suspended={Boolean(signIn.value) || Boolean(discoveryId.value)}
          busy={locked.value}
          titleRef={manageTitle}
          onDismissError={() => {
            error.value = '';
          }}
          onClose={() => {
            manageService.value = null;
          }}
          onConnect={(account, addAccount) => void connect(account, 'manage', addAccount)}
          onDisconnect={disconnect}
          onRename={managed.value?.service.canRename ? rename : undefined}
          onRestoreFocus={restoreAppFocus}
          onKeyboard={() => {
            manageKeyboard.value = true;
          }}
        />
        {manualMcp.value && (
          <ManualMcpDialog
            onClose={() => {
              manualMcpAnalytics.value = null;
              manualMcp.value = false;
            }}
            onCreated={(id) => {
              manualMcpAnalytics.value?.transfer(id);
              manualMcpAnalytics.value = null;
              window.history.pushState(null, '', `/apps?connect=${id}`);
              dialogService.value = '';
              discoveryId.value = id;
              manualMcp.value = false;
            }}
            returnFocus={() => manualMcpOrigin.value ?? manualMcpTrigger.value}
          />
        )}
        {discoveryId.value && (
          <AppDiscoveryDialog
            key={discoveryId.value}
            id={discoveryId.value}
            returnFocus={() =>
              Array.from(
                page.value?.querySelectorAll<HTMLButtonElement>(
                  '[data-manage-service],[data-connect-service]',
                ) ?? [],
              ).find(
                (button) =>
                  button.dataset.manageService === dialogService.value ||
                  button.dataset.connectService === dialogService.value,
              ) ??
              manualMcpOrigin.value ??
              manualMcpTrigger.value
            }
            onClose={() => {
              window.history.replaceState(null, '', '/apps');
              discoveryId.value = null;
              void pageData.value.refresh();
            }}
            onConnected={(name) => {
              window.history.replaceState(null, '', '/apps');
              discoveryId.value = null;
              connectedApp.value = name;
              void pageData.value.refresh();
              void catalogRequest.value.refresh();
            }}
          />
        )}
      </div>
    );
  };
});
