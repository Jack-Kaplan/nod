import { activityText } from '../strings/activity';
import { commonText } from '../strings/common';
import { lengthStyle, setter, defineView, onChanges, onMount } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { Collapsible, NumberField } from '../design/controls';

import {
  CalendarClock,
  ChevronRight,
  Download,
  LoaderCircle,
  MessageCircle,
  ScanSearch,
  Undo2,
  Zap,
} from '../design/icons';
import {
  becauseText,
  type TrustEntry,
  type TrustOutside,
  type TrustPage,
  type TrustSource,
  type TrustStep,
  type TrustView,
  trustStepPage as stepPage,
} from '../../shared/trust';
import { modelSource, type ModelsResponse } from '../../shared/models';
import type { VaultActivity, VaultActivityEntry, VaultListEntry } from '../../shared/contracts';
import { usePageData } from '../hooks/use-page-data';
import { api, errorMessage } from '../lib/api';
import { navigate } from '../lib/navigation';
import {
  dayKey,
  formatDayLabel,
  formatTime,
  useBrowserDateFormat,
  useDateFormat,
  type DateFormat,
} from '../lib/date-format';
import { StatementValue } from '../components/statement-value';
import { Button, Loading, Notice } from '../design/ui';
import { VaultUse } from '../components/vault-activity';
import { money } from '../lib/money';
import { WorkspaceCommandDialog, WorkspaceCommandLine } from '../components/workspace-command';
const day = 86_400_000;
const sources: Record<
  TrustSource,
  {
    icon: typeof Zap;
    label: string;
  }
