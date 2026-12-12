import { commonText } from '../strings/common';
import { feedbackText } from '../strings/feedback';
import { defineView } from '../lib/view';
import { shallowRef, useId } from 'vue';
import { Popover } from '../design/controls';
import { Bug, X } from '../design/icons';
import { BrandMark } from './brand';
import { Button, PopoverPositioner } from '../design/ui';
export const FeedbackLauncher = defineView(function FeedbackLauncher(props: {
  onFeedback(): void;
  onDismissDiscovery?(): void;
}) {
  const launcher = shallowRef<HTMLButtonElement | null>(null);
  const hint = shallowRef<HTMLDivElement | null>(null);
  const title = useId();
  const description = useId();
  return () => {
    const shown = !!props.onDismissDiscovery;
    return (
      <>
        <Button
          elementRef={launcher}
          id="feedback-launcher"
          type="button"
          variant="ghost"
          size="icon"
          className="chat-report-button"
          aria-label={commonText.reportBug}
          title={commonText.reportBug}
          aria-describedby={shown ? description : undefined}
          data-discovery={shown || undefined}
          onClick={props.onFeedback}
        >
          <Bug size={16} aria-hidden="true" />
        </Button>
        <Popover.Root
          open={shown}
          onOpenChange={(open, details) => {
            details.cancel();

            if (open || details.reason !== 'escape-key' || details.event.defaultPrevented) return;
            const active = document.activeElement;
            if (!hint.value?.contains(active) && active !== launcher.value) return;
            if (document.querySelector('[role="dialog"], [role="alertdialog"], dialog[open]'))
              return;
            if (hint.value?.contains(active))
              launcher.value?.focus({
                preventScroll: true,
              });
            props.onDismissDiscovery?.();
          }}
        >
          <Popover.Portal>
            <PopoverPositioner
              className="feedback-discovery-positioner"
              anchor={launcher}
              align="end"
              sideOffset={6}
              collisionPadding={12}
              arrowPadding={11}
            >
              <Popover.Popup
                elementRef={hint}
                render={<aside />}
                role="complementary"
                aria-labelledby={title}
                class="feedback-discovery-hint"
                initialFocus={false}
                finalFocus={false}
              >
                <Popover.Arrow class="feedback-discovery-arrow" />
                <div class="feedback-discovery-heading">
                  <BrandMark small />
                  <h2 id={title}>{feedbackText.helpShapeNod}</h2>
                </div>
                <p id={description}>{feedbackText.tellUsWhatsWorkingWhatWentWrong}</p>
                <button
                  type="button"
                  class="feedback-discovery-dismiss"
                  aria-label={feedbackText.dismissFeedbackHint}
                  onClick={() => {
                    props.onDismissDiscovery?.();
                    launcher.value?.focus({
                      preventScroll: true,
                    });
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </Popover.Popup>
            </PopoverPositioner>
          </Popover.Portal>
        </Popover.Root>
      </>
    );
  };
});
