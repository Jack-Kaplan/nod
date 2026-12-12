import { onboardingText } from '../../../strings/onboarding';
import { commonText } from '../../../strings/common';
import { setter, onChanges, defineView } from '../../../lib/view';
import { shallowRef } from 'vue';
import type { OnboardingStep } from '../../../../shared/onboarding';
import { OnboardingFrame } from '../frame';
import { Button, Notice } from '../../../design/ui';
import { analyticsForCurrentSession } from '../../../lib/analytics';
import { errorMessage } from '../../../lib/api';
import { desktopSetup, completeDesktopPreferences } from '../../../lib/desktop';
import { Messages } from '../motion';
export const DesktopPreferencesSetup = defineView(function DesktopPreferencesSetup(props: {
  onReady(): void;
  steps: readonly OnboardingStep[];
}) {
  const error = shallowRef('');

  const retry = shallowRef(0);
  const setRetry = setter(retry);
  const ready = shallowRef(props.onReady);
  onChanges(
    () => [retry.value],
    () => {
      let current = true;
      const capture = analyticsForCurrentSession();
      void desktopSetup()
        .then(async (value) => {
          if (value.preferenceStep === 'complete') return value;
          const completed = await completeDesktopPreferences();
          if (
            completed.preferenceStep === 'complete' &&
            typeof completed.launchAtLogin === 'boolean'
          )
            capture('login_item_observed', {
              login_item: completed.launchAtLogin ? 'registered' : 'not_registered',
            });
          return completed;
        })
        .then((value) => {
          if (!current) return;
          if (value.preferenceStep !== 'complete')
            throw new Error(onboardingText.nodCouldntFinishSetupTryAgain);
          ready.value();
        })
        .catch((cause) => {
          if (current) error.value = errorMessage(cause);
        });
      return () => {
        current = false;
      };
    },
  );
  return () => {
    ready.value = props.onReady;
    return (
      <OnboardingFrame step="join" steps={props.steps}>
        <section class="ob-step">
          <Messages items={[]} typing={!error.value} />
          {error.value && (
            <Notice>
              {error.value}{' '}
              <Button
                variant="ghost"
                onClick={() => {
                  error.value = '';
                  setRetry((value) => value + 1);
                }}
              >
                {commonText.tryAgain}
              </Button>
            </Notice>
          )}
        </section>
      </OnboardingFrame>
    );
  };
});
