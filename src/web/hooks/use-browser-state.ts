import { setter, onMount } from '../lib/view';
import { shallowRef, computed } from 'vue';
import type { CurrentBrowser } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
type BrowserState = {
  currentBrowser: CurrentBrowser | null;
};
export function useBrowserState() {
  const data = shallowRef<BrowserState | null>(null);
  const setData = setter(data);
  const error = shallowRef('');

  onMount(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const next = await api<BrowserState>('/api/browser', {
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setData(next);
          error.value = '';
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          setData(null);
          error.value = errorMessage(cause);
        }
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(() => void refresh(), 2500);
      }
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  });
  function browserStopped(browserId: string) {
    setData((current) =>
      current?.currentBrowser?.browserId === browserId
        ? {
            currentBrowser: {
              ...current.currentBrowser,
              status: 'cancelled',
            },
          }
        : current,
    );
  }
  return computed(() => ({
    data: data.value,
    error: error.value,
    browserStopped,
  }));
}
