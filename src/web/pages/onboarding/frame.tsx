import { commonText } from '../../strings/common';
import { onboardingText } from '../../strings/onboarding';
import { defineView } from '../../lib/view';
import { computed, type VNodeChild, type Ref } from 'vue';
import { Bug } from '../../design/icons';
import { onboardingSteps, type OnboardingStep } from '../../../shared/onboarding';
import { NodGlyph } from '../../components/motion';
import { Button } from '../../design/ui';
const stepNames: Record<OnboardingStep, string> = {
  welcome: onboardingText.welcomeToNod,
  about: onboardingText.aboutYou,
  email: onboardingText.connectYourEmail,
  brain: onboardingText.connectAnAiProvider,
  notifications: onboardingText.notifications,
  privacy: onboardingText.helpImproveNod,
  join: onboardingText.stayUpToDate2,
};
export const OnboardingFrame = defineView(function OnboardingFrame(
  props: {
    step: OnboardingStep;
    steps?: readonly OnboardingStep[];
    onFeedback?(): void;
    mainRef?: Ref<HTMLElement | null>;
    footer?: VNodeChild;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const steps = computed(() => props.steps ?? onboardingSteps);
  return () => {
    const welcome = props.step === 'welcome';
    const progressSteps = steps.value.filter((item) => item !== 'welcome');
    const index = progressSteps.findIndex((item) => item === props.step);
    return (
      <div class="ob" data-step={props.step}>
        {!welcome && (
          <header class="ob-header">
            <div class="ob-brand">
              <NodGlyph mode="still" />
              <span>{commonText.nod}</span>
            </div>
            <div
              class="ob-dots"
              role="img"
              aria-label={onboardingText.stepValueOfLength(
                String(index + 1),
                String(progressSteps.length),
              )}
            >
              {progressSteps.map((dot, at) => (
                <span
                  key={dot}
                  data-state={at < index ? 'done' : at === index ? 'current' : 'next'}
                />
              ))}
            </div>
            <div class="ob-header-end">
              {props.onFeedback && (
                <Button
                  id="feedback-launcher"
                  variant="ghost"
                  size="sm"
                  className="ob-feedback"
                  onClick={props.onFeedback}
                  aria-label={commonText.reportBug}
                >
                  <Bug size={16} aria-hidden="true" />
                  <span class="ob-header-label">{commonText.reportBug}</span>
                </Button>
              )}
            </div>
          </header>
        )}
        <main class="ob-main" ref={props.mainRef} tabindex={-1} aria-label={stepNames[props.step]}>
          {renderSlotContent()}
        </main>
        {props.footer && <footer class="ob-frame-footer">{props.footer}</footer>}
      </div>
    );
  };
});
