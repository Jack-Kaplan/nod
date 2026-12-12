import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { onChanges, defineView } from '../lib/view';
import { useId, shallowRef } from 'vue';
import type { ChannelProvider, PhoneOffer } from '../../shared/contracts';
import { analyticsForCurrentSession, observeAnalyticsView } from '../lib/analytics';
import { errorMessage, post } from '../lib/api';
import { navigate } from '../lib/navigation';
import { ChoiceBadge, ChoiceCopy } from './answer-choices';
import { ChevronRight } from '../design/icons';
const names: Record<ChannelProvider, string> = {
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
};
export const PhoneOfferCard = defineView(function PhoneOfferCard(props: {
  offer: PhoneOffer;
  path: 'chat' | 'form';
  viewKey: string;
  onAnswered?(): void;
}) {
  const id = useId();
  const busy = shallowRef(false);

  const error = shallowRef('');

  const root = shallowRef<HTMLElement | null>(null);
  onChanges(
    () => [props.path, props.viewKey],
    () => {
      if (!root.value) return;
      return observeAnalyticsView(root.value, props.viewKey, 'phone_offer_viewed', {
        path: props.path,
      });
    },
  );
  return () => {
    async function answer(choice: ChannelProvider | 'not_now') {
      if (busy.value) return;
      const capture = analyticsForCurrentSession();
      busy.value = true;
      error.value = '';
      try {
        await post('/api/phone-offer', {
          choice,
        });
        capture('phone_offer_answered', {
          choice,
          path: props.path,
        });
        props.onAnswered?.();
        if (choice !== 'not_now') navigate(`/channels?connect=${choice}`);
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    return (
      <section
        ref={root}
        class="action-card choice-card phone-offer"
        aria-labelledby={`${id}-question`}
        aria-busy={busy.value}
      >
        <div class="choice-card-heading">
          <div id={`${id}-question`} class="choice-card-title">
            {workspaceText.getTheResultOnYourPhoneToo}
          </div>
        </div>
        <div class="choice-card-list" role="group" aria-labelledby={`${id}-question`}>
          {props.offer.channels.map((channel) => (
            <button
              key={channel}
              type="button"
              class="choice-card-row"
              aria-disabled={busy.value}
              onClick={() => void answer(channel)}
            >
              <ChoiceBadge>
                <img src={`/logos/${channel}.svg`} alt="" width={24} height={24} />
              </ChoiceBadge>
              <ChoiceCopy label={names[channel]} />
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          ))}
        </div>
        <div class="choice-card-footer">
          {error.value && (
            <p class="choice-card-error" role="alert">
              {error.value}
            </p>
          )}
          <button
            type="button"
            class="choice-card-skip"
            aria-disabled={busy.value || undefined}
            onClick={() => void answer('not_now')}
          >
            {commonText.notNow}
          </button>
        </div>
      </section>
    );
  };
});
