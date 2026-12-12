import { commonText } from '../strings/common';
import { schedulesText } from '../strings/schedules';
import { onMount, defineView, setter, onChanges } from '../lib/view';
import { computed, shallowRef, useId } from 'vue';
import { notifications } from '../design/controls';
import { LoaderCircle, Pencil, Plus } from '../design/icons';
import type { PhoneOffer, Schedule } from '../../shared/contracts';
import {
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  Notice,
  Switch,
} from '../design/ui';
import { PhoneOfferCard } from './phone-offer';
import { SearchPicker, type PickerOption } from '../design/search-picker';
import { TimeZonePicker } from './time-zone-picker';
import { api, ApiError, errorMessage, requestAccountVersion } from '../lib/api';
import { pageDataCache } from '../lib/page-data-cache';
import { navigate } from '../lib/navigation';
import {
  reconcileSchedule,
  scheduleMatchesPatch,
  schedulesPath,
  uncertainScheduleMutation,
} from '../lib/schedule-reconciliation';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import {
  readSchedule,
  scheduleExpression,
  scheduleLocalTime,
  scheduleRunAt,
  scheduleWeekDays,
  type ScheduleFrequency,
} from '../lib/schedules';
async function patchSchedule(id: string, body: Record<string, unknown>) {
  const saved = await api<Schedule>(`${schedulesPath}/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  pageDataCache.update<Schedule[]>(schedulesPath, (items) =>
    items
      ? items.map((entry) =>
          entry.id === id
            ? {
                ...entry,
                ...saved,
              }
            : entry,
        )
      : items,
  );
  void pageDataCache.refresh(schedulesPath, true);
  return saved;
}
type PlanNote = {
  text: string;
  kind?: 'info' | 'error';
  undo?(): void;
  phoneOffer?: PhoneOffer;
};
const planToasts = notifications<PlanNote>();
function showToast(value: PlanNote | null) {
  planToasts.close();
  if (value)
    planToasts.add({
      description: value.text,
      type: value.kind ?? 'success',
      priority: value.kind === 'error' ? 'high' : 'low',
      timeout: value.phoneOffer ? 0 : 6000,
      data: value,
    });
}
const PlanToasts = defineView(function PlanToasts() {
  const { items, bind } = planToasts.useViewport();
  return () =>
    items.value.map((toast) => (
      <div key={toast.id} {...bind} role="status">
        <div class={`notice notice-${toast.type}`}>
          <span>{toast.description}</span>
          {toast.data?.undo && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                showToast(null);
                toast.data?.undo?.();
              }}
            >
              {commonText.undo}
            </Button>
          )}
        </div>
        {toast.data?.phoneOffer && (
          <PhoneOfferCard
            offer={toast.data.phoneOffer}
            path="form"
            viewKey={toast.id}
            onAnswered={() => showToast(null)}
          />
        )}
      </div>
    ));
});
export const PlanToast = defineView(function PlanToast() {
  return () => (
    <div class="plan-toast">
      <PlanToasts />
    </div>
  );
});
export function useDirectChange(source: () => string) {
  const scheduleId = computed(source);
  const busy = shallowRef(false);

  const uncertain = shallowRef(false);

  const retryable = shallowRef(false);

  const working = shallowRef(false);
  const pending = shallowRef<{
    body: Record<string, unknown>;
    note: string;
    undo?: Record<string, unknown>;
    accountVersion: number;
  } | null>(null);
  const unknownText = schedulesText.theChangeMayStillFinishCheckScheduleStatus;
  const retryText = schedulesText.theChangeMayStillFinishTheScheduleIs;
  function complete(saved: Schedule, note: string, undo?: Record<string, unknown>) {
    pending.value = null;
    uncertain.value = false;
    retryable.value = false;
    showToast({
      text: note,
      ...(undo
        ? {
            undo: () =>
              void apply(
                {
                  ...undo,
                  expectedRevision: saved.revision,
                },
                `Undid the change to ${saved.title}.`,
              ),
          }
        : {}),
    });
  }
  async function settle(change: NonNullable<typeof pending.value>, checked = false) {
    const result = await reconcileSchedule(
      scheduleId.value,
      (schedule) => scheduleMatchesPatch(schedule, change.body),
      change.accountVersion,
    );
    if (result.status === 'aborted') return schedulesText.theScheduleStatusCouldNotBeChecked;
    if (result.schedules) pageDataCache.update<Schedule[]>(schedulesPath, () => result.schedules!);
    if (result.status === 'confirmed') {
      const saved = result.schedules.find((schedule) => schedule.id === scheduleId.value)!;
      complete(saved, change.note, change.undo);
      void pageDataCache.refresh(schedulesPath, true);
      return;
    }
    const current = result.schedules?.find((schedule) => schedule.id === scheduleId.value);
    const expectedRevision = change.body.expectedRevision;
    if (current && typeof expectedRevision === 'number' && current.revision > expectedRevision) {
      const conflict = schedulesText.theScheduleChangedReviewItsCurrentSettingsBefore;
      pending.value = null;
      uncertain.value = false;
      retryable.value = false;
      showToast({
        text: conflict,
        kind: 'info',
      });
      return conflict;
    }
    const canRetry = checked && current?.revision === expectedRevision;
    pending.value = change;
    uncertain.value = true;
    retryable.value = canRetry;
    showToast({
      text: canRetry ? retryText : unknownText,
      kind: 'info',
    });
    return canRetry ? retryText : unknownText;
  }
  async function apply(
    body: Record<string, unknown>,
    note: string,
    undo?: Record<string, unknown>,
    reconcileConflict = false,
  ) {
    if (working.value || pending.value) return unknownText;
    working.value = true;
    busy.value = true;
    const change = {
      body,
      note,
      undo,
      accountVersion: requestAccountVersion(),
    };
    try {
      const saved = await patchSchedule(scheduleId.value, body);
      complete(saved, note, undo);
    } catch (cause) {
      if (uncertainScheduleMutation(cause)) return await settle(change);
      if (cause instanceof ApiError && cause.status === 409 && reconcileConflict)
        return await settle(change);
      if (cause instanceof ApiError && cause.status === 409)
        void pageDataCache.refresh(schedulesPath, true);
      const error = errorMessage(cause);
      showToast({
        text: error,
        kind: 'error',
      });
      return error;
    } finally {
      working.value = false;
      busy.value = false;
    }
  }
  async function check() {
    const change = pending.value;
    if (!change || working.value) return;
    working.value = true;
    busy.value = true;
    try {
      return await settle(change, true);
    } finally {
      working.value = false;
      busy.value = false;
    }
  }
  async function retry() {
    const change = pending.value;
    if (!change || !retryable.value || working.value) return unknownText;
    pending.value = null;
    uncertain.value = false;
    retryable.value = false;
    return apply(change.body, change.note, change.undo, true);
  }
  return computed(() => ({
    busy: busy.value,
    uncertain: uncertain.value,
    retryable: retryable.value,
    apply,
    check,
    retry,
  }));
}
type ScheduleChange = ReturnType<typeof useDirectChange>['value'];
function pauseNote(pausing: boolean, title: string) {
  return pausing
    ? `Paused ${title}. Nod will not run it until you resume it.`
    : `Resumed ${title}.`;
}
const frequencies = [
  {
    value: 'daily',
    label: schedulesText.everyDay,
  },
  {
    value: 'weekdays',
    label: schedulesText.weekdays,
  },
  {
    value: 'weekends',
    label: schedulesText.weekends,
  },
  {
    value: 'weekly',
    label: schedulesText.everyWeek,
  },
  {
    value: 'monthly',
    label: schedulesText.everyMonth,
  },
];
const SchedulePicker = defineView(function SchedulePicker(inputProps: {
  label: string;
  value: string;
  options: PickerOption[];
  disabled: boolean;
  onChange(value: string): void;
}) {
  const props = computed(() => {
    const { label: _label, ...props } = inputProps;
    return props;
  });
  const id = useId();
  return () => (
    <div class="schedule-timing-field">
      <span class="field-label" id={id}>
        {inputProps.label}
      </span>
      <SearchPicker
        {...props.value}
        labelledBy={id}
        labels={{
          choose: `Choose ${inputProps.label.toLowerCase()}`,
          search: `Search ${inputProps.label.toLowerCase()}`,
          placeholder: schedulesText.searchOptions,
          clear: commonText.clearSearch,
          list: inputProps.label,
          empty: schedulesText.noOptionsFound,
        }}
      />
    </div>
  );
});
export function PauseSwitch({ schedule, change }: { schedule: Schedule; change: ScheduleChange }) {
  return (
    <>
      {change.busy && <LoaderCircle size={16} className="spin" aria-label={commonText.saving2} />}
      {change.uncertain && (
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={change.busy}
            onClick={() => void change.check()}
          >
            {commonText.checkStatus}
          </Button>
          {change.retryable && (
            <Button
              variant="outline"
              size="sm"
              disabled={change.busy}
              onClick={() => void change.retry()}
            >
              {commonText.tryAgain}
            </Button>
          )}
        </>
      )}
      <Switch
        checked={schedule.enabled}
        aria-label={schedulesText.titleActive(String(schedule.title))}
        disabled={change.busy || change.uncertain}
        onCheckedChange={() =>
          void change.apply(
            {
              enabled: !schedule.enabled,
              expectedRevision: schedule.revision,
            },
            pauseNote(schedule.enabled, schedule.title),
            {
              enabled: schedule.enabled,
            },
          )
        }
      />
    </>
  );
}
export const ScheduleEditor = defineView(function ScheduleEditor(props: {
  schedule: Schedule;
  change: ScheduleChange;
}) {
  const editing = shallowRef<Schedule | null>(null);

  return () => (
    <Dialog
      open={Boolean(editing.value)}
      onOpenChange={(open) => {
        if (!props.change.busy)
          editing.value = open
            ? {
                ...props.schedule,
              }
            : null;
      }}
    >
      <DialogTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={props.change.busy}
            aria-label={schedulesText.editScheduleTitle(String(props.schedule.title))}
          />
        }
      >
        <Pencil size={16} aria-hidden="true" />
        {schedulesText.editSchedule}
      </DialogTrigger>
      {editing.value && (
        <DialogContent
          aria-describedby={undefined}
          className="schedule-editor-dialog"
          aria-busy={props.change.busy}
        >
          <DialogTitle>{schedulesText.editSchedule}</DialogTitle>
          <ScheduleEditorForm
            schedule={editing.value}
            change={props.change}
            onClose={() => {
              editing.value = null;
            }}
          />
        </DialogContent>
      )}
    </Dialog>
  );
});
const ScheduleEditorForm = defineView(function ScheduleEditorForm(props: {
  schedule: Schedule;
  change: ScheduleChange;
  onClose(): void;
}) {
  const initial = computed(() => ({
    title: props.schedule.title,
    prompt: props.schedule.prompt,
    ...readSchedule(props.schedule.cron ?? ''),
    ...(props.schedule.kind === 'once' && props.schedule.runAt
      ? scheduleLocalTime(props.schedule.runAt, props.schedule.timeZone)
      : {
          date: '',
        }),
    timeZone: props.schedule.timeZone,
  }));
  const dateFormat = useDateFormat();
  const draft = shallowRef(initial.value);
  const setDraft = setter(draft);
  const error = shallowRef('');
  const setError = setter(error);
  const timeZoneLabel = useId();
  const nextRun = shallowRef<string | null>(props.schedule.nextRun);

  const previewError = shallowRef('');

  const previewing = shallowRef(false);

  const timingDirty = computed(
    () =>
      draft.value.frequency !== initial.value.frequency ||
      draft.value.time !== initial.value.time ||
      draft.value.day !== initial.value.day ||
      draft.value.date !== initial.value.date ||
      draft.value.timeZone !== initial.value.timeZone,
  );
  const dirty = computed(
    () =>
      timingDirty.value ||
      draft.value.title.trim() !== props.schedule.title ||
      draft.value.prompt.trim() !== props.schedule.prompt,
  );
  const locked = computed(() => props.change.busy || props.change.uncertain);
  const timing = () => ({
    timeZone: draft.value.timeZone,
    ...(props.schedule.kind === 'once'
      ? {
          runAt: scheduleRunAt(draft.value.date, draft.value.time, draft.value.timeZone),
        }
      : {
          cron: scheduleExpression(
            draft.value.frequency,
            draft.value.time,
            draft.value.day,
            props.schedule.cron ?? undefined,
          ),
        }),
  });
  onChanges(
    () => [
      draft.value.frequency,
      draft.value.time,
      draft.value.day,
      draft.value.date,
      draft.value.timeZone,
      timingDirty.value,
      props.schedule,
    ],
    () => {
      previewError.value = '';
      if (!timingDirty.value) {
        nextRun.value = props.schedule.nextRun;
        previewing.value = false;
        return;
      }
      const controller = new AbortController();
      nextRun.value = null;
      previewing.value = true;
      const timer = setTimeout(() => {
        try {
          void api<{
            nextRun: string | null;
          }>(`/api/schedules/${props.schedule.id}/preview`, {
            method: 'POST',
            body: JSON.stringify(timing()),
            signal: controller.signal,
          })
            .then((result) => {
              if (!controller.signal.aborted) {
                nextRun.value = result.nextRun;
                previewing.value = false;
              }
            })
            .catch((cause) => {
              if (!controller.signal.aborted) {
                previewError.value = errorMessage(cause);
                previewing.value = false;
              }
            });
        } catch (cause) {
          previewError.value = errorMessage(cause);
          previewing.value = false;
        }
      }, 250);
      return () => {
        clearTimeout(timer);
        controller.abort();
      };
    },
  );
  return () => {
    const zones = [
      ...new Set([props.schedule.timeZone, 'UTC', ...(Intl.supportedValuesOf?.('timeZone') ?? [])]),
    ].sort();
    const update = (value: Partial<typeof draft.value>) => {
      setDraft((previous) => ({
        ...previous,
        ...value,
      }));
      setError('');
    };
    return (
      <form
        class="schedule-editor-form"
        aria-label={schedulesText.editTitle(String(props.schedule.title))}
        onSubmit={(event) => {
          event.preventDefault();
          if (
            !dirty.value ||
            locked.value ||
            !draft.value.title.trim() ||
            !draft.value.prompt.trim()
          )
            return;
          try {
            const values = {
              title: draft.value.title.trim(),
              prompt: draft.value.prompt.trim(),
              ...(timingDirty.value ? timing() : {}),
            };
            const body = Object.fromEntries(
              Object.entries(values).filter(
                ([key, value]) => value !== props.schedule[key as keyof Schedule],
              ),
            );
            const undo = Object.fromEntries(
              Object.keys(body).map((key) => [key, props.schedule[key as keyof Schedule]]),
            );
            setError('');
            void props.change
              .apply(
                {
                  ...body,
                  expectedRevision: props.schedule.revision,
                },
                `Updated ${draft.value.title.trim()}.`,
                undo,
              )
              .then((error) => {
                if (error) setError(error);
                else props.onClose();
              });
          } catch (cause) {
            setError(errorMessage(cause));
          }
        }}
      >
        <div class="schedule-editor-fields">
          <Field label={commonText.name}>
            <Input
              value={draft.value.title}
              maxlength={160}
              required
              disabled={locked.value}
              onInput={(event) =>
                update({
                  title: event.target.value,
                })
              }
            />
          </Field>
          <Field label={schedulesText.whatNodShouldDo}>
            <textarea
              class="input"
              rows={4}
              value={draft.value.prompt}
              required
              disabled={locked.value}
              onInput={(event) =>
                update({
                  prompt: (event.currentTarget as HTMLTextAreaElement).value,
                })
              }
            />
          </Field>
          <div class="schedule-editor-timing" role="group" aria-label={schedulesText.timing}>
            <div
              class="schedule-timing-fields"
              data-columns={
                props.schedule.kind === 'recurring' &&
                ['weekly', 'monthly'].includes(draft.value.frequency)
                  ? 3
                  : 2
              }
              data-custom={
                (props.schedule.kind === 'recurring' && draft.value.frequency === 'custom') ||
                undefined
              }
            >
              {props.schedule.kind === 'once' ? (
                <Field label={schedulesText.date}>
                  <Input
                    type="date"
                    value={draft.value.date}
                    required
                    disabled={locked.value}
                    onInput={(event) =>
                      update({
                        date: event.target.value,
                      })
                    }
                  />
                </Field>
              ) : (
                <SchedulePicker
                  label={schedulesText.repeat}
                  value={draft.value.frequency}
                  options={
                    initial.value.frequency === 'custom'
                      ? [
                          ...frequencies,
                          {
                            value: 'custom',
                            label: schedulesText.customSchedule,
                          },
                        ]
                      : frequencies
                  }
                  disabled={locked.value}
                  onChange={(frequency) =>
                    update({
                      frequency: frequency as ScheduleFrequency,
                      day: initial.value.frequency === frequency ? initial.value.day : '1',
                    })
                  }
                />
              )}
              {props.schedule.kind === 'recurring' && draft.value.frequency === 'weekly' && (
                <SchedulePicker
                  label={schedulesText.day}
                  value={draft.value.day}
                  options={[1, 2, 3, 4, 5, 6, 0].map((day) => ({
                    value: String(day),
                    label: scheduleWeekDays[day],
                  }))}
                  disabled={locked.value}
                  onChange={(day) =>
                    update({
                      day,
                    })
                  }
                />
              )}
              {props.schedule.kind === 'recurring' && draft.value.frequency === 'monthly' && (
                <SchedulePicker
                  label={schedulesText.dayOfMonth}
                  value={draft.value.day}
                  options={Array.from(
                    {
                      length: 31,
                    },
                    (_, index) => ({
                      value: String(index + 1),
                      label: String(index + 1),
                    }),
                  )}
                  disabled={locked.value}
                  onChange={(day) =>
                    update({
                      day,
                    })
                  }
                />
              )}
              {(props.schedule.kind === 'once' || draft.value.frequency !== 'custom') && (
                <Field label={schedulesText.time}>
                  <Input
                    type="time"
                    value={draft.value.time}
                    required
                    disabled={locked.value}
                    onInput={(event) =>
                      update({
                        time: event.target.value,
                      })
                    }
                  />
                </Field>
              )}
              <div class="schedule-timing-field schedule-time-zone">
                <span class="field-label" id={timeZoneLabel}>
                  {commonText.timeZone}
                </span>
                <TimeZonePicker
                  value={draft.value.timeZone}
                  zones={zones}
                  disabled={locked.value}
                  labelledBy={timeZoneLabel}
                  onChange={(timeZone) =>
                    update({
                      timeZone,
                    })
                  }
                />
              </div>
            </div>
            {props.schedule.kind === 'recurring' && draft.value.frequency === 'custom' && (
              <p class="field-hint">{schedulesText.customTimingIsKeptAsSavedChoose}</p>
            )}
            {props.schedule.kind === 'recurring' &&
              draft.value.frequency === 'monthly' &&
              Number(draft.value.day) > 28 && (
                <p class="field-hint">{schedulesText.monthsWithoutThisDayAreSkipped}</p>
              )}
            <div
              class="schedule-editor-status"
              role="status"
              data-error={Boolean(previewError.value) || undefined}
            >
              {previewError.value ||
                (nextRun.value ? (
                  <>
                    {props.schedule.enabled
                      ? schedulesText.nextRun
                      : schedulesText.nextRunIfEnabled}{' '}
                    {formatDateTime(nextRun.value, dateFormat.value, {
                      timeZone: draft.value.timeZone,
                    })}{' '}
                    ({draft.value.timeZone})
                  </>
                ) : previewing.value ? (
                  schedulesText.checkingNextRun
                ) : timingDirty.value ? (
                  schedulesText.noUpcomingRunForThisTiming
                ) : null)}
            </div>
          </div>
          {(error.value || props.change.uncertain) && (
            <Notice>
              {error.value || schedulesText.theScheduleStatusIsStillUnconfirmed}
              {props.change.uncertain && (
                <>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={props.change.busy}
                    onClick={() =>
                      void props.change.check().then((result) => {
                        if (result) setError(result);
                        else props.onClose();
                      })
                    }
                  >
                    {commonText.checkStatus}
                  </Button>
                  {props.change.retryable && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={props.change.busy}
                      onClick={() =>
                        void props.change.retry().then((result) => {
                          if (result) setError(result);
                          else props.onClose();
                        })
                      }
                    >
                      {commonText.tryAgain}
                    </Button>
                  )}
                </>
              )}
            </Notice>
          )}
        </div>
        <div class="schedule-timing-actions">
          <Button
            type="button"
            variant="ghost"
            disabled={props.change.busy}
            onClick={props.onClose}
          >
            {commonText.cancel}
          </Button>
          <Button
            type="submit"
            disabled={
              !dirty.value ||
              locked.value ||
              !draft.value.title.trim() ||
              !draft.value.prompt.trim()
            }
          >
            {props.change.busy ? commonText.saving : commonText.saveChanges}
          </Button>
        </div>
      </form>
    );
  };
});
const TaskScheduleForm = defineView(function TaskScheduleForm(props: {
  taskId: string;
  onClose(): void;
  onCreated(): void;
}) {
  const format = useDateFormat();
  const draft = shallowRef<{
    title: string;
    prompt: string;
    omittedSensitive: boolean;
    hasAttachments: boolean;
  } | null>(null);

  const attempt = shallowRef(0);
  const setAttempt = setter(attempt);
  const error = shallowRef('');

  const frequency = shallowRef<ScheduleFrequency | ''>('');

  const day = shallowRef('1');
  const setDay = setter(day);
  const time = shallowRef('09:00');

  const timeZone = shallowRef(format.value.timeZone);
  const setTimeZone = setter(timeZone);
  const busy = shallowRef(false);

  const uncertain = shallowRef(false);

  const submitting = shallowRef(false);
  const mounted = shallowRef(true);
  const zoneLabel = useId();
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
    };
  });
  onChanges(
    () => [props.taskId, attempt.value],
    () => {
      const controller = new AbortController();
      draft.value = null;
      error.value = '';
      void api<NonNullable<typeof draft.value>>(
        `/api/tasks/${encodeURIComponent(props.taskId)}/schedule-draft`,
        {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        },
      )
        .then((value) => {
          if (!controller.signal.aborted) draft.value = value;
        })
        .catch((cause) => {
          if (!controller.signal.aborted) error.value = errorMessage(cause);
        });
      return () => controller.abort();
    },
  );
  return () => {
    const valid = Boolean(
      !uncertain.value &&
      draft.value?.title.trim() &&
      draft.value.prompt.trim() &&
      frequency.value &&
      time.value,
    );
    async function submit() {
      if (!valid || !draft.value || !frequency.value || submitting.value) return;
      submitting.value = true;
      busy.value = true;
      error.value = '';
      let unconfirmed = false;
      try {
        const { phoneOffer, ...saved } = await api<
          Schedule & {
            phoneOffer?: PhoneOffer;
          }
        >('/api/schedules', {
          method: 'POST',
          body: JSON.stringify({
            title: draft.value.title.trim(),
            prompt: draft.value.prompt.trim(),
            kind: 'recurring',
            cron: scheduleExpression(frequency.value, time.value, day.value),
            timeZone: timeZone.value,
          }),
          signal: AbortSignal.timeout(10000),
        });
        pageDataCache.update<Schedule[]>('/api/schedules', (items) => [saved, ...(items ?? [])]);
        void pageDataCache.refresh('/api/schedules', true);
        if (mounted.value) {
          showToast({
            text: `Scheduled ${saved.title}.`,
            phoneOffer,
          });
          props.onCreated();
        }
      } catch (cause) {
        unconfirmed = !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500);
        if (mounted.value) {
          uncertain.value = unconfirmed;
          error.value = unconfirmed
            ? schedulesText.couldNotConfirmWhetherTheScheduleWas
            : errorMessage(cause);
        }
      } finally {
        submitting.value = unconfirmed;
        if (mounted.value) busy.value = false;
      }
    }
    const currentDraft = draft.value;
    return (
      <form
        class="schedule-timing task-schedule-form"
        aria-label={schedulesText.scheduleCompletedTask}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {currentDraft ? (
          <>
            <p class="field-hint">{schedulesText.reviewTheOriginalRequestsAndAdaptThem}</p>
            <Field label={commonText.name}>
              <Input
                value={currentDraft.title}
                disabled={busy.value}
                required
                onInput={(event) => {
                  draft.value = {
                    ...currentDraft,
                    title: event.target.value,
                  };
                }}
              />
            </Field>
            <Field label={schedulesText.instructionsForEachRun}>
              <textarea
                class="input"
                rows={5}
                value={currentDraft.prompt}
                disabled={busy.value}
                required
                onInput={(event) => {
                  draft.value = {
                    ...currentDraft,
                    prompt: (event.currentTarget as HTMLTextAreaElement).value,
                  };
                }}
              />
            </Field>
            {currentDraft.omittedSensitive && (
              <Notice kind="info">{schedulesText.signInCodesAndMessagesContainingSensitive}</Notice>
            )}
            {currentDraft.hasAttachments && (
              <Notice kind="info">{schedulesText.attachmentsFromThisTaskAreNotAdded}</Notice>
            )}
            <div class="schedule-timing-fields">
              <SchedulePicker
                label={schedulesText.repeat}
                value={frequency.value}
                options={[
                  {
                    value: '',
                    label: schedulesText.chooseFrequency,
                  },
                  ...frequencies,
                ]}
                disabled={busy.value}
                onChange={(value) => {
                  frequency.value = value as ScheduleFrequency;
                  setDay('1');
                }}
              />
              {(frequency.value === 'weekly' || frequency.value === 'monthly') && (
                <SchedulePicker
                  label={
                    frequency.value === 'weekly' ? schedulesText.day : schedulesText.dayOfMonth
                  }
                  value={day.value}
                  options={
                    frequency.value === 'weekly'
                      ? [1, 2, 3, 4, 5, 6, 0].map((day) => ({
                          value: String(day),
                          label: scheduleWeekDays[day],
                        }))
                      : Array.from(
                          {
                            length: 31,
                          },
                          (_, index) => ({
                            value: String(index + 1),
                            label: String(index + 1),
                          }),
                        )
                  }
                  disabled={busy.value}
                  onChange={setDay}
                />
              )}
              <Field label={schedulesText.time}>
                <Input
                  type="time"
                  value={time.value}
                  required
                  disabled={busy.value}
                  onInput={(event) => {
                    time.value = event.target.value;
                  }}
                />
              </Field>
              <div class="schedule-timing-field schedule-time-zone">
                <span class="field-label" id={zoneLabel}>
                  {commonText.timeZone}
                </span>
                <TimeZonePicker
                  value={timeZone.value}
                  zones={[
                    ...new Set([
                      format.value.timeZone,
                      'UTC',
                      ...(Intl.supportedValuesOf?.('timeZone') ?? []),
                    ]),
                  ].sort()}
                  disabled={busy.value}
                  labelledBy={zoneLabel}
                  onChange={setTimeZone}
                />
              </div>
            </div>
            {frequency.value === 'monthly' && Number(day.value) > 28 && (
              <p class="field-hint">{schedulesText.monthsWithoutThisDayAreSkipped}</p>
            )}
          </>
        ) : !error.value ? (
          <p role="status">{schedulesText.loadingTaskInstructions}</p>
        ) : null}
        {error.value && (
          <Notice>
            {error.value}
            {!draft.value && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setAttempt((value) => value + 1)}
              >
                {commonText.tryAgain}
              </Button>
            )}
          </Notice>
        )}
        <div class="schedule-timing-actions">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy.value}
            onClick={props.onClose}
          >
            {commonText.cancel}
          </Button>
          {uncertain.value && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                void pageDataCache.refresh('/api/schedules', true);
                props.onClose();
                navigate('/tasks');
              }}
            >
              {schedulesText.viewSchedules}
            </Button>
          )}
          {draft.value && (
            <Button type="submit" size="sm" disabled={busy.value || !valid}>
              {busy.value ? commonText.creating : schedulesText.createSchedule}
            </Button>
          )}
        </div>
      </form>
    );
  };
});
export const ScheduleTask = defineView(function ScheduleTask(props: {
  taskId: string;
  onCreated?(): void;
}) {
  const open = shallowRef(false);

  return () => {
    return open.value ? (
      <TaskScheduleForm
        key={props.taskId}
        taskId={props.taskId}
        onClose={() => {
          open.value = false;
        }}
        onCreated={() => {
          open.value = false;
          props.onCreated?.();
        }}
      />
    ) : (
      <div class="saved-plan-footer">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            open.value = true;
          }}
        >
          {schedulesText.scheduleTask}
        </Button>
      </div>
    );
  };
});
export const newPlanPrompt = schedulesText.helpMeCreateAScheduleAskMeOne;
export function NewPlan({ onAsk }: { onAsk(text: string): void }) {
  return (
    <Button size="sm" onClick={() => onAsk(newPlanPrompt)}>
      <Plus size={16} aria-hidden="true" />
      {schedulesText.newSchedule}
    </Button>
  );
}
