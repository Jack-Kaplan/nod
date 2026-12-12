import { commonText } from '../strings/common';
import { schedulesText } from '../strings/schedules';
import { defineView, onChanges, onMount } from '../lib/view';
import { computed, shallowRef, useId, Fragment } from 'vue';
import {
  ChevronDown,
  ChevronRight,
  LoaderCircle,
  MessageCircle,
  Play,
  Sparkles,
  Square,
} from '../design/icons';
import type { Activity, Schedule, ScheduleHistory, ScheduleRun } from '../../shared/contracts';
import { StatusIcon, statusLabels } from '../components/turn-status';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage, requestAccountVersion } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import { schedulesPath, uncertainScheduleMutation } from '../lib/schedule-reconciliation';
import { scheduleDate, scheduleLabel } from '../lib/schedules';
import { useDateFormat } from '../lib/date-format';
import { DeletePlan } from '../components/delete-plan';
import { LiveLine } from '../components/live-line';
import { describeModelFailure } from '../../shared/model-quota';
import { ModelFailureInline } from '../components/model-failure';
import { MessageText } from '../components/message';
import { PauseSwitch, ScheduleEditor, useDirectChange } from '../components/plan-controls';
import { Button, Loading, Notice } from '../design/ui';
import { money } from '../lib/money';
import { ScheduleCost, ScheduleModel } from '../components/model-choices';
const focusMessage = (messageId: string) =>
  window.dispatchEvent(
    new CustomEvent('nod:focus-message', {
      detail: {
        messageId,
      },
    }),
  );
