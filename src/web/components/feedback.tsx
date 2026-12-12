import { commonText } from '../strings/common';
import { feedbackText } from '../strings/feedback';
import { Teleport, computed, shallowRef } from 'vue';
import { setter, onMount, onChanges, defineView } from '../lib/view';

import { notifications } from '../design/controls';
import { Bug, Check, Copy, Lightbulb, MessageCircle, Paperclip, Send, X } from '../design/icons';
import {
  feedbackAttachmentAccept,
  feedbackAttachmentMimeType,
  feedbackLimits,
  type FeedbackAttachment as SubmittedAttachment,
  type FeedbackContext,
  type FeedbackReceipt,
  type FeedbackReport,
  type FeedbackSubmission,
} from '../../shared/feedback';
import { api, ApiError, errorMessage } from '../lib/api';
import { desktopFeedbackContext } from '../lib/desktop';
import { feedbackActivitySnapshot } from '../lib/feedback-activity';
import { feedbackClientState } from '../lib/feedback-client';
import { feedbackErrorsAvailable, feedbackErrorsSnapshot } from '../lib/feedback-errors';
import { clipboardFiles } from '../lib/composer-editor';
import type { FeedbackAttachment } from '../lib/feedback-attachment';
import {
  hasFeedbackDraft,
  loadFeedbackDraft,
  readFeedbackPending,
  saveFeedbackDraft,
  writeFeedbackPending,
  type FeedbackDraft,
} from '../lib/feedback-draft';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import { FeedbackAttachments } from './feedback-attachments';
import { FeedbackDiagnostics, feedbackReportData } from './feedback-diagnostics';
import { FeedbackEditor, type FeedbackEditorHandle } from './feedback-editor';
import { Button, Dialog, DialogContent, DialogTitle } from '../design/ui';
const categories = [
  {
    id: 'bug',
    title: feedbackText.bug,
    icon: Bug,
  },
  {
    id: 'feature',
    title: feedbackText.idea,
    icon: Lightbulb,
  },
  {
    id: 'other',
    title: feedbackText.other,
    icon: MessageCircle,
  },
] as const;
async function encodeAttachment(file: File): Promise<SubmittedAttachment> {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error(`Couldn’t read ${file.name}. Add it again.`));
    reader.readAsDataURL(file);
  });
  return {
    name: file.name,
    mimeType: file.type as SubmittedAttachment['mimeType'],
    data,
  };
}
type FeedbackDialogProps = {
  ownerId: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  returnFocus(): HTMLElement | null;
  screenshot?: File | null;
  onDraftCleared?(): void;
};
function sameDraft(first: FeedbackDraft, second: FeedbackDraft | null) {
  return (
    !!second &&
    first.category === second.category &&
    first.feedback === second.feedback &&
    first.attachments === second.attachments &&
    first.pendingId === second.pendingId &&
    first.reportChoice === second.reportChoice
  );
}
const feedbackToasts = notifications();
const FeedbackToasts = defineView(function FeedbackToasts() {
  const { items, bind } = feedbackToasts.useViewport();
  return () =>
    items.value.map((toast) => (
      <div key={toast.id} {...bind} role="status" class="feedback-toast">
        <Check size={16} aria-hidden="true" />
        <span>{toast.description}</span>
        <button
          type="button"
          onClick={feedbackToasts.close}
          aria-label={commonText.dismissNotification}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>
    ));
});
export function FeedbackDialog(props: FeedbackDialogProps) {
  return <FeedbackDraftDialog key={props.ownerId} {...props} />;
}
const FeedbackDraftDialog = defineView(function FeedbackDraftDialog(props: FeedbackDialogProps) {
  const storageKey = computed(() => `nod.feedback.pending.${props.ownerId}`);
  const reportKey = computed(() => `nod.feedback.report.${props.ownerId}` as const);
  const pendingId = shallowRef(readFeedbackPending(storageKey.value));

  const kind = shallowRef<FeedbackSubmission['category']>('bug');

  const feedback = shallowRef('');
  const setFeedback = setter(feedback);
  const attachments = shallowRef<FeedbackAttachment[]>([]);

  const reportChoice = shallowRef<boolean | null>(
    (() => {
      const saved = readUiPreference(reportKey.value);
      return saved === 'true' ? true : saved === 'false' ? false : null;
    })(),
  );

  const includeReport = computed(() => reportChoice.value ?? true);
  const report = shallowRef<FeedbackReport | null>(null);

  const reportLoading = shallowRef(false);

  const reportError = shallowRef('');

  const preview = shallowRef(false);

  const context = shallowRef<FeedbackContext | null>(null);

  const contextError = shallowRef('');

  const development = shallowRef(import.meta.env?.DEV === true);

  const receipt = shallowRef<FeedbackReceipt | null>(
    pendingId.value
      ? {
          submissionId: pendingId.value,
          status: 'unknown',
        }
      : null,
  );
  const setReceipt = setter(receipt);
  const busy = shallowRef<'sending' | 'checking' | 'repairing' | null>(null);

  const statusCheckVersion = shallowRef(0);
  const setStatusCheckVersion = setter(statusCheckVersion);
  const error = shallowRef('');

  const copyStatus = shallowRef<'idle' | 'copying' | 'copied'>('idle');

  const contextAttempt = shallowRef(0);
  const setContextAttempt = setter(contextAttempt);
  const dragging = shallowRef(false);

  const hydrated = shallowRef(false);

  const draftError = shallowRef('');

  const restoreFailed = shallowRef(false);

  const discarding = shallowRef(false);

  const confirmDiscard = shallowRef(false);

  const savingDraft = shallowRef(false);

  const active = shallowRef(true);
  const discardingRef = shallowRef(false);
  const allowSave = shallowRef(false);
  const storageVersion = shallowRef(0);
  const restoreVersion = shallowRef(0);
  const persisted = shallowRef<FeedbackDraft | null>(null);
  const dirty = shallowRef(false);
  const started = shallowRef(false);
  const dragDepth = shallowRef(0);
  const fileInput = shallowRef<HTMLInputElement | null>(null);
  const detailsInput = shallowRef<FeedbackEditorHandle | null>(null);
  const submission = shallowRef<FeedbackSubmission | null>(null);
  const reportRequest = shallowRef<{
    controller: AbortController;
    promise: Promise<FeedbackReport | null>;
  } | null>(null);
  const sendRequest = shallowRef<AbortController | null>(null);
  const statusRequest = shallowRef<AbortController | null>(null);
  const copyRequest = shallowRef<AbortController | null>(null);
  const reportRef = shallowRef<FeedbackReport | null>(null);
  const statusPoll = shallowRef<{
    id: string;
    attempts: number;
  } | null>(null);
  const frozen = computed(
    () => !!busy.value || !!pendingId.value || !hydrated.value || discarding.value,
  );
  const valid = computed(
    () => !!feedback.value.trim() && feedback.value.length <= feedbackLimits.text,
  );
  const draft = computed<FeedbackDraft>(() => ({
    category: kind.value,
    feedback: feedback.value,
    attachments: attachments.value,
    pendingId: pendingId.value,
    reportChoice: reportChoice.value,
  }));
  const currentDraft = shallowRef(draft.value);
  async function restoreDraft() {
    const version = ++restoreVersion.value;
    hydrated.value = false;
    draftError.value = '';
    try {
      const saved = await loadFeedbackDraft(props.ownerId);
      if (!active.value || restoreVersion.value !== version) return;
      const value = saved ?? {
        category: 'bug' as const,
        reportChoice: reportChoice.value,
        feedback: '',
        attachments: [],
        pendingId: null,
      };
      const pending = readFeedbackPending(storageKey.value) ?? value.pendingId;
      persisted.value = value;
      kind.value = value.category;
      setFeedback(value.feedback);
      reportChoice.value = value.reportChoice ?? reportChoice.value;
      if (value.reportChoice !== null)
        writeUiPreference(reportKey.value, String(value.reportChoice));
      attachments.value = value.attachments;
      pendingId.value = pending;
      setReceipt(
        pending
          ? {
              submissionId: pending,
              status: 'unknown',
            }
          : null,
      );
      started.value = (!!saved && hasFeedbackDraft(saved)) || !!pending;
      allowSave.value = true;
      restoreFailed.value = false;
    } catch {
      if (!active.value || restoreVersion.value !== version) return;
      persisted.value = currentDraft.value;
      started.value = true;
      restoreFailed.value = true;
      draftError.value = feedbackText.couldntRestoreYourSavedDraftYouCan;
    } finally {
      if (active.value && restoreVersion.value === version) hydrated.value = true;
    }
  }
  async function persistDraft(value: FeedbackDraft) {
    allowSave.value = true;
    const version = ++storageVersion.value;
    savingDraft.value = true;
    restoreFailed.value = false;
    try {
      await saveFeedbackDraft(props.ownerId, hasFeedbackDraft(value) ? value : null);
      if (!active.value || storageVersion.value !== version) return;
      persisted.value = value;
      if (sameDraft(currentDraft.value, value)) {
        dirty.value = false;
        draftError.value = '';
      }
    } catch {
      if (active.value && storageVersion.value === version)
        draftError.value = feedbackText.yourDraftIsKeptHereButCouldnt;
    } finally {
      if (active.value && storageVersion.value === version) savingDraft.value = false;
    }
  }
  onMount(() => {
    active.value = true;
    void restoreDraft();
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!dirty.value) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      active.value = false;
      restoreVersion.value++;
      storageVersion.value++;
      window.removeEventListener('beforeunload', beforeUnload);
      if (dirty.value && allowSave.value)
        void saveFeedbackDraft(
          props.ownerId,
          hasFeedbackDraft(currentDraft.value) ? currentDraft.value : null,
        ).catch(() => {});
    };
  });
  onChanges(
    () => [
      draft.value,
      hydrated.value,
      discarding.value,
      restoreFailed.value,
      receipt.value?.status,
    ],
    () => {
      if (
        !hydrated.value ||
        discarding.value ||
        restoreFailed.value ||
        receipt.value?.status === 'submitted' ||
        sameDraft(draft.value, persisted.value)
      )
        return;
      const timer = setTimeout(() => void persistDraft(draft.value), 250);
      return () => clearTimeout(timer);
    },
  );
  onChanges(
    () => [props.open, contextAttempt.value],
    () => {
      if (!props.open) return;
      const controller = new AbortController();
      const native = Promise.resolve(desktopFeedbackContext());
      contextError.value = '';
      context.value = null;
      void Promise.allSettled([
        api<FeedbackContext>('/api/feedback/context', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]),
        }),
        native,
      ]).then(([server, native]) => {
        if (controller.signal.aborted) return;
        const device = native.status === 'fulfilled' ? native.value : undefined;
        const dev =
          device?.development ??
          (import.meta.env?.DEV === true ||
            (server.status === 'fulfilled' && server.value.development));
        development.value = dev;
        if (server.status === 'rejected' || native.status === 'rejected') {
          contextError.value = feedbackText.couldntLoadFeedback;
          return;
        }
        context.value = {
          ...server.value,
          ...device,
          appRelease: device?.appRelease ?? server.value.appRelease,
          appModified: device?.appModified ?? server.value.appModified,
          platform: device?.platform ?? server.value.platform ?? (navigator.platform || null),
          development: dev,
        };
      });
      return () => controller.abort();
    },
  );
  onChanges(
    () => [props.open],
    () => {
      if (props.open) return;
      reportRequest.value?.controller.abort();
      reportRequest.value = null;
      copyRequest.value?.abort();
      copyRequest.value = null;
      reportLoading.value = false;
      copyStatus.value = 'idle';
    },
  );
  onChanges(
    () => [props.open, pendingId.value, storageKey.value],
    () => {
      if (!props.open || pendingId.value) return;
      const saved = readFeedbackPending(storageKey.value);
      if (!saved) return;
      started.value = true;
      pendingId.value = saved;
      setReceipt({
        submissionId: saved,
        status: 'unknown',
      });
    },
  );
  onChanges(
    () => [props.open, hydrated.value, pendingId.value, props.screenshot],
    () => {
      if (!props.open || !hydrated.value || pendingId.value || started.value) return;
      started.value = true;
      if (props.screenshot) addAttachments([props.screenshot]);
    },
  );
  onChanges(
    () => [props.open, hydrated.value],
    () => {
      if (props.open && hydrated.value && !pendingId.value) detailsInput.value?.focus();
    },
  );
  onChanges(
    () => [props.open, valid.value, includeReport.value, pendingId.value],
    () => {
      if (props.open && valid.value && includeReport.value && !pendingId.value && !reportRef.value)
        void prepareReport();
    },
  );
  onChanges(
    () => [copyStatus.value],
    () => {
      if (copyStatus.value !== 'copied') return;
      const timer = setTimeout(() => {
        copyStatus.value = 'idle';
      }, 2000);
      return () => clearTimeout(timer);
    },
  );
  onMount(() => () => {
    reportRequest.value?.controller.abort();
    sendRequest.value?.abort();
    copyRequest.value?.abort();
  });
  async function prepareReport() {
    if (reportRef.value && Date.parse(reportRef.value.expiresAt) > Date.now())
      return reportRef.value;
    if (reportRequest.value) return reportRequest.value.promise;
    const controller = new AbortController();
    reportLoading.value = true;
    reportError.value = '';
    report.value = null;
    reportRef.value = null;
    preview.value = false;
    const promise = api<FeedbackReport>('/api/feedback/report', {
      method: 'POST',
      body: JSON.stringify({
        activity: feedbackActivitySnapshot(),
        errors: feedbackErrorsSnapshot(),
        errorsAvailable: feedbackErrorsAvailable(),
        client: feedbackClientState(),
      }),
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30_000)]),
    })
      .then((snapshot) => {
        if (controller.signal.aborted) return null;
        if (!feedbackReportData(snapshot.content))
          throw new Error(feedbackText.updateNodToPrepareARedactedDiagnosticReport);
        reportRef.value = snapshot;
        report.value = snapshot;
        return snapshot;
      })
      .catch((cause) => {
        if (!controller.signal.aborted) reportError.value = errorMessage(cause);
        return null;
      })
      .finally(() => {
        if (reportRequest.value?.controller === controller) reportRequest.value = null;
        if (!controller.signal.aborted) reportLoading.value = false;
      });
    reportRequest.value = {
      controller,
      promise,
    };
    return promise;
  }
  function resetDraft() {
    allowSave.value = true;
    const empty: FeedbackDraft = {
      category: 'bug',
      reportChoice: reportChoice.value,
      feedback: '',
      attachments: [],
      pendingId: null,
    };
    persisted.value = empty;
    currentDraft.value = empty;
    dirty.value = false;
    writeFeedbackPending(storageKey.value, null);
    pendingId.value = null;
    submission.value = null;
    setReceipt(null);
    busy.value = null;
    started.value = false;
    kind.value = 'bug';
    setFeedback('');
    attachments.value = empty.attachments;
    report.value = null;
    reportRef.value = null;
    reportError.value = '';
    preview.value = false;
    error.value = '';
    draftError.value = '';
    restoreFailed.value = false;
    confirmDiscard.value = false;
  }
  function stopStatusCheck() {
    statusPoll.value = null;
    const controller = statusRequest.value;
    if (!controller) return;
    controller.abort();
    statusRequest.value = null;
    if (sendRequest.value === controller) sendRequest.value = null;
    busy.value = null;
  }
  async function clearDraft(accepted: boolean) {
    if (discardingRef.value || (!accepted && sendRequest.value && !statusRequest.value)) return;
    discardingRef.value = true;
    if (!accepted) stopStatusCheck();
    ++storageVersion.value;
    discarding.value = true;
    savingDraft.value = false;
    try {
      await saveFeedbackDraft(props.ownerId, null);
      if (!active.value) return;
      resetDraft();
      props.onDraftCleared?.();
      if (accepted)
        feedbackToasts.add({
          description: feedbackText.thanksForYourFeedback,
          timeout: 6000,
        });
      props.onOpenChange(false);
    } catch {
      if (!active.value) return;
      draftError.value = accepted
        ? feedbackText.yourFeedbackWasSentButTheSaved
        : feedbackText.couldntDiscardTheSavedDraftYourFeedback;
    } finally {
      discardingRef.value = false;
      if (active.value) {
        busy.value = null;
        discarding.value = false;
      }
    }
  }
  function complete() {
    allowSave.value = false;
    setReceipt(
      (current) =>
        current && {
          ...current,
          status: 'submitted',
        },
    );
    void clearDraft(true);
  }
  function applyReceipt(result: FeedbackReceipt) {
    if (result.status === 'submitted') {
      setReceipt(result);
      complete();
      return;
    }
    setReceipt(result);
    if (result.status === 'rejected') {
      writeFeedbackPending(storageKey.value, null);
      pendingId.value = null;
      submission.value = null;
      error.value =
        result.message ||
        (feedback.value || attachments.value.length
          ? feedbackText.couldntSendYourFeedbackYourDraftIs
          : feedbackText.thisSubmissionWasNotReceivedAddYour);
    } else {
      writeFeedbackPending(storageKey.value, result.submissionId);
      pendingId.value = result.submissionId;
    }
  }
  async function send() {
    if (!valid.value || frozen.value || sendRequest.value || !context.value?.enabled) return;
    const existing = readFeedbackPending(storageKey.value);
    if (existing) {
      pendingId.value = existing;
      setReceipt({
        submissionId: existing,
        status: 'unknown',
      });
      return;
    }
    if (
      includeReport.value &&
      (!report.value || Date.parse(report.value.expiresAt) <= Date.now())
    ) {
      reportError.value = feedbackText.refreshTheDiagnosticReportBeforeSending;
      report.value = null;
      reportRef.value = null;
      return;
    }
    const controller = new AbortController();
    sendRequest.value = controller;
    busy.value = 'sending';
    error.value = '';
    setReceipt(null);
    let id: string | null = null;
    try {
      const encoded = await Promise.all(
        attachments.value.map(({ file }) => encodeAttachment(file)),
      );
      if (controller.signal.aborted) return;
      const payload: FeedbackSubmission = {
        submissionId: crypto.randomUUID(),
        category: kind.value,
        feedback: feedback.value.trim(),
        appVersion: context.value.appVersion,
        appRelease: context.value.appRelease,
        appModified: context.value.appModified,
        platform: context.value.platform,
        development: context.value.development,
        source: context.value.source,
        reportId: includeReport.value ? report.value!.id : null,
        attachments: encoded,
      };
      submission.value = payload;
      id = payload.submissionId;
      writeFeedbackPending(storageKey.value, id);
      pendingId.value = id;
      await persistDraft({
        ...currentDraft.value,
        pendingId: id,
      });
      if (controller.signal.aborted) return;
      const result = await api<FeedbackReceipt>('/api/feedback', {
        method: 'POST',
        body: JSON.stringify(payload),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]),
      });
      if (!controller.signal.aborted) applyReceipt(result);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const rejected =
        cause instanceof ApiError &&
        ((cause.status >= 400 && cause.status < 500 && ![408, 409].includes(cause.status)) ||
          cause.status === 503);
      if (id && !rejected)
        applyReceipt({
          submissionId: id,
          status: 'unknown',
        });
      else {
        writeFeedbackPending(storageKey.value, null);
        pendingId.value = null;
        submission.value = null;
        error.value = errorMessage(cause);
        if (cause instanceof ApiError && cause.status === 410) {
          report.value = null;
          reportRef.value = null;
          reportError.value = feedbackText.refreshTheDiagnosticReportBeforeSending;
        }
      }
    } finally {
      if (sendRequest.value === controller) sendRequest.value = null;
      if (!controller.signal.aborted) busy.value = null;
    }
  }
  async function checkStatus() {
    if (!pendingId.value || busy.value || sendRequest.value || discardingRef.value) return;
    const controller = new AbortController();
    sendRequest.value = controller;
    statusRequest.value = controller;
    busy.value = 'checking';
    error.value = '';
    try {
      const result = await api<FeedbackReceipt>(`/api/feedback/${pendingId.value}`, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]),
      });
      if (!controller.signal.aborted && !discardingRef.value) applyReceipt(result);
    } catch {
      if (!controller.signal.aborted) error.value = feedbackText.couldntCheckTheResultTryAgainWhen;
    } finally {
      if (sendRequest.value === controller) sendRequest.value = null;
      if (statusRequest.value === controller) statusRequest.value = null;
      if (!controller.signal.aborted) {
        busy.value = null;
        setStatusCheckVersion((value) => value + 1);
      }
    }
  }
  onChanges(
    () => [
      props.open,
      hydrated.value,
      pendingId.value,
      receipt.value?.status,
      busy.value,
      discarding.value,
      confirmDiscard.value,
      statusCheckVersion.value,
    ],
    () => {
      if (!props.open) {
        statusPoll.value = null;
        return;
      }
      if (
        !hydrated.value ||
        !pendingId.value ||
        receipt.value?.status !== 'unknown' ||
        busy.value ||
        discarding.value ||
        confirmDiscard.value
      )
        return;
      if (statusPoll.value?.id !== pendingId.value)
        statusPoll.value = {
          id: pendingId.value,
          attempts: 0,
        };
      if (statusPoll.value.attempts >= 15) return;
      const delay = statusPoll.value.attempts
        ? Math.min(10_000 * 2 ** (statusPoll.value.attempts - 1), 60_000)
        : 2_000;
      const timer = setTimeout(() => {
        if (discardingRef.value || sendRequest.value || statusPoll.value?.id !== pendingId.value)
          return;
        statusPoll.value.attempts++;
        void checkStatus();
      }, delay);
      return () => clearTimeout(timer);
    },
  );
  async function retryAttachments() {
    if (!pendingId.value || busy.value || sendRequest.value || !receipt.value?.canRetryAttachments)
      return;
    const controller = new AbortController();
    sendRequest.value = controller;
    busy.value = 'repairing';
    error.value = '';
    try {
      const result = await api<FeedbackReceipt>(`/api/feedback/${pendingId.value}/retry`, {
        method: 'POST',
        body: '{}',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]),
      });
      if (!controller.signal.aborted) applyReceipt(result);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (cause instanceof ApiError && cause.status === 410) {
        setReceipt({
          ...receipt.value,
          canRetryAttachments: false,
        });
        error.value = feedbackText.theAttachmentsAreNoLongerAvailableYou;
      } else {
        applyReceipt({
          submissionId: pendingId.value,
          status: 'unknown',
        });
      }
    } finally {
      if (sendRequest.value === controller) sendRequest.value = null;
      if (!controller.signal.aborted) busy.value = null;
    }
  }
  async function copyReport() {
    if (frozen.value || copyRequest.value) return;
    const controller = new AbortController();
    copyRequest.value = controller;
    copyStatus.value = 'copying';
    error.value = '';
    try {
      const snapshot = await prepareReport();
      if (controller.signal.aborted) return;
      if (!snapshot) {
        copyStatus.value = 'idle';
        error.value = feedbackText.couldntPrepareTheTraceTryAgain;
        return;
      }
      await navigator.clipboard.writeText(snapshot.content);
      if (!controller.signal.aborted) copyStatus.value = 'copied';
    } catch (cause) {
      if (!controller.signal.aborted) {
        copyStatus.value = 'idle';
        error.value = errorMessage(cause);
      }
    } finally {
      if (copyRequest.value === controller) copyRequest.value = null;
    }
  }
  function attachmentError(files: File[]) {
    if (files.length > feedbackLimits.attachments) return feedbackText.youCanAttachUpTo3Files;
    if (files.some((file) => !feedbackAttachmentMimeType(file)))
      return feedbackText.chooseImagesPdfsTextLogsJsonOrCsv;
    if (files.some((file) => !file.size || file.size > feedbackLimits.attachmentBytes))
      return feedbackText.eachFileMustBeBetween1ByteAnd;
    if (files.reduce((total, file) => total + file.size, 0) > feedbackLimits.totalAttachmentBytes)
      return feedbackText.keepTheAttachmentsUnder4MbInTotal;
    return '';
  }
  function addAttachments(files: File[]) {
    if (frozen.value || !files.length) return;
    const named = files.map((file, index) => {
      const name = file.name
        .replace(/[\\/\x00-\x1f\x7f]/g, '-')
        .trim()
        .slice(0, 160);
      const type = feedbackAttachmentMimeType(file) ?? file.type;
      return name
        ? new File([file], name, {
            type,
            lastModified: file.lastModified,
          })
        : new File(
            [file],
            `attachment-${attachments.value.length + index + 1}.${type.split('/')[1] || 'txt'}`,
            {
              type,
            },
          );
    });
    const next = [
      ...attachments.value,
      ...named.map((file) => ({
        id: crypto.randomUUID(),
        file,
      })),
    ];
    const failure = attachmentError(next.map(({ file }) => file));
    error.value = failure;
    if (!failure) attachments.value = next;
  }
  return () => {
    currentDraft.value = draft.value;
    dirty.value = hydrated.value && !sameDraft(draft.value, persisted.value);
    function paste(event: ClipboardEvent) {
      if (frozen.value || event.defaultPrevented) return;
      if (!event.clipboardData) return;
      const files = clipboardFiles(event.clipboardData);
      if (!files.length) return;
      if (!event.clipboardData!.getData('text/plain')) event.preventDefault();
      addAttachments(files);
    }
    function drop(event: DragEvent) {
      dragDepth.value = 0;
      dragging.value = false;
      if (!event.dataTransfer!.types.includes('Files')) return;
      event.preventDefault();
      if (!frozen.value) addAttachments(Array.from(event.dataTransfer!.files));
    }
    function sendForm(event: Event) {
      event.preventDefault();
      if (!frozen.value) void send();
    }
    const copyButton = (
      <Button
        type="button"
        variant="ghost"
        disabled={frozen.value || copyStatus.value === 'copying'}
        onClick={() => void copyReport()}
      >
        <Copy size={16} aria-hidden="true" />
        {copyStatus.value === 'copying'
          ? feedbackText.copying
          : copyStatus.value === 'copied'
            ? commonText.copied
            : feedbackText.copyReport}
      </Button>
    );
    return (
      <>
        <Dialog
          open={props.open}
          onOpenChange={(value) => {
            if ((busy.value && busy.value !== 'checking') || discarding.value) return;
            if (!value) stopStatusCheck();
            if (
              !value &&
              dirty.value &&
              !restoreFailed.value &&
              receipt.value?.status !== 'submitted'
            )
              void persistDraft(currentDraft.value);
            props.onOpenChange(value);
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            className="feedback-dialog"
            data-busy={(!!busy.value && busy.value !== 'checking') || discarding.value}
            initialFocus={() => {
              if (!detailsInput.value) return true;
              detailsInput.value.focus();
              return false;
            }}
            finalFocus={() => {
              const target = props.returnFocus();
              return target?.isConnected ? target : true;
            }}
          >
            <header class="feedback-header">
              <DialogTitle>{feedbackText.sendFeedback}</DialogTitle>
            </header>
            <form class="feedback-form" onSubmit={sendForm}>
              <div
                class="feedback-body"
                data-dragging={dragging.value || undefined}
                onPaste={paste}
                onDragenter={(event) => {
                  if (frozen.value || !event.dataTransfer!.types.includes('Files')) return;
                  event.preventDefault();
                  dragDepth.value++;
                  dragging.value = true;
                }}
                onDragover={(event) => {
                  if (!event.dataTransfer!.types.includes('Files')) return;
                  event.preventDefault();
                  event.dataTransfer!.dropEffect = frozen.value ? 'none' : 'copy';
                }}
                onDragleave={() => {
                  dragDepth.value = Math.max(0, dragDepth.value - 1);
                  if (!dragDepth.value) dragging.value = false;
                }}
                onDrop={drop}
              >
                {(!pendingId.value || feedback.value) && (
                  <>
                    <div
                      class="feedback-category-options"
                      role="group"
                      aria-label={feedbackText.feedbackType}
                    >
                      {categories.map((item) => (
                        <button
                          type="button"
                          key={item.id}
                          class={`feedback-category-option ${kind.value === item.id ? 'selected' : ''}`}
                          aria-pressed={kind.value === item.id}
                          disabled={frozen.value}
                          onClick={() => {
                            kind.value = item.id;
                            preview.value = false;
                          }}
                        >
                          <item.icon size={16} aria-hidden="true" />
                          {item.title}
                        </button>
                      ))}
                    </div>
                    <div class="feedback-composer">
                      <FeedbackEditor
                        ref={detailsInput}
                        disabled={frozen.value}
                        value={feedback.value}
                        onChange={setFeedback}
                        onSubmit={() => void send()}
                        onUpload={addAttachments}
                        placeholder={
                          kind.value === 'bug'
                            ? feedbackText.whatWereYouTryingToDoWhat
                            : kind.value === 'feature'
                              ? feedbackText.whatWouldThisHelpYouDo
                              : feedbackText.tellUsWhatsOnYourMind
                        }
                      />
                      <FeedbackAttachments
                        files={attachments.value}
                        disabled={frozen.value}
                        onRemove={(index) => {
                          attachments.value = attachments.value.filter(
                            (_, value) => value !== index,
                          );
                          error.value = '';
                        }}
                        onReplace={(index, file) => {
                          const next = attachments.value.map((current, value) =>
                            value === index ? file : current,
                          );
                          const failure = attachmentError(next.map(({ file }) => file));
                          error.value = failure;
                          if (failure) return false;
                          attachments.value = next;
                          return true;
                        }}
                      />
                      <div class="feedback-composer-toolbar">
                        <input
                          type="file"
                          ref={fileInput}
                          hidden
                          multiple
                          accept={feedbackAttachmentAccept}
                          disabled={frozen.value}
                          onChange={(event) => {
                            addAttachments(
                              Array.from((event.currentTarget as HTMLInputElement).files ?? []),
                            );
                            (event.currentTarget as HTMLInputElement).value = '';
                          }}
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={commonText.attachFiles}
                          title={commonText.attachFiles}
                          disabled={frozen.value}
                          onClick={() => fileInput.value?.click()}
                        >
                          <Paperclip size={16} aria-hidden="true" />
                        </Button>
                      </div>
                    </div>
                    {(!pendingId.value || submission.value) && (
                      <FeedbackDiagnostics
                        included={includeReport.value}
                        report={report.value}
                        preview={preview.value}
                        loading={reportLoading.value}
                        error={reportError.value}
                        frozen={frozen.value}
                        onToggleIncluded={() => {
                          reportChoice.value = !includeReport.value;
                          writeUiPreference(reportKey.value, String(!includeReport.value));
                          preview.value = false;
                        }}
                        onReview={async () => {
                          if (report.value) preview.value = !preview.value;
                          else if (!frozen.value && (await prepareReport())) preview.value = true;
                        }}
                        onRefresh={() => void prepareReport()}
                      />
                    )}
                  </>
                )}
              </div>
              {!hydrated.value && (
                <p class="feedback-draft-status" role="status">
                  {feedbackText.restoringYourDraft}
                </p>
              )}
              {draftError.value && (
                <div class="feedback-send-notice" role="alert">
                  <span>{draftError.value}</span>
                  <button
                    type="button"
                    class="feedback-text-action"
                    disabled={!!busy.value || discarding.value || savingDraft.value}
                    onClick={() => {
                      if (receipt.value?.status === 'submitted') complete();
                      else if (confirmDiscard.value) void clearDraft(false);
                      else void persistDraft(currentDraft.value);
                    }}
                  >
                    {receipt.value?.status === 'submitted' || confirmDiscard.value
                      ? commonText.tryAgain
                      : feedbackText.saveThisDraft}
                  </button>
                </div>
              )}
              {confirmDiscard.value && (
                <div class="feedback-send-notice" role="alert">
                  <strong>{feedbackText.discardThisFeedbackDraft}</strong>
                  <span>
                    {pendingId.value
                      ? feedbackText.thisRemovesTheDraftFromThisDevice
                      : feedbackText.thisRemovesTheTextAndAttachmentsSaved}
                  </span>
                  <div class="feedback-draft-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={discarding.value}
                      onClick={() => {
                        confirmDiscard.value = false;
                      }}
                    >
                      {feedbackText.keepDraft}
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      disabled={discarding.value || (!!busy.value && busy.value !== 'checking')}
                      onClick={() => void clearDraft(false)}
                    >
                      {discarding.value ? feedbackText.discarding : feedbackText.discardDraft}
                    </Button>
                  </div>
                </div>
              )}
              {context.value?.enabled && context.value.recipient && (
                <p class="feedback-send-notice">
                  {feedbackText.sendsYourFeedbackAndSelectedFilesAs}
                  {context.value.recipient}
                  {feedbackText.checkThemForPrivateDetails}
                </p>
              )}
              {(contextError.value || (context.value && !context.value.enabled)) && (
                <div class="feedback-send-notice" role={contextError.value ? 'alert' : 'status'}>
                  <span>{contextError.value || commonText.sendingIsntEnabledInThisBuild}</span>
                  {contextError.value && (
                    <button
                      type="button"
                      class="feedback-text-action"
                      disabled={!!busy.value}
                      onClick={() => setContextAttempt((value) => value + 1)}
                    >
                      {commonText.tryAgain}
                    </button>
                  )}
                </div>
              )}
              {receipt.value && ['unknown', 'partial'].includes(receipt.value.status) && (
                <div class="feedback-send-notice" role="alert">
                  <strong>
                    {receipt.value.status === 'partial'
                      ? feedbackText.yourFeedbackWasReceivedButAnAttachment
                      : feedbackText.weCouldntConfirmTheResult}
                  </strong>
                  <span>
                    {receipt.value.message ||
                      (receipt.value.status === 'partial'
                        ? receipt.value.canRetryAttachments
                          ? feedbackText.youCanRetryTheAttachmentsOrFinish
                          : feedbackText.youCanFinishWithoutTheMissingAttachments
                        : feedbackText.yourFeedbackMayHaveBeenReceivedCheck)}
                  </span>
                  {receipt.value.issueUrl && (
                    <a href={receipt.value.issueUrl} target="_blank" rel="noreferrer">
                      {feedbackText.viewFeedback}
                    </a>
                  )}
                  {receipt.value.status === 'unknown' ? (
                    <button
                      type="button"
                      class="feedback-text-action"
                      disabled={!!busy.value}
                      onClick={() => void checkStatus()}
                    >
                      {busy.value === 'checking'
                        ? commonText.checking
                        : feedbackText.checkSubmissionStatus}
                    </button>
                  ) : (
                    <>
                      {receipt.value.canRetryAttachments && (
                        <button
                          type="button"
                          class="feedback-text-action"
                          disabled={!!busy.value}
                          onClick={() => void retryAttachments()}
                        >
                          {busy.value === 'repairing'
                            ? commonText.retrying
                            : feedbackText.retryAttachments}
                        </button>
                      )}
                      <button
                        type="button"
                        class="feedback-text-action"
                        disabled={!!busy.value}
                        onClick={complete}
                      >
                        {feedbackText.finishWithoutAttachments}
                      </button>
                    </>
                  )}
                </div>
              )}
              {error.value && (
                <p class="feedback-send-notice" role="alert">
                  {error.value}
                </p>
              )}
              <footer class="feedback-footer">
                <div class="feedback-footer-actions">
                  {development.value && copyButton}
                  {hydrated.value && hasFeedbackDraft(draft.value) && !confirmDiscard.value && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={(!!busy.value && busy.value !== 'checking') || discarding.value}
                      onClick={() => {
                        confirmDiscard.value = true;
                      }}
                    >
                      {feedbackText.discardDraft}
                    </Button>
                  )}
                </div>
                <Button
                  type="submit"
                  disabled={
                    frozen.value ||
                    !valid.value ||
                    !context.value?.enabled ||
                    (includeReport.value && (!report.value || reportLoading.value))
                  }
                >
                  <Send size={16} aria-hidden="true" />
                  {busy.value === 'sending' ? commonText.sending : feedbackText.sendFeedback}
                </Button>
              </footer>
            </form>
          </DialogContent>
        </Dialog>

        <Teleport to="body">
          <div>
            <FeedbackToasts />
          </div>
        </Teleport>
      </>
    );
  };
});
