import { onChanges, defineView, ComponentProps } from '../lib/view';
import {
  computed,
  shallowRef,
  watchEffect,
  type HTMLAttributes,
  type VNode,
  type VNodeChild,
} from 'vue';
import { Menu, type OpenDetails, type Position, type PopupProps } from './controls';
import { clsx as cn } from 'clsx';
const collisionAvoidance = {
  fallbackAxisSide: 'none',
} as const;
export function actionMenuTabTarget(
  trigger: HTMLElement | null | undefined,
  backward: boolean,
  menu: HTMLElement | null | undefined,
) {
  if (!trigger) return null;
  const scope = trigger.closest('[role="dialog"],[role="alertdialog"]') ?? document.body;
  const items = Array.from(
    scope.querySelectorAll<HTMLElement>('button,a[href],input,select,textarea,[tabindex]'),
  ).filter(
    (item) =>
      item.tabIndex >= 0 &&
      !item.matches(':disabled') &&
      !item.hasAttribute('data-reka-focus-guard') &&
      !item.closest('[hidden],[inert]') &&
      !menu?.contains(item) &&
      item.getClientRects().length > 0 &&
      getComputedStyle(item).visibility !== 'hidden',
  );
  const index = items.indexOf(trigger);
  return items[index + (backward ? -1 : 1)] ?? trigger;
}
export function focusMenuItem(item: HTMLElement | null | undefined) {
  item?.focus({
    preventScroll: true,
  });
  item?.scrollIntoView?.({
    block: 'nearest',
  });
}
export function useActionMenu(
  source: () => {
    open: boolean;
    onOpenChange(open: boolean): void;
    control(): HTMLElement | null | undefined;
    restoreFocus?(): boolean;
    onOpened?(popup: HTMLDivElement): void;
  },
) {
  const options = computed(source);
  const popup = shallowRef<HTMLDivElement | null>(null);
  const returnFocus = shallowRef(true);
  const tabTarget = shallowRef<HTMLElement | null>(null);
  const change = shallowRef(options.value.onOpenChange);
  watchEffect(() => {
    change.value = options.value.onOpenChange;
  });
  onChanges(
    () => [options.value.open],
    () => {
      if (!options.value.open) return;
      returnFocus.value = true;
      tabTarget.value = null;
      const blur = () => {
        returnFocus.value = false;
        change.value(false);
      };
      window.addEventListener('blur', blur);
      return () => window.removeEventListener('blur', blur);
    },
  );
  return computed(() => ({
    root: {
      open: options.value.open,
      modal: false,
      onOpenChange(next: boolean, details: OpenDetails) {
        if (!next && (details.reason === 'outside-press' || details.reason === 'focus-out'))
          returnFocus.value = false;
        change.value(next);
      },
      onOpenChangeComplete(next: boolean) {
        if (next && popup.value) options.value.onOpened?.(popup.value);
      },
    },
    popup: {
      elementRef: popup,
      finalFocus() {
        if (!returnFocus.value || options.value.restoreFocus?.() === false) return false;
        const active = document.activeElement;
        if (active && active !== document.body && !popup.value?.contains(active)) return false;
        const target = tabTarget.value;
        return target?.isConnected ? target : (options.value.control() ?? false);
      },
      onKeydownCapture(event: KeyboardEvent) {
        if (
          event.key !== 'Tab' ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.isComposing
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        tabTarget.value = actionMenuTabTarget(options.value.control(), event.shiftKey, popup.value);
        change.value(false);
      },
    },
  }));
}
const SearchMenuDialog = defineView(function SearchMenuDialog(props: HTMLAttributes, content) {
  return () => (
    <div {...props} role="dialog" aria-orientation={undefined}>
      {content()}
    </div>
  );
});
export const ActionMenuPopup = defineView(function ActionMenuPopup(
  inputProps: Omit<PopupProps, 'className' | 'finalFocus' | 'ref' | 'onKeydownCapture'> & {
    menu: ReturnType<typeof useActionMenu>['value'];
    search?: VNode;
    label: string;
    className?: string;
    positionerClassName?: string;
    align?: Position['align'];
    side?: Position['side'];
    sideOffset?: number;
    anchor?: Position['anchor'];
  },
  renderSlotContent,
) {
  const align = computed(() => inputProps.align ?? 'end');
  const side = computed(() => inputProps.side ?? 'bottom');
  const sideOffset = computed(() => inputProps.sideOffset ?? 8);
  const props = computed(() => {
    const {
      menu: _menu,
      search: _search,
      label: _label,
      className: _className,
      positionerClassName: _positionerClassName,
      align: _align,
      side: _side,
      sideOffset: _sideOffset,
      anchor: _anchor,
      children: _children,
      ...props
    } = inputProps;
    return props;
  });
  return () => (
    <Menu.Portal>
      <Menu.Positioner
        class={cn('action-menu-positioner', inputProps.positionerClassName)}
        align={align.value}
        side={side.value}
        sideOffset={sideOffset.value}
        collisionPadding={12}
        collisionAvoidance={collisionAvoidance}
        anchor={inputProps.anchor}
      >
        <Menu.Popup
          {...props.value}
          {...inputProps.menu.popup}
          render={inputProps.search ? <SearchMenuDialog /> : props.value.render}
          aria-label={inputProps.label}
          class={cn('menu action-menu-surface', inputProps.className)}
        >
          {inputProps.search}
          {inputProps.search ? (
            <div class="menu-list" role="menu" aria-label={inputProps.label}>
              {renderSlotContent()}
            </div>
          ) : (
            renderSlotContent()
          )}
        </Menu.Popup>
      </Menu.Positioner>
    </Menu.Portal>
  );
});
export const ActionMenuItem = defineView(function ActionMenuItem(
  input: ComponentProps<'button'> & {
    checked?: boolean;
    destructive?: boolean;
    textValue?: string;
  },
  content,
) {
  return () => {
    const {
      className,
      checked,
      destructive,
      textValue,
      disabled,
      'aria-disabled': ariaDisabled,
      ...props
    } = input;
    return (
      <Menu.Item
        nativeButton
        disabled={Boolean(disabled) || ariaDisabled === true || ariaDisabled === 'true'}
        label={textValue}
        closeOnClick={false}
        render={
          <button
            type="button"
            {...props}
            role={checked === undefined ? 'menuitem' : 'menuitemradio'}
            aria-checked={checked}
            data-destructive={destructive || undefined}
            class={cn('action-menu-item', className)}
          />
        }
      >
        {content()}
      </Menu.Item>
    );
  };
});
export const ActionMenu = defineView(function ActionMenu(
  props: {
    label: string;
    trigger: VNode;
    children: VNodeChild | ((close: () => void) => VNodeChild);
    open?: boolean;
    onOpenChange?(open: boolean): void;
    disabled?: boolean;
    align?: 'start' | 'center' | 'end';
    side?: 'top' | 'right' | 'bottom' | 'left';
    matchTriggerWidth?: boolean;
    className?: string;
    contentClassName?: string;
    finalFocus?(): boolean;
  },
  renderSlotContent,
) {
  const disabled = computed(() => props.disabled ?? false);
  const align = computed(() => props.align ?? 'end');
  const side = computed(() => props.side ?? 'bottom');
  const matchTriggerWidth = computed(() => props.matchTriggerWidth ?? false);
  const localOpen = shallowRef(false);

  const open = computed(() => props.open ?? localOpen.value);
  const triggerRef = shallowRef<HTMLButtonElement | null>(null);
  const pendingFocus = shallowRef(false);
  const changeOpen = (next: boolean) => {
    if (next && disabled.value) return;
    if (props.open === undefined) localOpen.value = next;
    props.onOpenChange?.(next);
  };
  const menu = useActionMenu(() => ({
    open: open.value,
    onOpenChange: changeOpen,
    control: () => triggerRef.value,
    restoreFocus() {
      if (props.finalFocus?.() === false) return false;
      if (!triggerRef.value?.disabled) return true;
      pendingFocus.value = true;
      return false;
    },
    onOpened: (popup) =>
      focusMenuItem(popup.querySelector<HTMLElement>('[aria-checked="true"]:not([data-disabled])')),
  }));
  onChanges(
    () => [disabled.value, open.value],
    () => {
      if (disabled.value && open.value) changeOpen(false);
      if (!disabled.value && pendingFocus.value) {
        pendingFocus.value = false;
        if (document.activeElement === document.body)
          triggerRef.value?.focus({
            preventScroll: true,
          });
      }
    },
  );
  return () => (
    <Menu.Root {...menu.value.root} disabled={disabled.value}>
      <span
        class={cn('action-menu-root', props.className)}
        data-match-trigger={matchTriggerWidth.value || undefined}
      >
        <Menu.Trigger render={props.trigger} elementRef={triggerRef} aria-label={props.label} />
      </span>
      <ActionMenuPopup
        menu={menu.value}
        label={props.label}
        align={align.value}
        side={side.value}
        className={props.contentClassName}
        data-match-trigger={matchTriggerWidth.value || undefined}
      >
        {renderSlotContent(() => changeOpen(false))}
      </ActionMenuPopup>
    </Menu.Root>
  );
});
