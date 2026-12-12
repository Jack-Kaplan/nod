import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { setter, onChanges, onMount, defineView } from '../lib/view';
import { shallowRef, computed } from 'vue';
import { Tooltip } from '../design/tooltip';
import { ExternalLink } from '../design/icons';
import { ServiceLogo } from './service-logo';
import { AppConnectionDialog, type AppSignIn } from './app-connection-dialog';
import { api, ApiError, errorMessage } from '../lib/api';
import { connectionUrl } from '../lib/connection-url';
import { appConnectionAnalytics, takeAppConnectionAnalytics } from '../lib/analytics';
import { desktopLinksAvailable, desktopRuntimeAvailable, openConnection } from '../lib/desktop';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Loading,
  Notice,
} from '../design/ui';
type Discovery = {
  name: string;
  catalogApp?: boolean;
  credentialLabels?: Record<string, string>;
  hints?: Record<string, string>;
  service?: string;
  needsAddress?: boolean;
  localAddress?: string;
  oauthStatus?: 'pending' | 'connected' | 'cancelled' | 'failed' | null;
  oauthError?: string;
  authorizationUrl?: string;
  attempt?: string;
  callbackUrl?: string;
  setupUrl?: string;
  setupText?: string;
  paths: Array<{
    kind: string;
    endpoint?: string;
    command?: string;
    auth: string;
    env?: string[];
    source?: {
      npm?: string;
      pypi?: string;
      url?: string;
      sha256?: string;
    };
    testPath?: string;
    testMethod?: string;
    testArgv?: string[];
    scope?: string;
    clientIdRequired?: boolean;
  }>;
};
type DiscoverySignIn = AppSignIn & {
  attempt?: string;
};
function readCheckUrl(path: Discovery['paths'][number]) {
  if (!path.testPath || !path.endpoint) return null;
  try {
    return new URL(
      path.testPath.replace(/^\/+/, ''),
      path.endpoint.endsWith('/') ? path.endpoint : `${path.endpoint}/`,
    ).href;
  } catch {
    return null;
  }
}
export const AppDiscoveryDialog = defineView(function AppDiscoveryDialog(props: {
  id: string;
  onClose(): void;
  onConnected(name: string): void;
  returnFocus?(): HTMLElement | null;
}) {
  const discovery = shallowRef<Discovery>();
  const setDiscovery = setter(discovery);
  const error = shallowRef('');

  const loadError = shallowRef('');

  const saving = shallowRef(false);

  const version = shallowRef(0);
  const setVersion = setter(version);
  const clientId = shallowRef('');

  const instanceUrl = shallowRef('');

  const signIn = shallowRef<DiscoverySignIn>();

  const unavailable = shallowRef(false);

  const pending = shallowRef<DiscoverySignIn | undefined>(undefined);
  const loaded = shallowRef(false);
  const editing = shallowRef(false);
  const title = shallowRef<HTMLHeadingElement | null>(null);
  const action = shallowRef<AbortController | null>(null);
  const read = shallowRef<AbortController | null>(null);
  const connected = shallowRef(props.onConnected);
  const complete = shallowRef(false);
  const report = shallowRef<(() => void) | undefined>(undefined);
  onChanges(
    () => [props.id],
    () => {
      report.value ??= takeAppConnectionAnalytics(props.id);
    },
  );
  function beginAnalytics() {
    report.value ??= appConnectionAnalytics('apps').complete;
  }
  const paths = computed(() => discovery.value?.paths ?? []);
  const oauth = computed(() => paths.value[0]?.auth === 'oauth');
  const names = computed(() => paths.value.find((path) => path.kind === 'cli')?.env);
  const settings = computed(() =>
    names.value && names.value.length > 1 ? names.value : undefined,
  );
  const finish = () => {
    if (complete.value) return;
    complete.value = true;
    report.value?.();
    connected.value(discovery.value?.name ?? pending.value?.name ?? 'App');
  };
  function show(value: DiscoverySignIn | undefined) {
    pending.value = value;
    signIn.value = value;
  }
  function identity(value: Discovery): AppSignIn {
    const endpoint = value.paths[0]?.endpoint;
    return {
      service: value.service ?? 'mcp',
      name: value.name,
      accountLabel: endpoint ? (URL.parse(endpoint)?.host ?? endpoint) : undefined,
      opened: true,
    };
  }
  function close() {
    action.value?.abort();
    read.value?.abort();
    if (pending.value?.outcome === 'connected') finish();
    else props.onClose();
  }
  onMount(() => () => action.value?.abort());
  onChanges(
    () => [props.id, version.value],
    () => {
      let timer: number | undefined;
      let checks = 0;
      async function check() {
        window.clearTimeout(timer);
        if (action.value || pending.value?.outcome || document.visibilityState !== 'visible')
          return;
        read.value?.abort();
        const controller = new AbortController();
        read.value = controller;
        try {
          const value = await api<Discovery>(
            `/api/apps/discovery/${encodeURIComponent(props.id)}`,
            {
              signal: controller.signal,
              cache: 'no-store',
            },
          );
          if (controller.signal.aborted) return;
          setDiscovery(value);
          loadError.value = '';
          if (!loaded.value) {
            loaded.value = true;
            instanceUrl.value = value.localAddress ?? '';
          }
          if (editing.value) return;
          const current = pending.value;
          if (value.oauthStatus) {
            if (value.oauthStatus === 'connected') report.value?.();
            error.value = value.oauthError ?? '';
            const replaced =
              current?.url && value.authorizationUrl && current.url !== value.authorizationUrl;
            show({
              ...identity(value),
              ...current,
              url: value.authorizationUrl ?? current?.url,
              attempt: value.attempt,
              outcome: replaced
                ? 'unavailable'
                : value.oauthStatus === 'pending'
                  ? undefined
                  : value.oauthStatus,
            });
          } else if (current)
            show({
              ...current,
              outcome: 'unavailable',
            });
          if (value.oauthStatus === 'pending' && !pending.value?.outcome && checks++ < 120)
            timer = window.setTimeout(() => void check(), 5000);
        } catch (cause) {
          if (!controller.signal.aborted) {
            if (cause instanceof ApiError && [404, 410].includes(cause.status)) {
              unavailable.value = true;
              if (pending.value)
                show({
                  ...pending.value,
                  outcome: 'unavailable',
                });
              else setDiscovery(undefined);
            }
            loadError.value = errorMessage(cause);
            if (pending.value && !pending.value.outcome && checks++ < 120)
              timer = window.setTimeout(() => void check(), 5000);
          }
        }
      }
      function focus() {
        checks = 0;
        void check();
      }
      void check();
      window.addEventListener('focus', focus);
      document.addEventListener('visibilitychange', focus);
      return () => {
        window.clearTimeout(timer);
        read.value?.abort();
        window.removeEventListener('focus', focus);
        document.removeEventListener('visibilitychange', focus);
      };
    },
  );
  return () => {
    const activeDiscovery = discovery.value;
    connected.value = props.onConnected;
    async function save(event: Event) {
      event.preventDefault();
      if (action.value || !activeDiscovery) return;
      beginAnalytics();
      const form = event.currentTarget as HTMLFormElement;
      const values = new FormData(form);
      const controller = new AbortController();
      action.value = controller;
      read.value?.abort();
      saving.value = true;
      error.value = '';
      try {
        await api(`/api/apps/discovery/${encodeURIComponent(props.id)}/complete`, {
          method: 'POST',
          body: JSON.stringify({
            accountName: values.get('accountName'),
            token: settings.value
              ? Object.fromEntries(
                  settings.value.map((name) => [name, values.get(`setting:${name}`)]),
                )
              : values.get('token'),
          }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        form.reset();
        finish();
      } catch (cause) {
        if (controller.signal.aborted) return;
        for (const input of form.querySelectorAll(
          'input[type="password"], input[data-secret-input]',
        ))
          if (input instanceof HTMLInputElement) input.value = '';
        error.value = errorMessage(cause);
      } finally {
        if (action.value === controller) action.value = null;
        if (!controller.signal.aborted) saving.value = false;
      }
    }
    async function connect(event: Event) {
      event.preventDefault();
      if (action.value || !activeDiscovery) return;
      beginAnalytics();
      const form = event.currentTarget as HTMLFormElement;
      const values = new FormData(form);
      const token = String(values.get('token') ?? '').trim();
      const typed = String(values.get('instanceUrl') ?? '').trim();
      instanceUrl.value = typed;
      const external = desktopLinksAvailable();
      const popup = token || external ? null : window.open('about:blank', '_blank');
      if (popup) popup.opener = null;
      const controller = new AbortController();
      action.value = controller;
      read.value?.abort();
      saving.value = true;
      error.value = '';
      try {
        const result = await api<{
          url?: string;
          attempt?: string;
        }>(`/api/apps/discovery/${encodeURIComponent(props.id)}/instance`, {
          method: 'POST',
          body: JSON.stringify({
            instanceUrl: typed,
            ...(token
              ? {
                  token,
                }
              : {}),
            returnTo: external ? 'desktop' : 'window',
          }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          popup?.close();
          return;
        }
        if (!result.url) {
          popup?.close();
          form.reset();
          finish();
          return;
        }
        const url = connectionUrl(
          result.url,
          window.location.origin,
          /^https?:\/\//i.test(typed) ? typed : `http://${typed}`,
        );
        const next = {
          ...identity(activeDiscovery),
          accountLabel: typed,
          url,
          attempt: result.attempt,
          opened: false,
        };
        show(next);
        let opened = false;
        if (external) {
          await openConnection(url);
          opened = true;
        } else if (popup && !popup.closed) {
          popup.location.href = url;
          opened = true;
        }
        if (controller.signal.aborted) return;
        show({
          ...next,
          opened,
        });
        setDiscovery((value) =>
          value
            ? {
                ...value,
                oauthStatus: 'pending',
                authorizationUrl: url,
              }
            : value,
        );
      } catch (cause) {
        popup?.close();
        if (controller.signal.aborted) return;
        for (const input of form.querySelectorAll(
          'input[type="password"], input[data-secret-input]',
        ))
          if (input instanceof HTMLInputElement) input.value = '';
        error.value = errorMessage(cause);
        if (pending.value)
          show({
            ...pending.value,
            outcome: 'failed',
          });
      } finally {
        if (action.value === controller) action.value = null;
        if (!controller.signal.aborted) {
          saving.value = false;
          setVersion((value) => value + 1);
        }
      }
    }
    async function authorize(event?: Event) {
      event?.preventDefault();
      if (action.value || !activeDiscovery || unavailable.value) return;
      beginAnalytics();
      editing.value = false;
      const enteredClientId = event
        ? String(new FormData(event.currentTarget as HTMLFormElement).get('clientId') ?? '').trim()
        : clientId.value;
      clientId.value = enteredClientId;
      const external = desktopLinksAvailable();
      const popup = external ? null : window.open('about:blank', '_blank');
      if (popup) popup.opener = null;
      const controller = new AbortController();
      action.value = controller;
      read.value?.abort();
      saving.value = true;
      error.value = '';
      const previous = pending.value;
      const restartAttempt =
        previous?.attempt ??
        (activeDiscovery.oauthStatus === 'pending' ? activeDiscovery.attempt : null) ??
        null;
      if (previous)
        show({
          ...previous,
          url: undefined,
          outcome: undefined,
          opened: false,
        });
      try {
        const result = await api<{
          url: string;
          attempt?: string;
        }>(`/api/apps/discovery/${encodeURIComponent(props.id)}/authorize`, {
          method: 'POST',
          body: JSON.stringify({
            ...(enteredClientId
              ? {
                  clientId: enteredClientId,
                }
              : {}),
            returnTo: external ? 'desktop' : 'window',
            restart: true,
            restartAttempt,
          }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) {
          popup?.close();
          return;
        }
        const url = connectionUrl(
          result.url,
          window.location.origin,
          paths.value[0]?.endpoint ||
            (instanceUrl.value
              ? /^https?:\/\//i.test(instanceUrl.value)
                ? instanceUrl.value
                : `http://${instanceUrl.value}`
              : undefined),
        );
        const next = {
          ...identity(activeDiscovery),
          url,
          attempt: result.attempt,
          opened: false,
        };
        show(next);
        let opened = false;
        if (external) {
          await openConnection(url);
          opened = true;
        } else if (popup && !popup.closed) {
          popup.location.href = url;
          opened = true;
        }
        if (controller.signal.aborted) return;
        show({
          ...next,
          opened,
        });
        setDiscovery((value) =>
          value
            ? {
                ...value,
                oauthStatus: 'pending',
                authorizationUrl: url,
              }
            : value,
        );
      } catch (cause) {
        popup?.close();
        if (!controller.signal.aborted) {
          if (cause instanceof ApiError && [404, 410].includes(cause.status)) {
            unavailable.value = true;
            error.value = '';
            show({
              ...identity(activeDiscovery),
              ...previous,
              outcome: 'unavailable',
            });
          } else if (cause instanceof ApiError && cause.status === 409 && previous)
            show({
              ...previous,
              outcome: undefined,
            });
          else {
            error.value = errorMessage(cause);
            if (pending.value)
              show({
                ...pending.value,
                outcome: 'failed',
              });
          }
        }
      } finally {
        if (action.value === controller) action.value = null;
        if (!controller.signal.aborted) {
          saving.value = false;
          setVersion((value) => value + 1);
        }
      }
    }
    function retry() {
      if (paths.value[0]?.clientIdRequired && pending.value?.outcome) {
        editing.value = true;
        show(undefined);
        error.value = '';
        return;
      }
      void authorize();
    }
    if (signIn.value)
      return (
        <AppConnectionDialog
          signIn={signIn.value}
          opening={saving.value}
          error={error.value}
          onClose={close}
          onOpened={() => {
            if (pending.value)
              show({
                ...pending.value,
                opened: true,
              });
          }}
          onRetry={unavailable.value ? undefined : retry}
          finalFocus={() => {
            const target = props.returnFocus?.();
            return target?.isConnected ? target : true;
          }}
        />
      );
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open && !saving.value) props.onClose();
        }}
        disablePointerDismissal
      >
        <DialogContent
          className="app-discovery-dialog"
          aria-busy={saving.value}
          initialFocus={title}
          finalFocus={() => {
            const target = props.returnFocus?.();
            return target?.isConnected ? target : true;
          }}
        >
          <div class="app-discovery-heading">
            <span class="app-discovery-logo">
              <ServiceLogo slug={activeDiscovery?.service ?? 'mcp'} />
            </span>
            <div>
              <DialogTitle elementRef={title} tabindex={-1}>
                {appsText.connect}
                {activeDiscovery?.name ?? appsText.app}
              </DialogTitle>
              <DialogDescription>
                {oauth.value
                  ? appsText.signInToConnectYourAccount
                  : paths.value.some((path) => path.kind === 'cli' && !path.testArgv)
                    ? appsText.saveCredentialsTheCommandIsNotChecked
                    : appsText.nodWillCheckAccessBeforeConnecting}
              </DialogDescription>
            </div>
          </div>
          {!activeDiscovery?.catalogApp && paths.value[0]?.endpoint && (
            <Tooltip content={paths.value[0].endpoint}>
              <p class="app-discovery-address">{paths.value[0].endpoint}</p>
            </Tooltip>
          )}
          {activeDiscovery &&
            (activeDiscovery.setupText || activeDiscovery.setupUrl || paths.value.length > 0) && (
              <details class="app-discovery-methods app-discovery-details">
                <summary>{appsText.connectionDetails}</summary>
                {activeDiscovery.setupText && <p>{activeDiscovery.setupText}</p>}
                {paths.value.map((path) => (
                  <div
                    class="app-discovery-path"
                    key={`${path.kind}:${path.endpoint ?? path.command}`}
                  >
                    <span>
                      {path.kind === 'mcp'
                        ? appsText.mcpServer
                        : path.kind === 'http'
                          ? appsText.httpApi
                          : appsText.commandLineTool}
                    </span>
                    <strong>{path.endpoint ?? path.command}</strong>
                    {path.source && (
                      <span>
                        {path.source.npm
                          ? appsText.npmNpm(String(path.source.npm))
                          : path.source.pypi
                            ? appsText.pypiPypi(String(path.source.pypi))
                            : path.source.url}
                      </span>
                    )}
                    {path.scope && (
                      <span>
                        {appsText.requestedAccess}
                        {path.scope}
                      </span>
                    )}
                    {path.kind === 'http' && path.testPath && (
                      <p>
                        {appsText.readCheck}
                        {path.testMethod ?? appsText.get}{' '}
                        {readCheckUrl(path) ?? appsText.unavailable}
                      </p>
                    )}
                    {path.testArgv && (
                      <p>
                        {appsText.readCheck}
                        {path.command} {path.testArgv.join(' ')}
                      </p>
                    )}
                    {path.source?.sha256 && (
                      <p>
                        {appsText.sha256}
                        {path.source.sha256}
                      </p>
                    )}
                  </div>
                ))}
                {activeDiscovery.setupUrl && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="app-discovery-setup"
                    render={
                      <a
                        href={activeDiscovery.setupUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      />
                    }
                  >
                    {appsText.openSetupGuide}
                    <ExternalLink size={16} aria-hidden="true" />
                  </Button>
                )}
              </details>
            )}
          {(error.value || loadError.value) && (
            <Notice>
              {error.value || loadError.value}
              {loadError.value && (
                <Button variant="ghost" onClick={() => setVersion((value) => value + 1)}>
                  {commonText.tryAgain}
                </Button>
              )}
            </Notice>
          )}
          {!activeDiscovery && !loadError.value && <Loading />}
          {activeDiscovery &&
            (activeDiscovery.needsAddress && activeDiscovery.oauthStatus !== 'pending' ? (
              <form onSubmit={(event) => void connect(event)} autocomplete="off">
                <Field
                  label={appsText.yourValueAddress(String(activeDiscovery.name))}
                  hint={
                    activeDiscovery.localAddress
                      ? desktopRuntimeAvailable()
                        ? appsText.foundOnThisComputer
                        : appsText.foundOnYourServer
                      : activeDiscovery.hints?.address
                  }
                >
                  <Input
                    name="instanceUrl"
                    value={instanceUrl.value}
                    onInput={(event) => {
                      instanceUrl.value = event.target.value;
                    }}
                    required
                    maxlength={2048}
                    placeholder={
                      activeDiscovery.service === 'n8n'
                        ? appsText.httpsYouAppN8nCloud
                        : appsText.httpsAppExampleCom
                    }
                    autocomplete="off"
                    spellcheck={false}
                    disabled={saving.value}
                  />
                </Field>
                <details class="app-discovery-methods">
                  <summary>{appsText.useAnAccessTokenInstead}</summary>
                  <Field label={appsText.mcpAccessToken} hint={activeDiscovery.hints?.token}>
                    <Input
                      name="token"
                      type="password"
                      minlength={1}
                      maxlength={8192}
                      autocomplete="off"
                      spellcheck={false}
                      disabled={saving.value}
                    />
                  </Field>
                </details>
                <Button type="submit" disabled={saving.value}>
                  {saving.value
                    ? commonText.connecting
                    : commonText.connectValue(String(activeDiscovery.name))}
                </Button>
              </form>
            ) : oauth.value ? (
              <form onSubmit={(event) => void authorize(event)} autocomplete="off">
                {paths.value[0]?.clientIdRequired && (
                  <Field label={appsText.clientId} hint={activeDiscovery.hints?.clientId}>
                    <Input
                      name="clientId"
                      value={clientId.value}
                      onInput={(event) => {
                        clientId.value = event.target.value;
                      }}
                      required
                      maxlength={500}
                      autocomplete="off"
                      disabled={saving.value}
                    />
                  </Field>
                )}
                {activeDiscovery.callbackUrl && (
                  <p>
                    {appsText.setTheAppCallbackUrlTo}
                    {activeDiscovery.callbackUrl}.
                  </p>
                )}
                <Button type="submit" disabled={saving.value}>
                  {saving.value
                    ? appsText.openingSignIn
                    : appsText.continueToValue(String(activeDiscovery.name))}
                </Button>
              </form>
            ) : (
              <form onSubmit={(event) => void save(event)} autocomplete="off">
                <Field label={appsText.accountName}>
                  <Input
                    name="accountName"
                    required
                    maxlength={200}
                    autocomplete="off"
                    placeholder={appsText.workAccount}
                    disabled={saving.value}
                  />
                </Field>
                {(settings.value ?? ['token']).map((name) => {
                  const field = name === 'token' ? (names.value?.[0] ?? name) : name;
                  return (
                    <Field
                      key={name}
                      label={
                        activeDiscovery.credentialLabels?.[field] ??
                        (name === 'token' ? appsText.apiKeyOrAccessToken : name)
                      }
                      hint={activeDiscovery.hints?.[field]}
                    >
                      <Input
                        name={name === 'token' ? 'token' : `setting:${name}`}
                        type="password"
                        required
                        minlength={1}
                        maxlength={8192}
                        autocomplete="off"
                        spellcheck={false}
                        disabled={saving.value}
                      />
                    </Field>
                  );
                })}
                <Button
                  type="submit"
                  disabled={
                    saving.value ||
                    paths.value.some((path) => path.kind === 'http' && !readCheckUrl(path))
                  }
                >
                  {saving.value
                    ? paths.value.length > 0 &&
                      paths.value.every((path) => path.kind === 'cli' && !path.testArgv)
                      ? commonText.saving
                      : commonText.checking
                    : appsText.connectAccount}
                </Button>
              </form>
            ))}
        </DialogContent>
      </Dialog>
    );
  };
});
