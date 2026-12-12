import { settingsText } from '../strings/settings';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { KeepOutList } from './keep-out-list';
import { Notice, Switch } from '../design/ui';
import { api, errorMessage } from '../lib/api';
import { usePageData } from '../hooks/use-page-data';
import { savePreferences } from '../lib/preferences';
import type { AccountPreferences } from '../../shared/account';
type KeepOut = {
  available: boolean;
  paths: string[];
};
const path = '/api/local-files/keep-out';
export const LocalFilesSettings = defineView(function LocalFilesSettings() {
  const pageData = usePageData<KeepOut>(path);
  const savedPreferences = usePageData<AccountPreferences>('/api/preferences');
  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    if (!pageData.value.data?.available) return null;
    async function setEnabled(localFilesEnabled: boolean) {
      busy.value = true;
      error.value = '';
      try {
        await savePreferences({
          localFilesEnabled,
        });
      } catch (failure) {
        error.value = errorMessage(failure);
      } finally {
        busy.value = false;
      }
    }
    async function letIn(folder: string) {
      busy.value = true;
      error.value = '';
      try {
        const saved = await api<KeepOut>(path, {
          method: 'DELETE',
          body: JSON.stringify({
            path: folder,
          }),
        });
        pageData.value.update(() => saved);
      } catch (failure) {
        error.value = errorMessage(failure);
      } finally {
        busy.value = false;
      }
    }
    return (
      <section class="account-region">
        <div class="account-preference-row">
          <span>{settingsText.localFileAccess}</span>
          <Switch
            checked={savedPreferences.value.data?.localFilesEnabled ?? false}
            disabled={busy.value || !savedPreferences.value.data}
            aria-label={settingsText.localFileAccess}
            onCheckedChange={(enabled) => void setEnabled(enabled)}
          />
        </div>
        <p class="field-hint">{settingsText.letNodWorkWithFilesInYour}</p>
        {!!pageData.value.data.paths.length && (
          <KeepOutList
            title={settingsText.keptOutOfLocalFiles}
            hint={settingsText.nodNeverOpensOrChangesAnythingIn}
            items={pageData.value.data.paths}
            removeLabel={(folder) => `Let Nod into ${folder} again`}
            disabled={busy.value}
            onRemove={(folder) => void letIn(folder)}
          />
        )}
        {error.value && (
          <Notice
            onDismiss={() => {
              error.value = '';
            }}
          >
            {error.value}
          </Notice>
        )}
        {savedPreferences.value.error && <Notice>{savedPreferences.value.error}</Notice>}
      </section>
    );
  };
});
