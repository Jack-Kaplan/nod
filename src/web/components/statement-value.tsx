import { defineView } from '../lib/view';
import { shallowRef, type VNodeChild } from 'vue';
import { Popover } from '../design/controls';
import { focusFirstField, keepFocusInside, PopoverPositioner, PopoverRoot } from '../design/ui';
export const StatementValue = defineView(function StatementValue(
  props: {
    text: VNodeChild;
    label: string;
    children(close: () => void): VNodeChild;
  },
  renderSlotContent,
) {
  const open = shallowRef(false);

  const popup = shallowRef<HTMLDivElement | null>(null);
  const returnFocus = shallowRef(true);
  return () => (
    <PopoverRoot
      open={open.value}
      onOpenChange={(next, details) => {
        returnFocus.value = next || !['outside-press', 'focus-out'].includes(details.reason);
        open.value = next;
      }}
    >
      <Popover.Trigger class="statement-value">{props.text}</Popover.Trigger>
      <Popover.Portal>
        <PopoverPositioner className="statement-pop-positioner" align="start" sideOffset={8}>
          <Popover.Popup
            elementRef={popup}
            class="statement-pop"
            aria-label={props.label}
            initialFocus={() => focusFirstField(popup.value)}
            finalFocus={() => returnFocus.value}
            onKeydown={keepFocusInside}
          >
            {renderSlotContent(() => {
              open.value = false;
            })}
          </Popover.Popup>
        </PopoverPositioner>
      </Popover.Portal>
    </PopoverRoot>
  );
});
