import { computed, shallowRef, watchEffect } from 'vue';
import { observeAnalyticsView, type AnalyticsProperties } from '../lib/analytics';
export function useAnalyticsView<
  Element extends HTMLElement,
  Event extends
    | 'presentation_viewed'
    | 'artifact_viewed'
    | 'answer_choices_viewed'
    | 'schedule_notice_viewed'
    | 'sleep_notice_viewed'
    | 'team_bots_card_viewed',
>(
  source: () => {
    event: Event;
    properties: AnalyticsProperties<Event>;
    key: string;
    enabled?: boolean;
  },
) {
  const inputs = computed(source);
  const enabled = computed(() => inputs.value.enabled ?? true);
  const serialized = computed(() => JSON.stringify(inputs.value.properties));
  const target = shallowRef<Element | null>(null);
  watchEffect((cleanup) => {
    if (!enabled.value || !target.value) return;
    cleanup(
      observeAnalyticsView(
        target.value,
        inputs.value.key,
        inputs.value.event,
        JSON.parse(serialized.value),
      ),
    );
  });
  return target;
}
