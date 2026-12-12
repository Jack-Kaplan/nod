import { commonText } from './strings/common';
import { workspaceText } from './strings/workspace';
import { onChanges, setter, onMount, defineView, Suspense } from './lib/view';
import { shallowRef, computed, defineAsyncComponent } from 'vue';
import { botIdOf } from './lib/bots';
import type { WorkspaceProps } from './workspace';
import { useAppState } from './hooks/use-app-state';
import { useBrowserNotifications } from './hooks/use-browser-notifications';
import { Button, Notice } from './design/ui';
import { SetupProgress } from './components/setup-progress';
import { ServerAccess } from './components/server-access';
import { ComputerNotice } from './components/computer-notice';
import { DesktopUpdateToast } from './components/desktop-update-toast';
import { SleepNotice } from './components/sleep-notice';
import { createFeedbackCapture } from './lib/feedback-capture';
import { navigate, replaceNavigation, sidebarItems, subscribeNavigation } from './lib/navigation';
import { appPagePath, preparedWorkId } from '../shared/app-links';
import { readUiPreference, writeUiPreference } from './lib/ui-preferences';
import type { AccountUpdate, SessionResponse } from '../shared/account';
import type { useSession } from './hooks/use-session';
import { isSettingsPage, settingsSections } from './lib/settings-sections';
import { capturePageview } from './lib/analytics';
import type { AccountControls, AccountTab } from './components/account-menu';
import { finishOnboarding } from './lib/onboarding';
import {
  desktopRuntimeAvailable,
  desktopSettingsAvailable,
  desktopRendererReady,
  onFeedbackRequested,
  subscribeDesktopSettings,
  subscribeDesktopNavigation,
  subscribeDesktopStatus,
  desktopStatus,
} from './lib/desktop';

export const FeedbackDialog = defineAsyncComponent(() =>
  Promise.all([import('./components/feedback'), import('./components/feedback.css')]).then(
    ([m]) => m.FeedbackDialog,
  ),
);
const Payment = defineAsyncComponent(() => import('./pages/payment').then((m) => m.Payment));
const BrowserWindow = defineAsyncComponent(() =>
  import('./pages/browser').then((m) => m.BrowserWindow),
);
const Privacy = defineAsyncComponent(() => import('./pages/privacy').then((m) => m.Privacy));
const Onboarding = defineAsyncComponent(() =>
  import('./pages/onboarding').then((m) => m.Onboarding),
);
const AccountSettings = defineAsyncComponent(() => import('./pages/settings'));
const SurveyCard = defineAsyncComponent(() =>
  import('./components/survey-card').then((m) => m.SurveyCard),
);

const WorkspaceView = defineAsyncComponent(() => import('./workspace'));
const Workspace = defineView(function Workspace(props: WorkspaceProps) {
  const appState = useAppState(() => props.session.user!.id);
  useBrowserNotifications(() => ({ ownerId: props.session.user!.id, state: appState.value.state }));
  return () => (
    <Suspense fallback={<SetupProgress title={workspaceText.openingNod} />}>
      <WorkspaceView {...props} appState={appState} />
    </Suspense>
  );
});

