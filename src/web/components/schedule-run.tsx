import { schedulesText } from '../strings/schedules';
import { defineView } from '../lib/view';
import { shallowRef, computed } from 'vue';
import { scheduleRunLate, type ScheduleRunPresentation } from '../../shared/presentation';
import { appPages } from '../../shared/app-links';
import { describeModelFailure, modelFailureAlternative } from '../../shared/model-quota';
import { useAnalyticsView } from '../hooks/use-analytics-view';
import {
  analyticsForCurrentSession,
  captureAnalytics,
  type ScheduleNoticeKind,
} from '../lib/analytics';
import { api, errorMessage } from '../lib/api';
import { formatDateTime, formatTime, useDateFormat } from '../lib/date-format';
import { schedulesPath, uncertainScheduleMutation } from '../lib/schedule-reconciliation';
import { Check, CircleAlert, Play, Server } from '../design/icons';
import { ModelFailureFix, modelFailureBlocksRetry, NoticeDetails } from './model-failure';
import { Button } from '../design/ui';
function runs(count: number) {
  return `${count >= 100 ? '100 or more' : count} ${count === 1 ? 'run' : 'runs'}`;
}
function lateness(run: ScheduleRunPresentation) {
  const minutes = Math.round((Date.parse(run.startedAt) - Date.parse(run.dueAt)) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}
function skippedText(run: ScheduleRunPresentation) {
  const stopped = run.skipped.filter((skip) => skip.reason === 'stopped').length;
  const paused = run.skipped.length - stopped;
  return [
    stopped ? `${runs(stopped)} skipped while Nod was off or this computer was asleep.` : '',
    paused ? `${runs(paused)} skipped while the model was paused after failed requests.` : '',
  ]
    .filter(Boolean)
    .join(' ');
}
function firstSentence(text: string) {
  const sentence = text.trim().split(/(?<=[.!?])\s/)[0] ?? '';
  return sentence.length > 200 ? '' : /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
}
function noticeKind(run: ScheduleRunPresentation): ScheduleNoticeKind {
  if (run.outcome === 'ran') return scheduleRunLate(run) ? 'ran_late' : 'ran_after_skips';
  return run.link === 'models'
    ? 'failed_model'
    : run.link === 'usage'
      ? 'failed_usage'
      : run.code
        ? 'failed_offline'
        : 'failed_other';
}
const RunNow = defineView(function RunNow(props: {
  run: ScheduleRunPresentation;
  onStarted: () => void;
}) {
  const state = shallowRef<'idle' | 'busy'>('idle');

  const error = shallowRef('');

  const pending = shallowRef<{
    requestId: string;
    expectedRevision: number;
  } | null>(null);
  return () => {
    async function start() {
      state.value = 'busy';
      error.value = '';
      const input = (pending.value ??= {
        requestId: crypto.randomUUID(),
        expectedRevision: props.run.revision,
      });
      const capture = analyticsForCurrentSession();
      try {
        await api(`${schedulesPath}/${encodeURIComponent(props.run.scheduleId)}/run`, {
          method: 'POST',
          body: JSON.stringify(input),
          signal: AbortSignal.timeout(45_000),
        });
        pending.value = null;
        capture('schedule_notice_action', {
          kind: noticeKind(props.run),
          action: 'run_now',
        });
        props.onStarted();
      } catch (cause) {
        const uncertain = uncertainScheduleMutation(cause);
        if (!uncertain) pending.value = null;
        error.value = uncertain
          ? schedulesText.couldNotConfirmThatTheRunStarted(String(errorMessage(cause)))
          : errorMessage(cause);
        state.value = 'idle';
      }
    }
    return (
      <>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={state.value === 'busy'}
          onClick={() => void start()}
        >
          <Play size={14} aria-hidden="true" />
          {state.value === 'busy' ? schedulesText.starting : schedulesText.runNow}
        </Button>
        {error.value && (
          <p class="schedule-run-error" role="alert">
            {error.value}
          </p>
        )}
      </>
    );
  };
});
export const ScheduleRunTrack = defineView(function ScheduleRunTrack(props: {
  run: ScheduleRunPresentation;
}) {
  const format = useDateFormat();
  const zoned = computed(() => ({
    ...format.value,
    timeZone: props.run.timeZone,
  }));
  const restarted = shallowRef(false);

  const kind = computed(() => noticeKind(props.run));
  const root = useAnalyticsView<HTMLElement, 'schedule_notice_viewed'>(() => ({
    event: 'schedule_notice_viewed',
    properties: {
      kind: kind.value,
    },
    key: `${props.run.scheduleId}:${props.run.dueAt}`,
  }));
  return () => {
    const followed = (action: 'models' | 'usage' | 'server') => () =>
      captureAnalytics('schedule_notice_action', {
        kind: kind.value,
        action,
      });
    const failed = props.run.outcome === 'failed';
    const late = scheduleRunLate(props.run);
    const day = (value: string | number) =>
      new Intl.DateTimeFormat('en-CA', {
        timeZone: props.run.timeZone,
      }).format(new Date(value));
    const time = (value: string) =>
      day(value) === day(Date.now())
        ? formatTime(value, zoned.value)
        : formatDateTime(value, format.value, {
            timeZone: props.run.timeZone,
            weekday: true,
          });
    const skipped = skippedText(props.run);
    const settled = !failed || restarted.value;
    const modelFailure =
      failed && props.run.reason ? describeModelFailure(props.run.reason) : undefined;
    const reason = !failed
      ? ''
      : modelFailure
        ? modelFailure.sentence
        : props.run.link === 'models'
          ? schedulesText.theModelRequestFailed
          : firstSentence(props.run.reason ?? '') || schedulesText.somethingWentWrongWhileItRan;
    const alternative = modelFailure ? modelFailureAlternative(props.run.reason ?? '') : undefined;
    const stated = props.run.reason?.trim().replace(/(?<![.!?])$/, '.');
    const details = modelFailure
      ? modelFailure.details
      : [stated !== reason ? props.run.reason : '', props.run.code].filter(Boolean).join(' · ');
    const blocked = props.run.link === 'usage' || modelFailureBlocksRetry(modelFailure);
    const headline = failed
      ? `${props.run.title} didn't run at ${time(props.run.dueAt)}`
      : late
        ? `${props.run.title} ran late`
        : `${props.run.title} ran after skipped runs`;
    return (
      <section
        ref={root}
        class="chat-notice"
        data-tone={settled ? 'done' : 'error'}
        aria-label={headline}
      >
        <header class="chat-notice-header">
          {settled ? (
            <Check size={16} className="chat-notice-icon" aria-hidden="true" />
          ) : (
            <CircleAlert size={16} className="chat-notice-icon" aria-hidden="true" />
          )}
          <span class="chat-notice-title">{headline}</span>
        </header>
        {failed ? (
          <p class="chat-notice-text">
            {reason}
            {alternative ? ` ${alternative}` : ''}
            {late
              ? schedulesText.triedAtValueWhenNodWasRunning(String(time(props.run.startedAt)))
              : ''}
          </p>
        ) : (
          late && (
            <p class="chat-notice-text">
              {schedulesText.due}
              {time(props.run.dueAt)}
              {schedulesText.started}
              {time(props.run.startedAt)}, {lateness(props.run)}
              {schedulesText.late}
            </p>
          )
        )}
        {skipped && <p class="chat-notice-text chat-notice-quiet">{skipped}</p>}
        {settled ? (
          <p class="chat-notice-text chat-notice-quiet" role="status">
            {restarted.value ? schedulesText.itsRunningNow : ''}
            {schedulesText.youDontNeedToDoAnything}
          </p>
        ) : (
          <div class="chat-notice-actions">
            {modelFailure && (
              <ModelFailureFix failure={modelFailure} onFollow={followed('models')} />
            )}
            {props.run.link === 'usage' && (
              <a class="button button-sm button-primary" href="/usage" onClick={followed('usage')}>
                {schedulesText.raiseTheLimit}
              </a>
            )}
            {!blocked && (
              <RunNow
                run={props.run}
                onStarted={() => {
                  restarted.value = true;
                }}
              />
            )}
            {props.run.link === 'server' && (
              <a
                class="chat-notice-link"
                href="https://nod.n8n.io/docs/deploy/self-host/"
                target="_blank"
                rel="noreferrer"
                onClick={followed('server')}
              >
                <Server size={14} aria-hidden="true" />
                {schedulesText.keepSchedulesRunningWhileThisComputerSleeps}
              </a>
            )}
            {props.run.link === 'models' && !blocked && (
              <a class="chat-notice-link" href="/settings/models" onClick={followed('models')}>
                {appPages['/settings/models']}
              </a>
            )}
          </div>
        )}
        {failed && !settled && details && <NoticeDetails>{details}</NoticeDetails>}
      </section>
    );
  };
});
