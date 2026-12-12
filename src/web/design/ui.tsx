import {
  SwitchRoot,
  SwitchThumb,
  Toggle as ToggleButton,
  SelectRoot,
  SelectTrigger,
  SelectPortal,
  SelectContent,
  SelectViewport,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  ToggleGroupRoot,
  ToggleGroupItem,
} from 'reka-ui';
import { commonText } from '../strings/common';
import {
  cloneVNode,
  computed,
  h,
  shallowRef,
  useId,
  type AriaAttributes,
  type HTMLAttributes,
  type VNode,
  type VNodeChild,
  type VNodeRef,
} from 'vue';
import { N8nButton, N8nCheckbox, N8nSwitch2 } from './n8n';

import {
  defineView,
  injectValue,
  injection,
  onChanges,
  onMount,
  setElement,
  withContent,
  type ComponentProps,
  type TextInputAttrs,
} from '../lib/view';
import { Check, ChevronDown, LoaderCircle, Search, X } from './icons';
import { clsx as cn } from 'clsx';
import { PasswordInput } from './password-input';
import { Tooltip, type TooltipProps } from './tooltip';
export {
  Dialog,
  AlertDialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DialogTrigger as AlertDialogTrigger,
  focusFirstField,
  keepFocusInside,
  PopoverRoot,
  PopoverPositioner,
} from './overlays';

type ButtonProps = Omit<ComponentProps<'button'>, 'class' | 'ref' | 'disabled'> & {
  variant?: 'default' | 'ghost' | 'secondary' | 'destructive' | 'outline';
  size?: 'default' | 'sm' | 'icon';
  elementRef?: VNodeRef;
  disabled?: boolean;
  render?: VNode;
  shortcut?: string;
  tooltipSide?: TooltipProps['side'];
  tooltipDelay?: number;
};
export const Button = defineView(function Button(props: ButtonProps, content) {
  return () => {
    const {
      className,
      variant = 'default',
      size = 'default',
      elementRef,
      render,
      title,
      shortcut,
      tooltipSide,
      tooltipDelay,
      ...attrs
    } = props;
    if (size === 'icon' && title && !attrs['aria-label'] && !attrs['aria-labelledby']) {
      attrs['aria-label'] = title;
    }
    const css = cn(
      'button',
      variant === 'default' ? 'button-primary' : 'button-' + variant,
      'button-' + size,
      className,
    );
    const body = content();
    const control = render ? (
      withContent(cloneVNode(render, { ...attrs, class: css, ref: elementRef }), body)
    ) : (
      <N8nButton
        {...attrs}
        ref={(node) => {
          if (node && '$el' in node && !attrs['aria-live']) node.$el.removeAttribute('aria-live');
          setElement(elementRef, node);
        }}
        class={css}
        variant={variant === 'default' ? 'brand' : variant === 'secondary' ? 'solid' : variant}
        size={size === 'sm' ? 'small' : 'medium'}
        iconOnly={size === 'icon'}
        {...{ type: attrs.type ?? 'submit' }}
      >
        {body}
      </N8nButton>
    );
    if (!title) return control;
    return (
      <Tooltip content={title} shortcut={shortcut} side={tooltipSide} delay={tooltipDelay}>
        {attrs.disabled && !render ? (
          <span class="tooltip-disabled-trigger" tabindex={0}>
            {control}
          </span>
        ) : (
          control
        )}
      </Tooltip>
    );
  };
});

