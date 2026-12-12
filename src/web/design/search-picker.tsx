import { commonText } from '../strings/common';
import { computed, shallowRef, useId, watch, type VNodeChild } from 'vue';
import { PopoverRoot, PopoverContent, PopoverPortal, PopoverTrigger } from 'reka-ui';
import { defineView } from '../lib/view';
import { actionMenuTabTarget } from './action-menu';
import { Check, ChevronDown } from './icons';
import { Button, SearchField } from './ui';
import { Tooltip } from './tooltip';
function searchText(value: string) {
  return value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_/]+/g, ' ')
    .toLowerCase();
}

export interface PickerOption {
  value: string;
  label: string;
  keywords?: string;
}

interface PickerLabels {
  choose: string;
  search: string;
  placeholder: string;
  clear: string;
  list: string;
  empty: string;
}

type SearchPickerProps = {
  options: PickerOption[];
  labels: PickerLabels;
  disabled?: boolean;
  labelledBy?: string;
  className?: string;
  icon?: VNodeChild;
} & (
  | { multiple?: false; value: string; onChange(value: string): void }
  | { multiple: true; value: string[]; triggerLabel: string; onChange(value: string[]): void }
);

export const SearchPicker = defineView<SearchPickerProps>(function SearchPicker(
  props: SearchPickerProps,
) {
  const id = useId();
  const open = shallowRef(false);
  const side = shallowRef<'bottom' | 'top'>('bottom');
  const query = shallowRef('');
  const active = shallowRef(0);
  const input = shallowRef<HTMLInputElement | null>(null);
  const trigger = shallowRef<HTMLButtonElement | null>(null);
  let tabTarget: HTMLElement | null = null;
  let restoreFocus = false;
  const options = computed(() => {
    const words = searchText(query.value).trim().split(/\s+/);
    return props.options.filter((item) => {
      const text = searchText([item.value, item.label, item.keywords].join(' '));
      return words.every((word) => text.includes(word));
    });
  });
  watch(
    () => props.disabled,
    (value) => {
      if (value) open.value = false;
      else if (restoreFocus) {
        restoreFocus = false;
        if (document.activeElement === document.body) trigger.value?.focus({ preventScroll: true });
      }
    },
    { flush: 'post' },
  );
  watch(open, (visible) => {
    if (visible) tabTarget = null;
    side.value = 'bottom';
    query.value = '';
    active.value = props.options.findIndex((o) =>
      props.multiple ? props.value.includes(o.value) : o.value === props.value,
    );
  });
  function choose(value: string) {
    if (props.multiple) {
      props.onChange(
        props.value.includes(value)
          ? props.value.filter((v) => v !== value)
          : [...props.value, value],
      );
      input.value?.focus();
    } else {
      props.onChange(value);
      open.value = false;
    }
  }
  function revealActive() {
    document.getElementById(id + '-' + active.value)?.scrollIntoView?.({ block: 'nearest' });
  }
  function key(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Tab') {
      const panel = input.value?.closest<HTMLElement>('.search-picker-panel');
      const buttons = panel?.querySelectorAll<HTMLElement>(
        'input,button:not(:disabled):not([tabindex="-1"])',
      );
      if (!buttons || event.target !== buttons[event.shiftKey ? 0 : buttons.length - 1]) return;
      event.preventDefault();
      tabTarget = actionMenuTabTarget(trigger.value, event.shiftKey, panel);
      open.value = false;
      return;
    }
    if (event.target !== input.value || !options.value.length) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      const option = options.value[active.value];
      if (option) choose(option.value);
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const next = event.key === 'ArrowDown' ? active.value + 1 : Math.max(active.value, 0) - 1;
    active.value = (next + options.value.length) % options.value.length;
    revealActive();
  }
  return () => {
    const { labels, multiple, value, labelledBy } = props;
    const label = props.multiple
      ? props.triggerLabel
      : (props.options.find((o) => o.value === value)?.label ?? (value as string));
    const selected = Array.isArray(value) ? value : [value];
    return (
      <PopoverRoot
        modal
        open={open.value}
        onUpdate:open={(v) => {
          open.value = v;
        }}
      >
        <Tooltip content={label}>
          <PopoverTrigger asChild>
            <button
              type="button"
              ref={trigger}
              onKeydown={(event) => {
                if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
                  event.preventDefault();
                  open.value = true;
                }
              }}
              disabled={props.disabled}
              class={`search-picker-trigger ${multiple ? 'button button-outline' : 'input select-trigger'} ${props.className ?? ''}`}
              aria-labelledby={labelledBy ? `${labelledBy} ${id}-value` : undefined}
              aria-label={
                labelledBy
                  ? undefined
                  : multiple && selected.length
                    ? commonText.selectionCount(label, selected.length)
                    : label
              }
              data-filtered={(multiple && selected.length > 0) || undefined}
            >
              {props.icon}
              <span id={id + '-value'}>{label}</span>
              {multiple && selected.length > 0 && (
                <span class="search-picker-count" aria-hidden="true">
                  {selected.length}
                </span>
              )}
              <ChevronDown size={12} aria-hidden="true" />
            </button>
          </PopoverTrigger>
        </Tooltip>
        <PopoverPortal>
          <PopoverContent
            class="search-picker-positioner search-picker-panel menu"
            side={side.value}
            prioritizePosition
            align="end"
            sideOffset={7}
            collisionPadding={12}
            data-multiple={multiple || undefined}
            aria-label={labels.choose}
            onKeydown={key}
            onCloseAutoFocus={(event) => {
              event.preventDefault();
              const target = tabTarget?.isConnected ? tabTarget : trigger.value;
              if (target === trigger.value && trigger.value?.disabled) restoreFocus = true;
              else target?.focus({ preventScroll: true });
            }}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              input.value?.focus({ preventScroll: true });
              revealActive();
            }}
          >
            <SearchField
              className="search-picker-search"
              value={query.value}
              inputRef={input}
              clearLabel={labels.clear}
              onClear={() => {
                query.value = '';
                active.value = 0;
                input.value?.focus();
              }}
              onInput={(e) => {
                const panel = e.target.closest('.search-picker-panel');
                side.value = panel?.getAttribute('data-side') === 'top' ? 'top' : 'bottom';
                query.value = e.target.value;
                active.value = 0;
              }}
              aria-label={labels.search}
              autocomplete="off"
              spellcheck={false}
              placeholder={labels.placeholder}
              role="combobox"
              aria-expanded="true"
              aria-controls={id + '-list'}
              aria-activedescendant={
                options.value[active.value] ? id + '-' + active.value : undefined
              }
            />
            <div
              role="listbox"
              id={id + '-list'}
              aria-multiselectable={!!multiple}
              class="search-picker-options"
              aria-label={labels.list}
            >
              {options.value.map((item, i) => (
                <button
                  key={item.value}
                  type="button"
                  id={id + '-' + i}
                  role="option"
                  tabindex={-1}
                  class="menu-item search-picker-option"
                  aria-selected={selected.includes(item.value)}
                  data-highlighted={active.value === i ? '' : undefined}
                  onPointermove={() => {
                    active.value = i;
                  }}
                  onClick={() => choose(item.value)}
                >
                  {multiple && (
                    <span class="search-picker-checkbox" aria-hidden="true">
                      {selected.includes(item.value) && <Check size={12} />}
                    </span>
                  )}
                  <span class="search-picker-option-label">{item.label}</span>
                  {!multiple && selected.includes(item.value) && (
                    <Check size={16} aria-hidden="true" />
                  )}
                </button>
              ))}
            </div>
            {!options.value.length && <div class="search-picker-empty">{labels.empty}</div>}
            {props.multiple && (
              <div class="search-picker-actions">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={!props.value.length}
                  onClick={() => {
                    if (props.multiple) props.onChange([]);
                    input.value?.focus();
                  }}
                >
                  {commonText.clearAll}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    open.value = false;
                  }}
                >
                  {commonText.done}
                </Button>
              </div>
            )}
          </PopoverContent>
        </PopoverPortal>
      </PopoverRoot>
    );
  };
});
