import { settingsText } from '../strings/settings';
import { setter, onChanges } from '../lib/view';
import { computed, shallowRef } from 'vue';
import {
  getDesktopSettings,
  saveDesktopSettings,
  subscribeDesktopPreferences,
  type DesktopSettings,
  type DesktopSettingsChange,
} from '../lib/desktop';
import { errorMessage } from '../lib/api';
import { analyticsForCurrentSession } from '../lib/analytics';
export function useDesktopSettings(source: () => boolean | undefined = () => undefined) {
  const available = computed(source);
  const enabled = computed(() => available.value ?? true);
  const settings = shallowRef<DesktopSettings | null>(null);
  const setSettings = setter(settings);
  const loading = shallowRef(enabled.value);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const active = shallowRef(false);
  const pending = shallowRef(false);
  const refresh = async () => {
    if (!enabled.value) return;
    loading.value = true;
    error.value = '';
    try {
      const value = await getDesktopSettings();
      if (active.value) setSettings(value);
    } catch (cause) {
      if (active.value) error.value = errorMessage(cause);
    } finally {
      if (active.value) loading.value = false;
    }
  };
  onChanges(
    () => [enabled.value, refresh],
    () => {
      active.value = enabled.value;
      if (!enabled.value) return;
      void refresh();
      const unsubscribe = subscribeDesktopPreferences((value) => {
        setSettings((current) =>
          current
            ? {
                ...current,
                ...value,
              }
            : current,
        );
      });
      return () => {
        active.value = false;
        unsubscribe();
      };
    },
  );
  async function save(change: DesktopSettingsChange) {
    if (pending.value) throw new Error(settingsText.waitForYourSettingsToFinishSaving);
    const previous = settings.value;
    const capture = analyticsForCurrentSession();
    pending.value = true;
    busy.value = true;
    error.value = '';
    try {
      const value = await saveDesktopSettings(change);
      if (active.value) setSettings(value);
      if (active.value && previous) {
        if (
          change.theme !== undefined &&
          value.theme === change.theme &&
          previous.theme !== value.theme
        )
          capture('local_setting_changed', {
            setting: 'theme',
            value: value.theme,
          });
        for (const [key, setting] of [
          ['launchAtLogin', 'launch_at_login'],
          ['keepAwake', 'keep_awake'],
          ['notifications', 'desktop_notifications'],
          ['notificationSound', 'notification_sound'],
        ] as const)
          if (
            typeof change[key] === 'boolean' &&
            value[key] === change[key] &&
            previous[key] !== value[key]
          )
            capture('local_setting_changed', {
              setting,
              value: value[key] ? 'enabled' : 'disabled',
            });
      }
      return value;
    } catch (cause) {
      if (active.value) error.value = errorMessage(cause);
      throw cause;
    } finally {
      pending.value = false;
      if (active.value) busy.value = false;
    }
  }
  return computed(() => ({
    settings: settings.value,
    loading: loading.value,
    busy: busy.value,
    error: error.value,
    refresh,
    save,
  }));
}
