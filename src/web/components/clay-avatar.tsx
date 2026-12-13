import { lengthStyle, onChanges, onMount, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import type { ClayAvatarConfig } from '../../shared/clay-avatar';
import {
  createAvatar,
  useClayAvailable,
  type ClayAvatarInstance,
  type ClayAvatarState,
} from '../lib/clay-avatar';
export const ClayAvatar = defineView(function ClayAvatar(props: {
  config: ClayAvatarConfig;
  state?: ClayAvatarState;
  size?: number;
  animated?: boolean;
  paused?: boolean;
  ground?: boolean;
  ghost?: boolean;
  bleed?: number;
  pokeable?: boolean;
  instant?: boolean;
  className?: string;
  title?: string;
}) {
  const state = computed(() => props.state ?? 'idle');
  const size = computed(() => props.size ?? 40);
  const animated = computed(() => props.animated ?? true);
  const paused = computed(() => props.paused ?? false);
  const ground = computed(() => props.ground ?? false);
  const ghost = computed(() => props.ghost ?? false);
  const bleed = computed(() => props.bleed ?? 1);
  const pokeable = computed(() => props.pokeable ?? false);
  const instant = computed(() => props.instant ?? false);
  const className = computed(() => props.className ?? '');
  const available = useClayAvailable();
  const hostRef = shallowRef<HTMLSpanElement | null>(null);
  const avatarRef = shallowRef<ClayAvatarInstance | null>(null);
  const initialConfig = shallowRef(props.config);
  const initialState = shallowRef(state.value);
  const initialPaused = shallowRef(paused.value);
  const prevKey = shallowRef(
    `${props.config.character}:${props.config.color}:${props.config.head}:${props.config.face}:${props.config.body}`,
  );
  onChanges(
    () => [available.value, animated.value, ground.value, ghost.value, bleed.value],
    () => {
      const host = hostRef.value;
      if (!host || !available.value) return;
      const current = initialConfig.value;
      prevKey.value = `${current.character}:${current.color}:${current.head}:${current.face}:${current.body}`;
      const instance = createAvatar(
        host,
        {
          ...current,
          state: initialState.value,
        },
        {
          animated: animated.value,
          paused: initialPaused.value,
          ground: ground.value,
          ghost: ghost.value,
          bleed: bleed.value,
        },
      );
      avatarRef.value = instance;
      return () => {
        instance.destroy();
        avatarRef.value = null;
      };
    },
  );
  onChanges(
    () => [
      props.config.character,
      props.config.color,
      props.config.head,
      props.config.face,
      props.config.body,
      instant.value,
    ],
    () => {
      const instance = avatarRef.value;
      if (!instance) return;
      const key = `${props.config.character}:${props.config.color}:${props.config.head}:${props.config.face}:${props.config.body}`;
      if (key !== prevKey.value) {
        prevKey.value = key;
        instance.set(props.config, {
          instant: instant.value,
        });
      }
    },
  );
  onChanges(
    () => [state.value],
    () => {
      const instance = avatarRef.value;
      if (!instance) return;
      instance.set({
        state: state.value,
      });
    },
  );
  onChanges(
    () => [paused.value, animated.value],
    () => {
      const instance = avatarRef.value;
      if (!instance || !animated.value) return;
      if (paused.value) instance.pause();
      else instance.play();
    },
  );
  const settle = shallowRef(0);
  onMount(() => () => window.clearTimeout(settle.value));
  return () => {
    initialConfig.value = props.config;
    initialState.value = state.value;
    initialPaused.value = paused.value;
    const poke = () => {
      const instance = avatarRef.value;
      if (!instance) return;
      if (paused.value) {
        instance.play();
        window.clearTimeout(settle.value);
        settle.value = window.setTimeout(() => {
          if (initialPaused.value) instance.pause();
        }, 2500);
      }
      instance.poke();
    };
    return (
      <span
        ref={hostRef}
        class={`clay-avatar${pokeable.value ? ' clay-avatar-pokeable' : ''}${className.value ? ` ${className.value}` : ''}`}
        style={{
          width: lengthStyle(size.value * bleed.value),
          height: lengthStyle(size.value * bleed.value),
          margin: bleed.value === 1 ? undefined : lengthStyle((size.value * (1 - bleed.value)) / 2),
        }}
        title={props.title}
        onPointerdown={pokeable.value ? poke : undefined}
      />
    );
  };
});
