import { commonText } from '../../../strings/common';
import { onboardingText } from '../../../strings/onboarding';
import { onMount, onChanges, defineView } from '../../../lib/view';
import { computed, shallowRef } from 'vue';
import type { Configuration, Connection } from '../../../../shared/contracts';
import {
  onboardingCalendarProviders,
  onboardingEmailProviders,
  reconnectable,
} from '../../../../shared/onboarding';
import { ConnectRow, SignInActions, signInIssue } from '../../../components/connect-row';
import { ServiceLogo } from '../../../components/service-logo';
import { AppAccountManager } from '../../../components/app-account-manager';
import { Rise } from '../../../components/motion';
import { Button } from '../../../design/ui';
import { usePageData } from '../../../hooks/use-page-data';
import { useAppSignIn } from '../../../hooks/use-app-sign-in';
import { api, errorMessage } from '../../../lib/api';
import { analyticsForCurrentSession } from '../../../lib/analytics';
import { connectionGroups, connectionIssue, removeConnection } from '../../../lib/secondary-pages';
import type { StepProps } from '..';
import { Bubble, Footer, Messages, useReveal } from '../motion';
import { ComposioMark, connectionSequence } from './connection-preview';
type PersonalProvider =
  (typeof onboardingEmailProviders)[number] | (typeof onboardingCalendarProviders)[number];
