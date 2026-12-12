import {
  h,
  inject,
  provide,
  shallowRef,
  useId,
  type HTMLAttributes,
  type InjectionKey,
  type VNode,
  type VNodeChild,
} from 'vue';
import {
  CollapsibleRoot,
  CollapsibleTrigger,
  CollapsibleContent,
  SliderRoot,
  SliderThumb,
  SliderTrack,
  ToolbarRoot,
  ToolbarButton,
  ToolbarSeparator,
  RadioGroupRoot,
  RadioGroupItem,
  NumberFieldRoot,
  NumberFieldInput,
} from 'reka-ui';
import { defineView, onMount, withContent, type TextInputAttrs } from '../lib/view';
import { asControl } from './overlays';
export { Menu, Popover, type OpenDetails, type PopupProps, type Position } from './overlays';

const Disclosure = defineView(function Disclosure(
  props: HTMLAttributes & { render?: VNode; open?: boolean; onOpenChange?(value: boolean): void },
  content,
) {
  return () => {
    const { render, onOpenChange, open, ...attrs } = props;
    return (
      <CollapsibleRoot {...attrs} asChild={!!render} open={open} onUpdate:open={onOpenChange}>
        {render ? withContent(render, content()) : content()}
      </CollapsibleRoot>
    );
  };
});
export const Collapsible = {
  Root: Disclosure,
  Trigger: asControl(CollapsibleTrigger),
  Panel: CollapsibleContent,
};
export const Toolbar = {
  Root: asControl(ToolbarRoot),
  Button: asControl(ToolbarButton),
  Separator: ToolbarSeparator,
};
export const RadioGroup = defineView(function RadioGroup(
  props: {
    className?: string;
    value: string | null;
    readonly: boolean;
    onValueChange(value: string | null): void;
    children?: VNodeChild;
  },
  content,
) {
  return () => {
    const { className, value, readonly, onValueChange, ...attrs } = props;
    return (
      <RadioGroupRoot
        {...attrs}
        class={className}
        modelValue={value}
        disabled={readonly}
        onUpdate:modelValue={(val) => onValueChange(typeof val === 'string' ? val : null)}
      >
        {content()}
      </RadioGroupRoot>
    );
  };
});
export const Radio = { Root: RadioGroupItem };
const Seek = defineView(function Seek(
  props: HTMLAttributes & {
    value: number;
    step: number;
    max: number;
    disabled?: boolean;
    onValueChange(value: number): void;
  },
  content,
) {
  return () => {
    const { value, onValueChange, dir, ...attrs } = props;
    return (
      <SliderRoot
        {...attrs}
        modelValue={[value]}
        onUpdate:modelValue={(next) => {
          if (next) onValueChange(next[0]);
        }}
      >
        {content()}
      </SliderRoot>
    );
  };
});
export const Slider = { Root: Seek, Control: SliderTrack, Thumb: SliderThumb };

type ProgressProps = HTMLAttributes & {
  render?: VNode;
  value: number | null;
  max?: number;
  getAriaValueText?(): string | undefined;
};
function progress(role: 'progressbar' | 'meter') {
  return defineView(function Progress(props: ProgressProps, content) {
    return () => {
      const { render, value, max = 100, getAriaValueText, ...attrs } = props;
      return h(
        render ?? 'div',
        {
          ...attrs,
          role,
          'aria-valuemin': 0,
          'aria-valuemax': max,
          'aria-valuenow': value ?? undefined,
          'aria-valuetext': getAriaValueText?.(),
          style: { '--progress': value === null ? '0%' : (value / max) * 100 + '%' },
        },
        content(),
      );
    };
  });
}
export const Progress = { Root: progress('progressbar'), Indicator: 'div' as const };
export const Meter = { Root: progress('meter') };

