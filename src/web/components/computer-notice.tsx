import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { onMount, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { Button } from '../design/ui';
import {
  chooseDesktopComputerFolder,
  desktopStatus,
  importDesktopRuntime,
  installDesktopWsl,
  resetDesktopComputer,
  retryDesktopComputer,
  subscribeDesktopStatus,
  type DesktopStatus,
} from '../lib/desktop';
export const ComputerNotice = defineView(function ComputerNotice() {
  const status = shallowRef<DesktopStatus>();

  const dismissed = shallowRef<string>();

  const busy = shallowRef(false);

  const failed = shallowRef<string>();

  onMount(() => {
    let received = false;
    const unsubscribe = subscribeDesktopStatus((value) => {
      received = true;
      status.value = value;
    });
    void desktopStatus()
      ?.then((value) => {
        if (!received) status.value = value;
      })
      .catch(() => {});
    return unsubscribe;
  });
  return () => {
    const runtime = status.value?.runtime;
    const message = runtime?.message ?? '';
    if (
      status.value?.phase !== 'ready' ||
      runtime?.phase !== 'error' ||
      dismissed.value === message
    )
      return null;
    const [label, action] = runtime.needsWsl
      ? [settingsText.installWsl, installDesktopWsl]
      : runtime.needsStorage
        ? [settingsText.chooseFolder, chooseDesktopComputerFolder]
        : runtime.needsRuntimeArchive
          ? [settingsText.chooseRuntimePack, importDesktopRuntime]
          : [commonText.tryAgain, retryDesktopComputer];
    const act = (action: () => Promise<unknown>) => {
      busy.value = true;
      failed.value = undefined;
      void action()
        .catch((error: Error) => {
          failed.value = error.message;
        })
        .finally(() => {
          busy.value = false;
        });
    };
    return (
      <aside class="desktop-update-toast" role="status" aria-label={settingsText.privateComputer}>
        <div class="desktop-update-toast-content">
          <strong>{settingsText.nodsBrowserAndWorkspaceArentAvailable}</strong>
          <p role="alert">{message}</p>
          <p>{settingsText.chatYourAppsAndSchedulesKeepWorking}</p>
          {failed.value && <p role="alert">{failed.value}</p>}
          <div class="desktop-update-toast-actions">
            <Button type="button" size="sm" disabled={busy.value} onClick={() => act(action)}>
              {busy.value ? settingsText.pleaseWait : label}
            </Button>
            {runtime.needsComputerReset && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy.value}
                onClick={() => act(resetDesktopComputer)}
              >
                {commonText.resetPrivateComputer}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy.value}
              onClick={() => {
                dismissed.value = message;
              }}
            >
              {commonText.notNow}
            </Button>
          </div>
        </div>
      </aside>
    );
  };
});
