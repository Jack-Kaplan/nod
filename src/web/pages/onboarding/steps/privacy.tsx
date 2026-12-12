import { commonText } from '../../../strings/common';
import { onboardingText } from '../../../strings/onboarding';
import { defineView } from '../../../lib/view';
import { computed, shallowRef } from 'vue';
import { DataSharing } from '../../../components/data-sharing';
import { Rise } from '../../../components/motion';
import { Button } from '../../../design/ui';
import { errorMessage } from '../../../lib/api';
import type { StepProps } from '..';
import { Bubble, Footer, Messages, useReveal, type RevealStep } from '../motion';
export const Privacy = defineView(function Privacy(props: StepProps) {
  const items = computed(() => [
    ...(props.traces
      ? [
          <Bubble>{onboardingText.willYouHelpTheNodTeamMake}</Bubble>,
          <Bubble>{onboardingText.iCanSendOurConversationsIncludingWhat}</Bubble>,
        ]
      : []),
    ...(props.usageShared
      ? [
          <Bubble>
            {props.traces ? onboardingText.iAlsoShare : onboardingText.iShare}
            {onboardingText.basicUsageDataIncludingYourAboutYou}
          </Bubble>,
        ]
      : []),
  ]);
  const sequence = computed<RevealStep[]>(() => [
    {
      typing: 450,
    },
    ...items.value.slice(1).map(() => ({
      wait: 200,
    })),
    {
      wait: 200,
    },
  ]);
  const reveal = useReveal(() => ({
    steps: sequence.value,
    options: {
      enabled: props.arrived === 'forward',
    },
  }));
  const saving = shallowRef<boolean | null>(null);

  const error = shallowRef('');

  return () => {
    async function choose(value: boolean) {
      if (!props.traces || saving.value !== null) return;
      saving.value = value;
      error.value = '';
      try {
        await props.traces.onChange(value);
        props.onNext();
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        saving.value = null;
      }
    }
    return (
      <section
        class="ob-step ob-privacy"
        onClick={reveal.value.done ? undefined : reveal.value.skip}
      >
        <Messages
          revealed={reveal.value.revealed}
          typing={reveal.value.typing}
          items={items.value}
        />
        <Rise show={reveal.value.done} className="ob-choices">
          <DataSharing
            className="ob-link ob-data-sharing"
            usage={Boolean(props.usageShared)}
            traces={props.traces?.enabled}
          />
          {props.traces ? (
            <>
              <Button
                variant="secondary"
                disabled={saving.value !== null}
                aria-busy={saving.value === false}
                onClick={() => void choose(false)}
              >
                {commonText.notNow}
              </Button>
              <Button
                disabled={saving.value !== null}
                aria-busy={saving.value === true}
                onClick={() => void choose(true)}
              >
                {onboardingText.shareTraces}
              </Button>
            </>
          ) : (
            <Button onClick={props.onNext}>{props.nextLabel ?? commonText.continue}</Button>
          )}
          {error.value && (
            <p class="ob-choices-error" role="alert" data-analytics-private>
              {error.value}
            </p>
          )}
        </Rise>
        <Footer onBack={props.onBack} busy={saving.value !== null} />
      </section>
    );
  };
});
