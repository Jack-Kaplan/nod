import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { onErrorCaptured, shallowRef } from 'vue';
import { defineView } from '../lib/view';
import { App, FeedbackDialog } from '../app';
import { useSession } from '../hooks/use-session';
import { desktopRendererReady } from '../lib/desktop';
import { captureAnalytics } from '../lib/analytics';
import { recordFeedbackError } from '../lib/feedback-errors';

const AppBoundary = defineView(function AppBoundary(props: { ownerId: string | null }, content) {
  const failed = shallowRef(false);
  const feedbackOpen = shallowRef(false);
  const trigger = shallowRef<HTMLButtonElement | null>(null);
  onErrorCaptured((error) => {
    if (failed.value) return;
    failed.value = true;
    recordFeedbackError('render', error);
    desktopRendererReady();
    captureAnalytics('ui_error', { area: 'application', action: 'render' });
    return false;
  });
  return () =>
    failed.value ? (
      <main class="empty-state">
        <h1>{appsText.letsTryThatAgain}</h1>
        <p>{appsText.theWorkspaceCouldNotBeDisplayed}</p>
        <button
          class="button button-primary button-default"
          onClick={() => window.location.reload()}
        >
          {appsText.reloadNod}
        </button>
        {props.ownerId && (
          <>
            <button
              ref={trigger}
              class="button button-outline button-default"
              onClick={() => {
                feedbackOpen.value = true;
              }}
            >
              {commonText.reportBug}
            </button>
            <FeedbackDialog
              ownerId={props.ownerId}
              open={feedbackOpen.value}
              onOpenChange={(open) => {
                feedbackOpen.value = open;
              }}
              returnFocus={() => trigger.value}
            />
          </>
        )}
      </main>
    ) : (
      content()
    );
});
export const AppRoot = defineView(function AppRoot() {
  const session = useSession();
  return () => {
    const state = session.value;
    const ownerId =
      !state.loading && !state.locked && state.session?.settings
        ? (state.session.user?.id ?? null)
        : null;
    return (
      <AppBoundary key={`${ownerId ?? ''}:${state.epoch}`} ownerId={ownerId}>
        <App sessionState={state} />
      </AppBoundary>
    );
  };
});
