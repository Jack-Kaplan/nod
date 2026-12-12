import { onboardingText } from '../../../strings/onboarding';
import type { RevealStep } from '../motion';
export const connectionSequence: RevealStep[] = [
  {
    typing: 500,
  },
  {
    wait: 200,
  },
  {
    wait: 200,
  },
];
export const emailCopy = {
  introduction: onboardingText.emailIntroduction,
  action: onboardingText.connectViaComposio,
  note: onboardingText.googleOrMicrosoftWillAskYouToAllow,
};
export function ComposioMark({ src = '/logos/composio.svg' }: { src?: string }) {
  return (
    <span
      class="ob-composio"
      aria-hidden="true"
      style={{
        maskImage: `url(${src})`,
        WebkitMaskImage: `url(${src})`,
      }}
    />
  );
}
