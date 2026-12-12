import { defineView } from '../lib/view';
import { computed, shallowRef, watchEffect } from 'vue';
import { avatarUpload, type BotStatus } from '../../shared/bots';
import { defaultNodClayAvatar, parseClayAvatar } from '../../shared/clay-avatar';
import { clayStateOf, useClayAvailable, type ClayAvatarState } from '../lib/clay-avatar';
import { BrandMark } from './brand';
import { ClayAvatar } from './clay-avatar';
type Size = 'sm' | 'md' | 'lg' | 'hero' | 'xl';
const clayPixelSize: Record<Size, number> = {
  sm: 28,
  md: 38,
  lg: 60,
  hero: 84,
  xl: 136,
};
export const NodAvatar = defineView(function NodAvatar(props: {
  size?: Size;
  state?: ClayAvatarState;
  ground?: boolean;
  pokeable?: boolean;
  paused?: boolean;
  bleed?: number;
}) {
  const size = computed(() => props.size ?? 'md');
  const state = computed(() => props.state ?? 'idle');
  const ground = computed(() => props.ground ?? false);
  const pokeable = computed(() => props.pokeable ?? false);
  const paused = computed(() => props.paused ?? false);
  const available = useClayAvailable();
  return () => {
    if (available.value) {
      return (
        <span class={`av av-${size.value} av-clay`} aria-hidden="true">
          <ClayAvatar
            config={defaultNodClayAvatar}
            state={state.value}
            size={clayPixelSize[size.value]}
            ground={ground.value}
            pokeable={pokeable.value}
            paused={paused.value}
            bleed={props.bleed}
          />
        </span>
      );
    }
    return (
      <span class={`av av-${size.value} av-nod`} aria-hidden="true">
        <BrandMark />
      </span>
    );
  };
});
function useChangeKey(source: () => string) {
  const identity = computed(source);
  const shown = shallowRef(identity.value);
  const changed = shallowRef(false);
  watchEffect(() => {
    if (shown.value !== identity.value) {
      shown.value = identity.value;
      changed.value = true;
    }
  });
  return computed(() => (changed.value ? identity.value : undefined));
}
export const BotAvatar = defineView(function BotAvatar(props: {
  name: string;
  avatar: string;
  size?: Size;
  status?: BotStatus;
  state?: ClayAvatarState;
  ground?: boolean;
  pokeable?: boolean;
  paused?: boolean;
  bleed?: number;
}) {
  const size = computed(() => props.size ?? 'md');
  const ground = computed(() => props.ground ?? false);
  const pokeable = computed(() => props.pokeable ?? false);
  const paused = computed(() => props.paused ?? false);
  const available = useClayAvailable();
  const clay = computed(() => parseClayAvatar(props.avatar));
  const image = computed(() => (avatarUpload(props.avatar) ? props.avatar : ''));
  const rawGlyph = computed(() =>
    props.avatar && !props.avatar.startsWith('clay:') ? props.avatar : '',
  );
  const glyph = computed(
    () => (!clay.value && rawGlyph.value) || [...props.name.trim()][0]?.toUpperCase() || '?',
  );
  const changeKey = useChangeKey(() => (clay.value ? 'clay' : image.value || glyph.value));
  return () => {
    const changed = changeKey.value && !clay.value ? ' av-changed' : '';
    if (clay.value && available.value) {
      return (
        <span class={`av av-${size.value} av-clay`} aria-hidden="true">
          <ClayAvatar
            config={clay.value}
            state={props.state ?? clayStateOf(props.status)}
            size={clayPixelSize[size.value]}
            ground={ground.value}
            pokeable={pokeable.value}
            paused={paused.value}
            bleed={props.bleed}
            instant
          />
        </span>
      );
    }
    if (image.value)
      return (
        <span
          key={changeKey.value}
          class={`av av-${size.value} av-image${changed}`}
          aria-hidden="true"
        >
          <img src={image.value} alt="" draggable={false} />
        </span>
      );
    return (
      <span
        key={changeKey.value}
        class={`av av-${size.value}${rawGlyph.value && !clay.value ? ' av-mark' : ''}${changed}`}
        aria-hidden="true"
      >
        {glyph.value}
      </span>
    );
  };
});
