import { setter, onChanges, defineView } from '../lib/view';
import { computed, shallowRef, type CSSProperties, type HTMLAttributes } from 'vue';
import { clsx as cn } from 'clsx';
export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  );
}
type GlyphReaction = {
  kind: 'on' | 'off';
  count: number;
};
const orbitRadius = Math.hypot(9, 10);
const orbitStart = (Math.atan2(-10, 9) * 180) / Math.PI;
const orbitLength = 2 * Math.PI * orbitRadius;
export const NodGlyph = defineView(function NodGlyph(props: {
  size?: number;
  mode?: 'idle' | 'thinking' | 'still' | 'bounce';
  reaction?: GlyphReaction | null;
  className?: string;
  progress?: number;
  waiting?: boolean;
}) {
  const size = computed(() => props.size ?? 32);
  const mode = computed(() => props.mode ?? 'idle');
  const waiting = computed(() => props.waiting ?? false);
  const orbiting = computed(() => props.progress !== undefined);
  const thinking = computed(() => mode.value === 'thinking');
  const phase = shallowRef<'rest' | 'spin' | 'settle'>(thinking.value ? 'spin' : 'rest');
  const setPhase = setter(phase);
  const live = shallowRef({
    thinking: thinking.value,
    since: 0,
  });
  onChanges(
    () => [thinking.value],
    () => {
      live.value = {
        thinking: thinking.value,
        since: performance.now(),
      };
      if (prefersReducedMotion()) setPhase(thinking.value ? 'spin' : 'rest');
      else if (thinking.value) setPhase((current) => (current === 'rest' ? 'spin' : current));
    },
  );
  return () => {
    const activeProgress = props.progress ?? 0;
    const circle = (
      <circle
        cx="25"
        cy="6"
        r="4"
        class={cn(
          mode.value === 'idle' && phase.value === 'rest' && 'ob-glyph-pulse',
          orbiting.value &&
            (waiting.value ? 'ob-glyph-waiting' : activeProgress < 1 && 'ob-glyph-receiving'),
        )}
        fill="var(--brand-pink)"
      />
    );
    const dot = props.reaction ? (
      <g key={props.reaction.count} class="ob-glyph-react" data-reaction={props.reaction.kind}>
        {circle}
      </g>
    ) : (
      circle
    );
    return (
      <svg
        class={cn(
          'ob-glyph',
          mode.value === 'bounce' && !orbiting.value && 'ob-glyph-bounce',
          orbiting.value && 'ob-glyph-orbiting',
          props.className,
        )}
        viewBox="0 0 32 32"
        width={size.value}
        height={size.value}
        fill="none"
        aria-hidden="true"
      >
        {orbiting.value && (
          <>
            <circle class="ob-glyph-track" cx="16" cy="16" r={orbitRadius} />
            {activeProgress > 0 && (
              <circle
                class="ob-glyph-trail"
                cx="16"
                cy="16"
                r={orbitRadius}
                transform={`rotate(${orbitStart} 16 16)`}
                stroke-dasharray={`${orbitLength * activeProgress} ${orbitLength}`}
              />
            )}
          </>
        )}
        <circle cx="16" cy="16" r="10" stroke="currentColor" stroke-width="4" />
        <g
          class="ob-glyph-orbit"
          data-phase={phase.value}
          style={
            orbiting.value
              ? {
                  transform: `rotate(${activeProgress * 360}deg)`,
                }
              : undefined
          }
          onAnimationiteration={(event) => {
            if (
              event.target !== (event.currentTarget as HTMLElement) ||
              event.animationName !== 'ob-spin' ||
              live.value.thinking
            )
              return;
            if (performance.now() - live.value.since > 600) setPhase('settle');
          }}
          onAnimationend={(event) => {
            if (
              event.target === (event.currentTarget as HTMLElement) &&
              event.animationName === 'ob-spin-out'
            )
              setPhase(live.value.thinking ? 'spin' : 'rest');
          }}
        >
          {dot}
        </g>
      </svg>
    );
  };
});
export function Rise(
  {
    show = true,
    index = 0,
    className,
    style,
    ...props
  }: HTMLAttributes & { className?: string; style?: CSSProperties; show?: boolean; index?: number },
  { slots }: import('vue').SetupContext,
) {
  return (
    <div
      class={cn('ob-rise', className)}
      data-show={show}
      inert={!show}
      style={
        {
          '--rise-delay': `${index * 70}ms`,
          ...(style as CSSProperties),
        } as CSSProperties
      }
      {...props}
    >
      {slots.default?.()}
    </div>
  );
}
