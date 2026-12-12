import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { onChanges, useSnapshot, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { useAnalyticsView } from '../hooks/use-analytics-view';
import { analyticsForCurrentSession, type SleepNoticeSettings } from '../lib/analytics';
import { errorMessage, post } from '../lib/api';
import { useDesktopSettings } from './desktop-settings';
import { Button } from '../design/ui';
let due = false;
const listeners = new Set<() => void>();
function publish(value: boolean) {
  if (due === value) return;
  due = value;
  for (const listener of listeners) listener();
}
export function useSleepNotice(source: () => boolean) {
  const active = computed(source);
  onChanges(
    () => [active.value],
    () => {
      publish(active.value);
      return () => publish(false);
    },
  );
}
export const SleepNotice = defineView(function SleepNotice() {
  const shown = useSnapshot(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => due,
    () => false,
  );
  const native = useDesktopSettings(() => shown.value);
  const busy = shallowRef(false);

  const failed = shallowRef('');

  const settings = computed(() => native.value.settings);
  const change = computed(
    () =>
      settings.value && {
        ...(settings.value.launchAtLogin
          ? {}
          : {
              launchAtLogin: true,
            }),
        ...(settings.value.keepAwake
          ? {}
          : {
              keepAwake: true,
            }),
      },
  );
  const offer = computed(() =>
    change.value && Object.keys(change.value).length > 0 ? change.value : undefined,
  );
  const state = computed<SleepNoticeSettings>(() =>
    offer.value ? 'off' : settings.value ? 'on' : 'unknown',
  );
  const ready = computed(() => shown.value && Boolean(settings.value || native.value.error));
  const root = useAnalyticsView<HTMLElement, 'sleep_notice_viewed'>(() => ({
    event: 'sleep_notice_viewed',
    properties: {
      settings: state.value,
    },
    key: 'sleep-notice',
    enabled: ready.value && !busy.value,
  }));
  return () => {
    if (!ready.value) return null;
    const close = async (choice: 'turn_on' | 'not_now' | 'ok') => {
      const capture = analyticsForCurrentSession();
      busy.value = true;
      failed.value = '';
      try {
        if (choice === 'turn_on' && offer.value) await native.value.save(offer.value);
        await post('/api/sleep-notice');
        capture('sleep_notice_answered', {
          settings: state.value,
          choice,
        });
        publish(false);
      } catch (cause) {
        failed.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    };
    const disabled = busy.value || native.value.busy;
    return (
      <aside
        ref={root}
        class="desktop-update-toast"
        role="status"
        aria-label={settingsText.schedules}
      >
        <div class="desktop-update-toast-content">
          <strong>{settingsText.schedulesRunOnThisComputer}</strong>
          <p>
            {offer.value
              ? settingsText.nodCantRunThemWhileItsAsleep
              : settings.value
                ? settingsText.nodKeepsItAwakeWhileItsPlugged
                : settingsText.nodCantRunThemWhileItsAsleepOrOff}
          </p>
          {failed.value && <p role="alert">{failed.value}</p>}
          <div class="desktop-update-toast-actions">
            {offer.value ? (
              <>
                <Button
                  type="button"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void close('turn_on')}
                >
                  {settingsText.turnOn}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={disabled}
                  onClick={() => void close('not_now')}
                >
                  {commonText.notNow}
                </Button>
              </>
            ) : (
              <Button type="button" size="sm" disabled={disabled} onClick={() => void close('ok')}>
                {settingsText.ok}
              </Button>
            )}
          </div>
        </div>
      </aside>
    );
  };
});