interface SearchProps {
  value: string;
  onValueChange(value: string): void;
  children?: VNodeChild;
}
const search: InjectionKey<SearchProps> = Symbol('search');
const Search = defineView(function Search(props: SearchProps, content) {
  provide(search, props);
  return content;
});
const SearchInput = defineView(function SearchInput(
  props: TextInputAttrs & { render: VNode },
  content,
) {
  const state = inject(search)!;
  const id = useId();
  const active = shallowRef('');
  return () => {
    const { render, elementRef, onKeydown, ...attrs } = props;
    return h(
      render,
      {
        ...attrs,
        id,
        role: 'combobox',
        'aria-expanded': true,
        'aria-activedescendant': active.value || undefined,
        inputRef: elementRef,
        value: state.value,
        onInput: (event: Event) => {
          active.value = '';
          state.onValueChange((event.target as HTMLInputElement).value);
        },
        onKeydown: (event: KeyboardEvent & { currentTarget: HTMLInputElement }) => {
          if (event.isComposing) return;
          const options = Array.from(
            event.currentTarget
              .closest('[role="dialog"]')
              ?.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)') ?? [],
          );
          const index = options.findIndex((item) => item.id === active.value);
          if (event.key === 'Enter' && index >= 0) {
            event.preventDefault();
            options[index].click();
            return;
          }
          if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !options.length) {
            onKeydown?.(event);
            return;
          }
          event.preventDefault();
          const next =
            options[
              (index + (event.key === 'ArrowDown' ? 1 : index < 0 ? 0 : -1) + options.length) %
                options.length
            ];
          options.forEach((option) => option.toggleAttribute('data-highlighted', option === next));
          active.value = next.id;
          next.scrollIntoView?.({ block: 'nearest' });
        },
      },
      content(),
    );
  };
});
const Option = defineView(function Option(
  props: HTMLAttributes & { disabled?: boolean; value: string; index: number },
  content,
) {
  const id = useId();
  return () => (
    <button type="button" role="option" aria-selected={false} id={id} {...props}>
      {content()}
    </button>
  );
});
export const Autocomplete = {
  Root: Search,
  Input: SearchInput,
  List: 'div' as const,
  Item: Option,
  Group: 'div' as const,
  GroupLabel: 'div' as const,
};
export const NumberField = { Root: NumberFieldRoot, Input: NumberFieldInput };

type Notification<T> = {
  id: string;
  description: string;
  type?: string;
  priority?: string;
  timeout: number;
  data?: T;
};
export function notifications<T = never>() {
  const items = shallowRef<Notification<T>[]>([]);

  let timer: ReturnType<typeof setTimeout> | undefined;
  let remaining = 0;
  let deadline = 0;
  let focused = false;
  let hovered = false;
  function close() {
    clearTimeout(timer);
    timer = undefined;
    remaining = 0;
    focused = hovered = false;
    items.value = [];
  }
  function updateTimer() {
    if (focused || hovered) {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        remaining = Math.max(1, deadline - Date.now());
      }
    } else if (remaining && timer === undefined) {
      deadline = Date.now() + remaining;
      timer = setTimeout(close, remaining);
    }
  }
  function add(value: Omit<Notification<T>, 'id'>) {
    close();
    items.value = [{ ...value, id: crypto.randomUUID() }];
    remaining = value.timeout;
    updateTimer();
  }
  function useViewport() {
    const root = shallowRef<HTMLElement>();
    onMount(() => {
      function focus(event: KeyboardEvent) {
        if (event.key !== 'F6' || event.defaultPrevented || !root.value) return;
        event.preventDefault();
        (root.value.querySelector<HTMLElement>('button:enabled, a[href]') ?? root.value).focus();
      }
      document.addEventListener('keydown', focus);
      return () => {
        document.removeEventListener('keydown', focus);
        close();
      };
    });
    return {
      items,
      bind: {
        ref: root,
        tabindex: -1,
        onPointerenter() {
          hovered = true;
          updateTimer();
        },
        onPointerleave() {
          hovered = false;
          updateTimer();
        },
        onFocusin() {
          focused = true;
          updateTimer();
        },
        onFocusout() {
          focused = false;
          updateTimer();
        },
      },
    };
  }
  return { useViewport, close, add };
}

export {
  HoverCardRoot,
  HoverCardContent,
  HoverCardPortal,
  HoverCardTrigger,
  ToolbarRoot,
  ToolbarButton,
} from 'reka-ui';
