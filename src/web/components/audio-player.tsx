import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { onMount, onChanges, defineView } from '../lib/view';
import { computed, shallowRef, useId } from 'vue';
import { Tooltip } from '../design/tooltip';
import { Slider } from '../design/controls';
import { Download, LoaderCircle, Pause, Play, RotateCcw } from '../design/icons';
import { loadAudioWaveform } from '../lib/audio-waveform';
import { localPreviewUrl, ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';
import { Button } from '../design/ui';
function audioTime(seconds: number) {
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, '0')}`;
}
type AudioPlayerProps = {
  item: ImagePreview;
  selected?: boolean;
  onDuration?(duration: number): void;
};
export function AudioPlayer(props: AudioPlayerProps) {
  if (!ownedArtifactUrl(props.item.url) && !localPreviewUrl(props.item.url)) return null;
  return <Player key={props.item.url} {...props} />;
}
const Player = defineView(function Player(props: AudioPlayerProps) {
  const selected = computed(() => props.selected ?? false);
  const container = shallowRef<HTMLDivElement | null>(null);
  const audio = shallowRef<HTMLAudioElement | null>(null);
  const frame = shallowRef(0);
  const clip = useId();
  const visible = shallowRef(false);

  const peaks = shallowRef<number[] | null>(null);

  const duration = shallowRef(0);

  const current = shallowRef(0);

  const playing = shallowRef(false);

  const waiting = shallowRef(false);

  const failed = shallowRef(false);

  const rate = shallowRef(1);

  onMount(() => {
    const element = container.value;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      visible.value = true;
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        visible.value = true;
        observer.disconnect();
      },
      {
        rootMargin: '100px',
      },
    );
    observer.observe(element);
    return () => observer.disconnect();
  });
  onChanges(
    () => [visible.value, props.item.url, props.item.size, failed.value],
    () => {
      if (!visible.value || failed.value) return;
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      void loadAudioWaveform(props.item.url, props.item.size, 0, signal)
        .then((value) => {
          if (signal.aborted) return;
          peaks.value = value.peaks;
          duration.value = value.duration;
        })
        .catch(() => {});
      return () => controller.abort();
    },
  );
  onChanges(
    () => [duration.value, props.onDuration],
    () => {
      if (duration.value > 0) props.onDuration?.(duration.value);
    },
  );
  onMount(() => {
    const element = audio.value;
    return () => {
      cancelAnimationFrame(frame.value);
      element?.pause();
      element?.removeAttribute('src');
      element?.load();
    };
  });
  return () => {
    const activeDuration = duration.value;
    const follow = () => {
      const element = audio.value;
      if (!element) return;
      current.value = element.currentTime;
      if (!element.paused) frame.value = requestAnimationFrame(follow);
    };
    const stopFollowing = () => {
      cancelAnimationFrame(frame.value);
      playing.value = false;
      waiting.value = false;
    };
    const seek = (value: number) => {
      const element = audio.value;
      if (!element || !activeDuration) return;
      element.currentTime = Math.max(0, Math.min(activeDuration, value));
      current.value = element.currentTime;
    };
    const progress = activeDuration ? Math.min(1, current.value / activeDuration) : 0;
    const playLabel = failed.value
      ? mediaText.retryAudio
      : playing.value
        ? mediaText.pauseAudio
        : mediaText.playAudio;
    const bars = peaks.value ? (
      peaks.value.map((peak, index) => (
        <rect key={index} x={index * 5} y={24 - peak * 16} width="3" height={peak * 32} rx="1.5" />
      ))
    ) : (
      <rect y="22.5" width="320" height="3" rx="1.5" />
    );
    return (
      <div
        class="audio-player"
        ref={container}
        role="group"
        aria-label={props.item.name}
        aria-current={selected.value || undefined}
      >
        <audio
          ref={audio}
          src={visible.value ? props.item.url : undefined}
          preload="metadata"
          onDurationchange={(event) => {
            const value = (event.currentTarget as HTMLAudioElement).duration;
            const seconds = Number.isFinite(value) && value > 0 ? value : 0;
            if (seconds > 0) {
              duration.value = seconds;
            }
          }}
          onPlay={(event) => {
            document.querySelectorAll('audio').forEach((other) => {
              if (other !== (event.currentTarget as HTMLAudioElement)) other.pause();
            });
            cancelAnimationFrame(frame.value);
            playing.value = true;
            follow();
          }}
          onPlaying={() => {
            waiting.value = false;
          }}
          onWaiting={() => {
            waiting.value = true;
          }}
          onPause={stopFollowing}
          onEnded={stopFollowing}
          onRatechange={(event) => {
            rate.value = (event.currentTarget as HTMLAudioElement).playbackRate;
          }}
          onTimeupdate={(event) => {
            current.value = (event.currentTarget as HTMLAudioElement).currentTime;
          }}
          onError={() => {
            stopFollowing();
            failed.value = true;
          }}
        />
        <Tooltip content={playLabel}>
          <button
            type="button"
            class="audio-player-play"
            disabled={!visible.value}
            aria-label={playLabel}
            onClick={() => {
              const element = audio.value;
              if (!element) return;
              if (failed.value) {
                failed.value = false;
                current.value = 0;
                duration.value = 0;
                peaks.value = null;
                element.load();
                element.playbackRate = rate.value;
              }
              if (element.paused)
                void element.play().catch(() => {
                  if (element.error) failed.value = true;
                });
              else element.pause();
            }}
          >
            {failed.value ? (
              <RotateCcw size={20} aria-hidden="true" />
            ) : waiting.value && playing.value ? (
              <LoaderCircle size={20} className="audio-player-loading" aria-hidden="true" />
            ) : playing.value ? (
              <Pause size={20} fill="currentColor" aria-hidden="true" />
            ) : (
              <Play size={20} solid aria-hidden="true" />
            )}
          </button>
        </Tooltip>
        <Slider.Root
          class="audio-player-track"
          data-waveform-ready={Boolean(peaks.value)}
          value={Math.min(current.value, activeDuration)}
          max={activeDuration || 1}
          step={0.1}
          disabled={!activeDuration || failed.value}
          onValueChange={seek}
        >
          <Slider.Control class="audio-player-seek">
            <svg viewBox="0 0 320 48" preserveAspectRatio="none" aria-hidden="true">
              <defs>
                <clipPath id={clip}>
                  <rect width={320 * progress} height="48" />
                </clipPath>
              </defs>
              <g class="audio-player-bars">{bars}</g>
              <g class="audio-player-progress" clip-path={`url(#${clip})`}>
                {bars}
              </g>
            </svg>
            <Slider.Thumb
              class="audio-player-position"
              aria-label={mediaText.seekAudio}
              aria-valuetext={`${audioTime(current.value)} of ${audioTime(activeDuration)}`}
              onKeydown={(event) => {
                if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                event.preventDefault();
                seek(current.value + (event.key === 'ArrowLeft' ? -5 : 5));
              }}
            />
          </Slider.Control>
        </Slider.Root>
        <div class="audio-player-info">
          <span
            class="audio-player-time"
            aria-label={mediaText.valueOfValue2(
              String(audioTime(current.value)),
              String(audioTime(activeDuration)),
            )}
          >
            <span class="audio-player-current">{audioTime(current.value)}</span>
            <span class="audio-player-separator"> / </span>
            <span class="audio-player-total">
              {activeDuration ? audioTime(activeDuration) : '–:––'}
            </span>
          </span>
          <Tooltip content={mediaText.changePlaybackSpeed}>
            <button
              type="button"
              class="audio-player-rate"
              disabled={failed.value}
              aria-label={mediaText.playbackSpeedRateChangeSpeed(String(rate.value))}
              onClick={() => {
                const speeds = [1, 1.25, 1.5, 2, 0.75];
                if (audio.value)
                  audio.value.playbackRate =
                    speeds[(speeds.indexOf(rate.value) + 1) % speeds.length];
              }}
            >
              {rate.value}×
            </button>
          </Tooltip>
          <Button
            variant="ghost"
            size="icon"
            className="audio-player-download"
            title={mediaText.downloadAudio}
            render={
              <a
                href={props.item.url}
                download={props.item.name}
                aria-label={commonText.downloadValue(String(props.item.name))}
              />
            }
          >
            <Download size={16} aria-hidden="true" />
          </Button>
        </div>
        {failed.value && (
          <p class="audio-player-error" role="status">
            {mediaText.audioUnavailableRetryOrDownloadTheFile}
          </p>
        )}
      </div>
    );
  };
});
