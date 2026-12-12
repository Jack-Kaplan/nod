import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { setter, onMount, onChanges, defineView } from '../lib/view';
import { useId, computed, shallowRef } from 'vue';
import { focusMessage } from '../lib/bots';
import { ArrowUpRight } from '../design/icons';
import type { AccountControls, AccountTab } from './account-menu';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Notice,
  Switch,
} from '../design/ui';
import { DataSharing } from './data-sharing';
import { LocalFilesSettings } from './local-files-settings';
import { ComputerUseSettings } from './computer-use-settings';
import { ModelSettings } from './models';
import { VoiceSettings } from './voice-settings';
import { Memory, type MemoryNavigationState } from '../pages/memory';
import { GeneralPreferences, QuietHours } from './settings-preferences';
import { SettingsDraftContext, useSettingsDrafts } from './settings-drafts';
import { BrowserNotificationSettings } from './browser-notifications';
import { useDesktopSettings } from './desktop-settings';
import {
  desktopRuntimeAvailable,
  desktopSettingsAvailable,
  removeDesktopData,
} from '../lib/desktop';
import { guardNavigation } from '../lib/navigation';
import { captureAnalytics, type AnalyticsProperties } from '../lib/analytics';
import { errorMessage } from '../lib/api';
import { isSettingsPage, settingsSections } from '../lib/settings-sections';

