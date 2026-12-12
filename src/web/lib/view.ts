import {
  computed,
  Fragment,
  defineComponent,
  h,
  inject,
  onBeforeUnmount,
  onMounted,
  onUpdated,
  provide,
  shallowRef,
  Suspense as VueSuspense,
  Teleport,
  watch,
  watchEffect,
  type ComputedRef,
  type FunctionalComponent,
  type InjectionKey,
  type InputHTMLAttributes,
  type Slots,
  type NativeElements,
  type Ref,
  type VNode,
  type VNodeChild,
  type VNodeRef,
} from 'vue';

export type Change<T> = T | ((previous: T) => T);
export type TargetEvent<E, T> = E & { currentTarget: T };
export type PointerInput<T> = TargetEvent<PointerEvent, T>;
export type MouseInput<T> = TargetEvent<MouseEvent, T>;
export type KeyInput<T> = TargetEvent<KeyboardEvent, T>;
export type ComponentProps<T> = T extends keyof NativeElements
  ? NativeElements[T] & { className?: string; children?: VNodeChild }
  : T extends (props: infer P, ...args: never[]) => unknown
    ? P
    : T extends new () => { $props: infer P }
      ? P
      : never;
export type TextInputAttrs = Omit<InputHTMLAttributes, 'onInput' | 'onChange' | 'onKeydown'> & {
  className?: string;
  elementRef?: VNodeRef;
  defaultValue?: string;
  onInput?(event: TargetEvent<Event, HTMLInputElement> & { target: HTMLInputElement }): void;
  onKeydown?(event: TargetEvent<KeyboardEvent, HTMLInputElement>): void;
};

export function defineView<P extends object = object>(
  setup: (
    props: Readonly<P>,
    content: (...args: unknown[]) => VNode[] | undefined,
    expose: import('vue').SetupContext['expose'],
  ) => () => VNodeChild,
) {
  return defineComponent({
    name: setup.name,
    inheritAttrs: false,
    setup(_, { attrs, slots, expose }) {
      return setup(attrs as P, (...args) => (slots as Slots).default?.(...args), expose);
    },
  }) as unknown as FunctionalComponent<P & { children?: unknown }>;
}

export function withContent(node: VNode, body: VNode[] | undefined) {
  if (!body) return node;
  return h(node, undefined, typeof node.type === 'string' ? body : () => body);
}

export function setter<T>(state: Ref<T>) {
  return (next: Change<T>) => {
    state.value = typeof next === 'function' ? (next as (previous: T) => T)(state.value) : next;
  };
}

export function dispatchTo<T, A>(state: Ref<T>, reduce: (state: T, action: A) => T) {
  return (action: A) => {
    state.value = reduce(state.value, action);
  };
}

type Effect = () => void | (() => void);

export function onMount(start: Effect) {
  let stop: ReturnType<Effect>;
  onMounted(() => {
    stop = start();
  });
  onBeforeUnmount(() => stop?.());
}

export function onChanges(read: () => readonly unknown[], start: Effect) {
  onMounted(() => {
    const values = computed(read);
    watch(
      values.value.map((_, i) => () => values.value[i]),
      (_, __, cleanup) => {
        const stop = start();
        if (stop) cleanup(stop);
      },
      { immediate: true, flush: 'post' },
    );
  });
}

export function onEachRender(start: Effect) {
  let stop: ReturnType<Effect>;
  const update = () => {
    stop?.();
    stop = start();
  };
  onMounted(update);
  onUpdated(update);
  onBeforeUnmount(() => stop?.());
}

export function useSnapshot<T>(
  subscribe: (notify: () => void) => () => void,
  read: () => T,
  server = read,
) {
  const snapshot = shallowRef(typeof window === 'undefined' ? server() : read());
  onMounted(() =>
    watchEffect((cleanup) => {
      const update = () => {
        snapshot.value = read();
      };
      cleanup(subscribe(update));
      update();
    }),
  );
  return snapshot;
}

export function injection<T>(fallback: T) {
  const key: InjectionKey<ComputedRef<T>> = Symbol('view context');
  const Provider = defineComponent({
    name: 'Provider',
    inheritAttrs: false,
    setup(_, { attrs, slots }) {
      provide(
        key,
        computed(() => attrs.value as T),
      );
      return () => slots.default?.();
    },
  });
  return {
    key,
    fallback,
    Provider: Provider as unknown as FunctionalComponent<{ value: T; children?: VNodeChild }>,
  };
}

export function injectValue<T>({ key, fallback }: ReturnType<typeof injection<T>>) {
  return inject(
    key,
    computed(() => fallback),
  );
}

export function teleport(content: VNodeChild, target: Element) {
  return h(Teleport, { to: target }, [content]);
}

export function lengthStyle(value: number | string | undefined) {
  return typeof value === 'number' ? value + 'px' : value;
}

export const Suspense = defineComponent({
  inheritAttrs: false,
  setup(_, { slots, attrs }) {
    return () =>
      h(VueSuspense, null, {
        default: () => h(Fragment, slots.default?.()),
        fallback: () => attrs.fallback,
      });
  },
}) as unknown as FunctionalComponent<{ fallback: VNodeChild; children?: VNodeChild }>;

export function setElement(
  target: VNodeRef | undefined,
  value: Parameters<Extract<VNodeRef, Function>>[0],
) {
  if (!target || typeof target === 'string') return;
  const node = value && '$el' in value ? value.$el : value;
  if (typeof target === 'function') target(node, {});
  else target.value = node;
}
