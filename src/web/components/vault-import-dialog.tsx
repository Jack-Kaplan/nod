import { commonText } from '../strings/common';
import { vaultText } from '../strings/vault';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import type { VaultImportResult } from '../../shared/contracts';
import { parsePasswordCsv, type ImportedLogin } from '../../shared/password-import';
import { api, errorMessage } from '../lib/api';
import { formatNumber } from '../lib/date-format';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Notice,
} from '../design/ui';
function logins(count: number) {
  return count === 1 ? '1 login' : `${formatNumber(count)} logins`;
}
export const VaultImportDialog = defineView(function VaultImportDialog(props: {
  open: boolean;
  onOpenChange(open: boolean): void;
  onImported(): void;
}) {
  const file = shallowRef<{
    name: string;
    logins: ImportedLogin[];
    unreadable: number;
    unusableKeys: number;
  } | null>(null);

  const unreadable = shallowRef(0);

  const result = shallowRef<VaultImportResult | null>(null);

  const error = shallowRef('');

  const busy = shallowRef(false);

  const reading = shallowRef(0);
  return () => {
    function close(next: boolean) {
      if (busy.value) return;
      if (!next) {
        reading.value++;
        file.value = null;
        result.value = null;
        unreadable.value = 0;
        error.value = '';
      }
      props.onOpenChange(next);
    }
    async function choose(chosen: File | undefined) {
      const generation = ++reading.value;
      file.value = null;
      error.value = '';
      if (!chosen) return;
      try {
        const text = await chosen.text();
        if (generation !== reading.value) return;
        file.value = {
          name: chosen.name,
          ...parsePasswordCsv(text),
        };
      } catch (cause) {
        if (generation === reading.value) error.value = errorMessage(cause);
      }
    }
    async function submit() {
      if (!file.value) return;
      busy.value = true;
      error.value = '';
      try {
        result.value = await api<VaultImportResult>('/api/vault/import', {
          method: 'POST',
          body: JSON.stringify({
            logins: file.value.logins,
          }),
        });
        unreadable.value = file.value.unreadable;
        file.value = null;
        props.onImported();
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    return (
      <Dialog open={props.open} onOpenChange={close}>
        <DialogContent className="vault-dialog">
          <DialogTitle>{vaultText.importPasswords}</DialogTitle>
          {result.value ? (
            <>
              <DialogDescription>
                {[
                  `Imported ${logins(result.value.imported)}`,
                  result.value.existing
                    ? `${formatNumber(result.value.existing)} already saved`
                    : '',
                  result.value.skipped + unreadable.value
                    ? `${formatNumber(result.value.skipped + unreadable.value)} skipped`
                    : '',
                  result.value.authenticatorKeys
                    ? `${formatNumber(result.value.authenticatorKeys)} with authenticator codes`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                {vaultText.nowDeleteTheExportedFileItIsnt}
              </DialogDescription>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  close(false);
                }}
              >
                <Button type="submit" autofocus>
                  {commonText.done}
                </Button>
              </form>
            </>
          ) : (
            <>
              <DialogDescription>{vaultText.exportACsvFromChrome1passwordOr}</DialogDescription>
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
              >
                <Button variant="outline" render={<label class="vault-import-file" />}>
                  {file.value ? file.value.name : vaultText.chooseFile}
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={(event) =>
                      void choose((event.currentTarget as HTMLInputElement).files?.[0])
                    }
                  />
                </Button>
                {file.value && (
                  <p>
                    {[
                      file.value.logins.length
                        ? logins(file.value.logins.length)
                        : vaultText.noLoginsInThisFile,
                      file.value.unreadable
                        ? `${formatNumber(file.value.unreadable)} can’t be read`
                        : '',
                      file.value.unusableKeys
                        ? `${formatNumber(file.value.unusableKeys)} authenticator ${file.value.unusableKeys === 1 ? 'key' : 'keys'} Nod can’t use`
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                )}
                {error.value && <Notice>{error.value}</Notice>}
                <Button type="submit" disabled={!file.value?.logins.length || busy.value}>
                  {commonText.import}
                </Button>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>
    );
  };
});