interface FieldContext {
  id: string;
  label: string;
  labelId: string;
  hintId?: string;
  setControlId(id: string): void;
}
const FieldLabel = injection<FieldContext | undefined>(undefined);
function fieldAttributes(props: AriaAttributes & { id?: string }, field?: FieldContext) {
  return {
    id: props.id ?? field?.id,
    'aria-labelledby':
      props['aria-label'] !== undefined || props['aria-labelledby'] !== undefined
        ? props['aria-labelledby']
        : field?.labelId,
    'aria-describedby':
      [props['aria-describedby'], field?.hintId].filter(Boolean).join(' ') || undefined,
  };
}
export const Field = defineView(function Field(
  props: { label: string; hint?: string; children?: VNodeChild },
  content,
) {
  const id = useId();
  const controlId = shallowRef(id);
  const field = computed(() => ({
    id,
    label: props.label,
    labelId: id + '-label',
    hintId: props.hint ? id + '-hint' : undefined,
    setControlId(value: string) {
      controlId.value = value;
    },
  }));
  return () => {
    let labelled = controlId.value;
    const controls = (content() as VNode[] | undefined)?.map((child) => {
      if (child.type !== 'input' && child.type !== 'textarea') return child;
      const attrs = fieldAttributes((child.props as AriaAttributes) ?? {}, field.value);
      labelled = attrs.id!;
      return cloneVNode(child, attrs);
    });
    return (
      <FieldLabel.Provider value={field.value}>
        <div class="field">
          <label id={field.value.labelId} for={labelled} class="field-label">
            {props.label}
          </label>
          {controls}
          {props.hint && (
            <span id={field.value.hintId} class="field-hint">
              {props.hint}
            </span>
          )}
        </div>
      </FieldLabel.Provider>
    );
  };
});
export const Input = defineView(function Input(props: TextInputAttrs) {
  const field = injectValue(FieldLabel);
  onChanges(
    () => [props.id, field.value],
    () => {
      if (props.id) field.value?.setControlId(props.id);
    },
  );
  return () => {
    const { elementRef, className, ...attrs } = props;
    const labels = fieldAttributes(props, field.value);
    return props.type === 'password' ? (
      <PasswordInput {...props} {...labels} revealLabel={field.value?.label} />
    ) : (
      h('input', { ...attrs, ...labels, ref: elementRef, class: cn('input', className) })
    );
  };
});
export interface SelectOption<Value extends string = string> {
  value: Value;
  label: string;
}
type SelectProps<T extends string> = {
  options: readonly SelectOption<T>[];
  value: T | '';
  onValueChange(value: NoInfer<T>): void;
  placeholder?: string;
  className?: string;
  title?: string;
  id?: string;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  'aria-label'?: string;
};
export const Select = defineView(function Select(props: SelectProps<string>) {
  const field = injectValue(FieldLabel);
  onChanges(
    () => [props.id, field.value],
    () => {
      if (props.id) field.value?.setControlId(props.id);
    },
  );
  return () => (
    <SelectRoot
      name={props.name}
      disabled={props.disabled}
      required={props.required}
      modelValue={props.value}
      onUpdate:modelValue={(value) => {
        if (typeof value === 'string') props.onValueChange(value);
      }}
    >
      <Tooltip content={props.title}>
        <SelectTrigger
          class={cn('select-trigger', props.className)}
          aria-label={props['aria-label']}
          {...fieldAttributes(props, field.value)}
        >
          <span>
            {props.options.find((o) => o.value === props.value)?.label ?? props.placeholder}
          </span>
          <ChevronDown size={12} aria-hidden="true" />
        </SelectTrigger>
      </Tooltip>
      <SelectPortal>
        <SelectContent
          position="popper"
          class="menu action-menu-surface select-popup"
          align="start"
          sideOffset={6}
          collisionPadding={12}
        >
          <SelectViewport>
            {props.options.map((option) => (
              <SelectItem
                key={option.value}
                value={option.value}
                class="menu-item action-menu-item select-option"
              >
                <SelectItemText class="select-option-label">{option.label}</SelectItemText>
                <SelectItemIndicator class="select-option-check">
                  <Check size={16} aria-hidden="true" />
                </SelectItemIndicator>
              </SelectItem>
            ))}
          </SelectViewport>
        </SelectContent>
      </SelectPortal>
    </SelectRoot>
  );
}) as <T extends string>(props: SelectProps<T>) => VNode;

