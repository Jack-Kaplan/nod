import { commonText } from '../strings/common';
import {
  computed,
  h,
  nextTick,
  provide,
  inject,
  shallowRef,
  unref,
  watch,
  type Component,
  type HTMLAttributes,
  type InjectionKey,
  type Ref,
  type VNode,
  type VNodeChild,
  type VNodeRef,
} from 'vue';
import {
  DialogRoot,
  DialogTrigger as Trigger,
  DialogClose as Close,
  DialogContent as Content,
  DialogPortal,
  DialogOverlay,
  DialogDescription as Description,
  DialogTitle as Title,
  DropdownMenuRoot,
  DropdownMenuContent,
  DropdownMenuTrigger,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuItem,
  DropdownMenuRadioItem,
  PopoverRoot as PopRoot,
  PopoverContent,
  PopoverPortal,
  PopoverArrow,
  PopoverTrigger,
} from 'reka-ui';
import { defineView, setElement, withContent } from '../lib/view';
import { X } from './icons';
import { clsx as cn } from 'clsx';

export type OpenDetails = { reason: string; event: Event; cancel(): void };
type RootProps = {
  open?: boolean;
  modal?: boolean;
  disabled?: boolean;
  disablePointerDismissal?: boolean;
  onOpenChange?(open: boolean, details: OpenDetails): void;
  onOpenChangeComplete?(open: boolean): void;
  children?: VNodeChild;
};
type Kind = 'dialog' | 'alertdialog' | 'menu' | 'popover';
interface Overlay {
  kind: Kind;
  open: Readonly<Ref<boolean>>;
  dismiss(reason: string, event: Event): void;
}
const overlay: InjectionKey<Overlay> = Symbol('overlay');
function overlayRoot(kind: Kind, component: Component) {
  return defineView(function OverlayRoot(props: RootProps, content) {
    const local = shallowRef(false);
    const open = computed(() => props.open ?? local.value);
    function change(
      next: boolean,
      reason = 'trigger-press',
      event: Event = window.event ?? new Event('change'),
    ) {
      if (props.disabled || next === open.value) return;
      let cancelled = false;
      props.onOpenChange?.(next, {
        reason,
        event,
        cancel() {
          cancelled = true;
        },
      });
      if (!cancelled) local.value = next;
    }
    provide(overlay, {
      kind,
      open,
      dismiss(reason, event) {
        event.preventDefault();
        if (reason === 'outside-press' && (props.disablePointerDismissal || kind === 'alertdialog'))
          return;
        change(false, reason, event);
      },
    });
    watch(open, (next) => void nextTick(() => props.onOpenChangeComplete?.(next)), {
      immediate: kind === 'menu' && open.value,
      flush: 'post',
    });
    return () =>
      h(
        component,
        {
          open: open.value,
          modal: props.modal ?? (kind === 'dialog' || kind === 'alertdialog'),
          'onUpdate:open': (next: boolean) => change(next),
        },
        content,
      );
  });
}
export const Dialog = overlayRoot('dialog', DialogRoot);
export const AlertDialog = overlayRoot('alertdialog', DialogRoot);
export const PopoverRoot = overlayRoot('popover', PopRoot);

type TriggerProps = HTMLAttributes & {
  render?: VNode;
  elementRef?: VNodeRef;
  disabled?: boolean;
  value?: string;
  nativeButton?: boolean;
  closeOnClick?: boolean;
  label?: string;
  className?: string;
  onKeydownCapture?: (event: KeyboardEvent) => void;
};
export function asControl(component: Component) {
  return defineView(function TriggerControl(props: TriggerProps, content) {
    return () => {
      const { render, elementRef, nativeButton, closeOnClick, label, className, ...attrs } = props;
      const body = content();
      const node = render && withContent(render, body);
      return h(
        component,
        {
          ...attrs,
          class: [attrs.class, className],
          asChild: !!node,
          textValue: label,
          ref: elementRef ? (el: Element | null) => setElement(elementRef, el) : undefined,
          onSelect: closeOnClick === false ? (event: Event) => event.preventDefault() : undefined,
        },
        () => node ?? body,
      );
    };
  });
}
export const DialogTrigger = asControl(Trigger);
export const DialogClose = asControl(Close);
export const DialogTitle = asControl(Title);
export const DialogDescription = asControl(Description);
function focusableFields(container: HTMLElement) {
  return [...container.querySelectorAll<HTMLElement>('*')].filter(
    (element) =>
      element.tabIndex >= 0 &&
      !element.matches(':disabled, input[type="hidden"]') &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden',
  );
}

function focusField(element: HTMLElement | undefined) {
  element?.focus({ preventScroll: true });
  if (element instanceof HTMLInputElement) element.select();
}

export function focusFirstField(container: HTMLElement | null) {
  if (!container) return true;
  if (container.contains(document.activeElement)) return false;
  const field = focusableFields(container).find((element) => element.tagName !== 'A');
  if (!field) return container;
  focusField(field);
  return false;
}

export function keepFocusInside(event: KeyboardEvent) {
  if (event.key !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey) return;
  const fields = focusableFields(event.currentTarget as HTMLElement);
  const edge = (event.shiftKey ? fields[0] : fields.at(-1)) ?? (event.currentTarget as HTMLElement);
  if (document.activeElement !== edge) return;
  event.preventDefault();
  focusField(event.shiftKey ? fields.at(-1) : fields[0]);
}

