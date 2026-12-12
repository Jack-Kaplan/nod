import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { onChanges, defineView } from '../lib/view';
import { shallowRef, useId, computed } from 'vue';
import { Menu, Progress } from '../design/controls';

import type { SpeechVoice } from '../../shared/speech';
import {
  Check,
  ChevronDown,
  Download,
  LoaderCircle,
  Play,
  RefreshCw,
  Square,
} from '../design/icons';
import { ActionMenuItem, ActionMenuPopup, useActionMenu } from '../design/action-menu';
import { ModelProviderLogo } from './models';
import { Button, SearchField } from '../design/ui';
export const voiceProviderNames = {
  local: mediaText.freeVoices,
  elevenlabs: 'ElevenLabs',
  openrouter: 'OpenRouter',
  openai: 'OpenAI',
} as const;
export type ConnectedVoiceProvider = 'elevenlabs' | 'openrouter' | 'openai';
export interface LocalVoiceStatus {
  state: 'not_downloaded' | 'downloading' | 'ready' | 'failed';
  progress?: number;
}
export function voiceProvider(voice: SpeechVoice | string): NonNullable<SpeechVoice['source']> {
  if (typeof voice !== 'string') return voice.source ?? voiceProvider(voice.id);
  return voice.startsWith('local:')
    ? 'local'
    : voice.startsWith('openai:')
      ? 'openai'
      : voice.startsWith('elevenlabs-direct:')
        ? 'elevenlabs'
        : 'openrouter';
}
function sourceLabel(voice: SpeechVoice) {
  return voiceProvider(voice) === 'openrouter'
    ? `${voice.engine} · OpenRouter`
    : voiceProviderNames[voiceProvider(voice)];
}
export function VoiceSample({
  voice,
  loading,
  playing,
  disabled,
  menu = false,
  onPlay,
}: {
  voice?: SpeechVoice;
  loading: boolean;
  playing: boolean;
  disabled?: boolean;
  menu?: boolean;
  onPlay(): void;
}) {
  const label = voice
    ? `${loading || playing ? mediaText.stop : mediaText.play} ${voice.name} sample, ${voice.description}`
    : mediaText.previewVoice;
  const icon = loading ? (
    <LoaderCircle size={16} className="voice-preview-loading" />
  ) : playing ? (
    <Square size={14} solid />
  ) : (
    <Play size={16} solid />
  );
  const props = {
    type: 'button',
    variant: 'ghost',
    size: 'icon',
    className: 'voice-sample',
    'aria-label': label,
    title: label,
    'aria-pressed': menu ? undefined : loading || playing,
    onClick: onPlay,
  } as const;
  return menu ? (
    <Menu.Item nativeButton closeOnClick={false} disabled={disabled} render={<Button {...props} />}>
      {icon}
    </Menu.Item>
  ) : (
    <Button {...props} disabled={disabled}>
      {icon}
    </Button>
  );
}
export const VoicePicker = defineView(function VoicePicker(props: {
  voices: readonly SpeechVoice[];
  value: string | null;
  defaultVoice?: string;
  open: boolean;
  disabled: boolean;
  labelledBy: string;
  loading: string | null;
  playing: string | null;
  error: string;
  local?: LocalVoiceStatus;
  preparing: boolean;
  preparationError: string;
  refreshing: boolean;
  providers: {
    id: ConnectedVoiceProvider;
    action: string;
  }[];
  onOpenChange(open: boolean): void;
  onChange(value: string | null): void;
  onPreview(voice: string): void;
  onStop(): void;
  onPrepare(): void;
  onCancelPreparation(): void;
  onConnect(provider: ConnectedVoiceProvider): void;
  onRefresh(): void;
}) {
  const query = shallowRef('');

  const id = useId();
  const trigger = shallowRef<HTMLButtonElement | null>(null);
  const search = shallowRef<HTMLInputElement | null>(null);
  const handoff = shallowRef(false);
  const selected = computed(() =>
    props.voices.find((voice) => voice.id === (props.value ?? props.defaultVoice)),
  );
  const words = computed(() =>
    query.value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim().split(/\s+/),
  );
  const matchesText = (text: string) =>
    words.value.every((word) =>
      text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().includes(word),
    );
  const matches = computed(() =>
    props.voices.filter((voice) =>
      matchesText(
        `${voice.name} ${voice.description} ${voice.language ?? mediaText.multilingual} ${voice.engine} ${sourceLabel(voice)}`,
      ),
    ),
  );
  const groups = computed(() => [...new Set(matches.value.map(voiceProvider))]);
  const showAutomatic = computed(
    () => props.voices.length > 0 && matchesText(mediaText.automaticMatchesTheConversationLanguage),
  );
  const showLocal = computed(
    () => props.local?.state !== 'ready' && matchesText(mediaText.freeVoicesOnThisDeviceLocal),
  );
  const more = computed(() =>
    props.providers.filter((provider) => matchesText(voiceProviderNames[provider.id])),
  );
  const downloading = computed(() => props.preparing || props.local?.state === 'downloading');
  const progress = computed(() => Math.max(0, Math.min(100, props.local?.progress ?? 0)));
  const initializing = computed(() => downloading.value && progress.value >= 100);
  function changeOpen(next: boolean) {
    if (next && props.disabled) return;
    props.onOpenChange(next);
  }
  const menu = useActionMenu(() => ({
    open: props.open,
    onOpenChange: changeOpen,
    control: () => trigger.value,
    restoreFocus: () => !handoff.value,
    onOpened: () =>
      search.value?.focus({
        preventScroll: true,
      }),
  }));
  onChanges(
    () => [props.open],
    () => {
      if (!props.open) return;
      handoff.value = false;
      query.value = '';
    },
  );
  return () => (
    <Menu.Root {...menu.value.root}>
      <Menu.Trigger
        render={
          <Button
            elementRef={trigger}
            type="button"
            variant="outline"
            className="voice-picker-trigger"
            aria-haspopup="dialog"
            aria-disabled={props.disabled}
            aria-labelledby={`${props.labelledBy} ${id}-value`}
          />
        }
        onClick={(event) => {
          if (event.detail !== 0) return;
          event.stopPropagation();
          changeOpen(!props.open);
        }}
        onKeydown={(event) => {
          if (
            event.altKey ||
            event.ctrlKey ||
            event.metaKey ||
            !['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)
          )
            return;
          event.stopPropagation();
          event.preventDefault();
          changeOpen(true);
        }}
      >
        <span id={`${id}-value`}>
          {props.value === null
            ? props.voices.length
              ? commonText.automatic
              : mediaText.chooseVoice
            : (selected.value?.name ?? mediaText.unavailableVoice)}
        </span>
        <ChevronDown size={12} />
      </Menu.Trigger>
      <ActionMenuPopup
        menu={menu.value}
        label={mediaText.chooseVoice}
        className="voice-choice-menu"
        search={
          <SearchField
            inputRef={search}
            aria-label={mediaText.searchVoices}
            placeholder={mediaText.searchVoicesOrLanguages}
            value={query.value}
            autocomplete="off"
            spellcheck={false}
            onKeydown={(event) => {
              if (event.key.length === 1 || event.key === 'Home' || event.key === 'End')
                event.stopPropagation();
            }}
            onInput={(event) => {
              props.onStop();
              query.value = event.target.value;
            }}
            onClear={() => {
              props.onStop();
              query.value = '';
              search.value?.focus();
            }}
            clearLabel={mediaText.clearVoiceSearch}
          />
        }
      >
        {showAutomatic.value && (
          <ActionMenuItem
            className="voice-choice"
            checked={props.value === null}
            aria-disabled={props.disabled || undefined}
            onClick={() => props.onChange(null)}
          >
            <span class="voice-picker-label">
              <span>{commonText.automatic}</span>
              <small>{mediaText.matchesTheConversationLanguage}</small>
            </span>
            {props.value === null && <Check size={16} />}
          </ActionMenuItem>
        )}
        {groups.value.map((group) => (
          <div
            class="voice-choice-group"
            key={group}
            role="group"
            aria-label={voiceProviderNames[group]}
          >
            <div class="voice-choice-heading">
              {group !== 'local' && <ModelProviderLogo provider={group} />}
              <span>{voiceProviderNames[group]}</span>
            </div>
            {matches.value
              .filter((voice) => voiceProvider(voice) === group)
              .map((voice) => (
                <div
                  class="voice-picker-option"
                  key={voice.id}
                  data-selected={voice.id === props.value}
                >
                  <ActionMenuItem
                    className="voice-choice"
                    textValue={voice.name}
                    aria-label={mediaText.chooseValueDescriptionValue3(
                      String(voice.name),
                      String(voice.description),
                      String(sourceLabel(voice)),
                    )}
                    checked={voice.id === props.value}
                    aria-disabled={props.disabled || undefined}
                    onClick={() => props.onChange(voice.id)}
                  >
                    <span class="voice-picker-label">
                      <span>{voice.name}</span>
                      <small>{voice.description}</small>
                    </span>
                    {voice.id === props.value && <Check size={16} />}
                  </ActionMenuItem>
                  <VoiceSample
                    voice={voice}
                    menu
                    loading={props.loading === voice.id}
                    playing={props.playing === voice.id}
                    disabled={props.disabled}
                    onPlay={() => props.onPreview(voice.id)}
                  />
                </div>
              ))}
          </div>
        ))}
        {showLocal.value && (
          <div
            class="voice-download-panel"
            data-state={initializing.value ? 'preparing' : props.local?.state}
          >
            <div class="voice-download-row">
              <span class="voice-picker-label">
                <span>{mediaText.freeVoices}</span>
                <small>
                  {!props.local
                    ? mediaText.unavailableOnThisServer
                    : initializing.value
                      ? mediaText.preparingVoices
                      : downloading.value
                        ? mediaText.downloadingValue(String(Math.round(progress.value)))
                        : props.local.state === 'failed' || props.preparationError
                          ? mediaText.downloadInterrupted
                          : mediaText.text180MbDownload}
                </small>
              </span>
              {props.local && (!downloading.value || props.preparing) && (
                <ActionMenuItem
                  className="voice-download-action"
                  disabled={props.disabled}
                  aria-label={
                    downloading.value
                      ? mediaText.cancelVoiceDownload
                      : props.local.state === 'failed' || props.preparationError
                        ? mediaText.retryVoiceDownload
                        : mediaText.downloadFreeVoices
                  }
                  onClick={downloading.value ? props.onCancelPreparation : props.onPrepare}
                >
                  {!downloading.value && <Download size={14} />}
                  {downloading.value
                    ? commonText.cancel
                    : props.local.state === 'failed' || props.preparationError
                      ? commonText.retry
                      : commonText.download}
                </ActionMenuItem>
              )}
            </div>
            <Progress.Root
              class="voice-download-progress"
              data-active={downloading.value}
              aria-label={mediaText.voiceDownload}
              value={downloading.value ? progress.value : null}
              getAriaValueText={
                initializing.value ? () => mediaText.downloadedPreparingVoices : undefined
              }
            >
              <Progress.Indicator class="voice-download-bar" />
            </Progress.Root>
            {props.preparationError && (
              <p class="voice-picker-error" role="alert">
                {props.preparationError}
              </p>
            )}
          </div>
        )}
        {more.value.length > 0 && (
          <div class="voice-choice-group" role="group" aria-label={mediaText.voiceConnections}>
            <div class="voice-choice-heading">
              {groups.value.some((group) => group !== 'local')
                ? commonText.connections
                : mediaText.moreVoices}
            </div>
            {more.value.map((provider) => (
              <ActionMenuItem
                key={provider.id}
                className="voice-provider-option"
                disabled={props.disabled}
                onClick={() => {
                  handoff.value = true;
                  changeOpen(false);
                  props.onConnect(provider.id);
                }}
              >
                <ModelProviderLogo provider={provider.id} />
                <span>{voiceProviderNames[provider.id]}</span>
                <small>{provider.action}</small>
              </ActionMenuItem>
            ))}
          </div>
        )}
        {!matches.value.length &&
          !showAutomatic.value &&
          !showLocal.value &&
          !more.value.length && (
            <p class="voice-picker-empty" role="status">
              {mediaText.noVoicesFoundTryAnotherNameOr}
            </p>
          )}
        <ActionMenuItem
          className="voice-refresh-option"
          disabled={props.refreshing || props.disabled}
          onClick={props.onRefresh}
        >
          <RefreshCw size={14} className={props.refreshing ? 'voice-preview-loading' : undefined} />
          {props.refreshing ? mediaText.refreshingVoices : commonText.refreshVoices}
        </ActionMenuItem>
        {props.error && (
          <p class="voice-picker-error" role="alert">
            {props.error}
          </p>
        )}
      </ActionMenuPopup>
    </Menu.Root>
  );
});
