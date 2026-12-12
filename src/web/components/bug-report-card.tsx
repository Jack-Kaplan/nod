import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { onChanges, defineView, useSnapshot } from '../lib/view';
import { computed, shallowRef } from 'vue';
import type { FeedbackReceipt, FeedbackReport } from '../../shared/feedback';
import { api, ApiError, errorMessage } from '../lib/api';
import { feedbackActivitySnapshot } from '../lib/feedback-activity';
import { feedbackClientState } from '../lib/feedback-client';
import { feedbackErrorsAvailable, feedbackErrorsSnapshot } from '../lib/feedback-errors';
import { sessionStore } from '../lib/session';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import { ActionCard } from './action-card';
import { FeedbackDiagnostics, feedbackReportData } from './feedback-diagnostics';
import { AlertCircle, Bug, Check, CircleAlert, Send } from '../design/icons';
import { NoticeDetails } from './model-failure';
import { Button } from '../design/ui';
type Draft = {
  summary: string;
  enabled: boolean;
  receipt: FeedbackReceipt | null;
};
export const BugReportCard = defineView(function BugReportCard(props: {
  draftId: string;
  title: string;
  summary: string;
}) {
  const session = useSnapshot(sessionStore.subscribe, sessionStore.getSnapshot);
  const ownerId = computed(() => session.value.session?.user?.id);
  const reportKey = computed(() => `nod.feedback.report.${ownerId.value ?? ''}` as const);
  const draft = shallowRef<Draft | null>(null);

  const receipt = shallowRef<FeedbackReceipt | null>(null);

  const included = shallowRef(readUiPreference(reportKey.value) !== 'false');

  const report = shallowRef<FeedbackReport | null>(null);

  const reportLoading = shallowRef(false);

  const reportError = shallowRef('');

  const preview = shallowRef(false);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const sending = shallowRef(false);
  const reportRef = shallowRef<FeedbackReport | null>(null);
  const reportRequest = shallowRef<Promise<FeedbackReport | null> | null>(null);
  const sent = computed(() =>
    receipt.value && receipt.value.status !== 'rejected' ? receipt.value : null,
  );
  onChanges(
    () => [props.draftId],
    () => {
      const controller = new AbortController();
      api<Draft>(`/api/feedback/drafts/${props.draftId}`, {
        signal: controller.signal,
      })
        .then((value) => {
          draft.value = value;
          if (value.receipt) applyReceipt(value.receipt);
        })
        .catch((cause) => {
          if (!controller.signal.aborted) error.value = errorMessage(cause);
        });
      return () => controller.abort();
    },
  );
  function applyReceipt(value: FeedbackReceipt) {
    receipt.value = value;
    error.value =
      value.status === 'rejected'
        ? value.message || workspaceText.couldntSendTheReportTryAgain
        : '';
  }
  return () => {
    function prepareReport() {
      if (reportRef.value && Date.parse(reportRef.value.expiresAt) > Date.now())
        return Promise.resolve(reportRef.value);
      if (reportRequest.value) return reportRequest.value;
      reportLoading.value = true;
      reportError.value = '';
      report.value = null;
      preview.value = false;
      reportRef.value = null;
      reportRequest.value = api<FeedbackReport>('/api/feedback/report', {
        method: 'POST',
        body: JSON.stringify({
          activity: feedbackActivitySnapshot(),
          errors: feedbackErrorsSnapshot(),
          errorsAvailable: feedbackErrorsAvailable(),
          client: feedbackClientState(),
        }),
        signal: AbortSignal.timeout(30_000),
      })
        .then((snapshot) => {
          if (!feedbackReportData(snapshot.content))
            throw new Error(workspaceText.updateNodToPrepareARedactedDiagnosticReport);
          reportRef.value = snapshot;
          report.value = snapshot;
          return snapshot;
        })
        .catch((cause) => {
          reportError.value = errorMessage(cause);
          return null;
        })
        .finally(() => {
          reportRequest.value = null;
          reportLoading.value = false;
        });
      return reportRequest.value;
    }
    async function send() {
      if (sending.value || sent.value || !draft.value?.enabled) return;
      sending.value = true;
      busy.value = true;
      error.value = '';
      try {
        const prepared = included.value ? await prepareReport() : null;
        if (included.value && !prepared) return;
        applyReceipt(
          await api<FeedbackReceipt>(`/api/feedback/drafts/${props.draftId}/send`, {
            method: 'POST',
            body: JSON.stringify({
              reportId: prepared?.id ?? null,
            }),
            signal: AbortSignal.timeout(90_000),
          }),
        );
      } catch (cause) {
        const rejected =
          cause instanceof ApiError &&
          ((cause.status >= 400 && cause.status < 500 && ![408, 409].includes(cause.status)) ||
            cause.status === 503);
        if (!rejected)
          applyReceipt({
            submissionId: props.draftId,
            status: 'unknown',
          });
        else {
          if (cause.status === 410) {
            reportRef.value = null;
            report.value = null;
          }
          error.value = errorMessage(cause);
        }
      } finally {
        sending.value = false;
        busy.value = false;
      }
    }
    return (
      <ActionCard
        label={props.title}
        title={props.title}
        logo={<Bug size={20} className="bug-report-card-icon" aria-hidden="true" />}
        settled={!!sent.value}
        footer={
          sent.value?.status === 'unknown' ? (
            <div class="action-card-note" role="status">
              <p class="action-card-note-title">
                <AlertCircle size={16} aria-hidden="true" />
                {workspaceText.deliveryNotConfirmedYet}
              </p>
              {sent.value.message && <p>{sent.value.message}</p>}
              <button
                type="button"
                class="feedback-text-action"
                disabled={busy.value}
                onClick={async () => {
                  busy.value = true;
                  try {
                    applyReceipt(await api<FeedbackReceipt>(`/api/feedback/${props.draftId}`));
                  } catch (cause) {
                    error.value = errorMessage(cause);
                  } finally {
                    busy.value = false;
                  }
                }}
              >
                {workspaceText.checkAgain}
              </button>
            </div>
          ) : sent.value?.status === 'partial' ? (
            <div class="action-card-note" role="status">
              <p class="action-card-note-title">
                <AlertCircle size={16} aria-hidden="true" />
                {workspaceText.sentWithoutTheDiagnosticReport}
              </p>
              {sent.value.message && <p>{sent.value.message}</p>}
              {error.value && (
                <p class="action-card-error" role="alert">
                  {error.value}
                </p>
              )}
              {sent.value.issueUrl && (
                <a
                  class="bug-report-card-link"
                  href={sent.value.issueUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {workspaceText.viewReport}
                </a>
              )}
              {sent.value.canRetryAttachments && (
                <button
                  type="button"
                  class="feedback-text-action"
                  disabled={busy.value}
                  onClick={async () => {
                    busy.value = true;
                    try {
                      applyReceipt(
                        await api<FeedbackReceipt>(`/api/feedback/${props.draftId}/retry`, {
                          method: 'POST',
                          body: '{}',
                          signal: AbortSignal.timeout(90_000),
                        }),
                      );
                    } catch (cause) {
                      error.value = errorMessage(cause);
                    } finally {
                      busy.value = false;
                    }
                  }}
                >
                  {commonText.sendTheReportAgain}
                </button>
              )}
            </div>
          ) : sent.value ? (
            <div class="action-card-footer">
              <span class="action-card-status" data-state="done" role="status">
                <Check size={16} aria-hidden="true" />
                {workspaceText.sentToTheNodTeam}
              </span>
              {sent.value.issueUrl && (
                <a
                  class="bug-report-card-link"
                  href={sent.value.issueUrl}
                  target="_blank"
                  rel="noreferrer"
                >
                  {workspaceText.viewReport}
                </a>
              )}
            </div>
          ) : (
            <div class="action-card-actions">
              {error.value && (
                <p class="action-card-error" role="alert">
                  {error.value}
                </p>
              )}
              {draft.value && !draft.value.enabled && (
                <p class="bug-report-card-note">{commonText.sendingIsntEnabledInThisBuild}</p>
              )}
              <Button
                type="button"
                disabled={busy.value || !draft.value?.enabled}
                onClick={() => void send()}
              >
                <Send size={16} aria-hidden="true" />
                {busy.value ? commonText.sending : commonText.sendReport}
              </Button>
            </div>
          )
        }
      >
        <p class="bug-report-card-summary">{draft.value?.summary ?? props.summary}</p>
        {!sent.value && (
          <FeedbackDiagnostics
            included={included.value}
            report={report.value}
            preview={preview.value}
            loading={reportLoading.value}
            error={reportError.value}
            frozen={busy.value}
            onToggleIncluded={() => {
              included.value = !included.value;
              if (ownerId.value) writeUiPreference(reportKey.value, String(!included.value));
              preview.value = false;
            }}
            onReview={async () => {
              if (report.value) preview.value = !preview.value;
              else if (!busy.value && (await prepareReport())) preview.value = true;
            }}
            onRefresh={() => void prepareReport()}
          />
        )}
      </ActionCard>
    );
  };
});
export const BugReportNotice = defineView(function BugReportNotice(props: {
  draftId: string;
  title: string;
  summary: string;
  details: string;
}) {
  const reporting = shallowRef(false);

  return () => {
    if (reporting.value)
      return <BugReportCard draftId={props.draftId} title={props.title} summary={props.summary} />;
    return (
      <section class="chat-notice" aria-label={workspaceText.somethingBrokeOnNodsSide}>
        <header class="chat-notice-header">
          <CircleAlert size={16} className="chat-notice-icon" aria-hidden="true" />
          <span class="chat-notice-title">{workspaceText.somethingBrokeOnNodsSide2}</span>
        </header>
        <p class="chat-notice-text">{workspaceText.askAgainOrSendUsAReport}</p>
        <div class="chat-notice-actions">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() => {
              reporting.value = true;
            }}
          >
            {commonText.sendReport}
          </Button>
        </div>
        {props.details.trim() && <NoticeDetails>{props.details.trim()}</NoticeDetails>}
      </section>
    );
  };
});
