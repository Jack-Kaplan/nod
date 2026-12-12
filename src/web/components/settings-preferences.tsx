import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { setter, onMount, defineView, onChanges } from '../lib/view';
import { useId, shallowRef, computed } from 'vue';
import type { AccountPreferences, AccountTheme } from '../../shared/account';
import type { ModelsResponse } from '../../shared/models';
import type { HourCycle } from '../../shared/contracts';
import type { AccountControls } from './account-menu';
import type { useDesktopSettings } from './desktop-settings';
import { Check, Minus, Monitor, Moon, Plus, Sun } from '../design/icons';
import { Button, Loading, Notice, Switch, Toggle, ToggleGroup } from '../design/ui';
import { SearchPicker } from '../design/search-picker';
import { TimeZonePicker } from './time-zone-picker';
import { TimePicker } from './time-picker';
import { useSettingsDraft } from './settings-drafts';
import { usePageData } from '../hooks/use-page-data';
import { errorMessage } from '../lib/api';
import {
  desktopRuntimeAvailable,
  desktopZoomAvailable,
  getDesktopZoomFactor,
  setDesktopZoomFactor,
} from '../lib/desktop';
import { savePreferences } from '../lib/preferences';
import { localeRegion } from '../../shared/date-locale';
import { communityLinks, legalLinks } from '../../shared/onboarding';
import {
  dateFormatFrom,
  formatCalendarDate,
  formatClockTime,
  dayKey,
  formatTime,
  regionLocale,
  regions,
  useBrowserRegion,
  usesTwelveHourClock,
} from '../lib/date-format';
const quietKeys = ['quietHoursEnabled', 'quietStart', 'quietEnd', 'proactivePaused'] as const;
const clocks: Array<{
  value: HourCycle;
  label: string;
}> = [
  {
    value: 'auto',
    label: commonText.automatic,
  },
  {
    value: 'h12',
    label: settingsText.twelveHour,
  },
  {
    value: 'h23',
    label: settingsText.twentyFourHour,
  },
];
const regionLabels = {
  choose: settingsText.chooseRegion,
  search: settingsText.searchRegions,
  placeholder: settingsText.searchCountryOrRegion,
  clear: settingsText.clearRegionSearch,
  list: settingsText.regions,
  empty: settingsText.noRegionsFound,
};
const fontSizeSteps = [0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
function ThemePreview({ theme }: { theme: AccountTheme }) {
  return (
    <span class={`account-theme-sample ${theme}`} aria-hidden="true">
      {(theme === 'system' ? ['light', 'dark'] : [theme]).map((appearance) => (
        <span class={`account-theme-scene ${appearance}`} key={appearance}>
          <i>
            <em />
            <em />
            <em />
          </i>
          <span>
            <b />
            <b />
            <b />
            <em />
          </span>
        </span>
      ))}
    </span>
  );
}
const FontSizeControls = defineView(function FontSizeControls() {
  const id = useId();
  const factor = shallowRef<number | null>(null);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const pending = shallowRef(false);
  const revision = shallowRef(0);
  onMount(() => {
    let active = true;
    const refresh = () => {
      if (pending.value) return;
      const current = ++revision.value;
      void getDesktopZoomFactor().then(
        (value) => {
          if (active && revision.value === current) {
            factor.value = value;
            error.value = '';
          }
        },
        (cause) => {
          if (active && revision.value === current) {
            factor.value = null;
            error.value = errorMessage(cause);
          }
        },
      );
    };
    refresh();
    window.addEventListener('resize', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      active = false;
      window.removeEventListener('resize', refresh);
      window.removeEventListener('focus', refresh);
    };
  });
  return () => {
    async function change(value: number) {
      if (pending.value) return;
      pending.value = true;
      const current = ++revision.value;
      busy.value = true;
      error.value = '';
      try {
        const saved = await setDesktopZoomFactor(value);
        if (revision.value === current) factor.value = saved;
      } catch (cause) {
        if (revision.value === current) {
          error.value = errorMessage(cause);
          try {
            const actual = await getDesktopZoomFactor();
            if (revision.value === current) factor.value = actual;
          } catch {
            if (revision.value === current) factor.value = null;
          }
        }
      } finally {
        pending.value = false;
        busy.value = false;
      }
    }
    const percent = factor.value === null ? null : Math.round(factor.value * 100);
    const smaller =
      percent === null
        ? undefined
        : [...fontSizeSteps].reverse().find((value) => Math.round(value * 100) < percent);
    const larger =
      percent === null
        ? undefined
        : fontSizeSteps.find((value) => Math.round(value * 100) > percent);
    return (
      <>
        <div class="account-preference-row account-font-size">
          <span id={id}>{settingsText.fontSize}</span>
          <div class="account-font-size-actions" role="group" aria-labelledby={id}>
            <div class="settings-segmented account-font-size-stepper">
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={settingsText.decreaseFontSize}
                disabled={busy.value || smaller === undefined}
                onClick={() => {
                  if (smaller !== undefined) void change(smaller);
                }}
              >
                <Minus size={16} aria-hidden="true" />
              </Button>
              <output aria-live="polite">{percent === null ? '—' : `${percent}%`}</output>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                aria-label={settingsText.increaseFontSize}
                disabled={busy.value || larger === undefined}
                onClick={() => {
                  if (larger !== undefined) void change(larger);
                }}
              >
                <Plus size={16} aria-hidden="true" />
              </Button>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label={settingsText.resetFontSizeTo100}
              disabled={busy.value || factor.value === null || Math.abs(factor.value - 1) < 0.001}
              onClick={() => void change(1)}
            >
              {settingsText.reset}
            </Button>
          </div>
        </div>
        {error.value && <Notice>{error.value}</Notice>}
      </>
    );
  };
});
export const GeneralPreferences = defineView(function GeneralPreferences(props: {
  account: AccountControls;
  native: ReturnType<typeof useDesktopSettings>['value'];
  desktop: boolean;
}) {
  const pageData = usePageData<AccountPreferences>('/api/preferences');
  const busy = shallowRef(false);

  const error = shallowRef('');

  const controller = shallowRef<AbortController | null>(null);
  const active = shallowRef(true);
  const id = useId();
  const detected = useBrowserRegion();
  const example = shallowRef(new Date());
  onMount(() => {
    active.value = true;
    return () => {
      active.value = false;
      controller.value?.abort();
    };
  });
  useSettingsDraft(() => ({
    id: 'general',
    draft: {
      changes: [],
      busy: busy.value,
      save: async () => !busy.value,
      discard: () => {},
    },
  }));
  return () => {
    const activePageData = pageData.value;
    async function save(change: Partial<AccountPreferences>) {
      if (controller.value) return;
      const request = new AbortController();
      controller.value = request;
      busy.value = true;
      error.value = '';
      try {
        await savePreferences(change, request.signal);
      } catch (cause) {
        if (!request.signal.aborted) error.value = errorMessage(cause);
      } finally {
        if (controller.value === request) {
          controller.value = null;
          if (!request.signal.aborted) busy.value = false;
        }
      }
    }
    const theme = props.desktop ? props.native.settings?.theme : props.account.theme;
    const themeBusy = props.desktop
      ? props.native.busy || !props.native.settings
      : props.account.saving;
    const region = activePageData.data
      ? (localeRegion(activePageData.data.locale) ?? 'auto')
      : 'auto';
    const names = new Intl.DisplayNames(['en'], {
      type: 'region',
    });
    const regionOptions = [
      {
        value: 'auto',
        label: `Automatic (${names.of(detected.value) ?? detected.value})`,
        keywords: `location ${detected.value}`,
      },
      ...[...new Set([region, detected.value, ...regions])]
        .filter((value) => value !== 'auto')
        .map((value) => ({
          value,
          label: names.of(value) ?? value,
          keywords: value,
        }))
        .sort((a, b) => a.label.localeCompare(b.label, 'en')),
    ];
    const format = activePageData.data ? dateFormatFrom(activePageData.data) : null;
    const zones = format
      ? [...new Set([format.timeZone, ...(Intl.supportedValuesOf?.('timeZone') ?? [])])].sort()
      : [];
    return (
      <>
        <section class="account-region" aria-labelledby={`${id}-appearance`}>
          <h3 id={`${id}-appearance`}>{settingsText.appearance}</h3>
          <ToggleGroup
            className="account-theme-previews"
            aria-label={settingsText.theme}
            value={theme ? [theme] : ([] as AccountTheme[])}
            disabled={themeBusy}
            onValueChange={([value]) => {
              if (!value) return;
              error.value = '';
              void (
                props.desktop
                  ? props.native.save({
                      theme: value,
                    })
                  : props.account.onTheme(value)
              ).catch((cause) => {
                if (active.value) error.value = errorMessage(cause);
              });
            }}
          >
            {(['system', 'light', 'dark'] as AccountTheme[]).map((value) => {
              const Icon = value === 'system' ? Monitor : value === 'light' ? Sun : Moon;
              const label = value[0].toUpperCase() + value.slice(1);
              return (
                <Toggle
                  key={value}
                  value={value}
                  aria-label={settingsText.labelTheme(String(label))}
                >
                  <ThemePreview theme={value} />
                  <span class="account-theme-label">
                    <Icon size={18} aria-hidden="true" />
                    {label}
                    <span class="account-theme-check">
                      {theme === value && <Check size={14} aria-hidden="true" />}
                    </span>
                  </span>
                </Toggle>
              );
            })}
          </ToggleGroup>
          {props.desktop && desktopZoomAvailable() && <FontSizeControls />}
        </section>
        <section class="account-region" aria-labelledby={`${id}-date`}>
          <header class="settings-subheading">
            <h3 id={`${id}-date`}>{settingsText.dateTime}</h3>
            {format && (
              <time
                class="settings-date-example"
                datetime={example.value.toISOString()}
                aria-label={settingsText.dateAndTimeExample}
              >
                <span>{formatCalendarDate(dayKey(example.value, format), format)}</span>
                <span>{formatTime(example.value, format)}</span>
              </time>
            )}
          </header>
          {activePageData.data && format ? (
            <>
              <div class="account-preference-row">
                <label id={`${id}-region`}>{settingsText.region}</label>
                <SearchPicker
                  value={region}
                  options={regionOptions}
                  labels={regionLabels}
                  labelledBy={`${id}-region`}
                  disabled={busy.value}
                  onChange={(value) => {
                    if (value !== region)
                      void save({
                        locale: value === 'auto' ? null : regionLocale(value),
                      });
                  }}
                />
              </div>
              <p class="field-hint">{settingsText.dateAndNumberFormatting}</p>
              <div class="account-preference-row">
                <span id={`${id}-clock`}>{settingsText.clock}</span>
                <ToggleGroup
                  className="settings-segmented"
                  aria-labelledby={`${id}-clock`}
                  value={[activePageData.data.hourCycle]}
                  disabled={busy.value}
                  onValueChange={([value]) => {
                    if (value)
                      void save({
                        hourCycle: value,
                      });
                  }}
                >
                  {clocks.map((option) => (
                    <Toggle
                      key={option.value}
                      value={option.value}
                      render={<Button size="sm" variant="ghost" />}
                    >
                      {option.label}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
              <div class="account-preference-row">
                <span id={`${id}-zone`}>{commonText.timeZone}</span>
                <TimeZonePicker
                  value={format.timeZone}
                  zones={zones}
                  labelledBy={`${id}-zone`}
                  disabled={busy.value}
                  onChange={(timeZone) => {
                    if (timeZone !== activePageData.data?.timeZone)
                      void save({
                        timeZone,
                      });
                  }}
                />
              </div>
              <p class="field-hint">{settingsText.usedForSchedulesAndQuietHours}</p>
            </>
          ) : activePageData.loading ? (
            <Loading />
          ) : (
            <Notice>
              {activePageData.error || settingsText.dateAndTimeSettingsCouldNotBe}
              <Button variant="ghost" size="sm" onClick={() => void activePageData.refresh()}>
                {commonText.tryAgain}
              </Button>
            </Notice>
          )}
        </section>
        {props.desktop && props.native.settings && (
          <section class="account-region">
            <div class="account-preference-row">
              <span>{settingsText.openAtLogin}</span>
              <Switch
                checked={props.native.settings.launchAtLogin}
                disabled={props.native.busy}
                aria-label={settingsText.openAtLogin}
                onCheckedChange={(launchAtLogin) =>
                  void props.native
                    .save({
                      launchAtLogin,
                    })
                    .catch(() => {})
                }
              />
            </div>
            <p class="field-hint">{settingsText.startsNodInTheBackgroundWhenYou}</p>
            {desktopRuntimeAvailable() && (
              <>
                <div class="account-preference-row">
                  <span>{settingsText.keepThisComputerAwakeWhenPluggedIn}</span>
                  <Switch
                    checked={props.native.settings.keepAwake}
                    disabled={props.native.busy}
                    aria-label={settingsText.keepThisComputerAwakeWhenPluggedIn}
                    onCheckedChange={(keepAwake) =>
                      void props.native
                        .save({
                          keepAwake,
                        })
                        .catch(() => {})
                    }
                  />
                </div>
                <p class="field-hint">{settingsText.schedulesAndPhoneMessagesKeepWorkingThe}</p>
              </>
            )}
          </section>
        )}
        <section class="account-region account-links" aria-labelledby={`${id}-community`}>
          <h3 id={`${id}-community`}>{settingsText.community}</h3>
          <p class="field-hint">
            {settingsText.talkWithOtherNodUsersOn}{' '}
            <a href={communityLinks.discord} target="_blank" rel="noreferrer">
              {settingsText.discord}
            </a>{' '}
            {settingsText.orShareIdeasInThe}{' '}
            <a href={communityLinks.forum} target="_blank" rel="noreferrer">
              {settingsText.n8nLabsForum}
            </a>
            .
          </p>
        </section>
        <section class="account-region account-links" aria-labelledby={`${id}-legal`}>
          <h3 id={`${id}-legal`}>{settingsText.legal}</h3>
          <p class="field-hint">
            <a href={legalLinks.terms} target="_blank" rel="noreferrer">
              {commonText.termsOfUse}
            </a>
            {' · '}
            <a href={legalLinks.privacy} target="_blank" rel="noreferrer">
              {commonText.privacyPolicy}
            </a>
          </p>
        </section>
        {error.value && <Notice>{error.value}</Notice>}
      </>
    );
  };
});
export const QuietHours = defineView(function QuietHours() {
  const savedPreferences = usePageData<AccountPreferences>('/api/preferences');
  const models = usePageData<ModelsResponse>('/api/models');
  const unpriced = computed(() => models.value.data?.unpricedPreparationModel);
  const draft = shallowRef<AccountPreferences | null>(null);
  const setDraft = setter(draft);
  const previous = shallowRef<AccountPreferences | null>(null);
  const busy = shallowRef(false);

  const error = shallowRef('');

  const request = shallowRef<AbortController | null>(null);
  const id = useId();
  onChanges(
    () => [savedPreferences.value.data],
    () => {
      const savedData = savedPreferences.value.data;
      if (!savedData) return;
      const baseline = previous.value;
      setDraft((current) =>
        !current || !baseline
          ? savedData
          : {
              ...savedData,
              ...Object.fromEntries(
                quietKeys
                  .filter((key) => current[key] !== baseline[key])
                  .map((key) => [key, current[key]]),
              ),
            },
      );
      previous.value = savedPreferences.value.data;
    },
  );
  onMount(() => () => request.value?.abort());
  const format = computed(() =>
    savedPreferences.value.data ? dateFormatFrom(savedPreferences.value.data) : null,
  );
  const changes = computed(() =>
    !savedPreferences.value.data || !draft.value || !format.value
      ? []
      : [
          {
            label: settingsText.automaticPreparation,
            before: savedPreferences.value.data.proactivePaused
              ? settingsText.off
              : settingsText.on,
            after: draft.value.proactivePaused ? settingsText.off : settingsText.on,
          },
          {
            label: settingsText.quietHours,
            before: savedPreferences.value.data.quietHoursEnabled
              ? settingsText.on
              : settingsText.off,
            after: draft.value.quietHoursEnabled ? settingsText.on : settingsText.off,
          },
          {
            label: settingsText.from,
            before: formatClockTime(savedPreferences.value.data.quietStart, format.value),
            after: formatClockTime(draft.value.quietStart, format.value),
          },
          {
            label: settingsText.until,
            before: formatClockTime(savedPreferences.value.data.quietEnd, format.value),
            after: formatClockTime(draft.value.quietEnd, format.value),
          },
        ].filter((change) => change.before !== change.after),
  );
  async function save() {
    const baseline = savedPreferences.value.data;
    if (!baseline || !draft.value || request.value) return false;
    const current = draft.value;
    const controller = new AbortController();
    request.value = controller;
    busy.value = true;
    error.value = '';
    try {
      const saved = await savePreferences(
        Object.fromEntries(
          quietKeys
            .filter((key) => current[key] !== baseline[key])
            .map((key) => [key, current[key]]),
        ),
        controller.signal,
      );
      if (controller.signal.aborted) return false;
      setDraft((latest) =>
        !latest
          ? saved
          : {
              ...saved,
              ...Object.fromEntries(
                quietKeys
                  .filter((key) => latest[key] !== current[key])
                  .map((key) => [key, latest[key]]),
              ),
            },
      );
      return true;
    } catch (cause) {
      if (!controller.signal.aborted) error.value = errorMessage(cause);
      return false;
    } finally {
      if (request.value === controller) {
        request.value = null;
        if (!controller.signal.aborted) busy.value = false;
      }
    }
  }
  const discard = () => {
    if (!busy.value) {
      setDraft(savedPreferences.value.data ?? null);
      error.value = '';
    }
  };
  useSettingsDraft(() => ({
    id: 'notifications',
    draft: {
      changes: changes.value,
      busy: busy.value,
      save,
      discard,
    },
  }));
  return () => {
    const preferences = draft.value;
    if (!savedPreferences.value.data || !preferences || !format.value)
      return savedPreferences.value.loading ? (
        <Loading />
      ) : (
        <Notice>
          {savedPreferences.value.error || settingsText.quietHoursCouldNotBeLoaded}
          <Button variant="ghost" size="sm" onClick={() => void savedPreferences.value.refresh()}>
            {commonText.tryAgain}
          </Button>
        </Notice>
      );
    return (
      <>
        <section class="account-region" aria-labelledby={`${id}-preparation`}>
          <div class="account-preference-row">
            <span id={`${id}-preparation`}>{settingsText.automaticPreparation}</span>
            <Switch
              checked={!preferences.proactivePaused}
              aria-labelledby={`${id}-preparation`}
              disabled={busy.value}
              onCheckedChange={(enabled) =>
                setDraft({
                  ...preferences,
                  proactivePaused: !enabled,
                })
              }
            />
          </div>
          <p class="field-hint">{settingsText.prepareUsefulWorkFromAppChangesSpends}</p>
          {!preferences.proactivePaused && unpriced.value && (
            <Notice kind="info">
              {unpriced.value}
              {settingsText.hasNoPriceSoAutomaticPreparationCant}
            </Notice>
          )}
        </section>
        <section class="account-region account-quiet-hours" aria-labelledby={`${id}-heading`}>
          <div class="account-preference-row">
            <span id={`${id}-heading`}>{settingsText.quietHours}</span>
            <Switch
              checked={preferences.quietHoursEnabled}
              aria-labelledby={`${id}-heading`}
              disabled={busy.value}
              onCheckedChange={(quietHoursEnabled) =>
                setDraft({
                  ...preferences,
                  quietHoursEnabled,
                })
              }
            />
          </div>
          <p class="field-hint">
            {settingsText.pauseRoutinePreparationAndNotificationsDuringThese}
          </p>
          <div
            class="account-quiet-times"
            data-cycle={usesTwelveHourClock(format.value) ? 'h12' : 'h23'}
          >
            <TimePicker
              id={`${id}-start`}
              label={settingsText.from}
              format={format.value}
              value={preferences.quietStart}
              savedValue={savedPreferences.value.data.quietStart}
              changed={preferences.quietStart !== savedPreferences.value.data.quietStart}
              disabled={busy.value || !preferences.quietHoursEnabled}
              onChange={(quietStart) =>
                setDraft({
                  ...preferences,
                  quietStart,
                })
              }
            />
            <TimePicker
              id={`${id}-end`}
              label={settingsText.until}
              format={format.value}
              value={preferences.quietEnd}
              savedValue={savedPreferences.value.data.quietEnd}
              changed={preferences.quietEnd !== savedPreferences.value.data.quietEnd}
              disabled={busy.value || !preferences.quietHoursEnabled}
              onChange={(quietEnd) =>
                setDraft({
                  ...preferences,
                  quietEnd,
                })
              }
            />
          </div>
          {error.value && <Notice>{error.value}</Notice>}
        </section>
      </>
    );
  };
});
