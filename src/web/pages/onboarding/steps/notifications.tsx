import { commonText } from '../../../strings/common';
import { onboardingText } from '../../../strings/onboarding';
import { defineView } from '../../../lib/view';
import { useNotificationChoice } from '../../../components/browser-notifications';
import { useDesktopSettings } from '../../../components/desktop-settings';
import { Ellipsis, X } from '../../../design/icons';
import { Rise } from '../../../components/motion';
import { Button } from '../../../design/ui';
import { desktopSettingsAvailable } from '../../../lib/desktop';
import type { StepProps } from '..';
import { Bubble, Footer, Messages, useReveal, type RevealStep } from '../motion';
type Choice = {
  on: boolean;
  retry?: boolean;
  tab?: boolean;
  busy: boolean;
  error: string;
  enable(): Promise<unknown>;
  dismiss(): void;
};
const sequence: RevealStep[] = [
  {
    typing: 450,
  },
  {
    wait: 200,
  },
];
const sample = onboardingText.yourMorningBriefIsReady3CallsToday;
function SampleBanner() {
  if (/Win/.test(navigator.platform))
    return (
      <div class="ob-notify-banner" data-platform="windows" aria-hidden="true">
        <span class="ob-notify-app">
          <img src="/nod-logo.png" alt="" />
          <span>{commonText.nod}</span>
          <Ellipsis size={14} />
          <X size={14} />
        </span>
        <span class="ob-notify-content">
          <img src="/nod-logo.png" alt="" />
          <span class="ob-notify-text">
            <strong>{commonText.nod}</strong>
            <span>{sample}</span>
          </span>
        </span>
      </div>
    );
  return (
    <div class="ob-notify-banner" aria-hidden="true">
      <img src="/nod-logo.png" alt="" />
      <div class="ob-notify-text">
        <span class="ob-notify-head">
          <strong>{commonText.nod}</strong>
          <span>{onboardingText.now}</span>
        </span>
        <span>{sample}</span>
      </div>
    </div>
  );
}
export function Notifications(props: StepProps) {
  return desktopSettingsAvailable() ? (
    <DesktopNotifications {...props} />
  ) : (
    <BrowserNotifications {...props} />
  );
}
const DesktopNotifications = defineView(function DesktopNotifications(props: StepProps) {
  const native = useDesktopSettings();
  return () => {
    return (
      <NotificationsStep
        {...props}
        choice={{
          on: Boolean(native.value.settings?.notifications),
          retry: !native.value.settings,
          busy: native.value.busy || native.value.loading,
          error: native.value.error,
          enable: () =>
            native.value.settings
              ? native.value
                  .save({
                    notifications: true,
                  })
                  .catch(() => {})
              : native.value.refresh(),
          dismiss() {},
        }}
      />
    );
  };
});
const BrowserNotifications = defineView(function BrowserNotifications(props: StepProps) {
  const browser = useNotificationChoice(() => props.ownerId);
  return () => {
    return (
      <NotificationsStep
        {...props}
        choice={{
          on: browser.value.enabled,
          tab: true,
          busy: browser.value.busy,
          error: browser.value.error,
          enable: () => browser.value.change(true),
          dismiss: browser.value.dismiss,
        }}
      />
    );
  };
});
const NotificationsStep = defineView(function NotificationsStep(
  props: StepProps & {
    choice: Choice;
  },
) {
  const reveal = useReveal(() => ({
    steps: sequence,
    options: {
      enabled: props.arrived === 'forward',
    },
  }));
  return () => {
    return (
      <section
        class="ob-step ob-notifications"
        onClick={reveal.value.done ? undefined : reveal.value.skip}
      >
        <Messages
          revealed={reveal.value.revealed}
          typing={reveal.value.typing}
          items={[<Bubble>{onboardingText.iKeepWorkingWhenYouStepAway}</Bubble>]}
        />
        <Rise show={reveal.value.done} className="ob-notify">
          <SampleBanner />
        </Rise>
        <Rise show={reveal.value.done} className="ob-choices">
          {props.choice.on ? (
            <Button autofocus onClick={props.onNext}>
              {commonText.continue}
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                disabled={props.choice.busy}
                onClick={() => {
                  props.choice.dismiss();
                  props.onSkip?.();
                  props.onNext();
                }}
              >
                {commonText.notNow}
              </Button>
              <Button
                disabled={props.choice.busy}
                aria-busy={props.choice.busy}
                onClick={() => void props.choice.enable()}
              >
                {props.choice.retry ? commonText.tryAgain : onboardingText.turnOnNotifications}
              </Button>
            </>
          )}
          {props.choice.error ? (
            <p class="ob-choices-error" role="alert" data-analytics-private>
              {props.choice.error}
            </p>
          ) : (
            <p class="ob-notify-note">
              {props.choice.on ? onboardingText.notificationsAreOn : onboardingText.noSound}
              {props.choice.tab && onboardingText.keepThisTabOpen}
              {onboardingText.changeItAnytimeInSettings}
            </p>
          )}
        </Rise>
        <Footer onBack={props.onBack} busy={props.choice.busy} />
      </section>
    );
  };
});
