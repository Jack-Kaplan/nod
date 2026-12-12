import { commonText } from '../../src/web/strings/common';
import { desktopText } from '../../src/web/strings/desktop';
import { setter, onMount, defineView, onChanges } from '../../src/web/lib/view';
import { shallowRef, createApp } from 'vue';

import { SetupProgress } from '../../src/web/components/setup-progress';
import { PasswordInput } from '../../src/web/design/password-input';
import { Welcome, WelcomeNote } from '../../src/web/pages/onboarding/steps/welcome';
import { OnboardingFrame } from '../../src/web/pages/onboarding/frame';
import { startupMessage, type StartupStage } from '../../src/shared/desktop-startup';
import { initializeFocusVisibility } from '../../src/web/lib/focus';
import { StartupFeedback, type StartupFeedbackDesktop } from './feedback';
import '../../src/web/theme.css';
import '../../src/web/components/motion.css';
import '../../src/web/components/setup-progress.css';
import '../../src/web/design/controls.css';
import '../../src/web/design/dialog.css';
import '../../src/web/components/data-sharing.css';
import '../../src/web/pages/onboarding/onboarding.css';
import '../../src/web/pages/onboarding/steps/welcome.css';
type RuntimeStatus = {
  phase?: string;
  stage?: StartupStage;
  message?: string;
  error?: string;
  details?: string;
  progress?: number;
  secondsLeft?: number;
  needsWsl?: boolean;
  needsStorage?: boolean;
  needsComputerReset?: boolean;
  needsRuntimeArchive?: boolean;
  needsServerConnection?: boolean;
};
type Status = RuntimeStatus & {
  remote?: boolean;
  engineReady?: boolean;
  windowError?: string;
  unlockingKeys?: boolean;
  platform?: string;
  runtime?: RuntimeStatus;
};
type Preferences = {
  theme: 'system' | 'light' | 'dark';
  resolvedTheme?: 'light' | 'dark';
};
type WelcomeChoice = {
  usageData: boolean;
  continued: boolean;
};
type Desktop = StartupFeedbackDesktop & {
  ready?(): Promise<void>;
  getSettings(): Promise<{
    welcome?: WelcomeChoice;
  }>;
  saveSettings(change: { welcome: WelcomeChoice }): Promise<{
    welcome?: WelcomeChoice;
  }>;
  status(): Promise<Status>;
  getPreferences(): Promise<Preferences>;
  getConnection(): Promise<{
    url: string;
  }>;
  saveConnection(
    connection: {
      url: string;
      token: string;
    } | null,
  ): Promise<void>;
  openConnectionSettings(): Promise<void>;
  closeConnectionSettings(): Promise<void>;
  continueOnboarding(): Promise<void>;
  prepare(options?: { retry: boolean }): Promise<Status>;
  warmup?(): Promise<void>;
  installWsl(): Promise<Status>;
  chooseComputerDirectory(): Promise<Status>;
  resetComputer(): Promise<Status>;
  showStartupLog(): Promise<void>;
  importRuntime(): Promise<Status | undefined>;
  onStatus(listener: (status: Status) => void): (() => void) | undefined;
  onPreferences(listener: (preferences: Preferences) => void): (() => void) | undefined;
};
const desktop = (
  window as Window & {
    nodDesktop?: Desktop;
  }
).nodDesktop;
const selfHostGuide = 'https://nod.n8n.io/docs/deploy/self-host/';
const cloudGuide = 'https://nod.n8n.io/docs/deploy/cloud-vm/';
const parameters = new URLSearchParams(location.search);
const firstSetup = parameters.get('firstSetup') === 'true';
document.documentElement.dataset.theme = window.matchMedia?.('(prefers-color-scheme: dark)').matches
  ? 'dark'
  : 'light';
