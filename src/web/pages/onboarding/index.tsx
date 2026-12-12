import { commonText } from '../../strings/common';
import { onboardingText } from '../../strings/onboarding';
import { setter, onMount, onChanges, defineView } from '../../lib/view';
import { computed, shallowRef } from 'vue';
import type { AccountUser } from '../../../shared/account';
import type { ModelsResponse } from '../../../shared/models';
import {
  onboardingSteps,
  onboardingVersion,
  type OnboardingStep,
} from '../../../shared/onboarding';
import { Button } from '../../design/ui';
import { SetupProgress } from '../../components/setup-progress';
import {
  desktopRuntimeAvailable,
  desktopRendererReady,
  desktopSettingsAvailable,
  getDesktopSettings,
} from '../../lib/desktop';
import { DesktopPreferencesSetup } from './steps/desktop-preferences';
import { useBrowserTimeZone } from '../../hooks/use-browser-time-zone';
import { modelReady } from '../../hooks/use-models';
import { usePageData } from '../../hooks/use-page-data';
import { api, ApiError, errorMessage } from '../../lib/api';
import { subscribeAppEvents } from '../../lib/app-events';
import { pageDataCache } from '../../lib/page-data-cache';
import { analyticsForCurrentSession, captureAnalytics } from '../../lib/analytics';
import { browserNotificationStatus } from '../../lib/browser-notifications';
import { clearStored, readStep, writeStep } from './storage';
import { Welcome } from './steps/welcome';
import { Brain } from './steps/brain';
import { Email } from './steps/email';
import { Privacy } from './steps/privacy';
import { About } from './steps/about';
import { Join } from './steps/join';
import { Notifications } from './steps/notifications';
import { OnboardingFrame } from './frame';
export type StepProps = {
  ownerId: string;
  arrived: 'forward' | 'back';
  quiet?: boolean;
  onNext(): void;
  onBack(): void;
  onSkip?(): void;
  nextLabel?: string;
  usageShared?: boolean;
  updatesEmail?: boolean;
  traces?: {
    enabled: boolean;
    onChange(enabled: boolean): Promise<void>;
  };
};
const screens: Record<
  OnboardingStep,
  (props: StepProps, ctx: import('vue').SetupContext) => import('vue').VNodeChild