function replayingOnboarding(path: string) {
  return (import.meta.env?.DEV === true || desktopSettingsAvailable()) && path === '/onboarding';
}
const BrowserNotificationWindow = defineView(function BrowserNotificationWindow(props: {
  ownerId: string;
  onFocusMessage(messageId: string): void;
}) {
  const ownerState = useAppState(() => props.ownerId);
  useBrowserNotifications(() => ({ ownerId: props.ownerId, state: ownerState.value.state }));
  onChanges(
    () => [props.onFocusMessage],
    () => {
      const focusMessage = (event: Event) => {
        const detail = (
          event as CustomEvent<{
            messageId?: unknown;
          }>
        ).detail;
        if (typeof detail?.messageId === 'string') {
          props.onFocusMessage(detail.messageId);
          navigate('/');
        }
      };
      window.addEventListener('nod:focus-message', focusMessage);
      return () => window.removeEventListener('nod:focus-message', focusMessage);
    },
  );
  return () => <BrowserWindow />;
});
const AuthenticatedApp = defineView(function AuthenticatedApp(props: {
  path: string;
  session: SessionResponse;
  saving: boolean;
  onAccountUpdate(change: AccountUpdate): Promise<void>;
  feedbackRequest: number;
  onFeedbackHandled(): void;
}) {
  const feedbackDiscoveryKey = computed(
    () => `nod.feedback.discovery.${props.session.user!.id}` as const,
  );
  const feedbackDiscovery = shallowRef(readUiPreference(feedbackDiscoveryKey.value) === 'pending');

  const dismissFeedbackDiscovery = () => {
    writeUiPreference(feedbackDiscoveryKey.value, 'dismissed');
    feedbackDiscovery.value = false;
  };
  const feedbackOpen = shallowRef(false);
  const setFeedbackOpen = setter(feedbackOpen);
  const feedbackMounted = shallowRef(false);

  onChanges(
    () => [feedbackOpen.value],
    () => {
      if (feedbackOpen.value) feedbackMounted.value = true;
    },
  );
  const feedbackScreenshot = shallowRef<File | null>(null);

  const draftCapture = computed(() => createFeedbackCapture(props.session.user!.id));
  const feedbackCapture = shallowRef<Promise<File | null> | null>(null);
  const feedbackTrigger = shallowRef<HTMLElement | null>(null);
  const openFeedback = async (event?: MouseEvent) => {
    if (feedbackOpen.value || feedbackCapture.value) return;
    dismissFeedbackDiscovery();
    const trigger = event?.currentTarget ?? document.activeElement;
    feedbackTrigger.value =
      trigger instanceof HTMLElement && trigger !== document.body ? trigger : null;
    const capture = draftCapture.value.capture();
    feedbackCapture.value = capture;
    const screenshot = await capture;
    if (feedbackCapture.value !== capture) return;
    feedbackCapture.value = null;
    feedbackScreenshot.value = screenshot;
    setFeedbackOpen(true);
  };
  onChanges(
    () => [props.session.user!.id],
    () => {
      setFeedbackOpen(false);
      feedbackScreenshot.value = null;
      return () => {
        feedbackCapture.value = null;
      };
    },
  );
  onChanges(
    () => [props.feedbackRequest, props.onFeedbackHandled],
    () => {
      if (!props.feedbackRequest) return;
      openFeedback();
      props.onFeedbackHandled();
    },
  );
  const settingsOpen = computed(() => isSettingsPage(props.path));
  const settingsMounted = shallowRef(settingsOpen.value);

  onChanges(
    () => [settingsOpen.value],
    () => {
      if (settingsOpen.value) settingsMounted.value = true;
    },
  );
  const inSettingsArea = computed(
    () => settingsOpen.value || props.path === '/usage' || props.path === '/vault',
  );
  const settingsReturn = shallowRef<{
    path: string;
    trigger: HTMLElement | null;
  }>({
    path: inSettingsArea.value || props.path === '/memory' ? '/' : props.path,
    trigger: null,
  });
  onChanges(
    () => [props.path, inSettingsArea.value],
    () => {
      if (!inSettingsArea.value && props.path !== '/memory')
        settingsReturn.value = {
          path: props.path,
          trigger: null,
        };
    },
  );
  const browserNotificationTarget = shallowRef<string>();
  const setBrowserNotificationTarget = setter(browserNotificationTarget);
  const memorySource = shallowRef(false);

  onChanges(
    () => [props.path],
    () => {
      if (props.path !== '/' && !botIdOf(props.path)) memorySource.value = false;
    },
  );
  onMount(() => {
    const focus = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          source?: unknown;
        }>
      ).detail;
      if (detail?.source !== 'memory') memorySource.value = false;
    };
    window.addEventListener('nod:focus-message', focus);
    return () => window.removeEventListener('nod:focus-message', focus);
  });
  const finishingOnboarding = shallowRef(false);

  const onboarding = computed(
    () =>
      finishingOnboarding.value ||
      !props.session.settings!.onboardingCompleted ||
      replayingOnboarding(props.path),
  );
  onChanges(
    () => [onboarding.value, props.path],
    () => {
      if (
        !onboarding.value ||
        props.path === '/browser' ||
        /^\/payments\/[^/]+\/?$/.test(props.path)
      )
        desktopRendererReady();
    },
  );
  const settingsRequest = shallowRef(0);
  const setSettingsRequest = setter(settingsRequest);
  const settingsTab = computed<AccountTab>(
    () => settingsSections.find((section) => section.path === props.path)?.id ?? 'general',
  );
  const settingsPath = (tab: AccountTab) =>
    settingsSections.find((section) => section.id === tab)?.path ?? '/settings';
  const openSettings = (tab: AccountTab, trigger?: HTMLElement) => {
    const current = window.location.pathname;
    if (
      !isSettingsPage(current) &&
      current !== '/usage' &&
      current !== '/vault' &&
      current !== '/memory'
    )
      settingsReturn.value = {
        path: current,
        trigger:
          trigger ??
          (document.activeElement instanceof HTMLElement && document.activeElement !== document.body
            ? document.activeElement
            : null),
      };
    setSettingsRequest((current) => current + 1);
    navigate(settingsPath(tab));
  };
  const openPage = (value: string, trigger?: HTMLElement) => {
    const destination = appPagePath(value);
    if (!destination) return;
    if (isSettingsPage(destination))
      openSettings(
        settingsSections.find((section) => section.path === destination)?.id ?? 'general',
        trigger,
      );
    else {
      navigate(destination);
      window.requestAnimationFrame(() => document.getElementById('workspace')?.focus());
    }
  };
  onMount(() =>
    subscribeDesktopSettings((section) =>
      openSettings(section === 'models' ? 'models' : 'general'),
    ),
  );
  const pendingDesktopPage = shallowRef<string | null>(null);
  onChanges(
    () => [onboarding.value],
    () => {
      if (!onboarding.value && pendingDesktopPage.value) {
        const destination = pendingDesktopPage.value;
        pendingDesktopPage.value = null;
        openPage(destination);
      }
      return subscribeDesktopNavigation((path) => {
        const destination = appPagePath(path);
        if (!destination) return;
        if (onboarding.value) {
          if (destination !== '/apps') pendingDesktopPage.value = destination;
        } else openPage(destination);
      });
    },
  );
  onChanges(
    () => [props.path, props.session.settings!.onboardingCompleted],
    () => {
      if (props.path !== '/memory' || !props.session.settings!.onboardingCompleted) return;
      replaceNavigation('/settings/memory');
    },
  );
  onMount(() => {
    const openAppLink = (event: MouseEvent) => {
      const link =
        event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]');
      if (
        !link ||
        event.defaultPrevented ||
        event.button ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey ||
        link.hasAttribute('download') ||
        (link.target && link.target !== '_self')
      )
        return;
      const url = new URL(link.href);
      if (url.origin !== window.location.origin || url.search || url.hash) return;
      const destination = appPagePath(url.pathname);
      if (!destination) return;
      event.preventDefault();
      openPage(destination, link);
    };
    document.addEventListener('click', openAppLink);
    return () => document.removeEventListener('click', openAppLink);
  });
  onChanges(
    () => [settingsOpen.value],
    () => {
      if (!desktopSettingsAvailable()) return;
      const shortcut = (event: KeyboardEvent) => {
        const modifier = /Mac|iPhone|iPad/.test(navigator.platform)
          ? event.metaKey && !event.ctrlKey
          : event.ctrlKey && !event.metaKey;
        if (
          !modifier ||
          event.key !== ',' ||
          event.altKey ||
          event.shiftKey ||
          event.repeat ||
          event.isComposing ||
          event.defaultPrevented
        )
          return;
        if (
          document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]') &&
          !settingsOpen.value
        )
          return;
        event.preventDefault();
        if (!settingsOpen.value) openSettings('general');
      };
      window.addEventListener('keydown', shortcut);
      return () => window.removeEventListener('keydown', shortcut);
    },
  );
  return () => {
    const account: AccountControls = {
      user: props.session.user!,
      theme: props.session.settings!.theme,
      usageData: props.session.settings!.usageData,
      traces: props.session.capabilities.traces ? props.session.settings!.traces : undefined,
      teamBotsNotified: props.session.settings!.teamBotsNotified,
      teamBotsDismissed: props.session.settings!.teamBotsDismissed,
      botsIntroSeen: props.session.settings!.botsIntroSeen,
      saving: props.saving,
      onSettings: openSettings,
      onTheme: (theme) =>
        props.onAccountUpdate({
          theme,
        }),
      onUsageData: (usageData) =>
        props.onAccountUpdate({
          usageData,
        }),
      onTraces: (traces) =>
        props.onAccountUpdate({
          traces,
        }),
      onTeamBotsNotify: () =>
        props.onAccountUpdate({
          teamBotsNotified: true,
        }),
      onTeamBotsDismiss: () =>
        props.onAccountUpdate({
          teamBotsDismissed: true,
        }),
      onBotsIntroSeen: () =>
        props.onAccountUpdate({
          botsIntroSeen: true,
        }),
    };
    const allowed = props.path !== '/browser' || props.session.capabilities.developer;
    const payment = /^\/payments\/([^/]+)\/?$/.exec(props.path);
    return (
      <>
        {!allowed ? (
          <main class="empty-state">
            <h1>{workspaceText.thisPageIsntHere}</h1>
            <Button variant="outline" onClick={() => navigate('/')}>
              {commonText.backToChat}
            </Button>
          </main>
        ) : props.path === '/browser' ? (
          <Suspense fallback={null}>
            {desktopSettingsAvailable() ? (
              <BrowserWindow />
            ) : (
              <BrowserNotificationWindow
                key={props.session.user!.id}
                ownerId={props.session.user!.id}
                onFocusMessage={setBrowserNotificationTarget}
              />
            )}
          </Suspense>
        ) : payment ? (
          <Suspense fallback={null}>
            <Payment key={payment[1]} id={payment[1]} />
          </Suspense>
        ) : onboarding.value ? (
          <Suspense fallback={<SetupProgress title={workspaceText.openingNod} />}>
            <Onboarding
              user={props.session.user!}
              onFeedback={openFeedback}
              usageShared={Boolean(props.session.analytics?.enabled)}
              updatesEmail={props.session.capabilities.updatesEmail}
              traces={account.traces}
              onTraces={account.onTraces}
              onComplete={async () => {
                finishingOnboarding.value = true;
                await finishOnboarding(props.session.settings!.onboardingCompleted, () =>
                  props.onAccountUpdate({
                    onboardingCompleted: true,
                  }),
                );
                pendingDesktopPage.value = null;
                replaceNavigation('/');
                finishingOnboarding.value = false;
              }}
            />
          </Suspense>
        ) : (
          <>
            {Boolean(props.session.analytics?.enabled && props.session.analytics?.surveys) && (
              <Suspense fallback={null}>
                <SurveyCard />
              </Suspense>
            )}
            <Workspace
              path={props.path}
              session={props.session}
              account={account}
              initialFocusMessageId={browserNotificationTarget.value}
              onFocusMessageHandled={() => setBrowserNotificationTarget(undefined)}
              onReturnToMemory={memorySource.value ? () => openSettings('memory') : undefined}
              settings={
                (settingsMounted.value || settingsOpen.value) && (
                  <AccountSettings
                    account={account}
                    open={settingsOpen.value}
                    initialTab={settingsTab.value}
                    openRequest={settingsRequest.value}
                    onOpenSource={(messageId, botId) => {
                      memorySource.value = true;
                      window.dispatchEvent(
                        new CustomEvent('nod:focus-message', {
                          detail: {
                            messageId,
                            source: 'memory',
                            ...(botId
                              ? {
                                  botId,
                                }
                              : {}),
                          },
                        }),
                      );
                    }}
                    onOpenChange={(open) => {
                      if (!open) {
                        const previous = settingsReturn.value;
                        navigate(previous.path);
                        window.requestAnimationFrame(() => {
                          if (window.location.pathname !== previous.path) return;
                          if (
                            previous.trigger?.isConnected &&
                            !previous.trigger.closest('[hidden], [inert]')
                          ) {
                            previous.trigger.focus({
                              preventScroll: true,
                            });
                            if (document.activeElement === previous.trigger) return;
                          }
                          const composer =
                            previous.path === '/'
                              ? document.querySelector<HTMLElement>(
                                  '.composer-editor[contenteditable="true"]',
                                )
                              : null;
                          (composer ?? document.getElementById('workspace'))?.focus({
                            preventScroll: true,
                          });
                        });
                      }
                    }}
                    onReplayOnboarding={
                      import.meta.env?.DEV === true && !desktopSettingsAvailable()
                        ? () => navigate('/onboarding?replay=1')
                        : undefined
                    }
                  />
                )
              }
              onFeedback={openFeedback}
              onDismissFeedbackDiscovery={
                feedbackDiscovery.value && !feedbackOpen.value && !settingsOpen.value
                  ? dismissFeedbackDiscovery
                  : undefined
              }
            />
          </>
        )}
        {(feedbackMounted.value || feedbackOpen.value) && (
          <Suspense fallback={null}>
            <FeedbackDialog
              key={props.session.user!.id}
              ownerId={props.session.user!.id}
              screenshot={feedbackScreenshot.value}
              onDraftCleared={draftCapture.value.reset}
              open={feedbackOpen.value}
              onOpenChange={setFeedbackOpen}
              returnFocus={() =>
                feedbackTrigger.value?.isConnected
                  ? feedbackTrigger.value
                  : document.getElementById('feedback-launcher')
              }
            />
          </Suspense>
        )}
      </>
    );
  };
});
const AccountApp = defineView(function AccountApp(props: {
  sessionState: ReturnType<typeof useSession>['value'];
  path: string;
  setPath(path: string): void;
  feedbackRequest: number;
  onFeedbackHandled(): void;
}) {
  const group = computed(() => props.sessionState);
  onChanges(
    () => [props.sessionState.loading, group.value.session?.user, group.value.session?.settings],
    () => {
      if (
        !props.sessionState.loading &&
        (!group.value.session?.user || !group.value.session.settings)
      )
        desktopRendererReady();
    },
  );
  onChanges(
    () => [props.path, props.sessionState.loading, group.value.session],
    () => {
      if (props.sessionState.loading || !group.value.session?.user) return;
      const secure = /^\/payments\/[^/]+\/?$/.test(props.path) || props.path === '/browser';
      if (props.path === '/memory' && group.value.session.settings?.onboardingCompleted) return;
      capturePageview(
        (!group.value.session.settings?.onboardingCompleted || replayingOnboarding(props.path)) &&
          !secure
          ? '/onboarding'
          : props.path === '/onboarding'
            ? '/'
            : (secure &&
                  (props.path !== '/browser' || group.value.session.capabilities.developer)) ||
                isSettingsPage(props.path) ||
                sidebarItems.some((item) => item.path === props.path) ||
                botIdOf(props.path) ||
                preparedWorkId(props.path)
              ? props.path
              : '/not-found',
      );
    },
  );
  onChanges(
    () => [
      props.sessionState.loading,
      group.value.session?.user?.id,
      group.value.session?.settings?.onboardingCompleted,
      props.path,
    ],
    () => {
      if (props.sessionState.loading || !group.value.session?.user || !group.value.session.settings)
        return;
      const secure = /^\/payments\/[^/]+\/?$/.test(props.path) || props.path === '/browser';
      const next =
        !group.value.session.settings.onboardingCompleted && !secure
          ? '/onboarding'
          : props.path === '/onboarding' && !replayingOnboarding(props.path)
            ? '/'
            : null;
      if (next && next !== props.path) {
        window.history.replaceState(null, '', next);
        props.setPath(next);
      }
    },
  );
  return () => {
    if (props.sessionState.locked)
      if (!desktopSettingsAvailable())
        return <ServerAccess onConnected={props.sessionState.refresh} />;
      else
        return (
          <main class="initial-loading">
            <Notice>
              {props.path !== '/'
                ? workspaceText.thisPageNeedsAnUpdatedDesktopApp
                : workspaceText.nodCouldNotConfirmYourDesktopSession}
            </Notice>
            <div class="notice-actions">
              {props.path !== '/' && (
                <Button
                  variant="outline"
                  onClick={() => {
                    window.history.replaceState(null, '', '/');
                    props.setPath('/');
                    void props.sessionState.refresh();
                  }}
                >
                  {commonText.backToChat}
                </Button>
              )}
              <Button variant="outline" onClick={() => void props.sessionState.refresh()}>
                {commonText.tryAgain}
              </Button>
            </div>
          </main>
        );
    if (props.sessionState.loading) return <SetupProgress title={workspaceText.openingNod} />;
    if (!group.value.session?.user || !group.value.session.settings)
      return (
        <main class="initial-loading">
          <Notice>{props.sessionState.error || workspaceText.nodCouldNotBeOpened}</Notice>
          <Button variant="outline" onClick={() => void props.sessionState.refresh()}>
            {commonText.tryAgain}
          </Button>
        </main>
      );
    const key = `${group.value.session.user.id}:${props.sessionState.epoch}`;
    return (
      <AuthenticatedApp
        key={key}
        path={props.path === '/onboarding' && !replayingOnboarding(props.path) ? '/' : props.path}
        session={group.value.session}
        saving={props.sessionState.mutating}
        onAccountUpdate={props.sessionState.update}
        feedbackRequest={props.feedbackRequest}
        onFeedbackHandled={props.onFeedbackHandled}
      />
    );
  };
});
export const App = defineView(function App(props: {
  sessionState: ReturnType<typeof useSession>['value'];
}) {
  const path = shallowRef(window.location.pathname);
  const setPath = setter(path);
  const feedbackRequest = shallowRef(0);
  const setFeedbackRequest = setter(feedbackRequest);
  const updating = shallowRef(false);

  onMount(() => {
    let received = false;
    const stop = subscribeDesktopStatus((status) => {
      received = true;
      updating.value = status.phase === 'updating';
    });
    void desktopStatus()
      ?.then((status) => {
        if (!received) updating.value = status.phase === 'updating';
      })
      .catch(() => {});
    return stop;
  });
  onMount(() => {
    const sync = () => setPath(window.location.pathname);
    const stop = subscribeNavigation(sync);
    sync();
    return stop;
  });
  const sessionReady = computed(
    () => !props.sessionState.loading && Boolean(props.sessionState.session?.user),
  );
  onChanges(
    () => [sessionReady.value],
    () => {
      if (!sessionReady.value) return;
      return onFeedbackRequested(() => {
        if (/^\/privacy\/?$/.test(window.location.pathname)) navigate('/');
        setFeedbackRequest((value) => value + 1);
      });
    },
  );
  return () => {
    return (
      <>
        {desktopSettingsAvailable() && <div class="desktop-titlebar" aria-hidden="true" />}
        {updating.value ? (
          <SetupProgress
            title={commonText.updatingNod}
            description={commonText.nodReopensWhenItsDone}
          />
        ) : /^\/privacy\/?$/.test(path.value) ? (
          <Suspense fallback={null}>
            <Privacy />
          </Suspense>
        ) : (
          <AccountApp
            sessionState={props.sessionState}
            path={path.value}
            setPath={setPath}
            feedbackRequest={feedbackRequest.value}
            onFeedbackHandled={() => setFeedbackRequest(0)}
          />
        )}
        {desktopSettingsAvailable() && !updating.value && (
          <div class="desktop-toasts">
            {desktopRuntimeAvailable() && <ComputerNotice />}
            {desktopRuntimeAvailable() && <SleepNotice />}
            <DesktopUpdateToast />
          </div>
        )}
      </>
    );
  };
});
