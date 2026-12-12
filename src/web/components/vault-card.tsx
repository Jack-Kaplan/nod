import { vaultText } from '../strings/vault';
import { setter, onChanges, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import type { VaultActivity } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { VaultActivityPages } from './vault-activity';
import { Notice } from '../design/ui';
export const VaultCardPayments = defineView(function VaultCardPayments(props: { cardId: string }) {
  const activity = shallowRef<VaultActivity | null>(null);
  const setActivity = setter(activity);
  const error = shallowRef('');

  onChanges(
    () => [props.cardId],
    () => {
      const controller = new AbortController();
      void api<VaultActivity>(`/api/vault/activity?item=${encodeURIComponent(props.cardId)}`, {
        signal: controller.signal,
      })
        .then(setActivity)
        .catch((cause) => {
          if (!controller.signal.aborted) error.value = errorMessage(cause);
        });
      return () => controller.abort();
    },
  );
  return () => {
    return (
      <>
        {error.value && <Notice>{error.value}</Notice>}
        <section class="vault-site-activity" aria-label={vaultText.payments}>
          {!activity.value ? null : activity.value.entries.length ? (
            <div class="statement">
              <VaultActivityPages activity={activity.value} item={props.cardId} />
            </div>
          ) : (
            <p class="statement-empty">{vaultText.nodHasntUsedThisCardYet}</p>
          )}
        </section>
      </>
    );
  };
});