function applyPreferences(value: Preferences) {
  document.documentElement.dataset.theme =
    value.theme === 'system'
      ? value.resolvedTheme ||
        (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
      : value.theme;
}
const OnboardingSetup = defineView(function OnboardingSetup() {
  const busy = shallowRef(false);

  const error = shallowRef('');

  const pending = shallowRef(false);
  onMount(() => {
    if (!desktop) return;
    let active = true;
    void desktop
      .getPreferences()
      .then((value) => {
        if (active) applyPreferences(value);
      })
      .catch(() => {});
    const unsubscribe = desktop.onPreferences(applyPreferences);
    return () => {
      active = false;
      unsubscribe?.();
    };
  });
  return () => {
    async function run(action: () => Promise<void>) {
      if (pending.value) return;
      pending.value = true;
      busy.value = true;
      error.value = '';
      try {
        await action();
      } catch (cause) {
        error.value =
          cause instanceof Error ? cause.message : desktopText.setupCouldNotBeOpenedTryAgain;
      } finally {
        pending.value = false;
        busy.value = false;
      }
    }
    return (
      <>
        <div class="titlebar" aria-hidden="true" />
        <OnboardingFrame
          step="welcome"
          footer={
            <div class="setup-entry-actions">
              <button
                class="server-entry"
                type="button"
                disabled={busy.value || !desktop}
                onClick={() => void run(() => desktop!.closeConnectionSettings())}
              >
                {commonText.backToNod}
              </button>
              <button
                class="server-entry"
                type="button"
                disabled={busy.value || !desktop}
                onClick={() => void run(() => desktop!.openConnectionSettings())}
              >
                {parameters.get('remote') === 'true'
                  ? commonText.changeServer
                  : desktopText.connectToAServer}
              </button>
            </div>
          }
        >
          <div class="ob-screen" inert={busy.value || !desktop} aria-busy={busy.value}>
            <Welcome
              arrived="forward"
              local={parameters.get('remote') !== 'true'}
              actionLabel={desktopText.continueSetup}
              onNext={() => {
                if (desktop) void run(() => desktop.continueOnboarding());
              }}
              onBack={() => {
                if (desktop) void run(() => desktop.closeConnectionSettings());
              }}
            />
          </div>
          {error.value && (
            <p class="ob-native-error" role="alert">
              {error.value}
            </p>
          )}
        </OnboardingFrame>
      </>
    );
  };
});
const ConnectionSetup = defineView(function ConnectionSetup() {
  const url = shallowRef('');

  const token = shallowRef('');

  const connected = shallowRef(false);

  const loading = shallowRef(true);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const pending = shallowRef(false);
  onMount(() => {
    if (!desktop) return;
    let active = true;
    void Promise.all([desktop.getConnection(), desktop.getPreferences()])
      .then(([connection, preferences]) => {
        if (!active) return;
        url.value = connection.url;
        connected.value = Boolean(connection.url);
        applyPreferences(preferences);
      })
      .catch(() => {
        if (active) error.value = desktopText.yourSavedConnectionCouldNotBeOpened;
      })
      .finally(() => {
        if (active) loading.value = false;
      });
    return () => {
      active = false;
    };
  });
  return () => {
    async function connect(local = false) {
      if (!desktop || pending.value) return;
      pending.value = true;
      busy.value = true;
      error.value = '';
      try {
        await desktop.saveConnection(
          local
            ? null
            : {
                url: url.value,
                token: token.value,
              },
        );
      } catch (cause) {
        error.value =
          cause instanceof Error ? cause.message : desktopText.yourConnectionCouldNotBeSaved;
      } finally {
        pending.value = false;
        busy.value = false;
      }
    }
    return (
      <>
        <div class="titlebar" aria-hidden="true" />
        <main class="server-setup">
          <form
            class="server-form"
            onSubmit={(event) => {
              event.preventDefault();
              void connect();
            }}
          >
            <h1>{desktopText.connectToYourServer}</h1>
            <p>{desktopText.aNodServerIsAComputerYou}</p>
            <ul class="server-modes">
              <li>
                <strong>{desktopText.onThisComputer}</strong>
                <span>{desktopText.nodRunsInThisAppTasksRun}</span>
              </li>
              <li>
                <strong>{desktopText.onAServer}</strong>
                <span>{desktopText.nodKeepsRunningWhenThisComputerIs}</span>
              </li>
            </ul>
            <label for="server-address">{commonText.serverAddress}</label>
            <input
              id="server-address"
              type="url"
              placeholder={commonText.serverExample}
              value={url.value}
              onInput={(event) => {
                url.value = (event.currentTarget as HTMLInputElement).value;
              }}
              autocomplete="url"
              spellcheck={false}
              required
              disabled={busy.value || loading.value}
              aria-describedby="server-address-help"
            />
            <p id="server-address-help" class="server-help">
              {desktopText.useTheServersHttpsAddressThroughAn}
              {commonText.tunnelExample} {desktopText.withTheTunnelsLocalPort4310By}
            </p>
            <label for="server-token">{commonText.authenticationToken}</label>
            <PasswordInput
              id="server-token"
              revealLabel={commonText.tokenName}
              type="password"
              value={token.value}
              onInput={(event) => {
                token.value = event.target.value;
              }}
              autocomplete="off"
              spellcheck={false}
              required
              disabled={busy.value || loading.value}
              aria-describedby="server-token-help"
            />
            <p id="server-token-help" class="server-help">
              {desktopText.findNodAuthTokenInTheServers}
            </p>
            {error.value && (
              <p class="server-error" role="alert">
                {error.value}
              </p>
            )}
            <button class="server-connect" type="submit" disabled={busy.value || loading.value}>
              {busy.value ? commonText.connecting : desktopText.connectAndRestartApp}
            </button>
            <p class="server-help">
              {connected.value
                ? desktopText.useThisComputerSwitchesBackToThe
                : desktopText.yourLocalAssistantStaysOnThisComputer}
            </p>
            <p class="server-help">
              {desktopText.needAServer}{' '}
              <a class="ob-link" href={selfHostGuide} target="_blank" rel="noreferrer">
                {desktopText.hostYourOwnServer}
              </a>{' '}
              {desktopText.or}{' '}
              <a class="ob-link" href={cloudGuide} target="_blank" rel="noreferrer">
                {desktopText.runNodOnACloudVm}
              </a>
              .
            </p>
            <div class="server-actions">
              <button
                type="button"
                disabled={busy.value}
                onClick={() => void desktop?.closeConnectionSettings()}
              >
                {commonText.back}
              </button>
              {connected.value && (
                <button
                  type="button"
                  disabled={busy.value || loading.value}
                  onClick={() => void connect(true)}
                >
                  {desktopText.useThisComputer}
                </button>
              )}
            </div>
          </form>
        </main>
      </>
    );
  };
});
const Startup = defineView(function Startup() {
  const status = shallowRef<Status>(
    !desktop
      ? {
          phase: 'error',
          error: desktopText.openNodToFinishSetup,
        }
      : parameters.has('unlocking')
        ? {
            phase: 'starting',
            unlockingKeys: true,
            platform: parameters.get('unlocking')!,
          }
        : {
            phase: 'preparing',
          },
  );
  const setStatus = setter(status);
  const busy = shallowRef(false);

  const recovering = shallowRef(false);

  const reportError = shallowRef('');

  const settingsError = shallowRef('');

  const welcome = shallowRef<WelcomeChoice | null>(null);

  const currentWelcome = shallowRef<WelcomeChoice | null>(null);
  const localChoiceSaved = shallowRef(false);
  const welcomeStep = shallowRef<'welcome' | 'waiting'>('welcome');

  const handingOff = shallowRef(false);

  const welcomeError = shallowRef('');

  const pending = shallowRef(false);
  const recoveryPending = shallowRef(false);
  function acceptWelcome(choice: WelcomeChoice) {
    currentWelcome.value = choice;
    welcome.value = choice;
  }
  onMount(() => {
    if (!desktop) return;
    let active = true;
    let receivedStatus = false;
    const stopStatus = desktop.onStatus((value) => {
      receivedStatus = true;
      if (active) setStatus(value);
    });
    const stopPreferences = desktop.onPreferences(applyPreferences);
    void desktop.status().then(
      (value) => {
        if (active && !receivedStatus) setStatus(value);
      },
      () => {
        if (active && !receivedStatus)
          setStatus({
            phase: 'error',
            error: desktopText.nodCouldNotStartTryAgain,
          });
      },
    );
    void Promise.all([desktop.getPreferences(), desktop.getSettings()])
      .then(([preferences, settings]) => {
        if (!active) return;
        applyPreferences(preferences);
        if (firstSetup) {
          localChoiceSaved.value = Boolean(settings.welcome);
          acceptWelcome(
            settings.welcome ?? {
              usageData: true,
              continued: false,
            },
          );
          void desktop.warmup?.().catch(() => {});
        }
      })
      .catch(() => {
        if (active) settingsError.value = desktopText.yourSavedSettingsCouldNotBeOpened;
      });
    return () => {
      active = false;
      stopStatus?.();
      stopPreferences?.();
    };
  });
  onChanges(
    () => [welcomeStep.value, status.value.engineReady],
    () => {
      if (
        welcomeStep.value !== 'waiting' ||
        !status.value.engineReady ||
        currentWelcome.value?.continued !== false
      )
        return;
      void saveWelcome({
        ...currentWelcome.value,
        continued: true,
      }).catch(() => {});
    },
  );
  async function run(action: () => Promise<Status | void>) {
    if (recoveryPending.value) return;
    recoveryPending.value = true;
    recovering.value = true;
    try {
      const value = await action();
      if (value) setStatus(value);
    } catch (cause) {
      setStatus((previous) => ({
        ...previous,
        phase: 'error',
        unlockingKeys: false,
        error: cause instanceof Error ? cause.message : desktopText.nodCouldNotStartTryAgain,
      }));
    } finally {
      recoveryPending.value = false;
      recovering.value = false;
    }
  }
  async function saveWelcome(choice: WelcomeChoice) {
    if (!desktop || pending.value) return;
    pending.value = true;
    busy.value = true;
    welcomeError.value = '';
    if (choice.continued) handingOff.value = true;
    try {
      const saved = await desktop.saveSettings({
        welcome: choice,
      });
      localChoiceSaved.value = true;
      acceptWelcome(saved.welcome ?? choice);
      if (choice.continued) await desktop.prepare();
    } catch (cause) {
      const message =
        cause instanceof Error ? cause.message : desktopText.yourChoiceCouldNotBeSavedTryAgain;
      handingOff.value = false;
      welcomeError.value = message;
      if (choice.continued)
        setStatus({
          phase: 'error',
          error: message,
        });
      throw cause;
    } finally {
      pending.value = false;
      busy.value = false;
    }
  }
  return () => {
    if (status.value.phase === 'updating')
      return (
        <>
          <div class="titlebar" aria-hidden="true" />
          <SetupProgress
            local={!status.value.remote}
            title={commonText.updatingNod}
            description={commonText.nodReopensWhenItsDone}
          />
        </>
      );
    if (
      firstSetup &&
      welcome.value &&
      welcomeStep.value !== 'waiting' &&
      (!welcome.value.continued ||
        (handingOff.value &&
          status.value.engineReady &&
          status.value.phase !== 'error' &&
          status.value.runtime?.phase !== 'error' &&
          !status.value.windowError))
    )
      return (
        <>
          <div class="titlebar" aria-hidden="true" />
          <OnboardingFrame
            step={welcomeStep.value}
            footer={
              <>
                <button
                  class="server-entry"
                  type="button"
                  onClick={() => void desktop?.openConnectionSettings()}
                >
                  {desktopText.connectToAServer}
                </button>
                <WelcomeNote />
              </>
            }
          >
            <div
              class="ob-screen"
              inert={busy.value && !handingOff.value}
              aria-busy={busy.value || handingOff.value}
            >
              <Welcome
                local
                note={false}
                usageShared={welcome.value.usageData}
                traces={{
                  enabled: false,
                  onChange: () => Promise.resolve(),
                }}
                arrived="forward"
                onBack={() => {}}
                onNext={() =>
                  void run(async () => {
                    if (!currentWelcome.value) return;
                    await saveWelcome({
                      ...currentWelcome.value,
                      continued: false,
                    });
                    welcomeStep.value = 'waiting';
                    return desktop?.prepare();
                  })
                }
              />
            </div>
            {welcomeError.value && (
              <p class="ob-native-error" role="alert">
                {welcomeError.value}
              </p>
            )}
          </OnboardingFrame>
        </>
      );
    const runtime = status.value.runtime;
    const failure: RuntimeStatus | undefined = settingsError.value
      ? {
          phase: 'error',
          error: settingsError.value,
        }
      : status.value.windowError
        ? {
            phase: 'error',
            error: status.value.windowError,
          }
        : status.value.phase === 'error' || status.value.error
          ? status.value
          : runtime?.phase === 'error'
            ? runtime
            : undefined;
    const active =
      runtime &&
      runtime.phase !== 'ready' &&
      !['starting', 'ready'].includes(status.value.phase || '')
        ? runtime
        : status.value;
    const unlocking = status.value.unlockingKeys && !failure;
    const working = busy.value || recovering.value;
    const error =
      !working && failure
        ? failure.error || failure.message || desktopText.nodCouldNotStartTryAgain
        : undefined;
    const progress =
      !failure &&
      !unlocking &&
      Number.isFinite(active.progress) &&
      active.progress! >= 0 &&
      active.progress! <= 1
        ? active.progress
        : undefined;
    const description = unlocking
      ? status.value.platform === 'darwin'
        ? desktopText.nodUsesYourMacsKeychainToProtectYour
        : desktopText.nodUsesYourSystemsSecureStorageToProtect
      : working
        ? firstSetup
          ? desktopText.preparingYourWorkspaceAndBrowser
          : desktopText.openingYourSavedWorkspace
        : error
          ? desktopText.yourProgressIsSaved
          : active.message ||
            (firstSetup
              ? desktopText.preparingYourWorkspaceAndBrowser
              : desktopText.openingYourSavedWorkspace);
    const retry = () =>
      run(async () => {
        if (!desktop) return;
        if (failure?.needsServerConnection) {
          await desktop.openConnectionSettings();
          return;
        }
        if (settingsError.value || (firstSetup && !welcome.value)) {
          const [preferences, settings] = await Promise.all([
            desktop.getPreferences(),
            desktop.getSettings(),
          ]);
          applyPreferences(preferences);
          if (firstSetup) {
            localChoiceSaved.value = Boolean(settings.welcome);
            acceptWelcome(
              settings.welcome ?? {
                usageData: true,
                continued: false,
              },
            );
          }
          settingsError.value = '';
        }
        if (firstSetup && !localChoiceSaved.value) return;
        return desktop.prepare({
          retry: true,
        });
      });
    return (
      <>
        <div class="titlebar" aria-hidden="true" />
        <SetupProgress
          local={!status.value.remote}
          footer={
            <button
              class="server-entry"
              type="button"
              onClick={() => void desktop?.openConnectionSettings()}
            >
              {desktopText.connectToAServer}
            </button>
          }
          title={
            error
              ? desktopText.nodNeedsAnotherTry
              : status.value.remote
                ? desktopText.connectingToYourServer
                : active.message || startupMessage(active.stage)
          }
          description={unlocking || error ? description : undefined}
          error={error}
          details={error ? failure?.details : undefined}
          progress={progress}
          secondsLeft={progress === undefined ? undefined : active.secondsLeft}
        >
          {failure && desktop && (
            <div class="recovery-actions">
              <button type="button" disabled={working} onClick={() => void retry()}>
                {working
                  ? commonText.tryingAgain
                  : failure.needsServerConnection
                    ? desktopText.reconnectToServer
                    : commonText.tryAgain}
              </button>
              {!failure.needsServerConnection && (
                <button
                  type="button"
                  disabled={working}
                  onClick={() => {
                    reportError.value = '';
                    void desktop.openStartupFeedback().catch((cause) => {
                      reportError.value =
                        cause instanceof Error
                          ? cause.message
                          : desktopText.theReportFormCouldNotOpen;
                    });
                  }}
                >
                  {commonText.reportBug}
                </button>
              )}
              <button
                type="button"
                disabled={working}
                onClick={() => void run(() => desktop.showStartupLog())}
              >
                {desktopText.showStartupLog}
              </button>
              {(failure.needsWsl || runtime?.needsWsl) && (
                <button
                  type="button"
                  disabled={working}
                  onClick={() => void run(() => desktop.installWsl())}
                >
                  {desktopText.installWsl}
                </button>
              )}
              {(failure.needsStorage || runtime?.needsStorage) && (
                <button
                  type="button"
                  disabled={working}
                  onClick={() => void run(() => desktop.chooseComputerDirectory())}
                >
                  {desktopText.chooseFolder}
                </button>
              )}
              {runtime?.needsComputerReset && (
                <button
                  type="button"
                  disabled={working}
                  onClick={() => void run(() => desktop.resetComputer())}
                >
                  {commonText.resetPrivateComputer}
                </button>
              )}
              {(failure.needsRuntimeArchive || runtime?.needsRuntimeArchive) && (
                <button
                  type="button"
                  disabled={working}
                  onClick={() =>
                    void run(async () => {
                      const result = await desktop.importRuntime();
                      return result?.runtime?.phase === 'ready' ? desktop.prepare() : result;
                    })
                  }
                >
                  {desktopText.chooseRuntimeFile}
                </button>
              )}
            </div>
          )}
          {reportError.value && (
            <p class="ob-native-error" role="alert">
              {reportError.value}
            </p>
          )}
        </SetupProgress>
      </>
    );
  };
});
const Setup = defineView(function Setup() {
  const feedbackOpen = shallowRef(false);

  onMount(() => {
    void desktop?.ready?.();
    return desktop?.onStartupFeedback?.(() => {
      feedbackOpen.value = true;
    });
  });
  return () => {
    const page =
      parameters.get('server') === 'true' ? (
        <ConnectionSetup />
      ) : parameters.get('onboarding') === 'true' ? (
        <OnboardingSetup />
      ) : (
        <Startup />
      );
    return (
      <>
        {page}
        {feedbackOpen.value && desktop && (
          <StartupFeedback
            desktop={desktop}
            onClose={() => {
              feedbackOpen.value = false;
            }}
          />
        )}
      </>
    );
  };
});
initializeFocusVisibility();
createApp(Setup).mount('#root');