> = {
  welcome: Welcome,
  about: About,
  email: Email,
  brain: Brain,
  notifications: Notifications,
  privacy: Privacy,
  join: Join,
};
function notificationsOff(ownerId: string) {
  if (desktopSettingsAvailable()) return true;
  const status = browserNotificationStatus(ownerId);
  return status.available && status.permission !== 'denied' && !status.enabled;
}
function mineEmail() {
  void api('/api/onboarding/suggestions', {
    method: 'POST',
    body: '{}',
  }).catch(() => {});
}
type SetupStep = OnboardingStep | 'preferences';
export const Onboarding = defineView(function Onboarding(props: {
  user: AccountUser;
  onComplete(): Promise<void>;
  onFeedback?(): void;
  usageShared?: boolean;
  updatesEmail?: boolean;
  traces?: boolean;
  onTraces?(enabled: boolean): Promise<void>;
}) {
  const usageShared = computed(() => props.usageShared ?? false);
  const updatesEmail = computed(() => props.updatesEmail ?? false);
  useBrowserTimeZone();
  const desktop = computed(() => desktopRuntimeAvailable());
  const privacy = computed(
    () => usageShared.value || (props.traces !== undefined && Boolean(props.onTraces)),
  );
  const models = usePageData<ModelsResponse>('/api/models');
  const position = shallowRef<{
    step: SetupStep;
    arrived: StepProps['arrived'];
    quiet?: boolean;
  }>(
    (() => {
      const url = new URL(window.location.href);
      const replay = url.searchParams.get('replay') === '1';
      const nativePreferences =
        desktop.value && url.searchParams.get('preferences') === 'required' && !replay;
      const welcomed = desktop.value && url.searchParams.get('welcome') === 'complete' && !replay;
      if (replay) {
        clearStored();
        url.searchParams.delete('replay');
      }
      if (welcomed) url.searchParams.delete('welcome');
      if (nativePreferences) url.searchParams.delete('preferences');
      if (replay || welcomed || nativePreferences)
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
      const stored = readStep<{
        owner: string;
        step: string;
        version?: number;
      }>();
      const savedStep = stored?.step;
      const step: SetupStep = nativePreferences
        ? 'preferences'
        : stored?.owner === props.user.id &&
            stored.version === onboardingVersion &&
            (onboardingSteps.includes(savedStep as OnboardingStep) ||
              (desktop.value && savedStep === 'preferences')) &&
            savedStep !== 'welcome'
          ? (savedStep as SetupStep)
          : welcomed
            ? 'email'
            : 'welcome';
      if (step === 'welcome') clearStored();
      return {
        step,
        arrived: 'forward',
        quiet: welcomed && step === 'email',
      };
    })(),
  );
  const setPosition = setter(position);
  const group = computed(() => position.value);
  const askNotifications = shallowRef(notificationsOff(props.user.id));

  const step = computed(() =>
    position.value.step === 'notifications' && !askNotifications.value
      ? privacy.value
        ? 'privacy'
        : 'join'
      : position.value.step === 'privacy' && !privacy.value
        ? 'join'
        : position.value.step,
  );
  const index = computed(() =>
    step.value === 'preferences' ? onboardingSteps.length : onboardingSteps.indexOf(step.value),
  );
  const finishing = shallowRef(0);
  const setFinishing = setter(finishing);
  const completionFailed = shallowRef(false);

  const error = shallowRef('');

  const missing = shallowRef<'brain' | 'email' | null>(null);

  const skipModelStep = shallowRef<boolean | null>(null);
  const setSkipModelStep = setter(skipModelStep);
  const steps = computed(() =>
    onboardingSteps.filter(
      (item) =>
        (item !== 'brain' || skipModelStep.value !== true) &&
        (item !== 'notifications' || askNotifications.value) &&
        (item !== 'privacy' || privacy.value),
    ),
  );
  const mining = shallowRef(false);

  const emailSkipped = shallowRef(false);
  const active = shallowRef(false);
  const initialModelsChecked = shallowRef(false);
  const main = shallowRef<HTMLElement | null>(null);
  const viewed = shallowRef<{
    owner: string;
    step: OnboardingStep;
    direction: StepProps['arrived'];
  } | null>(null);
  onMount(() => {
    desktopRendererReady();
  });
  onChanges(
    () => [props.user.id],
    () => {
      if (!desktopSettingsAvailable() || position.value.step === 'preferences') return;
      let current = true;
      void getDesktopSettings()
        .then((settings) => {
          if (current && settings.notifications) askNotifications.value = false;
        })
        .catch(() => {});
      return () => {
        current = false;
      };
    },
  );
  onChanges(
    () => [step.value],
    () => {
      if (step.value !== position.value.step)
        setPosition({
          step: step.value,
          arrived: group.value.arrived,
        });
    },
  );
  onChanges(
    () => [props.user.id],
    () =>
      subscribeAppEvents(props.user.id, {
        open: () => pageDataCache.revalidateActive('/api/models'),
        error() {},
        message: (event) => {
          if (JSON.parse(event.data).type === 'refresh')
            pageDataCache.revalidateActive('/api/models');
        },
      }),
  );
  onChanges(
    () => [step.value, props.user.id],
    () => {
      writeStep({
        owner: props.user.id,
        step: step.value,
        version: onboardingVersion,
      });
      if (
        step.value !== 'preferences' &&
        (viewed.value?.owner !== props.user.id ||
          viewed.value.step !== step.value ||
          viewed.value.direction !== group.value.arrived)
      ) {
        viewed.value = {
          owner: props.user.id,
          step: step.value,
          direction: group.value.arrived,
        };
        captureAnalytics('onboarding_step_viewed', {
          step: step.value,
          direction: group.value.arrived,
        });
      }
    },
  );
  onChanges(
    () => [step.value, props.user.id, usageShared.value],
    () => {
      if (step.value !== 'privacy') return;
      void api('/api/account/model-setup', {
        method: 'POST',
        body: '{}',
      }).catch(() => {});
    },
  );
  onChanges(
    () => [step.value, props.user.id],
    () => {
      if (main.value) {
        main.value.scrollTop = 0;
        main.value.focus({
          preventScroll: true,
        });
      }
    },
  );
  onChanges(
    () => [props.user.id],
    () => {
      let current = true;
      void pageDataCache
        .refresh('/api/models')
        .then(() => {
          if (!current) return;
          const latest = pageDataCache.getSnapshot<ModelsResponse>('/api/models');
          const ready = !latest.error && modelReady(latest.data) && !latest.data?.selectionIssue;
          const settled = ready && !latest.data?.selectionChecking;
          initialModelsChecked.value = true;
          setSkipModelStep(settled);
          if (!ready && index.value > onboardingSteps.indexOf('brain'))
            setPosition({
              step: 'brain',
              arrived: 'forward',
            });
          if (settled)
            setPosition((position) =>
              position.step === 'brain'
                ? {
                    step: 'notifications',
                    arrived: 'forward',
                  }
                : position,
            );
        })
        .catch(() => {
          if (current) setSkipModelStep(false);
        });
      return () => {
        current = false;
      };
    },
  );
  onChanges(
    () => [models.value.data],
    () => {
      if (!initialModelsChecked.value || !models.value.data) return;
      const ready = modelReady(models.value.data) && !models.value.data.selectionIssue;
      const settled = ready && !models.value.data.selectionChecking;
      setSkipModelStep((previous) =>
        index.value < onboardingSteps.indexOf('brain') ? settled : previous !== false && ready,
      );
    },
  );
  onChanges(
    () => [props.user.id],
    () => {
      active.value = true;
      return () => {
        active.value = false;
      };
    },
  );
  onChanges(
    () => [finishing.value],
    () => {
      if (!finishing.value) return;
      const capture = analyticsForCurrentSession();
      props
        .onComplete()
        .then(() => {
          clearStored();
        })
        .catch((cause) => {
          capture('ui_error', {
            area: 'onboarding',
            action: 'save',
          });
          if (active.value) {
            completionFailed.value = true;
            error.value = errorMessage(cause);
            missing.value =
              cause instanceof ApiError && (cause.step === 'brain' || cause.step === 'email')
                ? cause.step
                : null;
          }
        });
    },
  );
  return () => {
    const activeMissing = missing.value;
    function retry() {
      error.value = '';
      completionFailed.value = false;
      setFinishing((attempt) => attempt + 1);
    }
    function go(offset: 1 | -1) {
      let at = index.value + offset;
      while (onboardingSteps[at] && !steps.value.includes(onboardingSteps[at])) at += offset;
      const next = onboardingSteps[at];
      if (next) {
        error.value = '';
        completionFailed.value = false;
        setPosition({
          step: next,
          arrived: offset > 0 ? 'forward' : 'back',
        });
      }
    }
    function skipped() {
      if (step.value === 'email') emailSkipped.value = true;
      if (step.value === 'email' || step.value === 'notifications')
        captureAnalytics('onboarding_step_skipped', {
          step: step.value,
        });
    }
    function next() {
      if (step.value === 'email') {
        mining.value = !emailSkipped.value;
        emailSkipped.value = false;
      }
      if (step.value === 'about' && mining.value) mineEmail();
      if (step.value === 'brain' && mining.value) mineEmail();
      if (step.value !== 'join' && step.value !== 'preferences') return void go(1);
      if (desktop.value && step.value === 'join')
        return setPosition({
          step: 'preferences',
          arrived: 'forward',
        });
      if (finishing.value) return;
      retry();
    }
    if (finishing.value && !completionFailed.value)
      return <SetupProgress title={onboardingText.gettingReady} />;
    if (finishing.value) {
      return (
        <SetupProgress
          title={onboardingText.setupNeedsAnotherTry}
          description={onboardingText.yourProgressIsSaved}
          error={error.value}
        >
          {activeMissing ? (
            <Button
              variant="outline"
              onClick={() => {
                setFinishing(0);
                completionFailed.value = false;
                error.value = '';
                missing.value = null;
                setPosition({
                  step: activeMissing,
                  arrived: 'back',
                });
              }}
            >
              {activeMissing === 'brain'
                ? onboardingText.connectAnAiProvider
                : onboardingText.connectGmail}
            </Button>
          ) : (
            <Button variant="outline" onClick={retry}>
              {commonText.tryAgain}
            </Button>
          )}
        </SetupProgress>
      );
    }
    if (step.value === 'preferences')
      return <DesktopPreferencesSetup onReady={next} steps={steps.value} />;
    const Screen = screens[step.value];
    return (
      <OnboardingFrame
        step={step.value}
        steps={steps.value}
        onFeedback={props.onFeedback}
        mainRef={main}
      >
        <div
          class="ob-screen"
          inert={Boolean(finishing.value)}
          aria-busy={Boolean(finishing.value)}
        >
          <Screen
            key={step.value}
            ownerId={props.user.id}
            arrived={group.value.arrived}
            quiet={position.value.quiet}
            onNext={next}
            onBack={() => void go(-1)}
            onSkip={skipped}
            nextLabel={
              !desktop.value && step.value === 'join' ? onboardingText.startChatting : undefined
            }
            usageShared={usageShared.value}
            updatesEmail={updatesEmail.value}
            traces={
              (step.value === 'privacy' || step.value === 'welcome') &&
              props.traces !== undefined &&
              props.onTraces
                ? {
                    enabled: props.traces,
                    onChange: props.onTraces,
                  }
                : undefined
            }
          />
        </div>
      </OnboardingFrame>
    );
  };
});
