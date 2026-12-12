import { commonText } from '../../strings/common';
import { onboardingText } from '../../strings/onboarding';
import { setter, onChanges, defineView } from '../../lib/view';
import { computed, shallowRef, type VNodeChild, type HTMLAttributes } from 'vue';
import { NodGlyph, prefersReducedMotion } from '../../components/motion';
import { Button } from '../../design/ui';
import { clsx as cn } from 'clsx';
export type RevealStep = {
  wait?: number;
  typing?: number;
};
export function useReveal(
  source: () => {
    steps: readonly RevealStep[];
    options?: {
      enabled?: boolean;
      open?: boolean;
    };
  },
) {
  const inputs = computed(source);
  const enabled = computed(() => inputs.value.options?.enabled ?? true);
  const open = computed(() => inputs.value.options?.open ?? false);
  const total = computed(() => inputs.value.steps.length);
  const opening = computed(
    () => open.value && Boolean(inputs.value.steps[0]?.typing && !inputs.value.steps[0]?.wait),
  );
  const state = shallowRef({
    revealed: enabled.value && !prefersReducedMotion() ? 0 : total.value,
    typing: enabled.value && opening.value && !prefersReducedMotion(),
    played: false,
  });
  const setState = setter(state);
  const run = shallowRef(0);
  const setRun = setter(run);
  const pending = shallowRef<number[]>([]);
  const signature = computed(() =>
    inputs.value.steps.map((step) => `${step.wait ?? 0}:${step.typing ?? 0}`).join(),
  );
  onChanges(
    () => [enabled.value, run.value, signature.value],
    () => {
      if (prefersReducedMotion() || (!enabled.value && !run.value)) {
        setState({
          revealed: total.value,
          typing: false,
          played: false,
        });
        return;
      }
      setState({
        revealed: 0,
        typing: opening.value,
        played: true,
      });
      const timers: number[] = (pending.value = []);
      let at = 0;
      inputs.value.steps.forEach((step, index) => {
        at += step.wait ?? 0;
        if (step.typing) {
          timers.push(
            window.setTimeout(
              () =>
                setState({
                  revealed: index,
                  typing: true,
                  played: true,
                }),
              at,
            ),
          );
          at += step.typing;
        }
        timers.push(
          window.setTimeout(
            () =>
              setState({
                revealed: index + 1,
                typing: false,
                played: true,
              }),
            at,
          ),
        );
      });
      return () => timers.forEach(clearTimeout);
    },
  );
  const done = computed(() => state.value.revealed >= total.value);
  const skip = () => {
    pending.value.forEach(clearTimeout);
    setState((current) => ({
      ...current,
      revealed: total.value,
      typing: false,
    }));
  };
  onChanges(
    () => [done.value],
    () => {
      if (done.value) return;
      const press = (event: KeyboardEvent) => {
        const surface =
          event.target === document.body || event.target === document.querySelector('.ob-main');
        if (event.key === 'Enter' && surface && !event.repeat) skip();
      };
      window.addEventListener('keydown', press);
      return () => window.removeEventListener('keydown', press);
    },
  );
  return computed(() => ({
    revealed: state.value.revealed,
    typing: state.value.typing,
    done: done.value,
    played: state.value.played,
    replay: () => setRun((value) => value + 1),
    skip,
  }));
}
export function Bubble(
  { className, ...props }: HTMLAttributes & { className?: string },
  { slots }: import('vue').SetupContext,
) {
  return (
    <div class={cn('ob-bubble', className)} {...props}>
      {slots.default?.()}
    </div>
  );
}
function Typing({ on = true }: { on?: boolean }) {
  return (
    <div
      class="ob-bubble ob-typing"
      data-on={on}
      role={on ? 'status' : undefined}
      aria-label={on ? onboardingText.nodIsTyping : undefined}
      aria-hidden={!on}
    >
      <span />
      <span />
      <span />
    </div>
  );
}
const Grow = defineView(function Grow(
  props: {
    open: boolean;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => (
    <div class="ob-grow" data-open={props.open} aria-hidden={!props.open} inert={!props.open}>
      <div>{renderSlotContent()}</div>
    </div>
  );
});
const NodRow = defineView(function NodRow(
  props: {
    thinking?: boolean;
    avatar?: VNodeChild;
    children: VNodeChild;
    className?: string;
  },
  renderSlotContent,
) {
  const thinking = computed(() => props.thinking ?? false);
  return () => (
    <div class={cn('ob-row', props.className)}>
      {props.avatar ?? (
        <span class="ob-avatar">
          <NodGlyph mode={thinking.value ? 'thinking' : 'idle'} />
        </span>
      )}
      <div class="ob-stack">{renderSlotContent()}</div>
    </div>
  );
});
export function Messages({
  items,
  revealed = items.length,
  typing = false,
  avatar,
  className,
  conversation = false,
}: {
  items: VNodeChild[];
  revealed?: number;
  typing?: boolean;
  avatar?: VNodeChild;
  className?: string;
  conversation?: boolean;
}) {
  return (
    <NodRow
      thinking={typing}
      avatar={avatar}
      className={cn(!conversation && 'ob-intro', className)}
    >
      {items.map((item, index) =>
        conversation ? (
          <Grow key={index} open={index < revealed}>
            {item}
          </Grow>
        ) : (
          <div key={index} class="ob-message">
            <div
              class="ob-message-content"
              data-show={index < revealed}
              aria-hidden={index >= revealed}
              inert={index >= revealed}
            >
              {item}
            </div>
            <Typing on={typing && index === revealed} />
          </div>
        ),
      )}
      {conversation ? (
        <Grow open={typing}>
          <Typing />
        </Grow>
      ) : (
        typing && !items.length && <Typing />
      )}
    </NodRow>
  );
}
export function Footer({
  show = true,
  onBack,
  backLabel = commonText.back,
  onSkip,
  skipLabel = onboardingText.skipForNow,
  onNext,
  nextLabel = commonText.continue,
  nextDisabled = false,
  busy = false,
  summary,
}: {
  show?: boolean;
  onBack?(): void;
  backLabel?: string;
  onSkip?(): void;
  skipLabel?: string;
  onNext?(): void;
  nextLabel?: VNodeChild;
  nextDisabled?: boolean;
  busy?: boolean;
  summary?: VNodeChild;
}) {
  return (
    <div class="ob-footer">
      {onBack && (
        <Button variant="ghost" onClick={onBack} disabled={busy}>
          {backLabel}
        </Button>
      )}
      <div class="ob-footer-end">
        {summary && <div class="ob-footer-summary">{summary}</div>}
        {onSkip && (
          <Button variant="ghost" onClick={onSkip} disabled={!show || busy}>
            {skipLabel}
          </Button>
        )}
        {onNext && (
          <Button className="ob-next" onClick={onNext} disabled={!show || nextDisabled || busy}>
            {nextLabel}
          </Button>
        )}
      </div>
    </div>
  );
}
