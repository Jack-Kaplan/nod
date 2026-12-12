import { commonText } from '../strings/common';
import { schedulesText } from '../strings/schedules';
import { defineView, onChanges } from '../lib/view';
import { computed, shallowRef, useId } from 'vue';
import Markdown from '../components/markdown';
import {
  CalendarClock,
  ChevronDown,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  Clock,
  Globe2,
  Hourglass,
  LoaderCircle,
  LockKeyhole,
  MessageCircle,
  MessageSquare,
} from '../design/icons';
import type {
  Activity,
  Schedule,
  Task,
  TaskDetail,
  WorkspaceCommand,
} from '../../shared/contracts';
import { taskHeadline, taskLabels } from '../../shared/task-status';
import { InlineName } from '../components/inline-name';
import { WorkspaceCommandDialog, WorkspaceCommandLine } from '../components/workspace-command';
import { pageDataCache } from '../lib/page-data-cache';
import { api, post, errorMessage } from '../lib/api';
import { NewPlan, PlanToast, ScheduleTask } from '../components/plan-controls';
import { Button, Loading, Notice } from '../design/ui';
import { MessageText } from '../components/message';
import { usePageData } from '../hooks/use-page-data';
import { captureAnalytics } from '../lib/analytics';
import { desktopRuntimeAvailable } from '../lib/desktop';
import { formatDateTime, useDateFormat } from '../lib/date-format';

import { ScheduleRow } from './schedule';
import { ScheduleIdeas } from '../components/schedule-ideas';
import { WorkModel } from '../components/model-choices';
const icons = {
  queued: Clock,
  failed: CircleAlert,
  working: LoaderCircle,
  needs_you: MessageCircle,
  waiting: Hourglass,
  scheduled: CalendarClock,
  done: CircleCheck,
  cancelled: CircleSlash,
};
const closed = (task: Task) => task.status === 'done' || task.status === 'cancelled';
const showMessage = (messageId: string) =>
  window.dispatchEvent(
    new window.CustomEvent('nod:focus-message', {
      detail: {
        messageId,
      },
    }),
  );
