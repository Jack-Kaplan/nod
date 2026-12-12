import { browserText } from '../strings/browser';
import { setter, onChanges, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { Maximize2, Monitor } from '../design/icons';
import { Button, Dialog, DialogContent, DialogTitle, Notice } from '../design/ui';
import { post, errorMessage, apiResponse } from '../lib/api';
import { formatTime } from '../lib/date-format';
import type { CurrentBrowser } from '../../shared/contracts';
import { browserErrorMessage } from '../../shared/browser-errors';
export const BrowserScreen = defineView(function BrowserScreen(props: {
  data: {
    currentBrowser?: CurrentBrowser | null;
  } | null;
  onStopped(browserId: string): void;
}) {
  const browserId = computed(() => props.data?.currentBrowser?.browserId);
  const activity = shallowRef(props.data?.currentBrowser?.lastActivityAt);
  const error = shallowRef('');

  const stoppingBrowser = shallowRef<string>();

  const screen = shallowRef('');

  const screenThread = shallowRef<string>();

  const currentScreen = computed(() =>
    screenThread.value === browserId.value ? screen.value : '',
  );
  const screenState = shallowRef<string>(browserText.waitingForABrowserSession);

  const updated = shallowRef<Date | null>(null);

  const enlarged = shallowRef(false);
  const setEnlarged = setter(enlarged);
  const captureAttempt = shallowRef(0);
  const setCaptureAttempt = setter(captureAttempt);
  const capturePaused = shallowRef(false);

  const imageUrl = shallowRef('');
  onChanges(
    () => [currentScreen.value],
    () => {
      if (!currentScreen.value) setEnlarged(false);
    },
  );
  onChanges(
    () => [browserId.value, captureAttempt.value],
    () => {
      let stopped = false,
        timer: ReturnType<typeof setTimeout>;
      let blockedActivity: string | null = null;
      const controller = new AbortController();
      screen.value = '';
      updated.value = null;
      capturePaused.value = false;
      if (imageUrl.value) URL.revokeObjectURL(imageUrl.value);
      imageUrl.value = '';
      screenState.value = browserId.value
        ? browserText.openingTheBrowserView
        : browserText.theBrowserAppearsWhenNodUsesIt;
      async function frame() {
        if (
          !browserId.value ||
          document.hidden ||
          (blockedActivity !== null && blockedActivity === (activity.value ?? ''))
        ) {
          if (!stopped) timer = setTimeout(() => void frame(), 1000);
          return;
        }
        blockedActivity = null;
        capturePaused.value = false;
        const requestedActivity = activity.value ?? '';
        try {
          const response = await apiResponse('/api/browser/screen', {
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal,
          });
          if (stopped) return;
          if (!response.ok) {
            screen.value = '';
            updated.value = null;
            if (imageUrl.value) URL.revokeObjectURL(imageUrl.value);
            imageUrl.value = '';
            const payload =
              response.status === 409 ? await response.json().catch(() => null) : null;
            if (stopped) return;
            const message = browserErrorMessage(payload?.code);
            if (message || response.status === 423) {
              blockedActivity = requestedActivity;
              capturePaused.value = Boolean(message);
            }
            screenState.value = message
              ? message
              : response.status === 423
                ? ''
                : response.status === 404
                  ? browserText.noBrowserViewIsAvailableYet
                  : browserText.theBrowserViewIsTemporarilyUnavailable;
          } else {
            const bytes = await response.blob();
            if (stopped) return;
            const next = URL.createObjectURL(bytes),
              previous = imageUrl.value;
            imageUrl.value = next;
            screenThread.value = browserId.value;
            screen.value = next;
            updated.value = new Date(response.headers.get('X-Screen-Captured-At') ?? Date.now());
            screenState.value = '';
            if (previous) URL.revokeObjectURL(previous);
          }
        } catch {
          if (!stopped) {
            screen.value = '';
            updated.value = null;
            if (imageUrl.value) URL.revokeObjectURL(imageUrl.value);
            imageUrl.value = '';
            screenState.value = browserText.reconnectingToTheBrowser;
          }
        } finally {
          if (!stopped) timer = setTimeout(() => void frame(), 1000);
        }
      }
      void frame();
      return () => {
        stopped = true;
        controller.abort();
        clearTimeout(timer);
        if (imageUrl.value) URL.revokeObjectURL(imageUrl.value);
        imageUrl.value = '';
      };
    },
  );
  return () => {
    activity.value = props.data?.currentBrowser?.lastActivityAt;
    return (
      <>
        {error.value && <Notice>{error.value}</Notice>}
        <section class="live-screen">
          <div class="browser-control">
            <div class="browser-control-heading" role="group" aria-label={browserText.browserView}>
              {screen.value && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={browserText.enlargeBrowserScreen}
                  title={browserText.enlargeBrowserScreen}
                  onClick={() => setEnlarged(true)}
                >
                  <Maximize2 size={16} />
                </Button>
              )}
              {capturePaused.value && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCaptureAttempt((value) => value + 1)}
                >
                  {browserText.retryView}
                </Button>
              )}
              {browserId.value &&
                props.data?.currentBrowser?.browserId === browserId.value &&
                props.data.currentBrowser.status === 'running' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={stoppingBrowser.value === browserId.value}
                    aria-label={browserText.stopNod}
                    onClick={() => {
                      const id = browserId.value;
                      if (!id) return;
                      stoppingBrowser.value = id;
                      void post('/api/thread/stop', {
                        all: true,
                      })
                        .then(() => {
                          error.value = '';
                          props.onStopped(id);
                        })
                        .catch((cause) => {
                          error.value = errorMessage(cause);
                        })
                        .finally(() => {
                          stoppingBrowser.value = undefined;
                        });
                    }}
                  >
                    {browserText.stop}
                  </Button>
                )}
            </div>
            {currentScreen.value ? (
              <button
                class="screen-preview"
                aria-label={browserText.enlargeBrowserScreen}
                onClick={() => setEnlarged(true)}
              >
                <img src={currentScreen.value} alt={browserText.browserScreen} draggable={false} />
              </button>
            ) : (
              <div class="screen-empty">
                <Monitor size={24} />
                <p>{screenState.value}</p>
              </div>
            )}
          </div>
          {updated.value && (
            <div class="screen-caption">
              {browserText.updated}
              {formatTime(updated.value, undefined, {
                seconds: true,
              })}
            </div>
          )}
        </section>

        <Dialog open={enlarged.value && Boolean(currentScreen.value)} onOpenChange={setEnlarged}>
          <DialogContent aria-describedby={undefined} className="screen-dialog">
            <DialogTitle>{browserText.browserScreen}</DialogTitle>
            <img src={currentScreen.value} alt={browserText.enlargedBrowserScreen} />
            <p class="field-hint">
              {updated.value &&
                browserText.capturedAt(formatTime(updated.value, undefined, { seconds: true }))}
            </p>
          </DialogContent>
        </Dialog>
      </>
    );
  };
});
