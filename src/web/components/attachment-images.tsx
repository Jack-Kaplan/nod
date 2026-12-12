import { mediaText } from '../strings/media';
import { onChanges, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { Maximize2, Play } from '../design/icons';
import { FileActions, fileDrag, prepareFile } from './file-actions';
import type { Artifact } from '../../shared/contracts';
import type { Presentation } from '../../shared/presentation';
import { ownedArtifactUrl } from '../lib/attachment-url';
import { attachmentKind, previewableImage, vectorImage } from '../lib/attachment-kind';
import { FileGlyph } from './attachment-glyph';
import { useArtifactDrawer } from './artifact-context';
import { StickerPlayer } from './sticker-player';
import { AttachmentVideo } from './attachment-video';
import { Button } from '../design/ui';
export { ownedArtifactUrl } from '../lib/attachment-url';
export interface ImagePreview {
  id: string;
  url: string;
  name: string;
  size: number;
  mimeType?: string;
  downloadUrl?: string;
  source?: Artifact['source'];
  version?: Artifact['version'];
  presentation?: Presentation;
}
export interface AttachmentTrigger {
  element: HTMLElement;
  keyboard: boolean;
}
export function restoreAttachmentFocus(trigger: AttachmentTrigger | null) {
  if (!trigger?.element.isConnected) return false;
  const { element, keyboard } = trigger;
  const options = {
    preventScroll: true,
    focusVisible: keyboard,
  };
  element.focus(options);
  if (!keyboard) {
    element.dataset.attachmentPointerFocus = '';
    const controller = new AbortController();
    const reset = () => {
      delete element.dataset.attachmentPointerFocus;
      controller.abort();
    };
    for (const event of ['blur', 'keydown', 'pointerdown'])
      element.addEventListener(event, reset, {
        once: true,
        signal: controller.signal,
      });
  }
  return true;
}
function AttachmentThumbnail({ image }: { image: ImagePreview }) {
  const kind = attachmentKind(image.mimeType ?? 'image/png', image.name);
  if (kind === 'sticker') return <StickerPlayer item={image} />;
  if (kind === 'video' && image.source === 'sticker') return <StickerVideo item={image} />;
  if (kind === 'image')
    return (
      <img
        src={image.url}
        alt=""
        loading="lazy"
        class={vectorImage(image.mimeType ?? '', image.name) ? 'is-vector' : undefined}
      />
    );
  if (kind === 'video')
    return (
      <>
        <AttachmentVideo item={image} preview />
        <span class="attachment-media-label" aria-hidden="true">
          <Play size={24} />
          {mediaText.video}
        </span>
      </>
    );
  return (
    <span class="attachment-media-thumbnail" aria-hidden="true">
      <FileGlyph name={image.name} mimeType={image.mimeType ?? ''} size={24} />
      <span class="attachment-document-name">{image.name}</span>
    </span>
  );
}
const StickerVideo = defineView(function StickerVideo(props: { item: ImagePreview }) {
  const video = shallowRef<HTMLVideoElement | null>(null);
  onChanges(
    () => [props.item.url],
    () => {
      const element = video.value;
      if (!element) return;
      element.src = props.item.url;
      const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
      let visible = false;
      const update = () => {
        if (visible && !motion.matches && !document.hidden) void element.play().catch(() => {});
        else element.pause();
      };
      const observer = new IntersectionObserver((entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        update();
      });
      observer.observe(element);
      motion.addEventListener('change', update);
      document.addEventListener('visibilitychange', update);
      return () => {
        observer.disconnect();
        motion.removeEventListener('change', update);
        document.removeEventListener('visibilitychange', update);
        element.pause();
        element.removeAttribute('src');
        element.load();
      };
    },
  );
  return () => {
    return (
      <video
        ref={video}
        preload="metadata"
        muted
        loop
        playsinline
        tabindex={-1}
        aria-hidden="true"
      />
    );
  };
});
export const ImageGallery = defineView(function ImageGallery(props: { images: ImagePreview[] }) {
  const drawer = useArtifactDrawer();
  const gallery = shallowRef<HTMLDivElement | null>(null);
  onChanges(
    () => [drawer.value.selectedId],
    () => {
      if (drawer.value.selectedId)
        gallery.value?.querySelectorAll('video').forEach((video) => video.pause());
    },
  );
  return () => {
    const images = props.images.filter(
      (image) =>
        ownedArtifactUrl(image.url) && attachmentKind(image.mimeType ?? 'image/png', image.name),
    );
    const visible = images.slice(0, 4);
    const onlyImages = images.every((image) =>
      previewableImage(image.mimeType ?? 'image/png', image.name),
    );
    const itemLabel = onlyImages ? 'image' : 'attachment';
    return (
      <div
        ref={gallery}
        class={`attachment-image-gallery${images.length === 1 ? ' is-single' : ''}${images.length >= 3 ? ' is-grid' : ''}`}
        aria-label={`${images.length} ${itemLabel}${images.length === 1 ? '' : 's'}`}
      >
        {visible.map((image, index) => (
          <div key={image.id} class="attachment-image-item">
            {attachmentKind(image.mimeType ?? '', image.name) === 'video' &&
            image.source !== 'sticker' ? (
              <div
                class={`attachment-inline-video${drawer.value.selectedId === image.id ? ' is-selected' : ''}`}
                aria-current={drawer.value.selectedId === image.id || undefined}
              >
                <AttachmentVideo item={image} />
                <div class="attachment-video-toolbar">
                  <FileActions item={image} />
                  <Button
                    draggable
                    onDragstart={(event) => fileDrag(event, image)}
                    onPointerenter={() => prepareFile(image)}
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={mediaText.openValueInGallery(String(image.name))}
                    title={mediaText.openInGallery}
                    onClick={(event) =>
                      drawer.value.open(image.id, {
                        element: event.currentTarget as HTMLButtonElement,
                        keyboard: event.detail === 0,
                      })
                    }
                  >
                    <Maximize2 size={16} />
                  </Button>
                </div>
                {index === 3 && images.length > visible.length && (
                  <button
                    type="button"
                    class="attachment-video-more"
                    onClick={(event) =>
                      drawer.value.open(images[visible.length].id, {
                        element: event.currentTarget as HTMLButtonElement,
                        keyboard: event.detail === 0,
                      })
                    }
                  >
                    +{images.length - visible.length}
                    {mediaText.more}
                  </button>
                )}
              </div>
            ) : (
              <>
                <button
                  draggable
                  onDragstart={(event) => fileDrag(event, image)}
                  onPointerenter={() => prepareFile(image)}
                  type="button"
                  class={`attachment-image-tile is-${attachmentKind(image.mimeType ?? 'image/png', image.name)}${image.source === 'sticker' ? ' is-sticker' : ''}${drawer.value.selectedId === image.id ? ' is-selected' : ''}`}
                  key={image.id}
                  aria-label={mediaText.viewItemlabelValueOfLength(
                    String(itemLabel),
                    String(index + 1),
                    String(images.length),
                  )}
                  aria-current={drawer.value.selectedId === image.id || undefined}
                  onClick={(event) =>
                    drawer.value.open(image.id, {
                      element: event.currentTarget as HTMLButtonElement,
                      keyboard: event.detail === 0,
                    })
                  }
                >
                  <AttachmentThumbnail image={image} />
                  {index === 3 && images.length > visible.length && (
                    <span class="attachment-image-more" aria-hidden="true">
                      +{images.length - visible.length}
                    </span>
                  )}
                </button>
                <FileActions item={image} />
              </>
            )}
          </div>
        ))}
      </div>
    );
  };
});
