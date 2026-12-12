import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { onMount, defineView } from '../lib/view';
import { shallowRef, computed } from 'vue';
import { ArrowUp } from '../design/icons';
import { Button } from '../design/ui';
import {
  desktopUpdateStatus,
  downloadDesktopUpdate,
  dismissDesktopUpdate,
  restartDesktopUpdate,
  retryDesktopUpdate,
  subscribeDesktopUpdateStatus,
  type DesktopUpdateStatus,
} from '../lib/desktop';
const steps: Partial<Record<DesktopUpdateStatus['phase'], string>> = {
  ...settingsText.updateSteps,
};
export const DesktopUpdateToast = defineView(function DesktopUpdateToast() {
  const status = shallowRef<DesktopUpdateStatus>();

  const pending = shallowRef(false);

  const failed = shallowRef<{
    key: string;
    message: string;
  }>();

  const failure = computed(() =>
    status.value?.failure?.dismissed ? undefined : status.value?.failure,
  );
  const statusKey = computed(
    () => `${failure.value?.id ?? ''}:${status.value?.readyVersion ?? ''}`,
  );
  onMount(() => {
    let received = false;
    const unsubscribe = subscribeDesktopUpdateStatus((value) => {
      received = true;
      status.value = value;
    });
    void desktopUpdateStatus()
      ?.then((value) => {
        if (!received) status.value = value;
      })
      .catch(() => {});
    return unsubscribe;
  });
  return () => {
    const activeFailure = failure.value;
    const version = status.value?.readyVersion ?? '';
    if (
      !status.value ||
      (!activeFailure && (!version || version === status.value.dismissedVersion))
    )
      return null;
    const busy = pending.value || status.value.checking;
    const step =
      status.value.phase === 'downloading' && status.value.progress !== undefined
        ? settingsText.updateProgress(status.value.progress)
        : (steps[status.value.phase] ?? settingsText.updateWait);
    const title = activeFailure
      ? pending.value
        ? settingsText.updateRetrying
        : settingsText.updateFailures[activeFailure.phase]
      : settingsText.updateReady(version);
    return (
      <aside class="desktop-update-toast" role="status" aria-label={settingsText.nodUpdate}>
        <span class="desktop-update-toast-icon" aria-hidden="true">
          <ArrowUp size={14} />
        </span>
        <div class="desktop-update-toast-content">
          <strong>{title}</strong>
          {activeFailure ? (
            !pending.value && (
              <>
                <p role="alert">{activeFailure.message}</p>
                <p>{settingsText.youCanKeepUsingNod}</p>
              </>
            )
          ) : (
            <p>
              {settingsText.nodWillUpdateWhenYouQuitYou}{' '}
              <a
                href={`https://github.com/n8n-io/nod/releases/tag/nod-v${encodeURIComponent(version)}`}
                target="_blank"
                rel="noreferrer"
              >
                {settingsText.releaseNotes}
              </a>
            </p>
          )}
          {failed.value?.key === statusKey.value && <p role="alert">{failed.value.message}</p>}
          <div class="desktop-update-toast-actions">
            <Button
              type="button"
              size="sm"
              disabled={busy || (!activeFailure && status.value.phase !== 'ready')}
              onClick={() => {
                pending.value = true;
                failed.value = undefined;
                void (activeFailure ? retryDesktopUpdate(activeFailure.id) : restartDesktopUpdate())
                  .catch((error) => {
                    failed.value = {
                      key: statusKey.value,
                      message: error.message,
                    };
                  })
                  .finally(() => {
                    pending.value = false;
                  });
              }}
            >
              {busy
                ? step
                : activeFailure
                  ? activeFailure.phase === 'restart'
                    ? settingsText.retryRestart
                    : commonText.tryAgain
                  : settingsText.restartToUpdate}
            </Button>
            {activeFailure && (
              <Button
                variant="outline"
                size="sm"
                render={
                  <a
                    href="https://nod.n8n.io/docs/get-started/install-desktop/"
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => {
                      event.preventDefault();
                      void downloadDesktopUpdate()
                        .then((opened) =>
                          opened ? dismissDesktopUpdate(activeFailure.id) : undefined,
                        )
                        .catch((error) => {
                          failed.value = {
                            key: statusKey.value,
                            message: error.message,
                          };
                        });
                    }}
                  />
                }
              >
                {settingsText.downloadNod}
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                failed.value = undefined;
                void dismissDesktopUpdate(activeFailure ? activeFailure.id : version).catch(
                  (error) => {
                    failed.value = {
                      key: statusKey.value,
                      message: error.message,
                    };
                  },
                );
              }}
            >
              {activeFailure ? commonText.dismiss : settingsText.later}
            </Button>
          </div>
        </div>
      </aside>
    );
  };
});