export function SearchField({
  className,
  inputRef,
  onClear,
  clearLabel = commonText.clearSearch,
  ...props
}: TextInputAttrs & { inputRef?: VNodeRef; onClear?: () => void; clearLabel?: string }) {
  return (
    <div class={cn('search-field', className)}>
      <Search size={16} aria-hidden="true" />
      <Input elementRef={inputRef} {...props} />
      {onClear && props.value ? (
        <Button type="button" variant="ghost" size="icon" aria-label={clearLabel} onClick={onClear}>
          <X size={16} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

type CheckProps = {
  'aria-labelledby'?: string;
  className?: string;
  checked: boolean;
  disabled?: boolean;
  required?: boolean;
  name?: string;
  id?: string;
  onCheckedChange(value: boolean): void;
};
export function Switch({ className, checked, onCheckedChange, ...props }: CheckProps) {
  if (props['aria-labelledby'])
    return (
      <span class={cn('switch', className)} data-disabled={props.disabled ? '' : undefined}>
        <SwitchRoot {...props} modelValue={checked} onUpdate:modelValue={onCheckedChange}>
          <SwitchThumb />
        </SwitchRoot>
      </span>
    );
  return (
    <N8nSwitch2
      {...props}
      as="span"
      class={cn('switch', className)}
      modelValue={checked}
      onUpdate:modelValue={onCheckedChange}
    />
  );
}
export function Checkbox({ className, checked, onCheckedChange, ...props }: CheckProps) {
  return (
    <span class={cn('checkbox', className)} data-disabled={props.disabled ? '' : undefined}>
      <N8nCheckbox
        {...props}
        as="span"
        modelValue={checked}
        onUpdate:modelValue={onCheckedChange}
      />
      {checked && <Check size={12} />}
    </span>
  );
}

type GroupProps<T extends string> = {
  className?: string;
  value: readonly T[];
  disabled?: boolean;
  multiple?: boolean;
  onValueChange(value: T[]): void;
  children?: VNodeChild;
};
const ToggleValues = injection<readonly string[]>([]);
export const ToggleGroup = defineView(function ToggleGroup(props: GroupProps<string>, content) {
  return () => {
    const { className, value, onValueChange, multiple, ...attrs } = props;
    return (
      <ToggleValues.Provider value={value}>
        <ToggleGroupRoot
          {...attrs}
          class={className}
          type={multiple ? 'multiple' : 'single'}
          modelValue={multiple ? [...value] : (value[0] ?? '')}
          onUpdate:modelValue={(next) =>
            onValueChange((Array.isArray(next) ? next : next ? [next] : []).map(String))
          }
        >
          {content()}
        </ToggleGroupRoot>
      </ToggleValues.Provider>
    );
  };
}) as <T extends string>(props: GroupProps<T>) => VNode;
export const Toggle = defineView(function Toggle(
  props: {
    value?: string;
    style?: import('vue').CSSProperties;
    pressed?: boolean;
    onPressedChange?(value: boolean): void;
    disabled?: boolean;
    render?: VNode;
    className?: string;
    children?: VNodeChild;
  },
  content,
) {
  const selected = injectValue(ToggleValues);
  return () => {
    const { className, render, ...attrs } = props;
    if (props.value === undefined)
      return (
        <ToggleButton
          class={className}
          {...attrs}
          modelValue={props.pressed}
          data-pressed={props.pressed ? '' : undefined}
          onUpdate:modelValue={props.onPressedChange}
        >
          {content()}
        </ToggleButton>
      );
    const active = selected.value.includes(props.value) ? '' : undefined;
    return (
      <ToggleGroupItem
        {...attrs}
        value={props.value}
        asChild={!!render}
        class={className}
        data-pressed={active}
        data-composite-item-active={active}
      >
        {render ? withContent(render, content()) : content()}
      </ToggleGroupItem>
    );
  };
});
export const Notice = defineView(function Notice(
  props: {
    children: VNodeChild;
    kind?: 'error' | 'info' | 'success';
    onDismiss?(): void;
  },
  content,
) {
  return () => {
    const { kind = 'error', onDismiss } = props;
    return (
      <div
        class={cn('notice', `notice-${kind}`, onDismiss && 'notice-dismissible')}
        role={kind === 'error' ? 'alert' : 'status'}
      >
        {content()}
        {onDismiss && (
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="notice-dismiss"
            aria-label={commonText.dismissNotification}
            onClick={onDismiss}
          >
            <X size={16} aria-hidden="true" />
          </Button>
        )}
      </div>
    );
  };
});
export const Loading = defineView(function Loading(props: { label?: string }) {
  const element = shallowRef<HTMLDivElement | null>(null);
  onMount(() => {
    const page = element.value?.closest<HTMLElement>('.secondary-page');
    const shown = performance.now();
    return () => {
      if (!page || performance.now() - shown <= 300) return;
      page.dataset.reveal = 'true';
      setTimeout(() => delete page.dataset.reveal, 700);
    };
  });
  return () => (
    <div class="loading" ref={element}>
      <span class="loading-ghost" aria-hidden="true">
        {[58, 44, 51].map((width) => (
          <span key={width} class="resource-row">
            <Skeleton className="ghost-icon" />
            <span class="skeleton-lines">
              <Skeleton style={{ width: `${width}%` }} />
              <Skeleton style={{ width: `${width - 20}%` }} />
            </span>
          </span>
        ))}
      </span>
      <span class="loading-label">
        <LoaderCircle size={16} className="spin" />
        <span>{props.label ?? commonText.loading}</span>
      </span>
    </div>
  );
});
export function Skeleton({ className, ...props }: HTMLAttributes & { className?: string }) {
  return <span aria-hidden="true" class={cn('skeleton', className)} {...props} />;
}
