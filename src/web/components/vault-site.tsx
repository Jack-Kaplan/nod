import { commonText } from '../strings/common';
import { vaultText } from '../strings/vault';
import { onChanges, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import type { VaultActivity } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { VaultActivityPages } from './vault-activity';
import { Notice } from '../design/ui';
export const VaultSiteAccess = defineView(function VaultSiteAccess(props: { origin: string }) {
  const activity = shallowRef<VaultActivity | null>(null);

  const error = shallowRef('');

  onChanges(
    () => [props.origin],
    () => {
      const controller = new AbortController();
      activity.value = null;
      error.value = '';
      void api<VaultActivity>(`/api/vault/activity?origin=${encodeURIComponent(props.origin)}`, {
        signal: controller.signal,
      })
        .then((history) => {
          if (!controller.signal.aborted) activity.value = history;
        })
        .catch((cause: unknown) => {
          if (!controller.signal.aborted) error.value = errorMessage(cause);
        });
      return () => controller.abort();
    },
  );
  return () => {
    return (
      <>
        {error.value && <Notice>{error.value}</Notice>}
        <section class="vault-site-activity" aria-label={commonText.activity}>
          {!activity.value ? null : activity.value.entries.length ? (
            <div class="statement">
              <VaultActivityPages activity={activity.value} origin={props.origin} />
            </div>
          ) : (
            <p class="statement-empty">{vaultText.nodHasntUsedThisYet}</p>
          )}
        </section>
      </>
    );
  };
});