type PersonalTarget = {
  service: PersonalProvider;
  connectionId?: string;
  managed?: boolean;
};
const providerNames: Record<PersonalProvider, string> = {
  gmail: 'Gmail',
  outlook: 'Outlook',
  googlecalendar: 'Google Calendar',
};
function ownedAccount(connection: Connection) {
  return (
    !connectionIssue(connection) &&
    Boolean(connection.connectionId && connection.accountId) &&
    !connection.disconnectPending
  );
}
export const PersonalConnection = defineView(function PersonalConnection(
  props: StepProps & {
    kind: 'email' | 'calendar';
    providerSlugs: readonly PersonalProvider[];
    introduction: string | ((accounts: Connection[]) => string);
    action: string;
    note: string;
  },
) {
  const reveal = useReveal(() => ({
    steps: connectionSequence,
    options: {
      enabled: props.arrived === 'forward' && !props.quiet,
    },
  }));
  const configuration = usePageData<Configuration>('/api/configuration');
  const apps = usePageData<Connection[]>('/api/apps');
  const refreshApps = computed(() => apps.value.refresh);
  const reloading = shallowRef(false);

  const recovering = shallowRef<string>();

  const manageService = shallowRef<PersonalProvider>();

  const signIn = useAppSignIn(() => ({
    entry: 'onboarding',
    name: (service) => providerNames[service as PersonalProvider] ?? service,
    onSettled: () => void refreshApps.value(),
  }));
  const group = computed(() => signIn.value);
  const provider = computed(() => signIn.value.service as PersonalProvider | undefined);
  const request = shallowRef<AbortController | null>(null);
  const manageTrigger = shallowRef<HTMLButtonElement | null>(null);
  const manageCard = shallowRef<HTMLElement | null>(null);
  const active = shallowRef(false);
  onMount(() => {
    active.value = true;
    return () => {
      active.value = false;
      request.value?.abort();
    };
  });
  const providers = computed(() =>
    props.providerSlugs.map((slug) => {
      const accounts = apps.value.data?.filter((connection) => connection.slug === slug) ?? [];
      const service = accounts.find((connection) => connection.status !== 'not_configured');
      return {
        slug,
        service,
        account: accounts.find(ownedAccount),
        reconnect: accounts.find(reconnectable),
        disconnections: accounts.filter((connection) => connection.disconnectPending),
      };
    }),
  );
  const connected = computed(() => providers.value.some((entry) => entry.account));
  const managed = computed(() =>
    connectionGroups(apps.value.data ?? []).find((group) => group.key === manageService.value),
  );
  const loading = computed(
    () =>
      (!configuration.value.data && !configuration.value.error) ||
      (!apps.value.data && !apps.value.error),
  );
  const unavailable = computed(() =>
    loading.value
      ? ''
      : !configuration.value.data || !apps.value.data
        ? onboardingText.couldntCheckYourAppConnections
        : !configuration.value.data.integrationsReady
          ? `${props.kind === 'email' ? onboardingText.email : onboardingText.calendar} connections aren’t available right now.`
          : '',
  );
  const canConnect = (slug: PersonalProvider) => {
    const entry = providers.value.find((item) => item.slug === slug)!;
    return (
      !entry.disconnections.length &&
      !recovering.value &&
      !loading.value &&
      !unavailable.value &&
      Boolean(entry.service && entry.service.status !== 'not_configured')
    );
  };
  const confirmed = computed(
    () =>
      group.value.completed &&
      apps.value.data?.find(
        (account) =>
          account.slug === group.value.completed?.service &&
          (!group.value.completed?.connectionId ||
            account.connectionId === group.value.completed?.connectionId) &&
          ownedAccount(account),
      ),
  );
  const ready = computed(() =>
    Boolean(
      group.value.completed && canConnect(group.value.completed?.service as PersonalProvider),
    ),
  );
  onChanges(
    () => [
      props.arrived,
      group.value.completed,
      confirmed.value,
      ready.value,
      group.value.pending,
      apps.value.refreshing,
      apps.value.error,
      props.onNext,
    ],
    () => {
      if (
        props.arrived !== 'forward' ||
        !group.value.completed ||
        group.value.completed.managed ||
        !confirmed.value ||
        !ready.value ||
        group.value.pending ||
        apps.value.refreshing ||
        apps.value.error
      )
        return;
      group.value.setCompleted(undefined);
      props.onNext();
    },
  );
  return () => {
    function connect(
      slug: PersonalProvider,
      target?: Pick<PersonalTarget, 'connectionId' | 'managed'>,
    ) {
      if (request.value || !canConnect(slug)) return;
      void signIn.value.connect({
        service: slug,
        ...(target ?? {
          connectionId: providers.value.find((entry) => entry.slug === slug)?.reconnect
            ?.connectionId,
        }),
      });
    }
    async function disconnect(connection: Connection) {
      const id = connection.connectionId;
      if (!id || request.value || recovering.value || group.value.pending) return;
      const controller = new AbortController();
      request.value = controller;
      recovering.value = id;
      group.value.setError('');
      try {
        await api(
          `/api/apps/${encodeURIComponent(connection.slug)}/accounts/${encodeURIComponent(id)}/disconnect`,
          {
            method: 'POST',
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
          },
        );
        if (controller.signal.aborted) return;
        apps.value.update((current) => (current ? removeConnection(current, id) : current));
        if (managed.value?.accounts.length === 1) manageService.value = undefined;
        void refreshApps.value();
      } catch (cause) {
        if (controller.signal.aborted) return;
        void refreshApps.value();
        analyticsForCurrentSession()('ui_error', {
          area: 'onboarding',
          action: 'disconnect',
        });
        throw cause;
      } finally {
        if (request.value === controller) request.value = null;
        if (active.value) recovering.value = undefined;
      }
    }
    async function retryDisconnection(connection: Connection) {
      signIn.value.setService(props.providerSlugs.find((slug) => slug === connection.slug));
      try {
        await disconnect(connection);
      } catch (cause) {
        if (active.value) group.value.setError(errorMessage(cause));
      }
    }
    function restoreFocus() {
      const target = manageTrigger.value?.isConnected
        ? manageTrigger.value
        : manageCard.value?.querySelector<HTMLButtonElement>('button:not(:disabled)');
      target?.focus({
        preventScroll: true,
      });
    }
    async function reload() {
      reloading.value = true;
      await Promise.all([configuration.value.refresh(), refreshApps.value()]);
      if (active.value) reloading.value = false;
    }
    return (
      <section
        class={`ob-step ob-${props.kind}`}
        onClick={reveal.value.done ? undefined : reveal.value.skip}
      >
        <Messages
          revealed={reveal.value.revealed}
          typing={reveal.value.typing}
          items={[
            <Bubble>
              {typeof props.introduction === 'function'
                ? props.introduction(apps.value.data?.filter(ownedAccount) ?? [])
                : props.introduction}
            </Bubble>,
          ]}
        />
        <Rise show={reveal.value.revealed >= 2} className="ob-personal-choices">
          <div class="connect-rows">
            {providers.value.map(({ slug, service, account, reconnect, disconnections }) => {
              const name =
                props.kind === 'calendar' && slug === 'outlook'
                  ? onboardingText.outlookCalendar
                  : providerNames[slug];
              return (
                <ConnectRow
                  key={slug}
                  data-provider={slug}
                  data-connected={Boolean(account)}
                  logo={<ServiceLogo slug={slug} logoUrl={service?.logoUrl} size={28} />}
                  name={name}
                  details={[
                    (account ?? reconnect)?.accountEmail && (
                      <span data-analytics-private>{(account ?? reconnect)?.accountEmail}</span>
                    ),
                    !account && reconnect && connectionIssue(reconnect),
                    !loading.value &&
                      !service &&
                      !unavailable.value &&
                      onboardingText.unavailableRightNow,
                  ].filter(Boolean)}
                  error={
                    provider.value === slug ? signInIssue(signIn.value) || group.value.error : ''
                  }
                  actions={
                    group.value.pending && provider.value === slug ? (
                      <SignInActions
                        signIn={signIn.value}
                        onRestart={() => connect(slug, group.value.attempt.value)}
                      />
                    ) : account ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="ob-personal-manage"
                        aria-label={onboardingText.manageValueAccounts(String(name))}
                        disabled={Boolean(group.value.pending || recovering.value)}
                        onClick={(event) => {
                          manageTrigger.value = event.currentTarget as HTMLButtonElement;
                          manageCard.value = (event.currentTarget as HTMLButtonElement).closest(
                            '[data-provider]',
                          );
                          group.value.setError('');
                          manageService.value = slug;
                        }}
                      >
                        {commonText.manage}
                      </Button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="sm"
                        aria-label={`${reconnect ? commonText.reconnect : commonText.connect} ${name}${reconnect ? '' : ' via Composio'}`}
                        disabled={!canConnect(slug) || Boolean(group.value.pending)}
                        onClick={() => connect(slug)}
                      >
                        {group.value.error && provider.value === slug ? (
                          commonText.tryAgain
                        ) : reconnect ? (
                          commonText.reconnect
                        ) : (
                          <>
                            <ComposioMark />
                            {props.action}
                          </>
                        )}
                      </Button>
                    )
                  }
                >
                  {disconnections.map((connection) => (
                    <div
                      class="ob-personal-retry"
                      key={connection.connectionId ?? connection.accountId}
                    >
                      <p>{onboardingText.disconnectionWasntConfirmed}</p>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={Boolean(
                          recovering.value || group.value.pending || !connection.connectionId,
                        )}
                        onClick={() => void retryDisconnection(connection)}
                      >
                        {recovering.value === connection.connectionId
                          ? commonText.checking
                          : onboardingText.retryDisconnection}
                      </Button>
                    </div>
                  ))}
                </ConnectRow>
              );
            })}
          </div>
          {!connected.value && <p class="ob-personal-muted">{props.note}</p>}
          {unavailable.value && (
            <div class="ob-personal-retry">
              <p class="ob-personal-muted">{unavailable.value}</p>
              <Button
                variant="ghost"
                size="sm"
                disabled={reloading.value}
                onClick={() => void reload()}
              >
                {commonText.tryAgain}
              </Button>
            </div>
          )}
          {group.value.error && !provider.value && (
            <p role="alert" class="connect-row-error" data-analytics-private>
              {group.value.error}
            </p>
          )}
        </Rise>
        <Footer
          show={reveal.value.revealed >= 3}
          onBack={props.onBack}
          onNext={props.onNext}
          skipLabel={onboardingText.continueWithoutKind(String(props.kind))}
          onSkip={
            connected.value
              ? undefined
              : () => {
                  group.value.cancel();
                  props.onSkip?.();
                  props.onNext();
                }
          }
          nextDisabled={!connected.value || Boolean(group.value.pending || recovering.value)}
        />
        <AppAccountManager
          group={managed.value}
          suspended={Boolean(group.value.pending)}
          busy={Boolean(group.value.pending || recovering.value)}
          error={group.value.error}
          onDismissError={() => group.value.setError('')}
          onClose={() => {
            manageService.value = undefined;
          }}
          onConnect={(account, addAccount) => {
            const slug = props.providerSlugs.find((value) => value === account.slug);
            if (slug)
              connect(slug, {
                connectionId: addAccount ? undefined : account.connectionId,
                managed: true,
              });
          }}
          onDisconnect={disconnect}
          onRestoreFocus={restoreFocus}
        />
      </section>
    );
  };
});