type Focus = boolean | Ref<HTMLElement | null> | (() => HTMLElement | null | undefined | boolean);
export type PopupProps = Omit<HTMLAttributes, 'onKeydown'> & {
  className?: string;
  elementRef?: VNodeRef;
  initialFocus?: Focus;
  finalFocus?: Focus;
  render?: VNode;
  onKeydown?(event: KeyboardEvent): void;
  onKeydownCapture?(event: KeyboardEvent): void;
};
export type Position = {
  className?: string;
  class?: string;
  anchor?: Ref<HTMLElement | null> | { getBoundingClientRect(): DOMRect };
  align?: 'start' | 'center' | 'end';
  side?: 'top' | 'right' | 'bottom' | 'left';
  sideOffset?: number;
  collisionPadding?: number;
  arrowPadding?: number;
  collisionAvoidance?: object;
  children?: VNodeChild;
};
const placement: InjectionKey<Position> = Symbol('position');
export const PopoverPositioner = defineView(function Positioner(props: Position, content) {
  provide(placement, props);
  return content;
});
function focus(event: Event, target: Focus | undefined, panel?: HTMLElement | null) {
  let next =
    typeof target === 'function' ? target() : typeof target === 'object' ? target.value : target;
  if (panel && (next == null || next === true)) next = focusFirstField(panel);
  if (next === false || next instanceof HTMLElement) event.preventDefault();
  if (next instanceof HTMLElement) next.focus({ preventScroll: true });
}
function useDismiss() {
  const context = inject(overlay)!;
  return {
    onEscapeKeyDown: (event: Event) => context.dismiss('escape-key', event),
    onPointerDownOutside: (event: Event) => context.dismiss('outside-press', event),
    onFocusOutside: (event: Event) => {
      if (context.kind === 'menu' || context.kind === 'popover')
        context.dismiss('focus-out', event);
    },
  };
}
export const DialogContent = defineView(function DialogContent(props: PopupProps, content) {
  const panel = shallowRef<HTMLElement | null>(null);
  const context = inject(overlay)!;
  const dismiss = useDismiss();
  return () => {
    if (!context.open.value) return null;
    const { className, initialFocus, finalFocus, ...attrs } = props;
    return (
      <DialogPortal>
        <div class="dialog-portal">
          <DialogOverlay class="dialog-overlay" />
          <Content
            {...attrs}
            {...dismiss}
            data-open=""
            {...{ role: context.kind }}
            class={cn('dialog-content', className)}
            ref={(node) => setElement(panel, node)}
            onOpenAutoFocus={(event) => focus(event, initialFocus, panel.value)}
            onCloseAutoFocus={(event) => focus(event, finalFocus)}
          >
            {content()}
            <Close
              class="button button-ghost button-icon dialog-close"
              aria-label={commonText.close}
            >
              <X size={16} />
            </Close>
          </Content>
        </div>
      </DialogPortal>
    );
  };
});
function overlayPopup(component: Component) {
  return defineView(function Popup(props: PopupProps, content) {
    const position = inject(placement, {});
    const dismiss = useDismiss();
    return () => {
      const { className, elementRef, initialFocus, finalFocus, render, ...attrs } = props;
      const { anchor, side, align, sideOffset, collisionPadding, arrowPadding } = position;
      return h(
        component,
        {
          ...attrs,
          ...dismiss,
          side,
          align,
          sideOffset,
          collisionPadding,
          arrowPadding,
          reference: unref(anchor) ?? undefined,
          as: render?.type,
          class: [attrs.class, className, position.className, position.class],
          ref: elementRef ? (node: Element | null) => setElement(elementRef, node) : undefined,
          onOpenAutoFocus: (e: Event) => focus(e, initialFocus),
          onCloseAutoFocus: (e: Event) => focus(e, finalFocus),
        },
        content,
      );
    };
  });
}
const MenuPortal = defineView(function MenuPortal(
  props: { container?: Ref<HTMLElement | null>; children?: VNodeChild },
  content,
) {
  return () => (
    <DropdownMenuPortal to={props.container?.value ?? 'body'}>{content()}</DropdownMenuPortal>
  );
});
const RadioGroup = defineView(function RadioGroup(
  props: { value: string; children?: VNodeChild },
  content,
) {
  return () => (
    <DropdownMenuRadioGroup modelValue={props.value}>{content()}</DropdownMenuRadioGroup>
  );
});
export const Menu = {
  Root: overlayRoot('menu', DropdownMenuRoot),
  Trigger: asControl(DropdownMenuTrigger),
  Portal: MenuPortal,
  Positioner: PopoverPositioner,
  Popup: overlayPopup(DropdownMenuContent),
  Item: asControl(DropdownMenuItem),
  RadioItem: asControl(DropdownMenuRadioItem),
  RadioGroup,
};
export const Popover = {
  Root: PopoverRoot,
  Trigger: asControl(PopoverTrigger),
  Portal: PopoverPortal,
  Popup: overlayPopup(PopoverContent),
  Arrow: PopoverArrow,
};
