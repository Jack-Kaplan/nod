import { createVNode, useId, type VNodeChild } from 'vue';
import {
  TooltipProvider,
  TooltipRoot,
  type TooltipRootProps,
  TooltipTrigger,
  TooltipContent,
  TooltipPortal,
} from 'reka-ui';
import { defineView } from '../lib/view';

export interface TooltipProps {
  content?: string;
  detail?: string;
  shortcut?: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  delay?: number;
  forceOpen?: boolean;
  children?: VNodeChild;
}
export const Tooltip = defineView(function Tooltip(props: TooltipProps, content) {
  const id = useId();
  return () => {
    const children = content();
    if (!props.content) return children;
    const popup = () => (
      <TooltipPortal>
        <TooltipContent
          id={id}
          side={props.side ?? 'top'}
          sideOffset={8}
          collisionPadding={8}
          class={
            props.detail === undefined
              ? 'tooltip-positioner tooltip-surface tooltip'
              : 'tooltip-positioner tooltip tooltip-card'
          }
          data-analytics-private
        >
          {props.detail === undefined ? (
            <span class="tooltip-label">{props.content}</span>
          ) : (
            <>
              <strong class="tooltip-card-title">{props.content}</strong>
              {props.detail && <span class="tooltip-card-detail">{props.detail}</span>}
            </>
          )}
          {props.shortcut && <kbd>{props.shortcut}</kbd>}
        </TooltipContent>
      </TooltipPortal>
    );
    return (
      <TooltipProvider ignoreNonKeyboardFocus delayDuration={props.delay ?? 100}>
        {createVNode(
          TooltipRoot,
          { open: props.forceOpen || undefined } satisfies TooltipRootProps,
          {
            default: ({ open }: { open: boolean }) => (
              <>
                <TooltipTrigger asChild>{children}</TooltipTrigger>
                {open && popup()}
              </>
            ),
          },
        )}
      </TooltipProvider>
    );
  };
});
