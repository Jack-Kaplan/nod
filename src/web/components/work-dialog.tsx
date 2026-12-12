import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { defineView, onChanges } from '../lib/view';
import { shallowRef, type VNodeChild } from 'vue';
import type { Activity, Schedule, Task } from '../../shared/contracts';
import { taskHeadline } from '../../shared/task-status';
import { usePageData } from '../hooks/use-page-data';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { ScheduleDetail, ScheduleRow } from '../pages/schedule';
import { TaskCard } from '../pages/tasks';
import { NewPlan } from './plan-controls';
import { ScheduleIdeas } from './schedule-ideas';
import { ChevronDown, ChevronLeft } from '../design/icons';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Loading,
  Notice,
} from '../design/ui';
import {
  StatusPill,
  WorkRow,
  scheduleWhen,
  sortSchedules,
  sortWork,
  type WorkView,
} from './bot-work';
import { useDateFormat } from '../lib/date-format';
const Group = defineView(function Group(
  props: {
    label: string;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => (
    <section class="work-group" aria-label={props.label}>
      <h3>{props.label}</h3>
      <div class="work-card">{renderSlotContent()}</div>
    </section>
  );
});
const WorkDialog = defineView(function WorkDialog(props: {
  view: WorkView;
  name: string;
  botId?: string;
  tasks: Task[];
  activity: Activity[];
  onView(view: WorkView): void;
  onAsk(text: string): void;
  onClose(): void;
}) {
  const dateFormat = useDateFormat();
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const finishedOpen = shallowRef(false);

  onChanges(
    () => [props.onClose],
    () => {
      window.addEventListener('nod:focus-message', props.onClose);
      return () => window.removeEventListener('nod:focus-message', props.onClose);
    },
  );
  return () => {
    const activeView = props.view;
    const work = sortWork(props.tasks, props.botId);
    const plans = sortSchedules(schedules.value.data ?? [], props.botId);
    const ask = (text: string) => {
      props.onClose();
      props.onAsk(text);
    };
    const owner = props.botId ? `${props.name}’s` : chatText.your;
    const task =
      activeView.kind === 'task'
        ? props.tasks.find((item) => item.id === activeView.id)
        : undefined;
    const schedule =
      activeView.kind === 'schedule'
        ? schedules.value.data?.find((item) => item.id === activeView.id)
        : undefined;
    const back = (activeView.kind === 'task' || activeView.kind === 'schedule') && activeView.back;
    const head = (title: string, description: string, end?: VNodeChild) => (
      <header class="work-dialog-head">
        {back && (
          <button
            type="button"
            class="button button-ghost button-icon"
            aria-label={commonText.back}
            onClick={() => props.onView(back)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
        )}
        <div class="work-dialog-title">
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </div>
        {end}
      </header>
    );
    const openTask = (id: string) =>
      props.onView({
        kind: 'task',
        id,
        back: activeView,
      });
    let body: VNodeChild;
    if (activeView.kind === 'tasks') {
      body = (
        <>
          {head(`${owner} tasks`, `${work.open.length} open · ${work.doneToday.length} done today`)}
          <div class="work-dialog-body">
            {work.open.length > 0 && (
              <Group label={commonText.open}>
                {work.open.map((item) => (
                  <WorkRow
                    key={item.id}
                    title={item.title}
                    line={taskHeadline(item)}
                    end={<StatusPill task={item} />}
                    onOpen={() => openTask(item.id)}
                  />
                ))}
              </Group>
            )}
            {work.done.length > 0 && (
              <Group label={chatText.finished}>
                {(finishedOpen.value ? work.done : work.done.slice(0, 5)).map((item) => (
                  <WorkRow
                    key={item.id}
                    title={item.title}
                    line={taskHeadline(item)}
                    onOpen={() => openTask(item.id)}
                  />
                ))}
                {work.done.length > 5 && (
                  <button
                    type="button"
                    class="work-more"
                    onClick={() => {
                      finishedOpen.value = !finishedOpen.value;
                    }}
                  >
                    {finishedOpen.value
                      ? commonText.showLess
                      : chatText.showAllLength(String(work.done.length))}
                    <ChevronDown size={14} aria-hidden="true" data-open={finishedOpen.value} />
                  </button>
                )}
              </Group>
            )}
            {!work.open.length && !work.done.length && (
              <p class="panel-note">{chatText.noTasksYet2}</p>
            )}
          </div>
        </>
      );
    } else if (activeView.kind === 'task') {
      body = task ? (
        <>
          {head(
            task.title,
            props.botId ? `${props.name}’s task` : chatText.task,
            <StatusPill task={task} />,
          )}
          <div class="work-dialog-body work-dialog-task">
            <TaskCard key={task.id} task={task} open />
          </div>
        </>
      ) : (
        <>
          {head(chatText.task, chatText.thisTaskIsNoLongerHere)}
          <div class="work-dialog-body">
            <p class="panel-note">{chatText.itMayHaveBeenRemoved}</p>
          </div>
        </>
      );
    } else if (activeView.kind === 'schedules') {
      body = (
        <>
          {head(
            `${owner} schedules`,
            chatText.theyRunOnlyWhileYourComputerIsOn,
            <NewPlan onAsk={ask} />,
          )}
          <div class="work-dialog-body">
            {schedules.value.error && !schedules.value.data ? (
              <Notice kind="error">{schedules.value.error}</Notice>
            ) : !schedules.value.data ? (
              <Loading label={commonText.loadingSchedules} />
            ) : (
              <>
                {plans.upcoming.length > 0 && (
                  <div class="schedule-list">
                    {plans.upcoming.map((item) => (
                      <ScheduleRow
                        key={item.id}
                        schedule={item}
                        activity={props.activity}
                        onAsk={ask}
                        onOpen={() =>
                          props.onView({
                            kind: 'schedule',
                            id: item.id,
                            back: activeView,
                          })
                        }
                      />
                    ))}
                  </div>
                )}
                {plans.inactive.length > 0 && (
                  <details class="schedule-inactive" open={!plans.upcoming.length}>
                    <summary>
                      {commonText.inactive}
                      <span>{plans.inactive.length}</span>
                      <ChevronDown size={16} aria-hidden="true" />
                    </summary>
                    <div class="schedule-list">
                      {plans.inactive.map((item) => (
                        <ScheduleRow
                          key={item.id}
                          schedule={item}
                          activity={props.activity}
                          onAsk={ask}
                          onOpen={() =>
                            props.onView({
                              kind: 'schedule',
                              id: item.id,
                              back: activeView,
                            })
                          }
                        />
                      ))}
                    </div>
                  </details>
                )}
                <ScheduleIdeas
                  first={!plans.upcoming.length && !plans.inactive.length}
                  onAsk={ask}
                />
              </>
            )}
          </div>
        </>
      );
    } else {
      body = schedule ? (
        <>
          {head(schedule.title, scheduleWhen(schedule, dateFormat.value))}
          <div class="work-dialog-body">
            <div class="schedule-list">
              <ScheduleDetail
                key={schedule.id}
                schedule={schedule}
                activity={props.activity}
                onAsk={ask}
                askLabel={chatText.askByName(props.name)}
              />
            </div>
          </div>
        </>
      ) : (
        <>
          {head(
            chatText.schedule,
            schedules.value.data ? chatText.thisScheduleIsNoLongerHere : commonText.loading,
          )}
          <div class="work-dialog-body">
            {!schedules.value.data && <Loading label={chatText.loadingSchedule} />}
          </div>
        </>
      );
    }
    return (
      <Dialog open onOpenChange={(next) => !next && props.onClose()}>
        <DialogContent aria-describedby={undefined} className="work-dialog">
          {body}
        </DialogContent>
      </Dialog>
    );
  };
});
export default WorkDialog;
