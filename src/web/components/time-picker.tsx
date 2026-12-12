import { workspaceText } from '../strings/workspace';
import { setter, onChanges, onMount, defineView } from '../lib/view';
import { computed, useId, shallowRef } from 'vue';
import { ActionMenu, ActionMenuItem } from '../design/action-menu';
import { Button } from '../design/ui';
import { Check, ChevronDown } from '../design/icons';
import {
  formatClockPeriod,
  formatClockTime,
  usesTwelveHourClock,
  type DateFormat,
} from '../lib/date-format';
type Segment = 'hours' | 'minutes';
type TimePickerProps = {
  id: string;
  label: string;
  format: DateFormat;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  changed?: boolean;
  savedValue?: string;
};
function parseTime(value: string) {
  const match =
    /^(\d{1,2}):([0-5]\d)$/.exec(value.trim()) ?? /^(\d{2})([0-5]\d)$/.exec(value.trim());
  if (!match || Number(match[1]) > 23) return null;
  return `${match[1].padStart(2, '0')}:${match[2]}`;
}
function parseSegment(value: string, segment: Segment, twelveHour: boolean) {
  if (!/^\d{1,2}$/.test(value)) return null;
  const number = Number(value);
  const minimum = segment === 'hours' && twelveHour ? 1 : 0;
  const maximum = segment === 'hours' ? (twelveHour ? 12 : 23) : 59;
  return number >= minimum && number <= maximum ? number : null;
}
function parts(value: string, twelveHour: boolean) {
  const [hours, minutes] = value.split(':');
  return {
    hours: twelveHour ? String(Number(hours) % 12 || 12) : hours,
    minutes,
  };
}
function periodOf(value: string) {
  return Number(value.slice(0, 2)) >= 12 ? 'PM' : 'AM';
}
function pastedTime(value: string, twelveHour: boolean) {
  const match = twelveHour && /^(\d{1,2}):([0-5]\d)\s*([ap])\.?m\.?$/i.exec(value.trim());
  if (match) {
    const hour = Number(match[1]);
    if (hour < 1 || hour > 12) return null;
    return `${String((hour % 12) + (match[3].toUpperCase() === 'P' ? 12 : 0)).padStart(2, '0')}:${match[2]}`;
  }
  return parseTime(value);
}
export const TimePicker = defineView(function TimePicker(props: TimePickerProps) {
  const disabled = computed(() => props.disabled ?? false);
  const invalid = computed(() => props.invalid ?? false);
  const changed = computed(() => props.changed ?? false);
  const twelveHour = computed(() => usesTwelveHourClock(props.format));
  const hintId = useId();
  const editedId = useId();
  const initial = computed(
    () => parseTime(props.value) ?? parseTime(props.savedValue ?? '') ?? '00:00',
  );
  const committed = shallowRef(initial.value);
  const draft = shallowRef(parts(initial.value, twelveHour.value));

  const draftRef = shallowRef(draft.value);
  const lastCycle = shallowRef(twelveHour.value);
  const announcement = shallowRef('');

  const open = shallowRef(false);
  const setOpen = setter(open);
  const hoursRef = shallowRef<HTMLInputElement | null>(null);
  const minutesRef = shallowRef<HTMLInputElement | null>(null);
  const selectFrame = shallowRef(0);
  const selected = computed(() => parseTime(props.value) ?? committed.value);
  const saved = computed(() => parseTime(props.savedValue ?? ''));
  const period = computed(() => periodOf(selected.value));
  const nextPeriodTime = computed(
    () =>
      `${String((Number(selected.value.slice(0, 2)) + 12) % 24).padStart(2, '0')}:${selected.value.slice(3)}`,
  );
  const shownPeriod = computed(
    () => formatClockPeriod(selected.value, props.format) || period.value,
  );
  const shownNextPeriod = computed(
    () => formatClockPeriod(nextPeriodTime.value, props.format) || periodOf(nextPeriodTime.value),
  );
  const description = computed(() => hintId + (changed.value ? ` ${editedId}` : ''));
  const choices = computed(() =>
    [
      ...new Set([
        ...Array.from(
          {
            length: 96,
          },
          (_, index) =>
            `${String(Math.floor(index / 4)).padStart(2, '0')}:${String((index % 4) * 15).padStart(2, '0')}`,
        ),
        selected.value,
      ]),
    ].sort(),
  );
  function updateDraft(next: { hours: string; minutes: string }) {
    draftRef.value = next;
    draft.value = next;
  }
  onChanges(
    () => [props.value, twelveHour.value],
    () => {
      const next = parseTime(props.value) ?? committed.value;
      if (next !== committed.value || lastCycle.value !== twelveHour.value) {
        committed.value = next;
        updateDraft(parts(next, twelveHour.value));
        announcement.value = '';
      }
      lastCycle.value = twelveHour.value;
    },
  );
  onChanges(
    () => [disabled.value, twelveHour.value],
    () => {
      if (!disabled.value) return;
      updateDraft(parts(committed.value, twelveHour.value));
      setOpen(false);
      announcement.value = '';
    },
  );
  onMount(() => () => cancelAnimationFrame(selectFrame.value));
  return () => {
    function focusSegment(segment: Segment) {
      const input = segment === 'hours' ? hoursRef.value : minutesRef.value;
      input?.focus({
        preventScroll: true,
      });
      input?.select();
    }
    function selectAfterRender(segment: Segment) {
      cancelAnimationFrame(selectFrame.value);
      selectFrame.value = requestAnimationFrame(() => {
        const input = segment === 'hours' ? hoursRef.value : minutesRef.value;
        if (document.activeElement === input) input?.select();
      });
    }
    function accept(time: string) {
      if (disabled.value) return;
      const next = parseTime(time);
      if (!next) return;
      const previous = committed.value;
      committed.value = next;
      updateDraft(parts(next, twelveHour.value));
      announcement.value = '';
      if (next !== previous) props.onChange(next);
    }
    function commitSegment(segment: Segment) {
      const number = parseSegment(draftRef.value[segment], segment, twelveHour.value);
      if (number === null) {
        updateDraft(parts(committed.value, twelveHour.value));
        return;
      }
      const next = {
        ...parts(committed.value, twelveHour.value),
        [segment]:
          segment === 'minutes' || !twelveHour.value
            ? String(number).padStart(2, '0')
            : String(number),
      };
      const hour = Number(next.hours);
      const storedHour = twelveHour.value
        ? (hour % 12) + (periodOf(committed.value) === 'PM' ? 12 : 0)
        : hour;
      accept(`${String(storedHour).padStart(2, '0')}:${next.minutes}`);
    }
    function reject(segment: Segment, fullTime = false) {
      updateDraft(parts(committed.value, twelveHour.value));
      announcement.value = fullTime
        ? twelveHour.value
          ? workspaceText.enterAValid12HourTimeSuch
          : workspaceText.enterAValid24HourTimeSuch
        : `${segment === 'hours' ? (twelveHour.value ? workspaceText.hoursMustBeFrom1To12 : workspaceText.hoursMustBeFrom00To23) : workspaceText.minutesMustBeFrom00To59}. Your time is unchanged.`;
      selectAfterRender(segment);
    }
    function edit(segment: Segment, raw: string) {
      if (disabled.value) return;
      const text = raw.replace(/[０-９]/g, (digit) => String(digit.charCodeAt(0) - 0xff10));
      if (text === '') {
        updateDraft({
          ...draftRef.value,
          [segment]: '',
        });
        announcement.value = '';
        return;
      }
      if (segment === 'hours' && twelveHour.value && text === '0') {
        updateDraft({
          ...draftRef.value,
          hours: text,
        });
        announcement.value = '';
        return;
      }
      if (parseSegment(text, segment, twelveHour.value) === null) {
        reject(segment);
        return;
      }
      updateDraft({
        ...draftRef.value,
        [segment]: text,
      });
      announcement.value = '';
      if (text.length === 2) {
        commitSegment(segment);
        if (segment === 'hours') focusSegment('minutes');
        else selectAfterRender(segment);
      }
    }
    function keyDown(event: KeyboardEvent, segment: Segment) {
      if (
        disabled.value ||
        event.isComposing ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      )
        return;
      const minimum = segment === 'hours' && twelveHour.value ? 1 : 0;
      const maximum = segment === 'hours' ? (twelveHour.value ? 12 : 23) : 59;
      const current =
        parseSegment(draftRef.value[segment], segment, twelveHour.value) ??
        Number(parts(committed.value, twelveHour.value)[segment]);
      if (segment === 'hours' && twelveHour.value && ['ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        const hour = (current % 12) + (periodOf(committed.value) === 'PM' ? 12 : 0);
        const next = (hour + (event.key === 'ArrowUp' ? 1 : 23)) % 24;
        accept(`${String(next).padStart(2, '0')}:${committed.value.slice(3)}`);
        selectAfterRender(segment);
        return;
      }
      if (['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
        const next =
          event.key === 'Home'
            ? minimum
            : event.key === 'End'
              ? maximum
              : Math.max(minimum, Math.min(maximum, current + (event.key === 'ArrowUp' ? 1 : -1)));
        updateDraft({
          ...draftRef.value,
          [segment]: String(next),
        });
        commitSegment(segment);
        selectAfterRender(segment);
      } else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight' || event.key === ':') {
        event.preventDefault();
        commitSegment(segment);
        focusSegment(event.key === 'ArrowLeft' ? 'hours' : 'minutes');
      } else if (event.key === 'Enter') {
        event.preventDefault();
        commitSegment(segment);
        selectAfterRender(segment);
      } else if (
        event.key === 'Escape' &&
        draftRef.value[segment] !== parts(committed.value, twelveHour.value)[segment]
      ) {
        event.preventDefault();
        event.stopPropagation();
        updateDraft(parts(committed.value, twelveHour.value));
        announcement.value = '';
        selectAfterRender(segment);
      }
    }
    function input(segment: Segment) {
      return (
        <input
          ref={segment === 'hours' ? hoursRef : minutesRef}
          id={segment === 'hours' ? props.id : `${props.id}-minutes`}
          class="settings-time-segment"
          type="text"
          role="spinbutton"
          inputmode="numeric"
          autocomplete="off"
          spellcheck={false}
          disabled={disabled.value}
          value={draft.value[segment]}
          aria-label={`${props.label} ${segment}`}
          aria-valuemin={segment === 'hours' && twelveHour.value ? 1 : 0}
          aria-valuemax={segment === 'hours' ? (twelveHour.value ? 12 : 23) : 59}
          aria-valuenow={
            parseSegment(draft.value[segment], segment, twelveHour.value) ??
            Number(parts(committed.value, twelveHour.value)[segment])
          }
          aria-invalid={invalid.value || undefined}
          aria-describedby={description.value}
          onFocus={(event) => (event.currentTarget as HTMLInputElement).select()}
          onClick={(event) => (event.currentTarget as HTMLInputElement).select()}
          onBlur={() => commitSegment(segment)}
          onInput={(event) => {
            if ((event as InputEvent).isComposing) {
              updateDraft({
                ...draftRef.value,
                [segment]: (event.currentTarget as HTMLInputElement).value,
              });
              return;
            }
            edit(segment, (event.currentTarget as HTMLInputElement).value);
          }}
          onCompositionend={(event) =>
            edit(segment, (event.currentTarget as HTMLInputElement).value)
          }
          onKeydown={(event) => keyDown(event, segment)}
          onPaste={(event) => {
            event.preventDefault();
            if (disabled.value) return;
            const text = event.clipboardData!.getData('text').trim();
            const time = pastedTime(text, twelveHour.value);
            if (time) {
              accept(time);
              focusSegment('minutes');
              selectAfterRender('minutes');
            } else if (parseSegment(text, segment, twelveHour.value) !== null) {
              updateDraft({
                ...draftRef.value,
                [segment]: text,
              });
              commitSegment(segment);
              selectAfterRender(segment);
            } else reject(segment, true);
          }}
        />
      );
    }
    return (
      <div class="field settings-time-field" data-changed={changed.value || undefined}>
        <div class="settings-time-heading">
          <label class="field-label" id={`${props.id}-label`} for={props.id}>
            {props.label}
          </label>
          <span class="settings-time-edited" id={editedId}>
            {changed.value
              ? saved.value
                ? workspaceText.wasValue(String(formatClockTime(saved.value, props.format)))
                : workspaceText.edited
              : ''}
          </span>
        </div>
        <div
          class="settings-time-control"
          role="group"
          aria-labelledby={`${props.id}-label`}
          data-disabled={disabled.value || undefined}
          data-invalid={invalid.value || undefined}
          data-open={open.value || undefined}
        >
          {input('hours')}
          <span class="settings-time-colon" aria-hidden="true">
            :
          </span>
          {input('minutes')}
          {twelveHour.value && (
            <Button
              variant="ghost"
              size="sm"
              className="settings-time-period"
              disabled={disabled.value}
              aria-label={workspaceText.labelPeriodShownperiodSwitchToShownnextperiod(
                String(props.label),
                String(shownPeriod.value),
                String(shownNextPeriod.value),
              )}
              title={workspaceText.switchToShownnextperiod(String(shownNextPeriod.value))}
              onClick={() => accept(nextPeriodTime.value)}
            >
              {shownPeriod.value}
            </Button>
          )}
          <ActionMenu
            label={workspaceText.chooseValueTime(String(props.label.toLowerCase()))}
            contentClassName="settings-time-menu"
            open={open.value}
            onOpenChange={setOpen}
            disabled={disabled.value}
            trigger={
              <Button
                variant="ghost"
                size="icon"
                className="settings-time-toggle"
                title={
                  disabled.value
                    ? undefined
                    : workspaceText.chooseValueTime(String(props.label.toLowerCase()))
                }
                disabled={disabled.value}
              >
                <ChevronDown size={14} aria-hidden="true" />
              </Button>
            }
          >
            {(close) =>
              choices.value.map((time) => (
                <ActionMenuItem
                  key={time}
                  checked={time === selected.value}
                  textValue={formatClockTime(time, props.format)}
                  onClick={() => {
                    accept(time);
                    close();
                  }}
                >
                  <span>{formatClockTime(time, props.format)}</span>
                  {time === selected.value && <Check size={15} aria-hidden="true" />}
                </ActionMenuItem>
              ))
            }
          </ActionMenu>
        </div>
        <span class="sr-only" id={hintId}>
          {twelveHour.value
            ? workspaceText.text12HourTimeTypeHoursAndMinutes
            : workspaceText.text24HourTimeTypeHoursAndMinutes}
          {workspaceText.upAndDownChangeTheValueLeft}
        </span>
        <span class="sr-only" role="status" aria-live="polite">
          {announcement.value}
        </span>
      </div>
    );
  };
});
