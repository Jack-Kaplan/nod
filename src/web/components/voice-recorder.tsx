import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { setter, onChanges, onMount, defineView } from '../lib/view';
import { computed, shallowRef, useId, type VNodeChild } from 'vue';
import { Tooltip } from '../design/tooltip';
import { Menu, Popover, Meter, Slider } from '../design/controls';

import type { useVoiceRecorder } from '../hooks/use-voice-recorder';
import { Check, LoaderCircle, Mic, Pause, Play, Trash2, X } from '../design/icons';
import { Button, keepFocusInside, PopoverPositioner, PopoverRoot } from '../design/ui';
import {
  ActionMenuItem,
  ActionMenuPopup,
  focusMenuItem,
  useActionMenu,
} from '../design/action-menu';
export const MicrophonePicker = defineView(function MicrophonePicker(
  props: {
    recorder: ReturnType<typeof useVoiceRecorder>['value'];
    disabled: boolean;
    triggerDisabled: boolean;
    hint: string;
    shortcut?: string;
    children: VNodeChild;
    setup?: VNodeChild;
    setupOpen?: boolean;
    onSetupOpenChange?(open: boolean): void;
  },
  renderSlotContent,
) {
  const setupOpen = computed(() => props.setupOpen ?? false);
  const open = shallowRef(false);

  const anchor = shallowRef<HTMLSpanElement | null>(null);
  const restoreSetupFocus = shallowRef(true);
  const awaitSelected = shallowRef(false);
  const currentlyDisabled = shallowRef(props.disabled);
  const selected = computed(() =>
    props.recorder.microphones.find((device) => device.deviceId === props.recorder.microphoneId),
  );
  const microphoneAccess = computed(() => props.recorder.microphoneAccess);
  const choices = computed(() =>
    microphoneAccess.value
      ? [
          {
            id: '',
            label: commonText.systemDefault,
          },
          ...props.recorder.microphones.map((device, index) => ({
            id: device.deviceId,
            label: device.label || `Microphone ${index + 1}`,
          })),
        ]
      : [],
  );
  const recordButton = () => anchor.value?.querySelector('button');
  function changeOpen(value: boolean) {
    awaitSelected.value = value;
    open.value = value;
    if (value) void props.recorder.refreshMicrophones();
    else props.recorder.cancelMicrophoneDiscovery();
  }
  const menu = useActionMenu(() => ({
    open: open.value,
    onOpenChange: changeOpen,
    control: recordButton,
    restoreFocus: () => !currentlyDisabled.value,
    onOpened(popup) {
      focusMenuItem(
        popup.querySelector<HTMLElement>(
          '[aria-checked="true"], [aria-label="Allow microphone access"]',
        ),
      );
      if (microphoneAccess.value && (!props.recorder.microphoneId || selected.value))
        awaitSelected.value = false;
    },
  }));
  const stopWaiting = () => {
    awaitSelected.value = false;
  };
  onChanges(
    () => [props.disabled],
    () => {
      if (props.disabled) changeOpen(false);
    },
  );
  onChanges(
    () => [setupOpen.value],
    () => {
      if (setupOpen.value) changeOpen(false);
    },
  );
  onChanges(
    () => [props.triggerDisabled],
    () => {
      if (!props.triggerDisabled && document.activeElement === anchor.value)
        anchor.value?.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus();
    },
  );
  onChanges(
    () => [
      open.value,
      props.recorder.microphoneId,
      selected.value?.deviceId,
      microphoneAccess.value,
    ],
    () => {
      const popup = menu.value.popup.elementRef.value;
      if (
        !open.value ||
        !awaitSelected.value ||
        !microphoneAccess.value ||
        (props.recorder.microphoneId && !selected.value) ||
        !popup ||
        (!popup.contains(document.activeElement) && document.activeElement !== document.body)
      )
        return;
      awaitSelected.value = false;
      focusMenuItem(popup.querySelector<HTMLElement>('[aria-checked="true"]'));
    },
  );
  onMount(() => () => props.recorder.cancelMicrophoneDiscovery());
  return () => {
    currentlyDisabled.value = props.disabled;
    return (
      <>
        <Tooltip
          content={props.hint}
          shortcut={props.shortcut}
          disabled={open.value || setupOpen.value}
        >
          <span
            ref={anchor}
            class="composer-microphone tooltip-disabled-trigger"
            tabindex={props.triggerDisabled ? 0 : undefined}
            aria-label={props.triggerDisabled ? props.hint : undefined}
            onContextmenu={(event) => {
              if (props.disabled) return;
              event.preventDefault();
              props.onSetupOpenChange?.(false);
              changeOpen(true);
            }}
            onKeydown={(event) => {
              if (
                !props.disabled &&
                (event.key === 'ContextMenu' ||
                  (event.shiftKey && event.key === 'F10') ||
                  (event.altKey && event.key === 'ArrowDown'))
              ) {
                event.preventDefault();
                props.onSetupOpenChange?.(false);
                changeOpen(true);
              }
            }}
          >
            {renderSlotContent()}
          </span>
        </Tooltip>
        <Menu.Root {...menu.value.root}>
          <ActionMenuPopup
            menu={menu.value}
            label={commonText.microphone}
            className="microphone-picker"
            anchor={anchor}
            side="top"
            data-analytics-private
            onKeydown={stopWaiting}
            onPointerdownCapture={stopWaiting}
            onWheelCapture={stopWaiting}
          >
            <p class="microphone-picker-heading">{commonText.microphone}</p>
            {choices.value.map((choice) => (
              <ActionMenuItem
                key={choice.id}
                aria-label={choice.label}
                checked={choice.id === (selected.value?.deviceId ?? '')}
                onClick={() => {
                  props.recorder.selectMicrophone(choice.id);
                  changeOpen(false);
                }}
              >
                <span>{choice.label}</span>
                {choice.id === (selected.value?.deviceId ?? '') && (
                  <Check size={14} aria-hidden="true" />
                )}
              </ActionMenuItem>
            ))}
            {!microphoneAccess.value && (
              <ActionMenuItem
                aria-label={commonText.allowMicrophoneAccess}
                aria-disabled={props.recorder.discovering}
                onClick={() => {
                  awaitSelected.value = true;
                  void props.recorder.discoverMicrophones();
                }}
              >
                {props.recorder.discovering ? (
                  <LoaderCircle size={14} className="spin" />
                ) : (
                  <Mic size={14} />
                )}
                {props.recorder.discovering
                  ? commonText.waitingForPermission
                  : commonText.allowMicrophoneAccess}
              </ActionMenuItem>
            )}
            {props.recorder.microphoneFailure && (
              <p role="alert">{props.recorder.microphoneFailure}</p>
            )}
          </ActionMenuPopup>
        </Menu.Root>
        <PopoverRoot
          open={setupOpen.value}
          onOpenChange={(value, details) => {
            if (!value && (details.reason === 'outside-press' || details.reason === 'focus-out'))
              restoreSetupFocus.value = false;
            props.onSetupOpenChange?.(value);
          }}
        >
          <Popover.Portal>
            <PopoverPositioner
              className="microphone-setup-positioner"
              anchor={anchor}
              align="end"
              side="top"
              sideOffset={8}
              collisionPadding={12}
            >
              <Popover.Popup
                class="microphone-setup"
                data-analytics-private
                aria-label={mediaText.audioMessages}
                initialFocus={() => {
                  restoreSetupFocus.value = true;
                  return true;
                }}
                finalFocus={() =>
                  restoreSetupFocus.value && !currentlyDisabled.value
                    ? (recordButton() ?? false)
                    : false
                }
                onKeydown={keepFocusInside}
              >
                {props.setup}
              </Popover.Popup>
            </PopoverPositioner>
          </Popover.Portal>
        </PopoverRoot>
      </>
    );
  };
});
function recordingTime(milliseconds: number) {
  const seconds = Math.floor(milliseconds / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}
const RecordingWaveform = defineView(function RecordingWaveform(props: {
  levels: number[];
  progress?: number;
}) {
  const progress = computed(() => props.progress ?? 1);
  const clip = useId();
  return () => {
    const bars = Array.from(
      {
        length: 64,
      },
      (_, index) => {
        const start = Math.floor((index * props.levels.length) / 64);
        const end = Math.max(start + 1, Math.floor(((index + 1) * props.levels.length) / 64));
        const peak = Math.max(
          0.12,
          Math.sqrt(Math.min(1, Math.max(0, ...props.levels.slice(start, end)))),
        );
        return (
          <rect
            key={index}
            x={index * 5}
            y={16 - peak * 14}
            width="3"
            height={peak * 28}
            rx="1.5"
          />
        );
      },
    );
    return (
      <svg viewBox="0 0 320 32" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <clipPath id={clip}>
            <rect width={320 * progress.value} height="32" />
          </clipPath>
        </defs>
        <g class="recording-waveform-base">{bars}</g>
        <g class="recording-waveform-progress" clip-path={`url(#${clip})`}>
          {bars}
        </g>
      </svg>
    );
  };
});
const RecordingPreview = defineView(function RecordingPreview(props: {
  recording: NonNullable<ReturnType<typeof useVoiceRecorder>['value']['recording']>;
  sending: boolean;
  levels: number[];
}) {
  const audio = shallowRef<HTMLAudioElement | null>(null);
  const playButton = shallowRef<HTMLButtonElement | null>(null);
  const playing = shallowRef(false);

  const waiting = shallowRef(false);

  const failed = shallowRef(false);

  const current = shallowRef(0);

  const duration = shallowRef(props.recording.duration / 1000);

  const progress = computed(() =>
    duration.value ? Math.min(1, current.value / duration.value) : 0,
  );
  onMount(() => {
    const element = audio.value;
    if (element) element.src = props.recording.url;
    playButton.value?.focus();
    return () => {
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
    };
  });
  onChanges(
    () => [props.sending],
    () => {
      if (props.sending) audio.value?.pause();
    },
  );
  return () => {
    function pause() {
      playing.value = false;
      waiting.value = false;
    }
    return (
      <div class="recording-preview" role="group" aria-label={mediaText.previewRecording}>
        <audio
          ref={audio}
          src={props.recording.url}
          preload="metadata"
          onDurationchange={(event) => {
            const value = (event.currentTarget as HTMLAudioElement).duration;
            if (Number.isFinite(value) && value > 0) duration.value = value;
          }}
          onPlay={(event) => {
            document.querySelectorAll('audio').forEach((other) => {
              if (other !== (event.currentTarget as HTMLAudioElement)) other.pause();
            });
            playing.value = true;
          }}
          onPlaying={() => {
            waiting.value = false;
          }}
          onWaiting={() => {
            waiting.value = true;
          }}
          onPause={pause}
          onEnded={() => {
            pause();
            current.value = Math.ceil(duration.value);
          }}
          onTimeupdate={(event) => {
            current.value = (event.currentTarget as HTMLAudioElement).currentTime;
          }}
          onError={() => {
            pause();
            failed.value = true;
          }}
        />
        <button
          ref={playButton}
          type="button"
          class="audio-player-play"
          aria-label={playing.value ? mediaText.pauseRecording : mediaText.playRecording}
          disabled={props.sending}
          onClick={() => {
            const element = audio.value;
            if (!element) return;
            if (!element.paused) {
              element.pause();
              return;
            }
            failed.value = false;
            waiting.value = true;
            if (element.error) element.load();
            if (element.ended || element.currentTime >= duration.value) element.currentTime = 0;
            void element.play().catch(() => {
              if (audio.value !== element) return;
              pause();
              failed.value = true;
            });
          }}
        >
          {waiting.value ? (
            <LoaderCircle size={20} className="spin" />
          ) : playing.value ? (
            <Pause size={20} fill="currentColor" />
          ) : (
            <Play size={20} solid />
          )}
        </button>
        <Tooltip
          content={`${recordingTime(current.value * 1000)} / ${recordingTime(Math.ceil(duration.value) * 1000)}`}
        >
          <span
            class="recording-preview-time"
            aria-label={mediaText.valueOfValue2(
              String(recordingTime(current.value * 1000)),
              String(recordingTime(Math.ceil(duration.value) * 1000)),
            )}
          >
            {recordingTime(
              (current.value > 0 || playing.value ? current.value : Math.ceil(duration.value)) *
                1000,
            )}
          </span>
        </Tooltip>
        <Slider.Root
          class="recording-preview-position"
          value={Math.min(current.value, duration.value)}
          max={duration.value || 1}
          step={0.05}
          disabled={props.sending || !duration.value || failed.value}
          onValueChange={(value) => {
            if (!audio.value) return;
            audio.value.currentTime = value;
            current.value = audio.value.currentTime;
          }}
        >
          <Slider.Control class="recording-preview-seek">
            <RecordingWaveform levels={props.levels} progress={progress.value} />
            <Slider.Thumb
              aria-label={mediaText.seekRecording}
              aria-valuetext={`${recordingTime(current.value * 1000)} of ${recordingTime(Math.ceil(duration.value) * 1000)}`}
            />
          </Slider.Control>
        </Slider.Root>
        {failed.value && <p role="alert">{mediaText.previewUnavailableYouCanStillSendThis}</p>}
      </div>
    );
  };
});
export const VoiceRecorder = defineView(function VoiceRecorder(props: {
  recorder: ReturnType<typeof useVoiceRecorder>['value'];
  sending: boolean;
  preparing?: boolean;
  progress?: number;
  onCancel?(): void;
  onDiscard(): void;
}) {
  const preparing = computed(() => props.preparing ?? false);
  const discardButton = shallowRef<HTMLButtonElement | null>(null);
  const sampledAt = shallowRef(-1);
  const levels = shallowRef<number[]>([]);
  const setLevels = setter(levels);
  const group = computed(() => props.recorder);
  const preview = computed(
    () => group.value.phase === 'preview' && group.value.recording && !props.sending,
  );
  onChanges(
    () => [group.value.phase],
    () => {
      if (group.value.phase === 'requesting') discardButton.value?.focus();
    },
  );
  onChanges(
    () => [group.value.phase, group.value.elapsed, group.value.level],
    () => {
      if (group.value.phase !== 'recording' || group.value.elapsed === sampledAt.value) return;
      const restart = group.value.elapsed < sampledAt.value;
      sampledAt.value = group.value.elapsed;
      setLevels((current) =>
        group.value.elapsed === 0
          ? []
          : [...(restart ? [] : current), group.value.level].slice(-3000),
      );
    },
  );
  return () => {
    const activeGroup = group.value;
    if (activeGroup.phase === 'idle') return null;
    return (
      <section
        class="voice-recorder voice-recorder-inline"
        aria-label={mediaText.audioMessage}
        data-analytics-private
      >
        <div class="voice-recorder-bar">
          {preview.value && activeGroup.recording ? (
            <RecordingPreview
              key={activeGroup.recording.url}
              recording={activeGroup.recording}
              sending={props.sending}
              levels={levels.value}
            />
          ) : activeGroup.phase === 'recording' ? (
            <div class="voice-recorder-input">
              <span class="voice-recorder-dot" aria-hidden="true" />
              <span
                class="voice-recorder-time"
                role="timer"
                aria-label={mediaText.recordingDuration}
              >
                {recordingTime(activeGroup.elapsed)}
              </span>
              <Meter.Root
                class="voice-recorder-level"
                aria-label={mediaText.microphoneInputLevel}
                value={Math.round(activeGroup.level * 100)}
              >
                <RecordingWaveform
                  levels={[...Array<number>(64).fill(0), ...levels.value].slice(-64)}
                />
              </Meter.Root>
            </div>
          ) : (
            <div class="voice-recorder-status" role="status">
              <LoaderCircle size={16} className="spin" />
              <span>
                {activeGroup.phase === 'requesting'
                  ? mediaText.waitingForMicrophone
                  : preparing.value
                    ? commonText.preparingAudioMessagesValue(
                        String(props.progress === undefined ? '…' : ` · ${props.progress}%`),
                      )
                    : props.sending
                      ? commonText.sending
                      : mediaText.preparingAudio}
              </span>
            </div>
          )}
          <div class="voice-recorder-actions">
            <Button
              elementRef={discardButton}
              type="button"
              variant="ghost"
              size="icon"
              aria-label={
                preparing.value
                  ? mediaText.cancelSending
                  : activeGroup.phase === 'requesting'
                    ? mediaText.cancelRecording
                    : mediaText.discardRecording
              }
              title={
                preparing.value
                  ? mediaText.cancelSending
                  : activeGroup.phase === 'requesting'
                    ? mediaText.cancelRecording
                    : mediaText.discardRecording
              }
              onClick={preparing.value ? props.onCancel : props.onDiscard}
              disabled={props.sending && !preparing.value}
            >
              {preparing.value ? <X size={16} /> : <Trash2 size={16} />}
            </Button>
          </div>
        </div>
        {preview.value && props.recorder.notice && <p>{props.recorder.notice}</p>}
      </section>
    );
  };
});
export function VoiceSetup({ error, onRetry }: { error: string; onRetry(): void }) {
  return (
    <div class="voice-setup">
      <p role="alert">{error}</p>
      <Button type="button" size="sm" onClick={onRetry}>
        {commonText.tryAgain}
      </Button>
    </div>
  );
}
