import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { setter, onChanges, onMount, defineView } from '../lib/view';
import { useId, shallowRef, computed } from 'vue';
import type { AccountPreferences } from '../../shared/account';
import type { SpeechVoice } from '../../shared/speech';
import { useModels } from '../hooks/use-models';
import { usePageData } from '../hooks/use-page-data';
import { useVoiceRecorder } from '../hooks/use-voice-recorder';
import { api, apiResponse, errorMessage, responseError } from '../lib/api';
import { desktopSettingsAvailable } from '../lib/desktop';
import { savePreferences } from '../lib/preferences';
import { SearchPicker } from '../design/search-picker';
import { useSettingsDraft } from './settings-drafts';
import { VoiceConnections } from './voice-connections';
import {
  VoicePicker,
  VoiceSample,
  voiceProvider,
  voiceProviderNames,
  type ConnectedVoiceProvider,
  type LocalVoiceStatus,
} from './voice-picker';
import {
  AlertDialog,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Notice,
  Toggle,
  ToggleGroup,
} from '../design/ui';
interface SpeechSettings {
  transcription: boolean;
  synthesis: boolean;
  voicesError?: string;
  voices: readonly SpeechVoice[];
  speechVoice: string | null;
  defaultVoice?: string;
  speechReply: 'auto' | 'voice' | 'always' | 'never';
  local?: LocalVoiceStatus;
  localInput?: LocalVoiceStatus;
}
export const VoiceSettings = defineView(function VoiceSettings(props: {
  onBusyChange(busy: boolean): void;
}) {
  const pageData = usePageData<SpeechSettings>('/api/speech');
  const models = useModels();
  const recorder = useVoiceRecorder(() => ({ scope: 'settings-microphone' }));
  const id = useId();
  const permission = shallowRef<PermissionState | 'unknown'>('unknown');

  const permissionHelp = shallowRef(false);
  const setPermissionHelp = setter(permissionHelp);
  const saving = shallowRef(false);

  const pendingReply = shallowRef<SpeechSettings['speechReply'] | null>(null);

  const previewing = shallowRef<string | null>(null);

  const playing = shallowRef<string | null>(null);

  const pickerOpen = shallowRef(false);

  const connection = shallowRef<ConnectedVoiceProvider | null>(null);

  const connectionBusy = shallowRef(false);
  const setConnectionBusy = setter(connectionBusy);
  const connectionDirty = shallowRef(false);
  const setConnectionDirty = setter(connectionDirty);
  const discardConnection = shallowRef(false);
  const setDiscardConnection = setter(discardConnection);
  const error = shallowRef('');

  const preparationError = shallowRef('');

  const preparing = shallowRef(false);

  const catalogRefreshing = shallowRef(false);

  const catalogError = shallowRef('');

  const catalogRequest = shallowRef<AbortController | null>(null);
  const catalogResult = shallowRef<Promise<SpeechSettings | undefined> | null>(null);
  const prepareRequest = shallowRef<AbortController | null>(null);
  const saveRequest = shallowRef<AbortController | null>(null);
  const previewRequest = shallowRef<AbortController | null>(null);
  const audio = shallowRef<HTMLAudioElement | null>(null);
  const previewUrl = shallowRef<string | null>(null);
  const voiceRow = shallowRef<HTMLDivElement | null>(null);
  const returnToChooser = shallowRef(false);
  const mounted = shallowRef(true);
  function stop() {
    previewRequest.value?.abort();
    previewRequest.value = null;
    if (audio.value) {
      audio.value.onended = null;
      audio.value.onerror = null;
      audio.value.pause();
      audio.value.removeAttribute('src');
      audio.value.load();
      audio.value.remove();
    }
    audio.value = null;
    if (previewUrl.value) URL.revokeObjectURL(previewUrl.value);
    previewUrl.value = null;
    playing.value = null;
    previewing.value = null;
  }
  const busy = computed(
    () =>
      saving.value ||
      preparing.value ||
      connectionBusy.value ||
      catalogRefreshing.value ||
      recorder.value.discovering,
  );
  onChanges(
    () => [busy.value, props.onBusyChange],
    () => {
      props.onBusyChange(busy.value);
      return () => props.onBusyChange(false);
    },
  );
  useSettingsDraft(() => ({
    id: 'voice',
    draft: {
      changes: [],
      busy: busy.value,
      save: async () => !busy.value,
      discard: () => {},
    },
  }));
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
      saveRequest.value?.abort();
      prepareRequest.value?.abort();
      catalogRequest.value?.abort();
      stop();
    };
  });
  onMount(() => {
    void recorder.value.refreshMicrophones();
    let current = true;
    let status: PermissionStatus | undefined;
    const changed = () => {
      if (current && status) {
        permission.value = status.state;
        void recorder.value.refreshMicrophones();
      }
    };
    void navigator.permissions
      ?.query({
        name: 'microphone' as PermissionName,
      })
      .then((result) => {
        if (!current) return;
        status = result;
        changed();
        status.addEventListener('change', changed);
      })
      .catch(() => {});
    const focus = () => void recorder.value.refreshMicrophones();
    window.addEventListener('focus', focus);
    return () => {
      current = false;
      status?.removeEventListener('change', changed);
      window.removeEventListener('focus', focus);
    };
  });
  onChanges(
    () => [
      preparing.value,
      pageData.value.data?.local?.state,
      pageData.value.data?.localInput?.state,
      pageData.value.refresh,
      pageData.value.refreshing,
    ],
    () => {
      if (
        pageData.value.refreshing ||
        (!preparing.value &&
          pageData.value.data?.local?.state !== 'downloading' &&
          pageData.value.data?.localInput?.state !== 'downloading')
      )
        return;
      const timer = window.setTimeout(() => void pageData.value.refresh(), 1000);
      return () => window.clearTimeout(timer);
    },
  );
  async function prepare() {
    if (prepareRequest.value) return;
    const controller = new AbortController();
    prepareRequest.value = controller;
    preparing.value = true;
    preparationError.value = '';
    try {
      await api('/api/speech/prepare', {
        method: 'POST',
        body: JSON.stringify({
          locale: navigator.language,
        }),
        signal: controller.signal,
      });
      const next = await api<SpeechSettings>('/api/speech', {
        signal: controller.signal,
      });
      controller.signal.throwIfAborted();
      pageData.value.update(() => next);
    } catch (cause) {
      if (!controller.signal.aborted) preparationError.value = errorMessage(cause);
    } finally {
      if (prepareRequest.value === controller) {
        prepareRequest.value = null;
        if (mounted.value) {
          preparing.value = false;
          void pageData.value.refresh();
        }
      }
    }
  }
  function refreshVoices(fresh = false): Promise<SpeechSettings | undefined> {
    if (catalogResult.value)
      return fresh
        ? catalogResult.value.then(() => (mounted.value ? refreshVoices() : undefined))
        : catalogResult.value;
    if (!mounted.value) return Promise.resolve(undefined);
    const controller = new AbortController();
    catalogRequest.value = controller;
    catalogRefreshing.value = true;
    catalogError.value = '';
    const pending = (async () => {
      try {
        const result = await api<SpeechSettings>('/api/speech/voices/refresh', {
          method: 'POST',
          signal: controller.signal,
        });
        controller.signal.throwIfAborted();
        pageData.value.update((current) =>
          current
            ? {
                ...result,
                speechVoice: current.speechVoice,
                speechReply: current.speechReply,
              }
            : result,
        );
        return result;
      } catch (cause) {
        if (!controller.signal.aborted) catalogError.value = errorMessage(cause);
      } finally {
        if (catalogRequest.value === controller) {
          catalogRequest.value = null;
          catalogResult.value = null;
          if (mounted.value) catalogRefreshing.value = false;
        }
      }
    })();
    catalogResult.value = pending;
    return pending;
  }
  async function save(change: Partial<AccountPreferences>) {
    if (saveRequest.value) return false;
    const controller = new AbortController();
    saveRequest.value = controller;
    saving.value = true;
    error.value = '';
    if (change.speechReply) pendingReply.value = change.speechReply;
    stop();
    try {
      const saved = await savePreferences(change, controller.signal);
      controller.signal.throwIfAborted();
      pageData.value.update(
        (current) =>
          current && {
            ...current,
            speechVoice: saved.speechVoice ?? null,
            speechReply: saved.speechReply ?? 'auto',
          },
      );
      void pageData.value.refresh();
      return true;
    } catch (cause) {
      if (!controller.signal.aborted) error.value = errorMessage(cause);
      return false;
    } finally {
      if (saveRequest.value === controller) {
        saveRequest.value = null;
        if (mounted.value) {
          saving.value = false;
          pendingReply.value = null;
        }
      }
    }
  }
  const voices = computed(
    () =>
      pageData.value.data?.voices.filter(
        (voice) =>
          voiceProvider(voice) !== 'local' || pageData.value.data?.local?.state === 'ready',
      ) ?? [],
  );
  const selected = computed(
    () => pageData.value.data?.speechVoice ?? pageData.value.data?.defaultVoice,
  );
  const selectedVoice = computed(() => voices.value.find((voice) => voice.id === selected.value));
  onChanges(
    () => [selected.value, pageData.value.data?.speechVoice, Boolean(selectedVoice.value)],
    () => {
      stop();
    },
  );
  return () => {
    const activePageData = pageData.value;
    async function preview(voiceId: string) {
      if (!activePageData.data?.synthesis || !voices.value.some((voice) => voice.id === voiceId))
        return;
      if (previewing.value === voiceId || playing.value === voiceId) {
        stop();
        return;
      }
      stop();
      const controller = new AbortController();
      previewRequest.value = controller;
      previewing.value = voiceId;
      error.value = '';
      try {
        const response = await apiResponse('/api/speech/preview', {
          method: 'POST',
          body: JSON.stringify({
            voice: voiceId,
            locale: navigator.language,
          }),
          signal: controller.signal,
        });
        if (!response.ok) throw await responseError(response);
        const blob = await response.blob();
        controller.signal.throwIfAborted();
        const url = URL.createObjectURL(blob);
        previewUrl.value = url;
        const player = new Audio(url);
        player.hidden = true;
        player.setAttribute('aria-hidden', 'true');
        document.body.append(player);
        audio.value = player;
        player.onended = stop;
        player.onerror = () => {
          stop();
          error.value = settingsText.theVoicePreviewCouldNotPlayTry;
        };
        document.querySelectorAll('audio').forEach((element) => element.pause());
        await player.play();
        controller.signal.throwIfAborted();
        previewing.value = null;
        playing.value = voiceId;
      } catch (cause) {
        if (!controller.signal.aborted) {
          stop();
          error.value = errorMessage(cause);
        }
      }
    }
    const providerOptions = (['elevenlabs', 'openrouter', 'openai'] as const).map((provider) => {
      const connections =
        models.value.data?.connections.filter(
          (item) => item.provider === provider && item.method !== 'subscription',
        ) ?? [];
      return {
        id: provider,
        action: voices.value.some((voice) => voiceProvider(voice) === provider)
          ? commonText.manage
          : connections.some((item) => item.status === 'reconnect')
            ? commonText.reconnect
            : connections.length
              ? commonText.review
              : commonText.connect,
      };
    });
    const access = recorder.value.microphoneAccess && permission.value !== 'denied';
    const microphoneHelp = !recorder.value.supported
      ? settingsText.microphoneRecordingIsUnavailableInThisBrowser
      : permission.value === 'denied'
        ? settingsText.allowAccessInYourBrowserOrDeviceSettings
        : recorder.value.microphoneFailure;
    return (
      <section class="account-region voice-settings">
        <div class="account-preference-row">
          <span id={`${id}-microphone`}>{commonText.microphone}</span>
          <div class="voice-microphone-control">
            {access ? (
              <SearchPicker
                className="voice-microphone-picker"
                labelledBy={`${id}-microphone`}
                value={recorder.value.microphoneId}
                onChange={recorder.value.selectMicrophone}
                options={[
                  {
                    value: '',
                    label: commonText.systemDefault,
                  },
                  ...recorder.value.microphones.map((device, index) => ({
                    value: device.deviceId,
                    label: device.label || `Microphone ${index + 1}`,
                  })),
                ]}
                labels={{
                  choose: settingsText.chooseMicrophone,
                  search: settingsText.searchMicrophones,
                  placeholder: settingsText.searchMicrophones,
                  clear: settingsText.clearMicrophoneSearch,
                  list: settingsText.microphones,
                  empty: settingsText.noMicrophonesFound,
                }}
              />
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="voice-access-button"
                aria-label={commonText.allowMicrophoneAccess}
                disabled={!recorder.value.supported || recorder.value.discovering}
                onClick={() =>
                  permission.value === 'denied'
                    ? setPermissionHelp(true)
                    : void recorder.value.discoverMicrophones()
                }
              >
                {recorder.value.discovering
                  ? commonText.waitingForPermission
                  : settingsText.allowAccess}
              </Button>
            )}
          </div>
        </div>
        {microphoneHelp && (
          <p class="field-hint" role={recorder.value.microphoneFailure ? 'alert' : undefined}>
            {microphoneHelp}
          </p>
        )}
        {activePageData.data ? (
          <>
            <div ref={voiceRow} class="account-preference-row">
              <span id={`${id}-voice`}>{settingsText.voice}</span>
              <div class="voice-settings-choice">
                <VoicePicker
                  voices={voices.value}
                  value={activePageData.data.speechVoice}
                  defaultVoice={activePageData.data.defaultVoice}
                  open={pickerOpen.value}
                  disabled={saving.value || connectionBusy.value}
                  labelledBy={`${id}-voice`}
                  loading={previewing.value}
                  playing={playing.value}
                  error={error.value || catalogError.value || activePageData.data.voicesError || ''}
                  local={activePageData.data.local}
                  preparing={preparing.value}
                  preparationError={preparationError.value}
                  refreshing={catalogRefreshing.value}
                  providers={providerOptions}
                  onOpenChange={(open) => {
                    stop();
                    pickerOpen.value = open;
                  }}
                  onChange={(speechVoice) => {
                    if (speechVoice && !voices.value.some((voice) => voice.id === speechVoice))
                      return;
                    void save({
                      speechVoice,
                    }).then((saved) => {
                      if (saved && mounted.value) pickerOpen.value = false;
                    });
                  }}
                  onPreview={(voice) => void preview(voice)}
                  onStop={stop}
                  onPrepare={() => void prepare()}
                  onCancelPreparation={() => prepareRequest.value?.abort()}
                  onConnect={(provider) => {
                    stop();
                    connection.value = provider;
                  }}
                  onRefresh={() => void refreshVoices()}
                />
                <VoiceSample
                  voice={selectedVoice.value}
                  loading={Boolean(
                    selectedVoice.value && previewing.value === selectedVoice.value.id,
                  )}
                  playing={Boolean(selectedVoice.value && playing.value === selectedVoice.value.id)}
                  disabled={saving.value || !selectedVoice.value || !activePageData.data.synthesis}
                  onPlay={() => {
                    if (selectedVoice.value) void preview(selectedVoice.value.id);
                  }}
                />
              </div>
            </div>
            {activePageData.data.speechVoice && !selectedVoice.value && (
              <p class="field-hint" role="status">
                {settingsText.yourSavedVoiceIsUnavailableCheckIts}
              </p>
            )}
            {!pickerOpen.value &&
              (preparing.value || activePageData.data.local?.state === 'downloading') && (
                <p class="field-hint" role="status">
                  {(activePageData.data.local?.progress ?? 0) >= 100
                    ? settingsText.preparingFreeVoices
                    : settingsText.downloadingFreeVoicesValue(
                        String(Math.round(activePageData.data.local?.progress ?? 0)),
                      )}
                  {preparing.value && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => prepareRequest.value?.abort()}
                    >
                      {commonText.cancel}
                    </Button>
                  )}
                </p>
              )}
            <div class="account-preference-row voice-spoken-row">
              <span id={`${id}-replies`}>{settingsText.spokenReplies}</span>
              <ToggleGroup
                className="voice-reply-options"
                aria-labelledby={`${id}-replies`}
                value={[pendingReply.value ?? activePageData.data.speechReply]}
                disabled={saving.value}
                onValueChange={([value]) => {
                  if (value && value !== activePageData.data?.speechReply)
                    void save({
                      speechReply: value,
                    });
                }}
              >
                {(
                  [
                    ['auto', settingsText.auto],
                    ['voice', settingsText.afterAudio],
                    ['always', settingsText.always],
                    ['never', settingsText.off],
                  ] as const
                ).map(([value, label]) => (
                  <Toggle key={value} value={value}>
                    {label}
                  </Toggle>
                ))}
              </ToggleGroup>
            </div>
          </>
        ) : (
          !activePageData.error && <p class="field-hint">{settingsText.loadingVoices}</p>
        )}
        {!pickerOpen.value &&
          (activePageData.error ||
            error.value ||
            catalogError.value ||
            activePageData.data?.voicesError ||
            preparationError.value) && (
            <Notice>
              {activePageData.error ||
                error.value ||
                catalogError.value ||
                activePageData.data?.voicesError ||
                preparationError.value}
              {(activePageData.error || catalogError.value || activePageData.data?.voicesError) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={activePageData.refreshing || catalogRefreshing.value}
                  onClick={() =>
                    void (activePageData.error ? activePageData.refresh() : refreshVoices())
                  }
                >
                  {commonText.tryAgain}
                </Button>
              )}
            </Notice>
          )}
        <Dialog
          open={connection.value !== null}
          onOpenChange={(open) => {
            if (open || connectionBusy.value) return;
            if (connectionDirty.value) setDiscardConnection(true);
            else connection.value = null;
          }}
          onOpenChangeComplete={(open) => {
            if (open) return;
            if (returnToChooser.value) {
              returnToChooser.value = false;
              pickerOpen.value = true;
            } else
              voiceRow.value?.querySelector<HTMLButtonElement>('.voice-picker-trigger')?.focus({
                preventScroll: true,
              });
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            className="voice-connection-dialog"
            finalFocus={false}
          >
            <DialogTitle>
              {connection.value
                ? voiceProviderNames[connection.value]
                : settingsText.voiceConnection}
            </DialogTitle>
            {connection.value && (
              <VoiceConnections
                key={connection.value}
                provider={connection.value}
                voices={voices.value}
                disabled={saving.value}
                onBusyChange={setConnectionBusy}
                onDirtyChange={setConnectionDirty}
                onRefresh={async () => {
                  await refreshVoices();
                }}
                onConnected={() => {
                  void refreshVoices(true).then(() => {
                    if (!mounted.value) return;
                    returnToChooser.value = true;
                    setConnectionBusy(false);
                    connection.value = null;
                  });
                }}
              />
            )}
          </DialogContent>
        </Dialog>
        <AlertDialog open={discardConnection.value} onOpenChange={setDiscardConnection}>
          <DialogContent>
            <DialogTitle>{settingsText.discardConnectionDetails}</DialogTitle>
            <DialogDescription className="field-hint">
              {settingsText.theseDetailsHaventBeenSaved}
            </DialogDescription>
            <div class="dialog-actions">
              <Button type="button" variant="secondary" onClick={() => setDiscardConnection(false)}>
                {commonText.keepEditing}
              </Button>
              <Button
                type="button"
                onClick={() => {
                  setDiscardConnection(false);
                  connection.value = null;
                }}
              >
                {settingsText.discard}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog>
        <Dialog open={permissionHelp.value} onOpenChange={setPermissionHelp}>
          <DialogContent aria-describedby={`${id}-permission-help`}>
            <DialogTitle>{settingsText.microphoneAccess}</DialogTitle>
            <p id={`${id}-permission-help`} class="field-hint">
              {desktopSettingsAvailable()
                ? /Mac/.test(navigator.platform)
                  ? settingsText.allowNodInSystemSettingsPrivacySecurity
                  : settingsText.allowMicrophoneAccessForNodInYour
                : settingsText.allowMicrophoneInThisSitesBrowserPermissions}
            </p>
            <div class="dialog-actions">
              <Button onClick={() => setPermissionHelp(false)}>{commonText.done}</Button>
            </div>
          </DialogContent>
        </Dialog>
      </section>
    );
  };
});
