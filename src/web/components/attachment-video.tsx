import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import type { ImagePreview } from './attachment-images';
export const AttachmentVideo = defineView(function AttachmentVideo(props: {
  item: ImagePreview;
  preview?: boolean;
  onMetadata?(video: HTMLVideoElement): void;
  onError?(): void;
}) {
  const preview = computed(() => props.preview ?? false);
  const video = shallowRef<HTMLVideoElement | null>(null);
  const started = shallowRef(false);
  const previewTime = shallowRef<number | null>(null);
  onChanges(
    () => [props.item.url],
    () => {
      const element = video.value;
      if (!element) return;
      started.value = false;
      previewTime.value = null;
      const observer = new IntersectionObserver((entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) element.pause();
      });
      observer.observe(element);
      const pause = () => {
        if (document.hidden) element.pause();
      };
      document.addEventListener('visibilitychange', pause);
      return () => {
        observer.disconnect();
        document.removeEventListener('visibilitychange', pause);
        element.pause();
      };
    },
  );
  return () => (
    <video
      ref={video}
      controls={!preview.value}
      playsinline
      preload="metadata"
      muted={preview.value}
      src={props.item.url}
      aria-label={preview.value ? undefined : props.item.name}
      aria-hidden={preview.value || undefined}
      tabindex={preview.value ? -1 : 0}
      onLoadedmetadata={(event) => {
        const element = event.currentTarget as HTMLVideoElement;
        if (!started.value && Number.isFinite(element.duration) && element.duration > 0) {
          previewTime.value = Math.min(0.1, element.duration / 2);
          element.currentTime = previewTime.value;
        }
        props.onMetadata?.(element);
      }}
      onSeeking={(event) => {
        if ((event.currentTarget as HTMLVideoElement).currentTime !== previewTime.value)
          previewTime.value = null;
      }}
      onPlay={(event) => {
        if (started.value) return;
        started.value = true;
        if (previewTime.value !== null) (event.currentTarget as HTMLVideoElement).currentTime = 0;
      }}
      onError={props.onError}
    />
  );
});
