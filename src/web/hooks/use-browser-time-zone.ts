import { onChanges } from '../lib/view';
import { computed } from 'vue';
import type { AccountPreferences } from '../../shared/account';
import { savePreferences } from '../lib/preferences';
import { usePageData } from './use-page-data';
export function useBrowserTimeZone() {
  const pageData = usePageData<AccountPreferences>('/api/preferences');
  const unset = computed(() => pageData.value.data?.timeZone === null);
  onChanges(
    () => [unset.value],
    () => {
      if (unset.value)
        void savePreferences(
          {
            timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
          },
          undefined,
          'automatic',
        ).catch(() => {});
    },
  );
}