export const AccountSettings = defineView(function AccountSettings(props: {
  account: AccountControls;
  open: boolean;
  initialTab: AccountTab;
  openRequest: number;
  onOpenChange(open: boolean): void;
  onReplayOnboarding?(): void;
  onOpenSource?(messageId: string, botId?: string): void;
}) {
  const id = useId();
  const desktop = computed(() => desktopSettingsAvailable());
  const native = useDesktopSettings(() => desktop.value && props.open);
  const settingsDrafts = useSettingsDrafts();
  const selected = computed(
    () =>
      settingsSections.find((section) => section.id === props.initialTab) ?? settingsSections[0],
  );
  const section = shallowRef<string>(selected.value.id);
  const setSection = setter(section);
  const voiceBusy = shallowRef(false);
  const setVoiceBusy = setter(voiceBusy);
  const saving = shallowRef(false);

  const review = shallowRef(false);

  const error = shallowRef('');

  const privacyError = shallowRef('');

  const removing = shallowRef(false);

  const skillImport = shallowRef(0);
  const setSkillImport = setter(skillImport);
  const content = shallowRef<HTMLDivElement | null>(null);
  const jumped = shallowRef<{
    target: string;
    top: number;
  } | null>(null);
  const reviewTitle = shallowRef<HTMLHeadingElement | null>(null);
  const exitAction = shallowRef<(() => void) | null>(null);
  const memorySourceView = shallowRef<{
    ownerId: string;
    view: MemoryNavigationState;
  } | null>(null);
  const allowExit = shallowRef(false);
  const active = shallowRef(true);
  const current = shallowRef({
    drafts: settingsDrafts.value.drafts,
    busy: false,
  });
  const busy = computed(
    () =>
      saving.value ||
      voiceBusy.value ||
      native.value.busy ||
      props.account.saving ||
      removing.value ||
      settingsDrafts.value.drafts.some((draft) => draft.busy),
  );
  const changed = computed(() =>
    settingsDrafts.value.drafts.filter((draft) => draft.changes.length),
  );
  const changes = computed(() => changed.value.flatMap((draft) => draft.changes));
  const recorded = shallowRef('');
  const runExit = (action: () => void) => {
    allowExit.value = true;
    action();
    queueMicrotask(() => {
      allowExit.value = false;
    });
  };
  const requestExit = (action: () => void) => {
    if (current.value.busy) {
      error.value = settingsText.waitForTheCurrentChangeToFinish;
      return false;
    }
    if (current.value.drafts.some((draft) => draft.changes.length)) {
      exitAction.value = action;
      review.value = true;
      return false;
    }
    runExit(action);
    return true;
  };
  onMount(() => {
    active.value = true;
    return () => {
      active.value = false;
    };
  });
  onChanges(
    () => [props.open, requestExit],
    () => {
      if (!props.open) return;
      return guardNavigation((path, proceed) => {
        if (allowExit.value || isSettingsPage(path.split(/[?#]/, 1)[0])) return true;
        if (!current.value.busy && !current.value.drafts.some((draft) => draft.changes.length))
          return true;
        requestExit(proceed);
        return false;
      });
    },
  );
  onChanges(
    () => [props.open],
    () => {
      const unload = (event: BeforeUnloadEvent) => {
        if (
          props.open &&
          (current.value.busy || current.value.drafts.some((draft) => draft.changes.length))
        )
          event.preventDefault();
      };
      window.addEventListener('beforeunload', unload);
      return () => window.removeEventListener('beforeunload', unload);
    },
  );
  onChanges(
    () => [props.open, props.onOpenChange, requestExit],
    () => {
      if (!props.open) return;
      const escape = (event: KeyboardEvent) => {
        if (
          event.key !== 'Escape' ||
          event.defaultPrevented ||
          event.isComposing ||
          event.repeat ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return;
        const overlays = document.querySelectorAll<HTMLElement>(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="combobox"][aria-expanded="true"], dialog[open]',
        );
        if (
          [...overlays].some(
            (overlay) =>
              !overlay.closest('[hidden], [inert]') &&
              !overlay.hasAttribute('data-closed') &&
              overlay.getClientRects().length &&
              getComputedStyle(overlay).visibility !== 'hidden',
          )
        )
          return;
        event.preventDefault();
        requestExit(() => props.onOpenChange(false));
      };
      window.addEventListener('keydown', escape);
      return () => window.removeEventListener('keydown', escape);
    },
  );
  function jump(target: string, smooth = false, focus = true) {
    const scroller = content.value;
    const heading = document.getElementById(`${id}-${target}`);
    if (!scroller || !heading) return;
    const top = Math.max(
      0,
      Math.min(
        heading.getBoundingClientRect().top -
          scroller.getBoundingClientRect().top +
          scroller.scrollTop -
          32,
        scroller.scrollHeight - scroller.clientHeight,
      ),
    );
    jumped.value = {
      target,
      top,
    };
    scroller.scrollTo?.({
      top,
      behavior:
        smooth && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'smooth'
          : 'instant',
    });
    setSection(target);
    if (focus)
      heading.focus({
        preventScroll: true,
      });
  }
  onChanges(
    () => [props.open, selected.value.id, props.openRequest],
    () => {
      if (!props.open) {
        review.value = false;
        exitAction.value = null;
        return;
      }
      error.value = '';
      memorySourceView.value = null;
      const frame = requestAnimationFrame(() => jump(selected.value.id));
      return () => cancelAnimationFrame(frame);
    },
  );
  onChanges(
    () => [props.open],
    () => {
      const scroller = content.value;
      if (!props.open || !scroller) return;
      const release = () => {
        jumped.value = null;
      };
      const resized =
        typeof ResizeObserver === 'undefined'
          ? undefined
          : new ResizeObserver(() => {
              if (jumped.value) jump(jumped.value.target, false, false);
            });
      for (const child of scroller.children) resized?.observe(child);
      const settings = scroller.closest('.account-settings') ?? scroller;
      const events = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
      for (const name of events)
        settings.addEventListener(name, release, {
          passive: true,
          capture: true,
        });
      return () => {
        resized?.disconnect();
        for (const name of events)
          settings.removeEventListener(name, release, {
            capture: true,
          });
      };
    },
  );
  onChanges(
    () => [props.open, props.openRequest, section.value, selected.value.id],
    () => {
      if (!props.open) return;
      const key = `${props.openRequest}:${section.value}`;
      if (recorded.value === key) return;
      if (
        !recorded.value?.startsWith(`${props.openRequest}:`) &&
        section.value !== selected.value.id
      )
        return;
      recorded.value = key;
      captureAnalytics('settings_viewed', {
        tab: section.value as AnalyticsProperties<'settings_viewed'>['tab'],
      });
    },
  );
  return () => {
    const activeOnReplayOnboarding = props.onReplayOnboarding;
    current.value = {
      drafts: settingsDrafts.value.drafts,
      busy: busy.value,
    };
    function trackScroll() {
      const scroller = content.value;
      if (!scroller) return;
      if (jumped.value && Math.abs(scroller.scrollTop - jumped.value.top) < 2)
        return setSection(jumped.value.target);
      const top = scroller.getBoundingClientRect().top;
      const reached = settingsSections.filter((candidate) => {
        const heading = document.getElementById(`${id}-${candidate.id}`);
        return heading && heading.getBoundingClientRect().top <= top + 108;
      });
      const atEnd = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 4;
      setSection(atEnd ? 'privacy' : (reached.at(-1)?.id ?? 'general'));
    }
    async function saveAll(leave: boolean) {
      if (current.value.busy) return;
      const pending = current.value.drafts.filter((draft) => draft.changes.length);
      saving.value = true;
      error.value = '';
      let success = true;
      for (const draft of pending) {
        const latest = current.value.drafts.find((entry) => entry.id === draft.id);
        if (!latest || latest.revision !== draft.revision) {
          if (latest?.changes.length) success = false;
          continue;
        }
        try {
          if (!(await draft.save())) success = false;
        } catch (cause) {
          success = false;
          if (active.value) error.value = errorMessage(cause);
        }
      }
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      if (!active.value) return;
      saving.value = false;
      if (!success || current.value.drafts.some((draft) => draft.changes.length)) {
        error.value = settingsText.someChangesStillNeedAttentionYourEdits;
        return;
      }
      review.value = false;
      if (leave && exitAction.value) {
        const action = exitAction.value;
        exitAction.value = null;
        runExit(action);
      }
    }
    function discardAll(leave: boolean) {
      if (current.value.busy) return;
      for (const draft of current.value.drafts) draft.discard();
      error.value = '';
      review.value = false;
      if (leave && exitAction.value) {
        const action = exitAction.value;
        exitAction.value = null;
        runExit(action);
      }
    }
    const source = (messageId: string, view: MemoryNavigationState, botId?: string) =>
      requestExit(() => {
        memorySourceView.value = {
          ownerId: props.account.user.id,
          view,
        };
        if (props.onOpenSource) props.onOpenSource(messageId, botId);
        else focusMessage(messageId, botId);
      });
    return (
      <SettingsDraftContext.Provider value={settingsDrafts.value.register}>
        <section
          class="account-settings settings-page"
          hidden={!props.open}
          aria-label={commonText.settings}
        >
          {props.open && (
            <>
              <div class="settings-main">
                <div class="settings-scroll" ref={content} onScroll={trackScroll}>
                  <div class="account-settings-body">
                    {native.value.error && (
                      <Notice>
                        {native.value.error}
                        {!native.value.settings && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => void native.value.refresh()}
                          >
                            {commonText.tryAgain}
                          </Button>
                        )}
                      </Notice>
                    )}
                    <section class="settings-category" aria-labelledby={`${id}-general`}>
                      <h2 id={`${id}-general`} tabindex={-1}>
                        {settingsText.general}
                      </h2>
                      <GeneralPreferences
                        account={props.account}
                        native={native.value}
                        desktop={desktop.value}
                      />
                      {activeOnReplayOnboarding && (
                        <section class="account-region">
                          <div class="account-preference-row">
                            <span>{settingsText.onboarding}</span>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => requestExit(activeOnReplayOnboarding)}
                            >
                              {settingsText.replayOnboarding}
                            </Button>
                          </div>
                        </section>
                      )}
                    </section>
                    <section class="settings-category" aria-labelledby={`${id}-notifications`}>
                      <h2 id={`${id}-notifications`} tabindex={-1}>
                        {settingsText.notifications}
                      </h2>
                      {desktop.value ? (
                        <section class="account-region">
                          <div class="account-preference-row">
                            <span>{settingsText.notifications}</span>
                            <Switch
                              checked={native.value.settings?.notifications ?? false}
                              disabled={native.value.busy || !native.value.settings}
                              aria-label={settingsText.notifications}
                              onCheckedChange={(notifications) =>
                                void native.value
                                  .save({
                                    notifications,
                                  })
                                  .catch(() => {})
                              }
                            />
                          </div>
                          <div class="account-preference-row">
                            <span>{settingsText.playASound}</span>
                            <Switch
                              checked={native.value.settings?.notificationSound ?? false}
                              disabled={
                                native.value.busy ||
                                !native.value.settings ||
                                !native.value.settings.notifications
                              }
                              aria-label={settingsText.playASound}
                              onCheckedChange={(notificationSound) =>
                                void native.value
                                  .save({
                                    notificationSound,
                                  })
                                  .catch(() => {})
                              }
                            />
                          </div>
                          <p class="field-hint">
                            {settingsText.ifTheyDontAppearCheckYourComputers}
                          </p>
                        </section>
                      ) : (
                        <BrowserNotificationSettings ownerId={props.account.user.id} />
                      )}
                      <QuietHours />
                    </section>
                    <section class="settings-category" aria-labelledby={`${id}-models`}>
                      <h2 id={`${id}-models`} tabindex={-1}>
                        {commonText.models}
                      </h2>
                      <ModelSettings />
                    </section>
                    <section class="settings-category" aria-labelledby={`${id}-voice`}>
                      <h2 id={`${id}-voice`} tabindex={-1}>
                        {settingsText.voiceAudio}
                      </h2>
                      <VoiceSettings onBusyChange={setVoiceBusy} />
                    </section>
                    <section
                      class="settings-category settings-memory"
                      aria-labelledby={`${id}-memory`}
                    >
                      <h2 id={`${id}-memory`} tabindex={-1}>
                        {commonText.memory}
                      </h2>
                      <Memory
                        onDone={() => requestExit(() => props.onOpenChange(false))}
                        onOpenSource={source}
                        initialView={
                          memorySourceView.value?.ownerId === props.account.user.id
                            ? memorySourceView.value.view
                            : undefined
                        }
                        onOpenSkills={() => {
                          jump('skills', true);
                          setSkillImport((count) => count + 1);
                        }}
                      />
                    </section>
                    <section
                      class="settings-category settings-memory"
                      aria-labelledby={`${id}-skills`}
                    >
                      <h2 id={`${id}-skills`} tabindex={-1}>
                        {commonText.skills}
                      </h2>
                      <Memory
                        section="skills"
                        importRequest={skillImport.value}
                        onDone={() => requestExit(() => props.onOpenChange(false))}
                      />
                    </section>
                    <section class="settings-category" aria-labelledby={`${id}-computer`}>
                      <h2 id={`${id}-computer`} tabindex={-1}>
                        {settingsText.computerUse}
                      </h2>
                      <ComputerUseSettings />
                    </section>
                    <section
                      class="settings-category settings-privacy"
                      aria-labelledby={`${id}-privacy`}
                    >
                      <h2 id={`${id}-privacy`} tabindex={-1}>
                        {settingsText.privacyData}
                      </h2>
                      <DataSharing
                        className="settings-data-sharing"
                        usage={props.account.usageData}
                        traces={props.account.traces}
                      />
                      <section class="account-region">
                        <div class="account-preference-row">
                          <span>{settingsText.shareUsageData}</span>
                          <Switch
                            checked={props.account.usageData}
                            disabled={props.account.saving}
                            aria-label={settingsText.shareUsageData}
                            onCheckedChange={(usageData) => {
                              privacyError.value = '';
                              void props.account.onUsageData(usageData).catch((cause) => {
                                if (active.value) privacyError.value = errorMessage(cause);
                              });
                            }}
                          />
                        </div>
                        <p class="field-hint">{settingsText.shareHowYouUseNodIncludingYour}</p>
                      </section>
                      {props.account.traces !== undefined && (
                        <section class="account-region">
                          <div class="account-preference-row">
                            <span>{settingsText.shareConversationTraces}</span>
                            <Switch
                              checked={props.account.traces}
                              disabled={props.account.saving}
                              aria-label={settingsText.shareConversationTraces}
                              onCheckedChange={(traces) => {
                                privacyError.value = '';
                                void props.account.onTraces(traces).catch((cause) => {
                                  if (active.value) privacyError.value = errorMessage(cause);
                                });
                              }}
                            />
                          </div>
                          <p class="field-hint">{settingsText.helpImproveReplies}</p>
                          <p class="field-hint">{settingsText.keptFor14DaysNeverUsedTo}</p>
                        </section>
                      )}
                      <LocalFilesSettings />
                      {desktopRuntimeAvailable() && (
                        <section class="account-region">
                          <div class="account-preference-row">
                            <span>{settingsText.removeAllData}</span>
                            <Button
                              variant="destructive"
                              disabled={busy.value}
                              onClick={() =>
                                requestExit(() => {
                                  removing.value = true;
                                  privacyError.value = '';
                                  void removeDesktopData()
                                    .catch((cause) => {
                                      if (active.value) privacyError.value = errorMessage(cause);
                                    })
                                    .finally(() => {
                                      if (active.value) removing.value = false;
                                    });
                                })
                              }
                            >
                              {settingsText.removeAllData}
                            </Button>
                          </div>
                          <p class="field-hint">{settingsText.eraseTheDataOnThisComputerAnd}</p>
                        </section>
                      )}
                      {privacyError.value && <Notice>{privacyError.value}</Notice>}
                    </section>
                  </div>
                </div>
                {(changes.value.length > 0 || error.value) && (
                  <footer class="settings-save-bar">
                    <div>
                      {error.value ? (
                        <p class="settings-save-error" role="alert">
                          {error.value}
                        </p>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            exitAction.value = null;
                            review.value = true;
                          }}
                        >
                          {changes.value.length}
                          {settingsText.unsaved}
                          {changes.value.length === 1 ? settingsText.change : settingsText.changes}
                        </Button>
                      )}
                    </div>
                    {changes.value.length > 0 && (
                      <div class="settings-save-actions">
                        <Button
                          variant="ghost"
                          disabled={busy.value}
                          onClick={() => discardAll(false)}
                        >
                          {settingsText.discard}
                        </Button>
                        <Button disabled={busy.value} onClick={() => void saveAll(false)}>
                          {saving.value ? commonText.saving : commonText.saveChanges}
                        </Button>
                      </div>
                    )}
                  </footer>
                )}
              </div>
            </>
          )}
        </section>
        <Dialog
          open={props.open && review.value}
          onOpenChange={(next) => {
            if (!saving.value) {
              review.value = next;
              if (!next) exitAction.value = null;
            }
          }}
        >
          <DialogContent className="settings-review-dialog" initialFocus={reviewTitle}>
            <DialogTitle elementRef={reviewTitle} tabindex={-1}>
              {exitAction.value ? settingsText.saveYourChanges : settingsText.unsavedChanges}
            </DialogTitle>
            <DialogDescription>
              {exitAction.value
                ? settingsText.reviewYourEditsBeforeLeavingSettings
                : settingsText.theseChangesHaventBeenSaved}
            </DialogDescription>
            <dl class="settings-change-list">
              {changes.value.map((change, index) => (
                <div key={`${change.label}-${index}`}>
                  <dt>{change.label}</dt>
                  <dd>
                    <span>{change.before || settingsText.notSet}</span>
                    <ArrowUpRight size={14} aria-hidden="true" />
                    <strong>{change.after || settingsText.notSet}</strong>
                  </dd>
                </div>
              ))}
            </dl>
            {error.value && <Notice>{error.value}</Notice>}
            <div class="dialog-actions">
              <Button
                variant="ghost"
                disabled={busy.value}
                onClick={() => {
                  review.value = false;
                  exitAction.value = null;
                }}
              >
                {commonText.keepEditing}
              </Button>
              <Button
                variant="secondary"
                disabled={busy.value}
                onClick={() => discardAll(Boolean(exitAction.value))}
              >
                {settingsText.discard}
              </Button>
              <Button disabled={busy.value} onClick={() => void saveAll(Boolean(exitAction.value))}>
                {saving.value
                  ? commonText.saving
                  : exitAction.value
                    ? settingsText.saveAndContinue
                    : commonText.saveChanges}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </SettingsDraftContext.Provider>
    );
  };
});