> = {
  chat: {
    icon: MessageCircle,
    label: '',
  },
  task: {
    icon: MessageCircle,
    label: activityText.task,
  },
  started: {
    icon: ScanSearch,
    label: activityText.taskNodStarted,
  },
  schedule: {
    icon: CalendarClock,
    label: activityText.schedule,
  },
  event: {
    icon: Zap,
    label: '',
  },
  check: {
    icon: ScanSearch,
    label: activityText.activityCheck,
  },
  resume: {
    icon: Undo2,
    label: '',
  },
};
const outsideNames: Record<TrustOutside['kind'], string> = {
  email: 'email checks',
  memory: 'memory upkeep',
  style: 'writing style',
  ideas: 'task and schedule ideas',
  other: 'other work',
};
function date(ms: number, format: DateFormat) {
  return new Date(ms).toLocaleDateString(format.locale, {
    day: 'numeric',
    month: 'long',
    timeZone: format.timeZone,
  });
}
function saveLimits(body: { monthlyUsd?: number | null; preparationUsd?: number }) {
  return api('/api/trust/limit', {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}
const Chart = defineView(function Chart(props: {
  month: TrustView['month'];
  limit: number | undefined;
}) {
  const format = useDateFormat();
  const count = computed(() =>
    Math.max(1, Math.min(props.month.daily.length, Math.ceil(props.month.elapsedDays))),
  );
  const selected = shallowRef(count.value - 1);

  return () => {
    const current = Math.min(selected.value, count.value - 1);
    const spent = props.month.daily[current] ?? 0;
    const cumulative = props.month.daily
      .slice(0, current + 1)
      .reduce((sum, value) => sum + value, 0);
    const firstDay = Date.parse(dayKey(props.month.start, format.value));
    const dayLabel = (index: number) =>
      date(firstDay + index * day, {
        ...format.value,
        timeZone: 'UTC',
      });
    const selectedDate = dayLabel(current);
    const top =
      Math.max(props.month.forecastUsd, props.month.spentUsd, props.limit ?? 0) * 1.1 || 1;
    const x = (days: number) => (days / props.month.days) * 600;
    const y = (usd: number) => 116 - (usd / top) * 108;
    let total = 0;
    const points = [`${x(0)},${y(0)}`];
    props.month.daily.forEach((value, index) => {
      total += value;
      points.push(`${x(Math.min(index + 1, props.month.elapsedDays))},${y(total)}`);
    });
    const now = `${x(props.month.elapsedDays)},${y(props.month.spentUsd)}`;
    function selectDay(event: MouseEvent) {
      const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
      selected.value = Math.max(
        0,
        Math.min(
          count.value - 1,
          Math.ceil(((event.clientX - rect.left) / rect.width) * props.month.days) - 1,
        ),
      );
    }
    return (
      <div class="usage-chart-detail">
        <div class="usage-chart-summary" aria-live="polite">
          <span>{selectedDate}</span>
          <strong>
            {money(spent)} <small>{activityText.thatDay}</small>
          </strong>
          <span>
            {money(cumulative)}
            {activityText.total}
          </span>
        </div>
        <svg
          class="usage-chart"
          viewBox="0 0 600 120"
          preserveAspectRatio="none"
          role="slider"
          tabindex={0}
          aria-label={activityText.dailySpending}
          aria-valuemin={1}
          aria-valuemax={count.value}
          aria-valuenow={current + 1}
          aria-valuetext={`${selectedDate}: ${money(spent)}, ${money(cumulative)} total`}
          onPointermove={selectDay}
          onClick={selectDay}
          onKeydown={(event) => {
            if (
              !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(
                event.key,
              )
            )
              return;
            event.preventDefault();
            selected.value =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? count.value - 1
                  : Math.max(
                      0,
                      Math.min(
                        count.value - 1,
                        current + (['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : -1),
                      ),
                    );
          }}
        >
          {props.limit !== undefined && (
            <line
              class="usage-chart-limit"
              x1="0"
              x2="600"
              y1={y(props.limit)}
              y2={y(props.limit)}
            />
          )}
          <polygon
            class="usage-chart-area"
            points={`${points.join(' ')} ${x(props.month.elapsedDays)},116`}
          />
          <polyline class="usage-chart-spent" points={points.join(' ')} />
          <polyline
            class="usage-chart-forecast"
            points={`${now} ${x(props.month.days)},${y(props.month.forecastUsd)}`}
          />
          <line
            class="usage-chart-cursor"
            x1={x(Math.min(current + 1, props.month.elapsedDays))}
            x2={x(Math.min(current + 1, props.month.elapsedDays))}
            y1="0"
            y2="120"
          />
          <circle
            class="usage-chart-point"
            cx={x(Math.min(current + 1, props.month.elapsedDays))}
            cy={y(cumulative)}
            r="4"
          />
        </svg>
        <div class="usage-chart-dates">
          <span>{dayLabel(0)}</span>
          <span>{dayLabel(props.month.days - 1)}</span>
        </div>
      </div>
    );
  };
});
const Month = defineView(function Month(props: { view: TrustView }) {
  const format = useDateFormat();
  return () => {
    const { month, limit } = props.view;
    const pace = month.spentUsd / Math.max(month.elapsedDays, 1);
    const crossing =
      limit && !limit.reached && month.forecastUsd > limit.monthlyUsd && pace > 0
        ? date(
            Date.parse(month.start) +
              (month.elapsedDays + (limit.monthlyUsd - month.spentUsd) / pace) * day,
            format.value,
          )
        : undefined;
    const notes = [
      month.planUsd > 0 &&
        `Your ChatGPT plan covered about ${money(month.planUsd)}${month.spentUsd > 0 ? ' more' : ''} at API prices.`,
      month.unpriced && activityText.someUsageHasNoPriceInNodSuch,
      month.backgroundUsd > 0 &&
        `${money(month.backgroundUsd)} was background work: source checks, schedules and tasks Nod started.`,
      month.outside.length > 0 &&
        `Of that, ${month.outside.map((item) => `${outsideNames[item.kind]} ${money(item.costUsd)}`).join(', ')} ran outside a check or task.`,
    ].filter((note): note is string => Boolean(note));
    const chart = month.spentUsd > 0 || !notes.length;
    const Note = chart ? 'small' : 'span';
    return (
      <div class="usage-month" data-analytics-private>
        {month.spentUsd > 0 && (
          <span class={crossing ? 'is-over' : undefined}>
            {activityText.onTrackFor}
            {money(month.forecastUsd)}
            {crossing && activityText.reachingYourLimitAroundCrossing(String(crossing))}
          </span>
        )}
        {chart && <Chart month={month} limit={limit?.monthlyUsd} />}
        {notes.map((note) => (
          <Note key={note}>{note}</Note>
        ))}
      </div>
    );
  };
});
const limitFormat = {
  maximumFractionDigits: 2,
  useGrouping: false,
};
const MonthlyLimit = defineView(function MonthlyLimit(props: {
  view: TrustView;
  preparation?: boolean;
  resets: string;
  onSaved(): void;
}) {
  const preparation = computed(() => props.preparation ?? false);
  const draft = shallowRef<number | null>(
    preparation.value
      ? (props.view.preparation?.monthlyUsd ?? 5)
      : (props.view.limit?.monthlyUsd ?? null),
  );

  const error = shallowRef('');

  const busy = shallowRef(false);

  return () => {
    async function save(monthlyUsd: number | null) {
      busy.value = true;
      error.value = '';
      try {
        await saveLimits(
          preparation.value
            ? {
                preparationUsd: monthlyUsd!,
              }
            : {
                monthlyUsd,
              },
        );
        props.onSaved();
      } catch (cause) {
        error.value = errorMessage(cause);
        busy.value = false;
      }
    }
    function submit(event: Event) {
      event.preventDefault();
      if (draft.value !== null && draft.value >= 1) void save(draft.value);
      else error.value = activityText.enterALimitOfAtLeast1;
    }
    return (
      <form class="usage-limit-form" onSubmit={submit}>
        <label class="usage-limit-input">
          <span aria-hidden="true">$</span>
          <NumberField.Root
            modelValue={draft.value ?? undefined}
            onUpdate:modelValue={(next) => {
              draft.value = next != null && Number.isFinite(next) ? next : null;
            }}
            step={0.01}
            formatOptions={limitFormat}
          >
            <NumberField.Input
              class="input"
              inputmode="decimal"
              autofocus
              aria-label={
                preparation.value
                  ? activityText.monthlyPreparationAllowanceInUsDollars
                  : activityText.monthlyLimitInUsDollars
              }
            />
          </NumberField.Root>
        </label>
        <Button size="sm" type="submit" disabled={busy.value || draft.value === null}>
          {commonText.save}
        </Button>
        {props.view.limit && !preparation.value && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={busy.value}
            onClick={() => void save(null)}
          >
            {commonText.remove}
          </Button>
        )}
        <small>
          {preparation.value
            ? activityText.atTheAllowanceAutomaticPreparationPauses
            : activityText.atTheLimitNewRequestsPause}{' '}
          {activityText.until}
          {props.resets}.
          {!preparation.value &&
            (props.view.month.planUsd > 0 || props.view.month.unpriced) &&
            activityText.onlyPaidUsageCounts}
        </small>
        {error.value && <Notice>{error.value}</Notice>}
      </form>
    );
  };
});
const UsageSummary = defineView(function UsageSummary(props: {
  view: TrustView;
  plan?: string;
  onSaved(): void;
}) {
  const format = useDateFormat();
  return () => {
    const { month, limit } = props.view;
    const name = new Date(month.start).toLocaleDateString(format.value.locale, {
      month: 'long',
      timeZone: format.value.timeZone,
    });
    const resets = date(Date.parse(month.start) + month.days * day + day / 2, format.value);
    const planNote = month.planUsd > 0 ? ' beyond your ChatGPT plan' : '';
    const limitForm = (close: () => void) => (
      <MonthlyLimit
        view={props.view}
        resets={resets}
        onSaved={() => {
          close();
          props.onSaved();
        }}
      />
    );
    const preparationLimit = props.view.preparation && (
      <p class="usage-sentence">
        {activityText.automaticPreparationHasUsed}
        {money(props.view.preparation.spentUsd)}
        {activityText.of}{' '}
        <StatementValue
          text={money(props.view.preparation.monthlyUsd)}
          label={activityText.monthlyPreparationAllowance}
        >
          {(close) => (
            <MonthlyLimit
              view={props.view}
              resets={resets}
              preparation
              onSaved={() => {
                close();
                props.onSaved();
              }}
            />
          )}
        </StatementValue>{' '}
        {activityText.thisMonth}
        {props.view.preparation.reached ? activityText.andIsPaused : ''}.
        {Boolean(props.view.preparation.reservedUsd) &&
          activityText.valueIsHeldForRequestsWithoutA(
            String(money(props.view.preparation.reservedUsd!)),
          )}
      </p>
    );
    if (props.plan)
      return (
        <div class="usage-overview">
          <p class="statement-summary usage-sentence">
            {activityText.yourUsageComesFromYour}
            <strong>{props.plan}</strong>.
          </p>
          {preparationLimit}
          {limit?.reached && (
            <Notice kind="info">{activityText.anExistingApiSpendingLimitIsPausing}</Notice>
          )}
        </div>
      );
    return (
      <div class="usage-overview">
        {preparationLimit}
        <p class="statement-summary usage-sentence">
          {activityText.yourUsageIs}{' '}
          <StatementValue
            text={limit || month.spentUsd > 0 ? money(month.spentUsd) : 'nothing'}
            label={activityText.apiSpendingInValue(String(name))}
          >
            {() => <Month view={props.view} />}
          </StatementValue>
          {limit ? (
            <>
              {' '}
              {activityText.of2}{' '}
              <StatementValue text={money(limit.monthlyUsd)} label={activityText.monthlyLimit}>
                {limitForm}
              </StatementValue>
              {planNote}
              {activityText.in2}
              {name}
            </>
          ) : (
            <>
              {planNote}
              {activityText.in2}
              {name}
              {activityText.with}{' '}
              <StatementValue text="no monthly limit" label={activityText.monthlyLimit}>
                {limitForm}
              </StatementValue>
            </>
          )}
          .
        </p>
        {month.planUsage && (
          <p class="usage-plan-note">{activityText.planUsageThisMonthIsSeparateFrom}</p>
        )}
        {limit?.reached && (
          <Notice kind="info">
            {activityText.limitReachedNewChatAndBackgroundRequests}
            {resets}
            {activityText.runningTurnsCanFinishRaiseYourLimit}
          </Notice>
        )}
      </div>
    );
  };
});
type StepPage = {
  steps: TrustStep[];
  total: number;
};
const stepHeight = 26;
const stepOverscan = 30;
function StepLine({
  step,
  showCosts,
  format,
  onCommand,
}: {
  step: TrustStep;
  showCosts: boolean;
  format: DateFormat;
  onCommand(id: string): void;
}) {
  const text = [step.title, step.detail, step.because && becauseText(step.because)]
    .filter(Boolean)
    .join(' · ');
  return (
    <>
      <time datetime={step.at}>
        {formatTime(step.at, format, {
          seconds: true,
        })}
      </time>
      {step.command ? (
        <WorkspaceCommandLine command={step.command} onOpen={() => onCommand(step.command!.id)} />
      ) : (
        <span class="usage-log-text" title={text}>
          <b>{step.title}</b>
          {step.detail && <span> · {step.detail}</span>}
          {step.because && <small> · {becauseText(step.because)}</small>}
        </span>
      )}
      {showCosts && step.costUsd !== undefined && (
        <span class="usage-log-cost">{money(step.costUsd)}</span>
      )}
    </>
  );
}
const TrustLog = defineView(function TrustLog(props: {
  entry: TrustEntry;
  showCosts: boolean;
  format: DateFormat;
}) {
  const path = computed(() => `/api/trust/entries/${props.entry.id}/steps`);
  const first = usePageData<StepPage>(() => path.value);
  const total = computed(() => first.value.data?.total ?? 0);
  const pages = shallowRef<Map<number, TrustStep[]>>(new Map());
  const setPages = setter(pages);
  const range = shallowRef<[number, number]>([0, stepOverscan * 2]);
  const setRange = setter(range);
  const error = shallowRef('');

  const commandId = shallowRef<string | null>(null);
  const setCommandId = setter(commandId);
  const loading = shallowRef(new Map<number, AbortController>());
  const list = shallowRef<HTMLOListElement | null>(null);
  onChanges(
    () => [first.value.data],
    () => {
      const pending = loading.value;
      for (const controller of pending.values()) controller.abort();
      pending.clear();
      setPages((current) => (current.size ? new Map() : current));
      return () => {
        for (const controller of pending.values()) controller.abort();
        pending.clear();
      };
    },
  );
  onChanges(
    () => [total.value],
    () => {
      const target = list.value;
      if (!target || !total.value) return;
      const scroller = target.closest<HTMLElement>('.main-workspace');
      let frame = 0;
      const measure = () => {
        frame = 0;
        const box = target.getBoundingClientRect();
        const view = scroller?.getBoundingClientRect() ?? {
          top: 0,
          bottom: window.innerHeight,
        };
        const start = Math.min(
          total.value,
          Math.max(0, Math.floor((view.top - box.top) / stepHeight) - stepOverscan),
        );
        const end = Math.min(
          total.value,
          Math.ceil((view.bottom - box.top) / stepHeight) + stepOverscan,
        );
        setRange((current) =>
          current[0] === start && current[1] === end ? current : [start, Math.max(start, end)],
        );
      };
      const schedule = () => {
        if (!frame) frame = requestAnimationFrame(measure);
      };
      measure();
      const source = scroller ?? window;
      source.addEventListener('scroll', schedule, {
        passive: true,
      });
      window.addEventListener('resize', schedule);
      return () => {
        cancelAnimationFrame(frame);
        source.removeEventListener('scroll', schedule);
        window.removeEventListener('resize', schedule);
      };
    },
  );
  onChanges(
    () => [error.value, first.value.data, pages.value, path.value, range.value, total.value],
    () => {
      if (!total.value || error.value) return;
      const from = Math.floor(range.value[0] / stepPage);
      const to = Math.floor(Math.max(range.value[1] - 1, 0) / stepPage);
      for (let page = Math.max(from, 1); page <= to; page++) {
        if (pages.value.has(page) || loading.value.has(page)) continue;
        const controller = new AbortController();
        loading.value.set(page, controller);
        api<StepPage>(`${path.value}?offset=${page * stepPage}`, {
          signal: controller.signal,
        })
          .then(
            (result) => {
              if (!controller.signal.aborted)
                setPages((current) => new Map(current).set(page, result.steps));
            },
            (cause) => {
              if (!controller.signal.aborted) error.value = errorMessage(cause);
            },
          )
          .finally(() => {
            if (loading.value.get(page) === controller) loading.value.delete(page);
          });
      }
    },
  );
  return () => {
    const stepAt = (index: number) =>
      index < stepPage
        ? first.value.data?.steps[index]
        : pages.value.get(Math.floor(index / stepPage))?.[index % stepPage];
    return (
      <div class="usage-log">
        {first.value.error ? (
          <Notice>{first.value.error}</Notice>
        ) : !first.value.data ? (
          <Loading label={activityText.openingTheLog} />
        ) : !total.value ? (
          <p class="statement-empty">{activityText.noStepsWereRecordedForThisRequest}</p>
        ) : (
          <ol
            ref={list}
            class="usage-log-rows"
            style={{
              height: lengthStyle(total.value * stepHeight),
            }}
          >
            {Array.from(
              {
                length: Math.max(0, Math.min(range.value[1], total.value) - range.value[0]),
              },
              (_, offset) => {
                const index = range.value[0] + offset;
                const step = stepAt(index);
                return (
                  <li
                    key={index}
                    aria-setsize={total.value}
                    aria-posinset={index + 1}
                    style={{
                      transform: `translateY(${index * stepHeight}px)`,
                    }}
                    data-kind={step?.kind}
                    data-helper={step?.helper ? 'true' : undefined}
                    class={step?.failed ? 'is-failed' : undefined}
                  >
                    {step ? (
                      <StepLine
                        step={step}
                        showCosts={props.showCosts}
                        format={props.format}
                        onCommand={setCommandId}
                      />
                    ) : (
                      <span class="usage-log-pending" aria-label={activityText.loading} />
                    )}
                  </li>
                );
              },
            )}
          </ol>
        )}
        {error.value && (
          <Notice>
            {error.value}{' '}
            <button
              type="button"
              onClick={() => {
                error.value = '';
              }}
            >
              {commonText.tryAgain}
            </button>
          </Notice>
        )}
        {props.entry.messageId && (
          <button
            type="button"
            class="usage-log-link"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('nod:focus-message', {
                  detail: {
                    messageId: props.entry.messageId,
                  },
                }),
              )
            }
          >
            {commonText.showInChat}
          </button>
        )}
        {commandId.value && (
          <WorkspaceCommandDialog id={commandId.value} onClose={() => setCommandId(null)} />
        )}
      </div>
    );
  };
});
function TrustRow({
  entry,
  showCosts,
  format,
}: {
  entry: TrustEntry;
  showCosts: boolean;
  format: DateFormat;
}) {
  const { icon: Icon, label } = sources[entry.source];
  const changes = [
    ...new Set(entry.actions.filter((action) => !action.read).map((action) => action.label)),
  ];
  return (
    <Collapsible.Root>
      <Collapsible.Trigger class="vault-use usage-row">
        <span class="vault-glyph" aria-hidden="true">
          <Icon size={14} />
        </span>
        <span class="vault-use-text">
          <b>{entry.title}</b>
          <span class={entry.error ? 'is-error' : undefined}>
            {[formatTime(entry.at, format), label, entry.error ?? changes.join(', ')]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        {showCosts && entry.costUsd !== null ? (
          <span class="usage-row-cost">
            {money(entry.costUsd)}
            {entry.models?.some((model) => model.billing === 'plan') && (
              <small>{activityText.api}</small>
            )}
          </span>
        ) : entry.pricing ? (
          <span class="usage-row-cost is-label">
            {entry.pricing === 'plan'
              ? entry.models?.some(
                  (model) => model.billing === 'plan' && model.provider === 'anthropic',
                )
                ? activityText.claudePlan
                : activityText.chatgptPlan
              : activityText.noPrice}
          </span>
        ) : (
          <span />
        )}
        <ChevronRight size={16} className="usage-chevron" aria-hidden="true" />
      </Collapsible.Trigger>
      <Collapsible.Panel>
        <TrustLog entry={entry} showCosts={showCosts} format={format} />
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
type Stream<T> = {
  entries: T[];
  next: {
    at: string;
    id: string;
  } | null;
};
function frontier<
  T extends {
    at: string;
  },
>(stream: Stream<T>) {
  return stream.next ? Date.parse(stream.next.at) : -Infinity;
}
function refreshStream<
  T extends {
    id: string;
  },
>(current: Stream<T>, fresh: Stream<T>): Stream<T> {
  const boundary = fresh.next && current.entries.findIndex((entry) => entry.id === fresh.next!.id);
  if (boundary === null || boundary === -1) return fresh;
  const ids = new Set(fresh.entries.map((entry) => entry.id));
  return {
    entries: [
      ...fresh.entries,
      ...current.entries.slice(boundary + 1).filter((entry) => !ids.has(entry.id)),
    ],
    next: current.next,
  };
}
function appendStream<
  T extends {
    id: string;
  },
>(current: Stream<T>, older: Stream<T>): Stream<T> {
  const ids = new Set(current.entries.map((entry) => entry.id));
  return {
    entries: [...current.entries, ...older.entries.filter((entry) => !ids.has(entry.id))],
    next: older.next,
  };
}
const Statement = defineView(function Statement(props: {
  view: TrustPage;
  vault: VaultActivity;
  opener(entry: VaultActivityEntry): (() => void) | undefined;
  session?: string;
  showCosts: boolean;
  hidden: boolean;
}) {
  const format = useBrowserDateFormat();
  const trust = shallowRef<Stream<TrustEntry>>(props.view);
  const setTrust = setter(trust);
  const uses = shallowRef<Stream<VaultActivityEntry>>({
    entries: props.vault.entries,
    next: props.vault.next ?? null,
  });
  const setUses = setter(uses);
  const loading = shallowRef(false);

  const error = shallowRef('');

  const request = shallowRef<AbortController | null>(null);
  const sentinel = shallowRef<HTMLDivElement | null>(null);
  onChanges(
    () => [props.view, props.vault],
    () => {
      request.value?.abort();
      request.value = null;
      setTrust((current) => refreshStream(current, props.view));
      setUses((current) =>
        refreshStream(current, {
          entries: props.vault.entries,
          next: props.vault.next ?? null,
        }),
      );
      loading.value = false;
    },
  );
  onMount(() => () => request.value?.abort());
  onChanges(
    () => [props.hidden],
    () => {
      if (!props.hidden) return;
      request.value?.abort();
      request.value = null;
      loading.value = false;
    },
  );
  const cutoff = computed(() => Math.max(frontier(trust.value), frontier(uses.value)));
  const rows = computed<
    Array<{
      at: string;
      key: string;
      trust?: TrustEntry;
      use?: VaultActivityEntry;
    }>
  >(() =>
    [
      ...trust.value.entries.map((entry) => ({
        at: entry.at,
        key: `t${entry.id}`,
        trust: entry,
      })),
      ...uses.value.entries.map((entry) => ({
        at: entry.at,
        key: `v${entry.id}`,
        use: entry,
      })),
    ]
      .filter((row) => Date.parse(row.at) >= cutoff.value)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
  );
  const load = async () => {
    if (props.hidden || request.value || cutoff.value === -Infinity) return;
    const controller = new AbortController();
    request.value = controller;
    loading.value = true;
    error.value = '';
    const query = (next: { at: string; id: string }) =>
      `at=${encodeURIComponent(next.at)}&id=${next.id}${props.session ? `&session=${props.session}` : ''}`;
    try {
      const [olderTrust, olderUses] = await Promise.all([
        frontier(trust.value) === cutoff.value
          ? api<TrustPage>(`/api/trust/entries?${query(trust.value.next!)}`, {
              signal: controller.signal,
            })
          : undefined,
        frontier(uses.value) === cutoff.value
          ? api<VaultActivity>(`/api/vault/activity?${query(uses.value.next!)}`, {
              signal: controller.signal,
            })
          : undefined,
      ]);
      if (controller.signal.aborted) return;
      if (olderTrust) setTrust((current) => appendStream(current, olderTrust));
      if (olderUses)
        setUses((current) =>
          appendStream(current, {
            entries: olderUses.entries,
            next: olderUses.next ?? null,
          }),
        );
    } catch (cause) {
      if (!controller.signal.aborted) error.value = errorMessage(cause);
    } finally {
      if (request.value === controller) {
        request.value = null;
        loading.value = false;
      }
    }
  };
  onChanges(
    () => [cutoff.value, error.value, props.hidden, load],
    () => {
      const target = sentinel.value;
      if (!target || props.hidden || error.value || cutoff.value === -Infinity) return;
      const observer = new IntersectionObserver(
        ([entry]) => {
          if (entry?.isIntersecting) void load();
        },
        {
          root: target.closest('.main-workspace'),
          rootMargin: '0px 0px 240px',
        },
      );
      observer.observe(target);
      return () => observer.disconnect();
    },
  );
  return () => {
    if (!rows.value.length && cutoff.value === -Infinity)
      return <p class="statement-empty">{activityText.yourActivityAndTheModelsUsedWill}</p>;
    const days = new Map<string, typeof rows.value>();
    for (const row of rows.value) {
      const label = formatDayLabel(row.at, format.value);
      days.set(label, [...(days.get(label) ?? []), row]);
    }
    return (
      <section class="vault-days" aria-label={commonText.activity}>
        {[...days].map(([label, items]) => (
          <div key={label} class="vault-day">
            <h4>{label}</h4>
            <ul>
              {items.map((row) => (
                <li key={row.key}>
                  {row.use ? (
                    <VaultUse entry={row.use} open={props.opener(row.use)} format={format.value} />
                  ) : (
                    <TrustRow
                      entry={row.trust!}
                      showCosts={props.showCosts}
                      format={format.value}
                    />
                  )}
                </li>
              ))}
            </ul>
          </div>
        ))}
        {error.value && cutoff.value > -Infinity ? (
          <Notice>
            {error.value}{' '}
            <button type="button" onClick={() => void load()}>
              {commonText.tryAgain}
            </button>
          </Notice>
        ) : cutoff.value > -Infinity ? (
          <div ref={sentinel} class="usage-load-more" role="status" aria-live="polite">
            {loading.value && (
              <>
                <LoaderCircle size={16} className="spin" aria-hidden="true" />
                <span>{activityText.loadingActivity}</span>
              </>
            )}
          </div>
        ) : null}
      </section>
    );
  };
});
const SessionStatement = defineView(function SessionStatement(props: {
  session: string;
  vault: VaultActivity;
  opener(entry: VaultActivityEntry): (() => void) | undefined;
  onClear(): void;
  showCosts: boolean;
  hidden: boolean;
}) {
  const page = usePageData<TrustPage>(() => `/api/trust/entries?session=${props.session}`);
  const none = computed(() => ({
    ...props.vault,
    entries: [],
    next: undefined,
  }));
  return () => {
    if (page.value.error) return <Notice>{page.value.error}</Notice>;
    if (!page.value.data) return <Loading label={activityText.openingUsage} />;
    return (
      <>
        <p class="usage-filter">
          {activityText.oneTaskOrRun}{' '}
          <button type="button" onClick={props.onClear}>
            {activityText.showAll}
          </button>
        </p>
        <Statement
          view={page.value.data}
          vault={none.value}
          opener={props.opener}
          session={props.session}
          showCosts={props.showCosts}
          hidden={props.hidden}
        />
      </>
    );
  };
});
function sessionFilter() {
  const match = /^\?session=([0-9a-f-]{36})$/.exec(
    window.location.pathname === '/usage' ? window.location.search : '',
  );
  return match?.[1];
}
export const Usage = defineView(function Usage(props: { hidden?: boolean }) {
  const hidden = computed(() => props.hidden ?? false);
  const session = shallowRef(sessionFilter());

  onChanges(
    () => [hidden.value],
    () => {
      if (!hidden.value) session.value = sessionFilter();
    },
  );
  const trust = usePageData<TrustView>('/api/trust');
  const models = usePageData<ModelsResponse>('/api/models');
  const vault = usePageData<VaultActivity>('/api/vault/activity');
  const entries = usePageData<VaultListEntry[]>('/api/vault');
  const items = computed(() => entries.value.data ?? []);
  const selected = computed(() =>
    models.value.data?.connections.find(
      (connection) => connection.id === models.value.data?.selection?.connectionId,
    ),
  );
  const plan = computed(() =>
    selected.value?.method === 'subscription' ? modelSource(selected.value) : undefined,
  );
  function opener(entry: VaultActivityEntry) {
    const item = items.value.find((value) => value.id === entry.itemId);
    return item
      ? () => {
          window.history.replaceState(
            {
              usage: entry.id,
            },
            '',
          );
          navigate(`/vault?item=${encodeURIComponent(item.id)}`);
        }
      : undefined;
  }
  const ready = computed(() => Boolean(trust.value.data && vault.value.data && entries.value.data));
  onChanges(
    () => [ready.value, hidden.value],
    () => {
      const id = (
        window.history.state as {
          usage?: string;
        } | null
      )?.usage;
      if (hidden.value || !ready.value || !id) return;
      window.history.replaceState(null, '');
      [...document.querySelectorAll<HTMLElement>('[data-vault-activity]')]
        .find((row) => row.dataset.vaultActivity === id)
        ?.focus();
    },
  );
  return () => {
    const error = trust.value.error || vault.value.error || models.value.error;
    const itemsError = entries.value.error;
    return (
      <div class="content-page secondary-page" hidden={hidden.value}>
        <header class="page-heading secondary-heading">
          <div class="secondary-heading-actions">
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                Object.assign(document.createElement('a'), {
                  href: `/api/trust/export${session.value ? `?session=${session.value}` : ''}`,
                  download: '',
                }).click()
              }
            >
              <Download size={16} aria-hidden="true" />
              {commonText.export}
            </Button>
          </div>
        </header>
        {itemsError && <Notice>{itemsError}</Notice>}
        {trust.value.data && vault.value.data && models.value.data ? (
          <div class="usage">
            <UsageSummary
              view={trust.value.data}
              plan={plan.value}
              onSaved={() => {
                void trust.value.refresh();
              }}
            />
            {session.value ? (
              <SessionStatement
                session={session.value}
                vault={vault.value.data}
                opener={opener}
                showCosts={!plan.value}
                hidden={hidden.value}
                onClear={() => {
                  window.history.replaceState(null, '', '/usage');
                  session.value = undefined;
                }}
              />
            ) : (
              <Statement
                view={trust.value.data}
                vault={vault.value.data}
                opener={opener}
                showCosts={!plan.value}
                hidden={hidden.value}
              />
            )}
          </div>
        ) : error ? (
          <Notice>{error}</Notice>
        ) : (
          <Loading label={activityText.openingUsage} />
        )}
      </div>
    );
  };
});
