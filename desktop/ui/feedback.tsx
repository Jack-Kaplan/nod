import { feedbackText } from '../../src/web/strings/feedback';
import { commonText } from '../../src/web/strings/common';
import { desktopText } from '../../src/web/strings/desktop';
import { onMount, defineView } from '../../src/web/lib/view';
import { shallowRef, computed } from 'vue';
import type { FeedbackReceipt, StartupFeedbackContext } from '../../src/shared/feedback';
import { feedbackLimits } from '../../src/shared/feedback';
import { Button, Checkbox, Dialog, DialogContent, DialogTitle } from '../../src/web/design/ui';
import './feedback.css';
export type StartupFeedbackDesktop = {
  openStartupFeedback(): Promise<void>;
  closeStartupFeedback(): Promise<void>;
  startupFeedback(action: string, input?: unknown): Promise<unknown>;
  onStartupFeedback(listener: () => void): (() => void) | undefined;
};
type Review = {
  reviewId: string;
  feedback: string;
  content: string | null;
  recipient: string | null;
};
type Context = StartupFeedbackContext;
export const StartupFeedback = defineView(function StartupFeedback(props: {
  desktop: StartupFeedbackDesktop;
  onClose(): void;
}) {
  const context = shallowRef<Context>();

  const feedback = shallowRef('');

  const includeReport = shallowRef(true);

  const review = shallowRef<Review>();

  const receipt = shallowRef<FeedbackReceipt | null>(null);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const pending = shallowRef(false);
  const active = shallowRef(true);
  const httpStatus = computed(() =>
    receipt.value?.httpStatus ? ` (HTTP ${receipt.value.httpStatus})` : '',
  );
  onMount(() => {
    void run(loadContext);
    return () => {
      active.value = false;
    };
  });
  async function loadContext() {
    const value = (await props.desktop.startupFeedback('context')) as Context;
    if (active.value) {
      context.value = value;
      receipt.value = value.pending;
      review.value = undefined;
    }
  }
  async function reconcileAttempt(id: string) {
    const value = (await props.desktop.startupFeedback('context')) as Context;
    if (!active.value) return false;
    context.value = value;
    if (value.notSentSubmissionId === id) {
      receipt.value = null;
      review.value = undefined;
      return true;
    }
    if (value.pending?.submissionId === id) {
      receipt.value = value.pending;
      return true;
    }
    return false;
  }
  async function run(action: () => Promise<void>) {
    if (pending.value) return;
    pending.value = true;
    busy.value = true;
    error.value = '';
    try {
      await action();
    } catch (cause) {
      if (active.value)
        error.value = cause instanceof Error ? cause.message : desktopText.theReportActionFailed;
    } finally {
      pending.value = false;
      if (active.value) busy.value = false;
    }
  }
  return () => {
    const activeReview = review.value;
    const activeReceipt = receipt.value;
    const close = () => {
      if (pending.value) return;
      void run(async () => {
        await props.desktop.closeStartupFeedback();
        props.onClose();
      });
    };
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent
          aria-describedby={undefined}
          className="startup-feedback"
          aria-busy={busy.value}
        >
          <DialogTitle>{desktopText.reportAStartupBug}</DialogTitle>
          <p>{desktopText.nodCanSendThisReportWhileIts}</p>
          {context.value && (
            <p>
              {desktopText.recipient}{' '}
              <strong>
                {context.value.recipient === 'n8n'
                  ? desktopText.theNodTeamAtN8n
                  : context.value.recipient || desktopText.reportsAreTurnedOff}
              </strong>
              .
            </p>
          )}
          {context.value?.recovery && (
            <p role="alert">
              {context.value.recovery.message}{' '}
              {context.value.recovery.canPreserve &&
                desktopText.thePreviousReportMayAlreadyHaveBeen}
            </p>
          )}
          {!activeReceipt && (
            <>
              <label for="startup-feedback-text">{desktopText.whatHappened}</label>
              <textarea
                id="startup-feedback-text"
                rows={4}
                maxlength={feedbackLimits.text}
                value={feedback.value}
                disabled={busy.value}
                onInput={(event) => {
                  feedback.value = (event.currentTarget as HTMLTextAreaElement).value;
                  review.value = undefined;
                }}
              />
              <label class="startup-feedback-choice">
                <Checkbox
                  checked={includeReport.value}
                  disabled={busy.value}
                  onCheckedChange={(checked) => {
                    includeReport.value = checked;
                    review.value = undefined;
                  }}
                />
                {desktopText.includeStartupReport}
              </label>
              <p>{desktopText.theStartupReportIncludesTechnicalStatesCounts}</p>
              {activeReview?.content && (
                <>
                  <label for="startup-feedback-report">{desktopText.exactReportAttachment}</label>
                  <textarea
                    id="startup-feedback-report"
                    rows={12}
                    readonly
                    value={activeReview.content}
                  />
                </>
              )}
              {activeReview && (
                <p>
                  {activeReview.content
                    ? desktopText.checkYourDescriptionAndTheReport
                    : desktopText.checkYourDescription}{' '}
                  {desktopText.only}
                  <strong>{commonText.sendReport}</strong>
                  {desktopText.sends}
                  {activeReview.content ? desktopText.them : desktopText.it}.
                </p>
              )}
            </>
          )}
          {activeReceipt && (
            <p role="status">
              {activeReceipt.status === 'submitted'
                ? desktopText.yourReportWasSent
                : activeReceipt.status === 'partial'
                  ? desktopText.sentWithoutTheDiagnosticReport
                  : activeReceipt.status === 'rejected'
                    ? desktopText.theCollectorRejectedTheReportHttpstatusValue(
                        String(httpStatus.value),
                        String(activeReceipt.message || feedbackText.youCanEditItAndTryAgain),
                      )
                    : desktopText.theSendResultIsUnknownHttpstatusCheck(String(httpStatus.value))}
            </p>
          )}
          {error.value && <p role="alert">{error.value}</p>}
          <div class="startup-feedback-actions">
            <Button type="button" variant="outline" disabled={busy.value} onClick={close}>
              {commonText.close}
            </Button>
            {(!context.value || context.value.recovery) && !busy.value && (
              <Button type="button" onClick={() => void run(loadContext)}>
                {context.value?.recovery ? desktopText.retrySavedStatus : commonText.tryAgain}
              </Button>
            )}
            {context.value?.recovery?.canPreserve && (
              <Button
                type="button"
                disabled={busy.value || !context.value.enabled}
                onClick={() =>
                  void run(async () => {
                    await props.desktop.startupFeedback('recover', {
                      confirm: true,
                    });
                    await loadContext();
                  })
                }
              >
                {desktopText.startANewReport}
              </Button>
            )}
            {activeReceipt?.status === 'partial' && activeReceipt.canRetryAttachments && (
              <Button
                type="button"
                disabled={busy.value}
                onClick={() =>
                  void run(async () => {
                    const id = activeReceipt.submissionId;
                    receipt.value = {
                      ...activeReceipt,
                      status: 'unknown',
                      canRetryAttachments: false,
                    };
                    try {
                      const value = (await props.desktop.startupFeedback(
                        'repair',
                        id,
                      )) as FeedbackReceipt;
                      if (active.value) receipt.value = value;
                    } catch (cause) {
                      try {
                        await reconcileAttempt(id);
                      } catch {}
                      throw cause;
                    }
                  })
                }
              >
                {commonText.sendTheReportAgain}
              </Button>
            )}
            {(activeReceipt?.status === 'unknown' || activeReceipt?.status === 'partial') && (
              <Button
                type="button"
                disabled={busy.value}
                onClick={() =>
                  void run(async () => {
                    const id = activeReceipt.submissionId;
                    const value = (await props.desktop.startupFeedback(
                      'status',
                    )) as FeedbackReceipt;
                    if (value?.submissionId === id) {
                      if (active.value) receipt.value = value;
                    } else if (!(await reconcileAttempt(id))) {
                      throw new Error(feedbackText.theSavedStatusBelongsToADifferentReport);
                    }
                  })
                }
              >
                {commonText.checkStatus}
              </Button>
            )}
            {activeReceipt?.status === 'rejected' && (
              <Button
                type="button"
                disabled={busy.value}
                onClick={() => {
                  receipt.value = null;
                  review.value = undefined;
                }}
              >
                {desktopText.editReport}
              </Button>
            )}
            {(activeReceipt?.status === 'submitted' || activeReceipt?.status === 'partial') && (
              <Button
                type="button"
                disabled={busy.value}
                onClick={() => {
                  receipt.value = null;
                  review.value = undefined;
                  feedback.value = '';
                }}
              >
                {desktopText.newReport}
              </Button>
            )}
            {!activeReceipt && !activeReview && (
              <Button
                type="button"
                disabled={
                  busy.value ||
                  !context.value?.enabled ||
                  Boolean(context.value.recovery) ||
                  !feedback.value.trim()
                }
                onClick={() =>
                  void run(async () => {
                    const value = (await props.desktop.startupFeedback('review', {
                      feedback: feedback.value,
                      includeReport: includeReport.value,
                    })) as Review;
                    if (active.value) review.value = value;
                  })
                }
              >
                {busy.value ? commonText.preparing : commonText.review}
              </Button>
            )}
            {!activeReceipt && activeReview && (
              <Button
                type="button"
                disabled={busy.value}
                onClick={() =>
                  void run(async () => {
                    const id = activeReview.reviewId;
                    try {
                      const value = (await props.desktop.startupFeedback(
                        'send',
                        id,
                      )) as FeedbackReceipt;
                      if (active.value) receipt.value = value;
                    } catch (cause) {
                      if (active.value)
                        receipt.value = {
                          submissionId: id,
                          status: 'unknown',
                        };
                      try {
                        await reconcileAttempt(id);
                      } catch {}
                      throw cause;
                    }
                  })
                }
              >
                {busy.value ? commonText.sending : commonText.sendReport}
              </Button>
            )}
          </div>
        </DialogContent>
      </Dialog>
    );
  };
});
