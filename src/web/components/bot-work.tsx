import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { defineView } from '../lib/view';
import { type VNodeChild } from 'vue';
import Markdown from './markdown';
import type { Schedule, Task } from '../../shared/contracts';
import { taskHeadline, taskLabels } from '../../shared/task-status';
import { usePageData } from '../hooks/use-page-data';
import { useDateFormat } from '../lib/date-format';
import { scheduleDate, scheduleLabel } from '../lib/schedules';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { CalendarClock, Check, ChevronRight, ListChecks } from '../design/icons';
import { newPlanPrompt } from './plan-controls';
import { Loading, Notice } from '../design/ui';
export type WorkView =
  | {
      kind: 'tasks';
    }
  | {
      kind: 'task';
      id: string;
      back?: WorkView;
    }
  | {
      kind: 'schedules';
    }
  | {
      kind: 'schedule';
      id: string;
      back?: WorkView;
    };
const closed = (task: Task) => task.status === 'done' || task.status === 'cancelled';
const rank = (task: Task) =>
  task.status === 'needs_you'
    ? 0
    : task.status === 'failed'
      ? 1
      : task.status === 'working'
        ? 2
        : 3;
const shown = 3;
function today(value: string | null) {
  if (!value) return false;
  const day = new Date(value);
  const now = new Date();
  return day.toDateString() === now.toDateString();
}
export function sortWork(tasks: Task[], botId?: string) {
  const own = tasks.filter((task) => (botId ? task.botId === botId : !task.botId));
  const open = own
    .filter((task) => !closed(task))
    .sort((a, b) => rank(a) - rank(b) || b.createdAt.localeCompare(a.createdAt));
  const done = own
    .filter(closed)
    .sort((a, b) => (b.closedAt ?? '').localeCompare(a.closedAt ?? ''));
  return {
    open,
    done,
    doneToday: done.filter((task) => today(task.closedAt)),
  };
}
export function sortSchedules(schedules: Schedule[], botId?: string) {
  const own = schedules.filter((item) => (botId ? item.botId === botId : !item.botId));
  const upcoming = own
    .filter((item) => item.enabled && item.nextRun)
    .sort((a, b) => a.nextRun!.localeCompare(b.nextRun!) || a.id.localeCompare(b.id));
  return {
    upcoming,
    inactive: own.filter((item) => !upcoming.includes(item)),
  };
}
export function StatusPill({ task }: { task: Task }) {
  return (
    <span class="work-pill" data-status={task.status}>
      {taskLabels[task.status]}
    </span>
  );
}
export function WorkRow({
  title,
  line,
  end,
  onOpen,
}: {
  title: string;
  line: string;
  end?: VNodeChild;
  onOpen(): void;
}) {
  return (
    <button type="button" class="work-row" onClick={onOpen}>
      <span class="work-row-text">
        <span class="work-row-title">{title}</span>
        {line && (
          <span class="work-row-line">
            <Markdown allowedElements={[]} unwrapDisallowed>
              {line}
            </Markdown>
          </span>
        )}
      </span>
      {end}
      <ChevronRight size={14} aria-hidden="true" className="work-row-chevron" />
    </button>
  );
}
export function scheduleWhen(
  schedule: Schedule,
  dateFormat: ReturnType<typeof useDateFormat>['value'],
) {
  const timing = scheduleTiming(schedule, dateFormat);
  return schedule.enabled && schedule.nextRun
    ? `${timing} · next ${scheduleDate(schedule.nextRun, schedule.timeZone, dateFormat)}`
    : timing;
}
function scheduleTiming(schedule: Schedule, dateFormat: ReturnType<typeof useDateFormat>['value']) {
  const timing =
    schedule.kind === 'once'
      ? schedule.runAt
        ? scheduleDate(schedule.runAt, schedule.timeZone, dateFormat)
        : chatText.oneTime
      : scheduleLabel(schedule.cron ?? '', dateFormat);
  return schedule.enabled ? timing : `Paused · ${timing}`;
}
function EmptyCard({
  icon,
  title,
  text,
  onClick,
}: {
  icon: VNodeChild;
  title: string;
  text: string;
  onClick?(): void;
}) {
  const body = (
    <>
      <span class="work-empty-icon" aria-hidden="true">
        {icon}
      </span>
      <span class="work-row-text">
        <span class="work-row-title">{title}</span>
        <span class="work-empty-text">{text}</span>
      </span>
    </>
  );
  return onClick ? (
    <button type="button" class="work-empty" onClick={onClick}>
      {body}
    </button>
  ) : (
    <div class="work-empty">{body}</div>
  );
}
export const PanelWork = defineView(function PanelWork(props: {
  botId?: string;
  name: string;
  tasks: Task[];
  onOpen(view: WorkView): void;
  onAsk(text: string): void;
}) {
  const dateFormat = useDateFormat();
  const schedules = usePageData<Schedule[]>(schedulesPath);
  return () => {
    const work = sortWork(props.tasks, props.botId);
    const plans = sortSchedules(schedules.value.data ?? [], props.botId);
    const allPlans = [...plans.upcoming, ...plans.inactive];
    const more = work.open.length - shown;
    return (
      <>
        <section class="work-section" aria-label={chatText.tasks}>
          <div class="work-section-head">
            <h3>{chatText.tasks}</h3>
            {(work.open.length > 0 || work.done.length > 0) && (
              <button
                type="button"
                class="work-section-link"
                onClick={() =>
                  props.onOpen({
                    kind: 'tasks',
                  })
                }
              >
                {chatText.seeAll}
              </button>
            )}
          </div>
          {work.open.length > 0 ? (
            <div class="work-card">
              {work.open.slice(0, shown).map((task) => (
                <WorkRow
                  key={task.id}
                  title={task.title}
                  line={taskHeadline(task)}
                  end={<StatusPill task={task} />}
                  onOpen={() =>
                    props.onOpen({
                      kind: 'task',
                      id: task.id,
                    })
                  }
                />
              ))}
              {more > 0 && (
                <button
                  type="button"
                  class="work-more"
                  onClick={() =>
                    props.onOpen({
                      kind: 'tasks',
                    })
                  }
                >
                  {more}
                  {chatText.moreOpen}
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <EmptyCard
              icon={<ListChecks size={16} />}
              title={work.done.length ? chatText.nothingRunning : chatText.noTasksYet}
              text={`Bigger jobs like research or a booking run here while you chat. ${props.name} asks when it needs you.`}
            />
          )}
          {work.doneToday.length > 0 && (
            <button
              type="button"
              class="work-done"
              onClick={() =>
                props.onOpen({
                  kind: 'tasks',
                })
              }
            >
              <Check size={14} aria-hidden="true" />
              {work.doneToday.length}
              {chatText.doneToday}
            </button>
          )}
        </section>
        <section class="work-section" aria-label={commonText.scheduled}>
          <div class="work-section-head">
            <h3>{commonText.scheduled}</h3>
            <button
              type="button"
              class="work-section-link"
              onClick={() =>
                props.onOpen({
                  kind: 'schedules',
                })
              }
            >
              {commonText.manage}
            </button>
          </div>
          {schedules.value.error && !schedules.value.data ? (
            <Notice kind="error">{schedules.value.error}</Notice>
          ) : schedules.value.loading && !schedules.value.data ? (
            <Loading label={chatText.loadingScheduledTasks} />
          ) : allPlans.length > 0 ? (
            <div class="work-card">
              {allPlans.slice(0, shown).map((item) => (
                <WorkRow
                  key={item.id}
                  title={item.title}
                  line={scheduleTiming(item, dateFormat.value)}
                  onOpen={() =>
                    props.onOpen({
                      kind: 'schedule',
                      id: item.id,
                    })
                  }
                />
              ))}
              {allPlans.length > shown && (
                <button
                  type="button"
                  class="work-more"
                  onClick={() =>
                    props.onOpen({
                      kind: 'schedules',
                    })
                  }
                >
                  {chatText.showAll}
                  {allPlans.length}
                  <ChevronRight size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          ) : (
            <EmptyCard
              icon={<CalendarClock size={16} />}
              title={commonText.createYourFirstSchedule}
              text={`${props.name} can do something for you every day or week.`}
              onClick={() => props.onAsk(newPlanPrompt)}
            />
          )}
        </section>
      </>
    );
  };
});
