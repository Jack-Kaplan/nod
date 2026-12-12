import { useSnapshot, onChanges } from '../lib/view';
import { computed, toValue, type MaybeRefOrGetter } from 'vue';
import { pageDataCache } from '../lib/page-data-cache';
export function usePageData<T>(source: MaybeRefOrGetter<string>) {
  const path = computed(() => toValue(source));
  const subscribe = (listener: () => void) => pageDataCache.subscribe(path.value, listener);
  const snapshot = () => pageDataCache.getSnapshot<T>(path.value);
  const data = useSnapshot(subscribe, snapshot, snapshot);
  const refresh = () => pageDataCache.refresh(path.value, true);
  const update = (change: (current: T | null) => T | null) =>
    pageDataCache.update(path.value, change);
  onChanges(
    () => [path.value, refresh],
    () => {
      void pageDataCache.refresh(path.value);
      const focus = () => void refresh();
      window.addEventListener('focus', focus);
      return () => {
        window.removeEventListener('focus', focus);
      };
    },
  );
  return computed(() => ({
    ...data.value,
    refresh,
    update,
  }));
}
export function prefetchPageData(paths: string[]) {
  for (const path of paths) void pageDataCache.refresh(path);
}