export function scheduleAskText(
  schedule: Schedule,
  date: (value: string) => string,
  label: string,
) {
  return `Help me adjust the schedule ${JSON.stringify(schedule.title)}, ${schedule.kind === 'once' && schedule.runAt ? date(schedule.runAt) : label} (${schedule.timeZone}). Ask me what I want to change.`;
}
function useScheduleRunner(
  source: () => { schedule: Schedule; activity: Activity[]; onStart?: () => void },
) {
  const inputs = computed(source);
  const dateFormat = useDateFormat();
  const starting = shallowRef(false);

  const stopping = shallowRef(false);

  const runError = shallowRef('');

  const resultTurnId = shallowRef<string>();

  const pendingRun = shallowRef<{
    requestId: string;
    expectedRevision: number;
  } | null>(null);
  const stoppedTurnId = shallowRef<string | null>(null);
  const working = shallowRef(false);
  const change = useDirectChange(() => inputs.value.schedule.id);
  const date = (value: string) =>
    scheduleDate(value, inputs.value.schedule.timeZone, dateFormat.value);
  const canPause = computed(
    () =>
      inputs.value.schedule.enabled ||
      inputs.value.schedule.kind !== 'once' ||
      Boolean(inputs.value.schedule.runAt && Date.parse(inputs.value.schedule.runAt) > Date.now()),
  );
  const ranOnce = computed(
    () =>
      inputs.value.schedule.kind === 'once' &&
      !inputs.value.schedule.enabled &&
      inputs.value.schedule.lastRun &&
      Boolean(inputs.value.schedule.runAt && Date.parse(inputs.value.schedule.runAt) <= Date.now()),
  );
  const group = computed(() => inputs.value.schedule);
  const live = computed(() =>
    inputs.value.activity.find(
      (item) =>
        item.scheduleId === inputs.value.schedule.id &&
        item.doing !== 'queued' &&
        item.turnId !== stoppedTurnId.value &&
        (group.value.activeRun
          ? group.value.activeRun.status !== 'waiting' &&
            group.value.activeRun.turnId === item.turnId
          : !group.value.lastRun ||
            (item.runId !== group.value.lastRun.id && item.since > group.value.lastRun.createdAt)),
    ),
  );
  const activeStatus = computed(() => (live.value ? 'running' : group.value.activeRun?.status));
  const questionMessageId = computed(() =>
    activeStatus.value === 'waiting' ? (group.value.activeRun?.questionMessageId ?? null) : null,
  );
  const runLabel = computed(() =>
    starting.value
      ? schedulesText.starting
      : activeStatus.value
        ? statusLabels[activeStatus.value]
        : pendingRun.value
          ? commonText.tryAgain
          : schedulesText.runNow,
  );
  async function runNow() {
    if (working.value || activeStatus.value) return;
    working.value = true;
    starting.value = true;
    runError.value = '';
    inputs.value.onStart?.();
    const accountVersion = requestAccountVersion();
    const input = pendingRun.value ?? {
      requestId: crypto.randomUUID(),
      expectedRevision: inputs.value.schedule.revision,
    };
    pendingRun.value = input;
    try {
      const run = await api<{
        turnId: string;
        activeRun: Schedule['activeRun'];
      }>(`${schedulesPath}/${encodeURIComponent(inputs.value.schedule.id)}/run`, {
        method: 'POST',
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(45_000),
      });
      if (accountVersion !== requestAccountVersion()) return;
      pendingRun.value = null;
      resultTurnId.value = run.turnId;
      pageDataCache.update<Schedule[]>(
        schedulesPath,
        (items) =>
          items?.map((item) =>
            item.id === inputs.value.schedule.id
              ? {
                  ...item,
                  activeRun: run.activeRun,
                }
              : item,
          ) ?? null,
      );
    } catch (cause) {
      if (accountVersion !== requestAccountVersion()) return;
      const uncertain = uncertainScheduleMutation(cause);
      if (!uncertain) pendingRun.value = null;
      runError.value = uncertain
        ? schedulesText.couldNotConfirmThatTheRunStartedValueSelectTryAgain(
            String(errorMessage(cause)),
          )
        : errorMessage(cause);
    } finally {
      working.value = false;
      starting.value = false;
      if (accountVersion === requestAccountVersion()) {
        pageDataCache.revalidateActive('/api/schedule-runs');
        void pageDataCache.refresh(schedulesPath, true);
      }
    }
  }
  async function stopRun() {
    const turnId = group.value.activeRun?.turnId;
    if (working.value || !turnId) return;
    working.value = true;
    stopping.value = true;
    runError.value = '';
    const accountVersion = requestAccountVersion();
    try {
      await api(
        `${schedulesPath}/${encodeURIComponent(inputs.value.schedule.id)}/runs/${encodeURIComponent(turnId)}/stop`,
        {
          method: 'POST',
          signal: AbortSignal.timeout(45_000),
        },
      );
      if (accountVersion !== requestAccountVersion()) return;
      stoppedTurnId.value = turnId;
      pageDataCache.update<Schedule[]>(
        schedulesPath,
        (items) =>
          items?.map((item) =>
            item.id === inputs.value.schedule.id && item.activeRun?.turnId === turnId
              ? {
                  ...item,
                  activeRun: null,
                }
              : item,
          ) ?? null,
      );
    } catch (cause) {
      if (accountVersion === requestAccountVersion())
        runError.value = uncertainScheduleMutation(cause)
          ? schedulesText.couldNotConfirmThatThisRunStopped(String(errorMessage(cause)))
          : errorMessage(cause);
    } finally {
      working.value = false;
      stopping.value = false;
      if (accountVersion === requestAccountVersion()) {
        pageDataCache.revalidateActive('/api/schedule-runs');
        void pageDataCache.refresh(schedulesPath, true);
      }
    }
  }
  const timing = computed(() =>
    [
      ranOnce.value
        ? statusLabels[inputs.value.schedule.lastRun!.status]
        : !inputs.value.schedule.enabled
          ? schedulesText.paused
          : inputs.value.schedule.kind === 'once'
            ? schedulesText.oneTime
            : null,
      inputs.value.schedule.kind === 'once'
        ? inputs.value.schedule.runAt
          ? date(inputs.value.schedule.runAt)
          : schedulesText.timeUnavailable
        : scheduleLabel(inputs.value.schedule.cron ?? '', dateFormat.value),
      inputs.value.schedule.kind === 'recurring' &&
      inputs.value.schedule.enabled &&
      inputs.value.schedule.nextRun
        ? `next ${date(inputs.value.schedule.nextRun)}`
        : null,
      inputs.value.schedule.timeZone !== dateFormat.value.timeZone
        ? inputs.value.schedule.timeZone
        : null,
    ].filter(Boolean),
  );
  return computed(() => ({
    date,
    canPause: canPause.value,
    activeRun: group.value.activeRun,
    activeStatus: activeStatus.value,
    questionMessageId: questionMessageId.value,
    live: live.value,
    runLabel: runLabel.value,
    starting: starting.value,
    stopping: stopping.value,
    runError: runError.value,
    resultTurnId: resultTurnId.value,
    change: change.value,
    timing: timing.value,
    runNow,
    stopRun,
  }));
}
export const ScheduleRow = defineView(function ScheduleRow(props: {
  schedule: Schedule;
  activity: Activity[];
  onAsk(text: string): void;
  onOpen?(): void;
}) {
  const dateFormat = useDateFormat();
  const showRuns = shallowRef(false);

  const toggled = shallowRef(false);

  const open = computed(() => !props.onOpen && toggled.value);
  const detailsId = useId();
  const scheduleRunner = useScheduleRunner(() => ({
    schedule: props.schedule,
    activity: props.activity,
    onStart: () => {
      showRuns.value = true;
      if (!props.onOpen) toggled.value = true;
    },
  }));
  return () => {
    const activeScheduleRunner = scheduleRunner.value;
    function toggle() {
      if (props.onOpen) return props.onOpen();
      toggled.value = !open.value;
      showRuns.value = true;
    }
    function toggleFromRow(event: MouseEvent) {
      const target = event.target as HTMLElement;
      if (
        !(event.currentTarget as HTMLDivElement).contains(target) ||
        target.closest('button, a, input, label')
      )
        return;
      toggle();
    }
    return (
      <article
        class="schedule-row"
        data-open={open.value || undefined}
        data-paused={!props.schedule.enabled || undefined}
      >
        <div class="schedule-row-main" onClick={toggleFromRow}>
          <div class="schedule-row-switch">
            {activeScheduleRunner.canPause && (
              <PauseSwitch schedule={props.schedule} change={activeScheduleRunner.change} />
            )}
          </div>
          <div class="schedule-row-name">
            <h2>
              <button
                type="button"
                class="schedule-row-title"
                aria-expanded={props.onOpen ? undefined : open.value}
                aria-controls={props.onOpen ? undefined : detailsId}
                onClick={toggle}
              >
                {props.schedule.title}
              </button>
            </h2>
            <p class="schedule-row-when">
              <span>
                {activeScheduleRunner.timing.map((part, index) => (
                  <Fragment key={index}>
                    {index > 0 && '\u00a0· '}
                    <span class="schedule-row-part">{part}</span>
                  </Fragment>
                ))}
              </span>
              {activeScheduleRunner.questionMessageId ? (
                <button
                  type="button"
                  class="task-status"
                  data-status="needs_you"
                  aria-label={schedulesText.openTheQuestionForTitle(String(props.schedule.title))}
                  onClick={() =>
                    activeScheduleRunner.questionMessageId &&
                    focusMessage(activeScheduleRunner.questionMessageId)
                  }
                >
                  <MessageCircle size={12} aria-hidden="true" />
                  {schedulesText.needsYourInput}
                </button>
              ) : (
                activeScheduleRunner.activeStatus && (
                  <span class="task-status" data-status={activeScheduleRunner.activeStatus}>
                    <StatusIcon status={activeScheduleRunner.activeStatus} />
                    {statusLabels[activeScheduleRunner.activeStatus]}
                  </span>
                )
              )}
            </p>
          </div>
          <div class="schedule-row-model">
            <ScheduleModel schedule={props.schedule} />
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="schedule-row-run"
            disabled={
              activeScheduleRunner.starting ||
              Boolean(
                activeScheduleRunner.activeStatus && !activeScheduleRunner.questionMessageId,
              ) ||
              activeScheduleRunner.change.busy ||
              activeScheduleRunner.change.uncertain
            }
            aria-label={schedulesText.runlabelForTitle(
              String(activeScheduleRunner.runLabel),
              String(props.schedule.title),
            )}
            title={activeScheduleRunner.runLabel}
            aria-busy={activeScheduleRunner.starting}
            aria-live="polite"
            onClick={() => {
              if (activeScheduleRunner.questionMessageId)
                focusMessage(activeScheduleRunner.questionMessageId);
              else void activeScheduleRunner.runNow();
            }}
          >
            {activeScheduleRunner.starting ? (
              <LoaderCircle size={16} className="spin" aria-hidden="true" />
            ) : activeScheduleRunner.activeStatus ? (
              <StatusIcon status={activeScheduleRunner.activeStatus} />
            ) : (
              <Play size={16} aria-hidden="true" />
            )}
          </Button>
          {props.onOpen ? (
            <ChevronRight size={16} className="schedule-row-chevron" aria-hidden="true" />
          ) : (
            <ChevronDown size={16} className="schedule-row-chevron" aria-hidden="true" />
          )}
        </div>
        {activeScheduleRunner.live && (
          <div class="schedule-live-line">
            <LiveLine item={activeScheduleRunner.live} quiet={false} />
          </div>
        )}
        {activeScheduleRunner.runError && <Notice>{activeScheduleRunner.runError}</Notice>}
        {!props.onOpen && (
          <div
            class="saved-plan-details schedule-row-details"
            id={detailsId}
            data-open={open.value}
            aria-hidden={!open.value}
            inert={!open.value}
          >
            <div class="saved-plan-details-content">
              <div class="schedule-row-more">
                <p class="saved-plan-description">{props.schedule.prompt}</p>
                <ScheduleCost schedule={props.schedule} />
                {props.schedule.baselineObservation?.status === 'verified' && (
                  <p class="saved-plan-note">
                    {schedulesText.baseline}
                    {props.schedule.baselineObservation.value} ·{' '}
                    {activeScheduleRunner.date(props.schedule.baselineObservation.checkedAt)}
                  </p>
                )}
                <div class="schedule-row-actions">
                  {activeScheduleRunner.activeRun && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={activeScheduleRunner.stopping || activeScheduleRunner.starting}
                      aria-label={schedulesText.stopThisRunForTitle(String(props.schedule.title))}
                      aria-busy={activeScheduleRunner.stopping}
                      onClick={() => void activeScheduleRunner.stopRun()}
                    >
                      {activeScheduleRunner.stopping ? (
                        <LoaderCircle size={16} className="spin" aria-hidden="true" />
                      ) : (
                        <Square size={16} aria-hidden="true" />
                      )}
                      {activeScheduleRunner.stopping
                        ? commonText.stopping
                        : schedulesText.stopThisRun}
                    </Button>
                  )}
                  <ScheduleEditor schedule={props.schedule} change={activeScheduleRunner.change} />
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={schedulesText.askNodAboutTitle(String(props.schedule.title))}
                    onClick={() =>
                      props.onAsk(
                        scheduleAskText(
                          props.schedule,
                          activeScheduleRunner.date,
                          scheduleLabel(props.schedule.cron ?? '', dateFormat.value),
                        ),
                      )
                    }
                  >
                    <Sparkles size={16} aria-hidden="true" />
                    {commonText.askNod}
                  </Button>
                  <DeletePlan id={props.schedule.id} title={props.schedule.title} />
                </div>
                {showRuns.value && (
                  <ScheduleRuns
                    schedule={props.schedule}
                    resultTurnId={activeScheduleRunner.resultTurnId}
                    questionMessageId={activeScheduleRunner.questionMessageId}
                  />
                )}
              </div>
            </div>
          </div>
        )}
      </article>
    );
  };
});
export const ScheduleDetail = defineView(function ScheduleDetail(props: {
  schedule: Schedule;
  activity: Activity[];
  onAsk(text: string): void;
  askLabel: string;
}) {
  const dateFormat = useDateFormat();
  const more = shallowRef(false);

  const runControl = useScheduleRunner(() => ({
    schedule: props.schedule,
    activity: props.activity,
  }));
  return () => {
    const long = props.schedule.prompt.length > 220 || props.schedule.prompt.split('\n').length > 3;
    return (
      <div class="schedule-detail" data-paused={!props.schedule.enabled || undefined}>
        <div class="schedule-detail-actions">
          {runControl.value.activeRun ? (
            <Button
              variant="outline"
              size="sm"
              disabled={runControl.value.stopping || runControl.value.starting}
              aria-busy={runControl.value.stopping}
              onClick={() => void runControl.value.stopRun()}
            >
              {runControl.value.stopping ? (
                <LoaderCircle size={16} className="spin" aria-hidden="true" />
              ) : (
                <Square size={16} aria-hidden="true" />
              )}
              {runControl.value.stopping ? commonText.stopping : schedulesText.stopThisRun}
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={
                runControl.value.starting ||
                Boolean(runControl.value.activeStatus && !runControl.value.questionMessageId) ||
                runControl.value.change.busy ||
                runControl.value.change.uncertain
              }
              aria-busy={runControl.value.starting}
              onClick={() => {
                if (runControl.value.questionMessageId)
                  focusMessage(runControl.value.questionMessageId);
                else void runControl.value.runNow();
              }}
            >
              {runControl.value.starting ? (
                <LoaderCircle size={16} className="spin" aria-hidden="true" />
              ) : (
                <Play size={16} aria-hidden="true" />
              )}
              {runControl.value.questionMessageId
                ? schedulesText.answerTheQuestion
                : runControl.value.runLabel}
            </Button>
          )}
          <ScheduleEditor schedule={props.schedule} change={runControl.value.change} />
          <Button
            variant="ghost"
            size="sm"
            onClick={() =>
              props.onAsk(
                scheduleAskText(
                  props.schedule,
                  runControl.value.date,
                  scheduleLabel(props.schedule.cron ?? '', dateFormat.value),
                ),
              )
            }
          >
            <Sparkles size={16} aria-hidden="true" />
            {props.askLabel}
          </Button>
          <span class="schedule-detail-gap" />
          {runControl.value.canPause && (
            <PauseSwitch schedule={props.schedule} change={runControl.value.change} />
          )}
          <DeletePlan id={props.schedule.id} title={props.schedule.title} />
        </div>
        {runControl.value.live && (
          <div class="schedule-live-line">
            <LiveLine item={runControl.value.live} quiet={false} />
          </div>
        )}
        {runControl.value.runError && <Notice>{runControl.value.runError}</Notice>}
        <div class="schedule-detail-card">
          <div class="schedule-detail-row">
            <span>{commonText.model}</span>
            <ScheduleModel schedule={props.schedule} />
          </div>
          <div class="schedule-detail-what">
            <span>{schedulesText.whatItDoes}</span>
            <p data-clamped={long && !more.value ? true : undefined}>{props.schedule.prompt}</p>
            {long && (
              <button
                type="button"
                class="schedule-detail-more"
                onClick={() => {
                  more.value = !more.value;
                }}
              >
                {more.value ? commonText.showLess : commonText.showMore}
              </button>
            )}
          </div>
          {props.schedule.baselineObservation?.status === 'verified' && (
            <p class="saved-plan-note">
              {schedulesText.baseline}
              {props.schedule.baselineObservation.value} ·{' '}
              {runControl.value.date(props.schedule.baselineObservation.checkedAt)}
            </p>
          )}
        </div>
        <div class="schedule-detail-cost">
          <ScheduleCost schedule={props.schedule} />
        </div>
        <ScheduleRuns
          schedule={props.schedule}
          resultTurnId={runControl.value.resultTurnId}
          questionMessageId={runControl.value.questionMessageId}
        />
      </div>
    );
  };
});
function quietScheduleRun(run: ScheduleRun) {
  return (
    run.status === 'succeeded' &&
    !run.error &&
    !run.messageId &&
    !run.observation &&
    !run.attachmentMessageId &&
    (run.quiet ?? true)
  );
}
const ScheduleRunLine = defineView(function ScheduleRunLine(props: {
  run: ScheduleRun;
  selected: boolean;
  detailId: string;
  onSelect(): void;
}) {
  const dateFormat = useDateFormat();
  return () => (
    <li>
      <button
        type="button"
        class="schedule-run-line"
        aria-current={props.selected || undefined}
        aria-controls={props.detailId}
        onClick={props.onSelect}
      >
        <time datetime={props.run.scheduledFor}>
          {scheduleDate(props.run.scheduledFor, props.run.timeZone, dateFormat.value)}
        </time>
        <span class="task-status" data-status={props.run.status}>
          <StatusIcon status={props.run.status} />
          {statusLabels[props.run.status]}
        </span>
        <span class="schedule-run-preview">
          {(() => {
            const failure = props.run.error ? describeModelFailure(props.run.error) : undefined;
            return failure
              ? `${failure.title} — ${failure.guidance}`
              : props.run.error ||
                  props.run.messagePreview ||
                  props.run.observation?.summary ||
                  (quietScheduleRun(props.run) ? schedulesText.checkedNothingToSend2 : '');
          })()}
        </span>
        <span class="schedule-run-cost">
          {typeof props.run.costUsd === 'number' ? money(props.run.costUsd) : ''}
        </span>
      </button>
    </li>
  );
});
const ScheduleRunDetail = defineView(function ScheduleRunDetail(props: {
  run: ScheduleRun;
  id: string;
  questionMessageId: string | null;
}) {
  const dateFormat = useDateFormat();
  return () => {
    const activeQuestionMessageId = props.questionMessageId;
    const date = (value: string) => scheduleDate(value, props.run.timeZone, dateFormat.value);
    const text = props.run.messageText || props.run.messagePreview || '';
    const facts = [
      typeof props.run.costUsd === 'number'
        ? `${money(props.run.costUsd)}${['queued', 'running', 'waiting'].includes(props.run.status) ? ' so far' : ' recorded cost'}`
        : null,
      props.run.timeZone !== dateFormat.value.timeZone ? props.run.timeZone : null,
    ].filter(Boolean);
    return (
      <section
        class="schedule-run-detail"
        id={props.id}
        aria-label={`${props.run.title}, ${date(props.run.scheduledFor)}`}
      >
        <div class="schedule-run-detail-heading">
          <time datetime={props.run.scheduledFor}>{date(props.run.scheduledFor)}</time>
          {activeQuestionMessageId ? (
            <button
              type="button"
              class="task-status"
              data-status={props.run.status}
              aria-label={schedulesText.openTheQuestionForTitle(String(props.run.title))}
              onClick={() => focusMessage(activeQuestionMessageId)}
            >
              <StatusIcon status={props.run.status} />
              {statusLabels[props.run.status]}
            </button>
          ) : (
            <span class="task-status" data-status={props.run.status}>
              <StatusIcon status={props.run.status} />
              {statusLabels[props.run.status]}
            </span>
          )}
        </div>
        {facts.length > 0 && <p class="saved-plan-note">{facts.join(' · ')}</p>}
        {props.run.error &&
          (() => {
            const failure = describeModelFailure(props.run.error);
            return failure ? (
              <div class="schedule-run-error">
                <ModelFailureInline failure={failure} />
              </div>
            ) : (
              <p class="schedule-run-error">{props.run.error}</p>
            );
          })()}
        {props.run.observation && (
          <p class="saved-plan-note">
            {props.run.observation.status === 'verified'
              ? props.run.observation.value
              : schedulesText.sourceUnavailable}{' '}
            · {schedulesText.checked}{' '}
            <time datetime={props.run.observation.checkedAt}>
              {date(props.run.observation.checkedAt)}
            </time>{' '}
            · {props.run.observation.summary}{' '}
            <a href={props.run.observation.sourceUrl} target="_blank" rel="noopener noreferrer">
              {commonText.source}
            </a>
          </p>
        )}
        {text.trim() ? (
          <div class="schedule-run-text">
            <MessageText text={text} />
          </div>
        ) : (
          quietScheduleRun(props.run) && (
            <p class="saved-plan-note">{schedulesText.checkedNothingToSend}</p>
          )
        )}
        {props.run.attachmentMessageId && (
          <Button
            variant="ghost"
            size="sm"
            className="schedule-run-files"
            onClick={() => focusMessage(props.run.attachmentMessageId!)}
          >
            {schedulesText.showFilesInChat}
          </Button>
        )}
      </section>
    );
  };
});
const ScheduleRuns = defineView(function ScheduleRuns(props: {
  schedule: Schedule;
  resultTurnId?: string;
  questionMessageId: string | null;
}) {
  const history = useScheduleHistory(() => props.schedule.id);
  const selectedId = shallowRef<string>();

  const detailId = useId();
  onChanges(
    () => [props.resultTurnId],
    () => {
      if (props.resultTurnId) selectedId.value = undefined;
    },
  );
  return () => {
    const selected =
      history.value.runs.find((run) => run.id === selectedId.value) ??
      history.value.runs.find((run) => run.turnId === props.resultTurnId) ??
      history.value.runs[0];
    return (
      <section
        class="schedule-runs"
        aria-label={schedulesText.runsForTitle(String(props.schedule.title))}
      >
        <h3>{schedulesText.runs}</h3>
        {history.value.error && (
          <Notice>
            {schedulesText.couldNotLoadRuns}
            {history.value.error}{' '}
            <Button
              variant="ghost"
              size="sm"
              disabled={history.value.refreshing}
              onClick={() => void history.value.refresh()}
            >
              {history.value.refreshing ? commonText.retrying : commonText.tryAgain}
            </Button>
          </Notice>
        )}
        {!history.value.data && history.value.loading && (
          <Loading label={schedulesText.loadingRuns} />
        )}
        {history.value.data && !history.value.runs.length && (
          <p class="saved-plan-note">{schedulesText.noRunsYet}</p>
        )}
        {selected && (
          <div class="schedule-runs-body">
            <div class="schedule-runs-index">
              <ol class="schedule-run-lines">
                {history.value.runs.map((run) => (
                  <ScheduleRunLine
                    key={run.id}
                    run={run}
                    selected={run.id === selected.id}
                    detailId={detailId}
                    onSelect={() => {
                      selectedId.value = run.id;
                    }}
                  />
                ))}
              </ol>
              {history.value.earlierError && <Notice>{history.value.earlierError}</Notice>}
              {history.value.cursor && (
                <Button
                  variant="ghost"
                  className="schedule-history-more"
                  size="sm"
                  disabled={history.value.loadingEarlier}
                  onClick={() => void history.value.loadEarlier()}
                >
                  {history.value.loadingEarlier
                    ? commonText.loading
                    : schedulesText.loadEarlierRuns}
                </Button>
              )}
            </div>
            <ScheduleRunDetail
              run={selected}
              id={detailId}
              questionMessageId={
                selected.id === props.schedule.activeRun?.runId ? props.questionMessageId : null
              }
            />
          </div>
        )}
      </section>
    );
  };
});
function useScheduleHistory(source: () => string) {
  const scheduleId = computed(source);
  const historyPath = computed(
    () => `/api/schedule-runs?scheduleId=${encodeURIComponent(scheduleId.value)}&limit=10`,
  );
  const recent = usePageData<ScheduleHistory>(() => historyPath.value);
  const earlier = shallowRef<ScheduleHistory | null>(null);

  const loadingEarlier = shallowRef(false);

  const earlierError = shallowRef('');

  const request = shallowRef<AbortController | null>(null);
  onMount(() => () => request.value?.abort());
  const cursor = computed(() =>
    earlier.value ? earlier.value.nextCursor : recent.value.data?.nextCursor,
  );
  const runs = computed(() =>
    [
      ...new Map(
        [...(earlier.value?.runs ?? []), ...(recent.value.data?.runs ?? [])].map((run) => [
          run.id,
          run,
        ]),
      ).values(),
    ].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
  );
  async function loadEarlier() {
    if (!cursor.value || loadingEarlier.value) return;
    const controller = new AbortController();
    request.value?.abort();
    request.value = controller;
    loadingEarlier.value = true;
    earlierError.value = '';
    try {
      const next = await api<ScheduleHistory>(
        `${historyPath.value}&cursor=${encodeURIComponent(cursor.value)}`,
        {
          signal: controller.signal,
        },
      );
      if (!controller.signal.aborted)
        earlier.value = {
          runs: [...runs.value, ...next.runs],
          nextCursor: next.nextCursor,
        };
    } catch (cause) {
      if (!controller.signal.aborted)
        earlierError.value = schedulesText.couldNotLoadEarlierRunsValue(
          String(errorMessage(cause)),
        );
    } finally {
      if (!controller.signal.aborted) loadingEarlier.value = false;
    }
  }
  return computed(() => ({
    ...recent.value,
    runs: runs.value,
    cursor: cursor.value,
    loadEarlier,
    loadingEarlier: loadingEarlier.value,
    earlierError: earlierError.value,
  }));
}