const TaskActivity = defineView(function TaskActivity(props: { id: string }) {
  const data = usePageData<TaskDetail>(() => `/api/tasks/${props.id}`);
  return () => {
    if (data.value.error)
      return (
        <Notice>
          {schedulesText.couldNotLoadActivity}
          {data.value.error}
        </Notice>
      );
    const rows: Array<
      TaskDetail['events'][number] & {
        count: number;
      }
    > = [];
    for (const event of data.value.data?.events ?? []) {
      const last = rows.at(-1);
      if (
        last &&
        event.type !== 'message' &&
        event.type !== 'step' &&
        last.type === event.type &&
        last.summary === event.summary &&
        last.site === event.site &&
        last.parentRunId === event.parentRunId
      )
        last.count++;
      else
        rows.push({
          ...event,
          count: 1,
        });
    }
    return (
      <ol class="task-activity" role="list">
        {rows.map((event) => (
          <li
            key={event.id}
            data-kind={event.type === 'message' || event.type === 'step' ? event.type : 'tool'}
            data-helper={Boolean(event.parentRunId)}
          >
            {event.type === 'message' || event.type === 'step' ? (
              <Markdown allowedElements={[]} unwrapDisallowed>
                {event.summary}
              </Markdown>
            ) : (
              <span>
                {event.type === 'tool_failed' && (
                  <CircleAlert
                    size={14}
                    aria-label={schedulesText.failed}
                    className="task-activity-failed"
                  />
                )}
                {event.parentRunId ? schedulesText.helper : ''}
                {event.summary}
                {event.site ? ` · ${event.site}` : ''}
                {event.count > 1 ? ` ×${event.count}` : ''}
              </span>
            )}
          </li>
        ))}
      </ol>
    );
  };
});
const TaskCommands = defineView(function TaskCommands(props: { id: string }) {
  const data = usePageData<{
    commands: WorkspaceCommand[];
  }>(() => `/api/tasks/${props.id}/commands`);
  const commands = computed(() => data.value.data?.commands ?? []);
  const selected = shallowRef<string | null>(null);

  return () => (
    <section class="task-commands" aria-label={schedulesText.workspaceCommands}>
      <p class="task-commands-where">
        <LockKeyhole size={14} aria-hidden="true" />
        {schedulesText.nodRunsTheseInItsIsolatedWorkspace}
      </p>
      {data.value.error ? (
        <Notice>{data.value.error}</Notice>
      ) : !data.value.data ? (
        <Loading label={schedulesText.loadingCommands} />
      ) : !commands.value.length ? (
        <p class="task-preview-meta">{schedulesText.noCommandsYet}</p>
      ) : (
        <ol role="list">
          {commands.value.map((command) => (
            <li
              key={command.id}
              class={
                command.state === 'failed' || (command.exitCode !== null && command.exitCode !== 0)
                  ? 'is-failed'
                  : undefined
              }
            >
              {command.helper && <small>{commonText.helper}</small>}
              <WorkspaceCommandLine
                command={command}
                onOpen={() => {
                  selected.value = command.id;
                }}
              />
            </li>
          ))}
        </ol>
      )}
      {selected.value && (
        <WorkspaceCommandDialog
          id={selected.value}
          onClose={() => {
            selected.value = null;
          }}
        />
      )}
    </section>
  );
});
export const TaskCard = defineView(function TaskCard(props: { task: Task; open?: boolean }) {
  const headingId = useId();
  const toggled = shallowRef(false);

  const expanded = computed(() => props.open || toggled.value);
  const showActivity = shallowRef(false);

  const showCommands = shallowRef(false);

  const stopping = shallowRef(false);

  const error = shallowRef('');

  const format = useDateFormat();
  return () => {
    const Icon = icons[props.task.status];
    const when = (value: string) =>
      formatDateTime(value, format.value, {
        weekday: true,
      });
    const steps = props.task.steps ?? [];
    const completed =
      props.task.status === 'done'
        ? steps.length
        : Math.min(props.task.stepIndex ?? 0, steps.length);
    const state = (index: number) =>
      props.task.status === 'done' || index < completed
        ? 'done'
        : !closed(props.task) && index === (props.task.stepIndex ?? 0)
          ? 'current'
          : 'todo';
    const chevron = <ChevronDown size={16} aria-hidden="true" className="task-preview-chevron" />;
    const handoffMessage = props.task.browserHandoff ? props.task.questionMessageId : null;
    const startMessage =
      props.task.status === 'done'
        ? (props.task.finishMessageId ?? props.task.messageId)
        : (props.task.questionMessageId ?? props.task.messageId);
    const line =
      expanded.value && props.task.status === 'needs_you'
        ? props.task.now || schedulesText.waitingForYourAnswer
        : taskHeadline(props.task);
    return (
      <article class="task-preview" data-status={props.task.status} aria-labelledby={headingId}>
        <h2 class="task-preview-heading">
          <button
            type="button"
            class="task-preview-head"
            aria-expanded={props.open ? undefined : expanded.value}
            aria-controls={`${headingId}-body`}
            onClick={() => {
              if (props.open) return;
              if (!expanded.value)
                captureAnalytics('task_action', {
                  action: 'expand',
                });
              toggled.value = !expanded.value;
            }}
          >
            <span class="task-preview-top">
              <span class="task-preview-title" id={headingId}>
                {props.task.title}
              </span>
              <span class="task-status" data-status={props.task.status}>
                <Icon
                  size={16}
                  aria-hidden="true"
                  className={props.task.status === 'working' ? 'spin' : undefined}
                />
                {taskLabels[props.task.status]}
              </span>
              {!props.open && chevron}
            </span>
            <span class="task-preview-line">
              <Markdown allowedElements={[]} unwrapDisallowed>
                {line}
              </Markdown>
            </span>
          </button>
        </h2>
        <div
          class="task-preview-disclosure"
          id={`${headingId}-body`}
          data-open={expanded.value}
          aria-hidden={!expanded.value}
          inert={!expanded.value}
        >
          <div class="task-preview-clip">
            <div class="task-preview-body">
              <InlineName
                value={props.task.title}
                label={schedulesText.taskTitle}
                save={async (title) => {
                  await api(`/api/tasks/${props.task.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                      title,
                    }),
                  });
                  await pageDataCache.refresh('/api/tasks', true);
                }}
              />
              {props.task.status === 'needs_you' && props.task.question && (
                <div class="task-preview-question">
                  <MessageText text={props.task.question} />
                </div>
              )}
              {closed(props.task) && props.task.result && (
                <div class="task-preview-result">
                  <MessageText text={props.task.result} />
                </div>
              )}
              {steps.length > 0 && (
                <ol class="task-preview-steps">
                  {steps.map((step, index) => {
                    const progress = state(index);
                    const StepIcon =
                      progress === 'done' ? CircleCheck : progress === 'current' ? Icon : Circle;
                    return (
                      <li
                        key={index}
                        data-state={progress}
                        aria-current={progress === 'current' ? 'step' : undefined}
                      >
                        <StepIcon
                          size={16}
                          aria-hidden="true"
                          className={
                            progress === 'current' && props.task.status === 'working'
                              ? 'spin'
                              : undefined
                          }
                        />
                        <span>{step}</span>
                      </li>
                    );
                  })}
                </ol>
              )}
              <p class="task-preview-meta">
                <Clock size={16} aria-hidden="true" />
                <span>
                  {props.task.closedAt
                    ? `${props.task.status === 'cancelled' ? schedulesText.stopped : schedulesText.finished2} ${formatDateTime(props.task.closedAt, format.value)}`
                    : schedulesText.startedValue(
                        String(formatDateTime(props.task.createdAt, format.value)),
                      )}
                </span>
              </p>
              {!closed(props.task) &&
                (props.task.waitingFor.length > 0 ||
                  props.task.nextCheck ||
                  props.task.doneWhen) && (
                  <ul class="task-facts">
                    {props.task.waitingFor.map((wait) => (
                      <li key={`${wait.who}:${wait.via}`}>
                        <span>{schedulesText.waitingOn}</span>
                        {wait.who} · {wait.via}
                      </li>
                    ))}
                    {props.task.nextCheck && (
                      <li>
                        <span>{schedulesText.nextCheck}</span>
                        {when(props.task.nextCheck)}
                      </li>
                    )}
                    {props.task.doneWhen && (
                      <li>
                        <span>{schedulesText.doneWhen}</span>
                        {props.task.doneWhen}
                      </li>
                    )}
                  </ul>
                )}
              {!closed(props.task) && props.task.work && <WorkModel task={props.task} />}
              {(props.task.revision ?? 0) > (props.task.appliedRevision ?? 0) &&
                !closed(props.task) && (
                  <p class="task-preview-meta">{schedulesText.ownerUpdateQueued}</p>
                )}
              <div class="task-preview-actions">
                {handoffMessage ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      captureAnalytics('task_action', {
                        action: 'open_browser',
                      });
                      showMessage(handoffMessage);
                    }}
                  >
                    <Globe2 size={16} aria-hidden="true" />
                    {schedulesText.openBrowser}
                  </Button>
                ) : (
                  startMessage && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        captureAnalytics('task_action', {
                          action: 'show_in_chat',
                        });
                        showMessage(startMessage);
                      }}
                    >
                      <MessageSquare size={16} aria-hidden="true" />
                      {commonText.showInChat}
                    </Button>
                  )
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={showActivity.value}
                  onClick={() => {
                    if (!showActivity.value)
                      captureAnalytics('task_action', {
                        action: 'show_activity',
                      });
                    showActivity.value = !showActivity.value;
                  }}
                >
                  {showActivity.value ? schedulesText.hideActivity : schedulesText.showActivity}
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded={showCommands.value}
                  onClick={() => {
                    if (!showCommands.value)
                      captureAnalytics('task_action', {
                        action: 'show_commands',
                      });
                    showCommands.value = !showCommands.value;
                  }}
                >
                  {showCommands.value ? schedulesText.hideCommands : schedulesText.showCommands}
                </Button>
                {!closed(props.task) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={stopping.value}
                    onClick={async () => {
                      captureAnalytics('task_action', {
                        action: 'stop',
                      });
                      stopping.value = true;
                      error.value = '';
                      try {
                        await post(`/api/tasks/${props.task.id}/stop`);
                      } catch (cause) {
                        error.value = errorMessage(cause);
                      } finally {
                        stopping.value = false;
                      }
                    }}
                  >
                    {stopping.value ? commonText.stopping : schedulesText.stopThisTask}
                  </Button>
                )}
              </div>
              {error.value && <Notice>{error.value}</Notice>}
              {showActivity.value && <TaskActivity id={props.task.id} />}
              {showCommands.value && <TaskCommands id={props.task.id} />}
              {props.task.status === 'done' && <ScheduleTask taskId={props.task.id} />}
            </div>
          </div>
        </div>
      </article>
    );
  };
});
function LoadError({
  what,
  error,
  refreshing,
  retry,
}: {
  what: string;
  error: string;
  refreshing: boolean;
  retry(): Promise<unknown>;
}) {
  return (
    <Notice>
      {schedulesText.couldNotLoad}
      {what}. {error}{' '}
      <Button variant="ghost" size="sm" disabled={refreshing} onClick={() => void retry()}>
        {refreshing ? commonText.retrying : commonText.tryAgain}
      </Button>
    </Notice>
  );
}
function Pending({ label }: { label: string }) {
  return (
    <div role="status">
      <Loading label={label} />
    </div>
  );
}
export const Scheduled = defineView(function Scheduled(props: {
  onAsk(text: string): void;
  activity?: Activity[];
}) {
  const activity = computed(() => props.activity ?? []);
  const schedules = usePageData<Schedule[]>('/api/schedules');
  const tasks = usePageData<Task[]>('/api/tasks');
  const finished = computed(() => (tasks.value.data ?? []).filter(closed));
  const running = computed(
    () => new Set(activity.value.flatMap((item) => (item.taskId ? [item.taskId] : []))),
  );
  const open = computed(() =>
    (tasks.value.data ?? []).filter(
      (task) =>
        !closed(task) &&
        !(
          task.messageId &&
          (task.status === 'queued' || task.status === 'working' || running.value.has(task.id))
        ),
    ),
  );
  const upcoming = computed(() =>
    (schedules.value.data ?? [])
      .filter((schedule) => schedule.enabled && schedule.nextRun)
      .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!) || a.id.localeCompare(b.id)),
  );
  const inactive = computed(() =>
    (schedules.value.data ?? []).filter((schedule) => !upcoming.value.includes(schedule)),
  );
  const inactiveGroup = shallowRef<HTMLDetailsElement | null>(null);
  const showInactiveByDefault = computed(() => upcoming.value.length === 0);
  const hasActiveInactiveSchedule = computed(() =>
    inactive.value.some(
      (schedule) =>
        schedule.activeRun || activity.value.some((item) => item.scheduleId === schedule.id),
    ),
  );
  onChanges(
    () => [hasActiveInactiveSchedule.value, showInactiveByDefault.value],
    () => {
      if (hasActiveInactiveSchedule.value && inactiveGroup.value) inactiveGroup.value.open = true;
    },
  );
  return () => {
    const empty = Boolean(schedules.value.data && !schedules.value.data.length);
    return (
      <div class="content-page secondary-page tasks-page">
        <PlanToast />
        <header class="page-heading secondary-heading">
          <div class="secondary-heading-actions">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => props.onAsk(schedulesText.showMyRules)}
            >
              {schedulesText.rules}
            </Button>
            {!empty && <NewPlan onAsk={props.onAsk} />}
          </div>
        </header>
        {desktopRuntimeAvailable() && (
          <p class="schedule-computer-note">
            {schedulesText.scheduledTasksDontRunWhileYourComputer}
          </p>
        )}
        {schedules.value.error && (
          <LoadError
            what="schedules"
            error={schedules.value.error}
            refreshing={schedules.value.refreshing}
            retry={schedules.value.refresh}
          />
        )}
        {tasks.value.error && (
          <LoadError
            what="tasks"
            error={tasks.value.error}
            refreshing={tasks.value.refreshing}
            retry={tasks.value.refresh}
          />
        )}
        {!schedules.value.data ? (
          schedules.value.loading && <Pending label={commonText.loadingSchedules} />
        ) : (
          <>
            {upcoming.value.length ? (
              <div class="schedule-list">
                {upcoming.value.map((schedule) => (
                  <ScheduleRow
                    key={schedule.id}
                    schedule={schedule}
                    activity={activity.value}
                    onAsk={props.onAsk}
                  />
                ))}
              </div>
            ) : empty ? (
              <section class="schedule-empty" aria-labelledby="schedule-empty-title">
                <span class="schedule-empty-icon" aria-hidden="true">
                  <CalendarClock size={18} />
                </span>
                <div class="schedule-empty-text">
                  <h2 id="schedule-empty-title">{commonText.createYourFirstSchedule}</h2>
                  <p>{schedulesText.setUpAReminderARegularSummary}</p>
                </div>
                <NewPlan onAsk={props.onAsk} />
              </section>
            ) : (
              <p class="muted">{schedulesText.noUpcomingSchedules}</p>
            )}
            {inactive.value.length > 0 && (
              <details
                class="schedule-inactive"
                ref={inactiveGroup}
                open={showInactiveByDefault.value}
              >
                <summary>
                  {commonText.inactive}
                  <span>{inactive.value.length}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <div class="schedule-list">
                  {inactive.value.map((schedule) => (
                    <ScheduleRow
                      key={schedule.id}
                      schedule={schedule}
                      activity={activity.value}
                      onAsk={props.onAsk}
                    />
                  ))}
                </div>
              </details>
            )}
          </>
        )}
        {open.value.length > 0 && (
          <div class="saved-plan-list open-task-list">
            {open.value.map((task) => (
              <TaskCard key={task.id} task={task} />
            ))}
          </div>
        )}
        {finished.value.length > 0 && (
          <details class="schedule-inactive">
            <summary>
              {schedulesText.finished}
              <span>{finished.value.length}</span>
              <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <div class="saved-plan-list">
              {finished.value.map((task) => (
                <TaskCard key={task.id} task={task} />
              ))}
            </div>
          </details>
        )}
        {schedules.value.data && <ScheduleIdeas first={empty} onAsk={props.onAsk} />}
      </div>
    );
  };
});
