import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { setter, defineView, onChanges, onMount, Suspense } from '../lib/view';
import { shallowRef, computed, defineAsyncComponent, type VNodeChild } from 'vue';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CodeXml,
  Copy,
  Eye,
  Maximize2,
  Minimize2,
  X,
} from '../design/icons';
import { attachmentKind, fileSize, fileType, vectorImage } from '../lib/attachment-kind';
import { localPreviewUrl, ownedArtifactUrl } from '../lib/attachment-url';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import { ArtifactDrawerContext } from './artifact-context';
import { FileGlyph } from './attachment-glyph';
import {
  restoreAttachmentFocus,
  type AttachmentTrigger,
  type ImagePreview,
} from './attachment-images';
import { PreviewLoading, PreviewUnavailable } from './attachment-status';
const AttachmentData = defineAsyncComponent(() => import('./attachment-data'));
const PdfPreview = defineAsyncComponent(() => import('./attachment-pdf'));
import { FileActions, fileDrag, prepareFile } from './file-actions';
import { apiResponse, errorMessage, responseError } from '../lib/api';
import { Button, Select, Toggle, ToggleGroup } from '../design/ui';
import { Tooltip } from '../design/tooltip';
import { SharedMessageCard } from './shared-message-card';
import { StickerPlayer } from './sticker-player';
import { AudioPlayer } from './audio-player';
import {
  analyticsForCurrentSession,
  captureAnalytics,
  observeAnalyticsView,
} from '../lib/analytics';
import { AttachmentVideo } from './attachment-video';
import { MessagePresentation } from './message-presentation';
import { presentationText } from '../../shared/presentation';
const minimumWidth = 360;
const minimumChat = 360;
function duration(seconds: number) {
  if (!Number.isFinite(seconds)) return '';
  const total = Math.round(seconds);
  const parts = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  return parts[0]
    ? `${parts[0]}:${String(parts[1]).padStart(2, '0')}:${String(parts[2]).padStart(2, '0')}`
    : `${parts[1]}:${String(parts[2]).padStart(2, '0')}`;
}
const ImageView = defineView(function ImageView(props: {
  item: ImagePreview;
  onDetail(detail: string): void;
  onError(): void;
}) {
  const zoomed = shallowRef(false);
  const setZoomed = setter(zoomed);
  const zoomable = shallowRef(false);

  return () => {
    const activeZoomed = zoomed.value;
    const fits = (image: HTMLImageElement) =>
      image.naturalWidth <= image.clientWidth + 1 && image.naturalHeight <= image.clientHeight + 1;
    return (
      <div
        class={`artifact-stage is-image${activeZoomed ? ' is-zoomed' : ''}${zoomable.value ? ' is-zoomable' : ''}`}
        tabindex={0}
        data-artifact-scroll=""
      >
        <img
          draggable
          onDragstart={(event) => fileDrag(event, props.item)}
          src={props.item.url}
          alt={props.item.name}
          class={vectorImage(props.item.mimeType ?? '', props.item.name) ? 'is-vector' : undefined}
          onLoad={(event) => {
            const image = event.currentTarget as HTMLImageElement;
            props.onDetail(`${image.naturalWidth} × ${image.naturalHeight}`);
            zoomable.value = !fits(image);
          }}
          onPointerenter={(event) => {
            prepareFile(props.item);
            zoomable.value = activeZoomed || !fits(event.currentTarget as HTMLImageElement);
          }}
          onError={props.onError}
          onClick={(event) => {
            const image = event.currentTarget as HTMLImageElement;
            if (!activeZoomed && fits(image)) return;
            const stage = image.parentElement!;
            const box = image.getBoundingClientRect();
            const x = (event.clientX - box.left) / box.width;
            const y = (event.clientY - box.top) / box.height;
            const pointer = stage.getBoundingClientRect();
            setZoomed((value) => {
              if (!value)
                requestAnimationFrame(() => {
                  stage.scrollLeft = x * image.scrollWidth - (event.clientX - pointer.left);
                  stage.scrollTop = y * image.scrollHeight - (event.clientY - pointer.top);
                });
              return !value;
            });
          }}
        />
      </div>
    );
  };
});
function VideoView({
  item,
  onDetail,
  onError,
}: {
  item: ImagePreview;
  onDetail(detail: string): void;
  onError(): void;
}) {
  return (
    <div class="artifact-stage is-video">
      <AttachmentVideo
        item={item}
        onMetadata={(video) => {
          onDetail(
            [
              duration(video.duration),
              video.videoWidth ? `${video.videoWidth} × ${video.videoHeight}` : '',
            ]
              .filter(Boolean)
              .join(' · '),
          );
        }}
        onError={onError}
      />
    </div>
  );
}
const ArtifactView = defineView(function ArtifactView(props: {
  item: ImagePreview;
  mode: 'preview' | 'code';
  stage: string;
  onDetail(detail: string): void;
}) {
  const failed = shallowRef(false);

  const fail = () => {
    failed.value = true;
  };
  return () => {
    const kind = attachmentKind(props.item.mimeType ?? '', props.item.name);
    if (failed.value) return <PreviewUnavailable item={props.item} />;
    if (props.item.presentation)
      return (
        <div class="artifact-stage is-presentation" data-artifact-scroll="">
          <MessagePresentation
            value={props.item.presentation}
            analyticsKey={props.item.id.slice('presentation:'.length)}
          />
        </div>
      );
    if (
      props.item.source === 'location' ||
      props.item.source === 'contact' ||
      props.item.name === 'location.json' ||
      /\.vcf$/i.test(props.item.name)
    )
      return (
        <div class="artifact-stage">
          <SharedMessageCard item={props.item} />
        </div>
      );
    if (!kind)
      return <PreviewUnavailable item={props.item} message="No preview for this file type" />;
    if (kind === 'sticker')
      return (
        <div class="artifact-stage is-sticker">
          <StickerPlayer item={props.item} onError={fail} />
        </div>
      );
    if (kind === 'image' && props.mode === 'code' && ownedArtifactUrl(props.item.url))
      return (
        <Suspense fallback={<PreviewLoading />}>
          <AttachmentData
            item={props.item}
            kind="text"
            mode="code"
            stage={props.stage}
            onDetail={props.onDetail}
          />
        </Suspense>
      );
    if (kind === 'image')
      return <ImageView item={props.item} onDetail={props.onDetail} onError={fail} />;
    if (kind === 'video')
      return <VideoView item={props.item} onDetail={props.onDetail} onError={fail} />;
    if (kind === 'audio')
      return (
        <div class="artifact-stage is-audio">
          <AudioPlayer
            item={props.item}
            onDuration={(seconds) => props.onDetail(duration(seconds))}
          />
        </div>
      );
    if (kind === 'pdf')
      return (
        <Suspense fallback={<PreviewLoading />}>
          <PdfPreview url={props.item.url} onDetail={props.onDetail} />
        </Suspense>
      );
    return (
      <Suspense fallback={<PreviewLoading />}>
        <AttachmentData
          item={props.item}
          kind={kind}
          mode={props.mode}
          stage={props.stage}
          onDetail={props.onDetail}
        />
      </Suspense>
    );
  };
});
function storedWidth() {
  const value = Number(readUiPreference('nod.artifact-width'));
  return Number.isFinite(value) && value >= minimumWidth ? value : null;
}
const byId = (left: ImagePreview, right: ImagePreview) => (left.id < right.id ? -1 : 1);
const RetainedArtifact = defineView(function RetainedArtifact(props: {
  item: ImagePreview;
  mode: 'preview' | 'code';
  stage: string;
  report(id: string, detail: string): void;
}) {
  const onDetail = (value: string) => props.report(props.item.id, value);
  return () => (
    <ArtifactView item={props.item} mode={props.mode} stage={props.stage} onDetail={onDetail} />
  );
});
const ArtifactDrawer = defineView(function ArtifactDrawer(props: {
  visible?: boolean;
  items: ImagePreview[];
  current: ImagePreview;
  onSelect(id: string): void;
  onClose(): void;
}) {
  const visible = computed(() => props.visible ?? true);
  const root = shallowRef<HTMLElement | null>(null);
  const pageWidth = shallowRef(0);

  const width = shallowRef<number | null>(storedWidth());

  const expanded = shallowRef(false);
  const setExpanded = setter(expanded);
  const mode = shallowRef<'preview' | 'code'>('preview');
  const setMode = setter(mode);
  const details = shallowRef<Record<string, string>>({});
  const setDetails = setter(details);
  const detail = computed(() => details.value[props.current.id] ?? '');
  const reportDetail = (id: string, value: string) =>
    setDetails((values) =>
      values[id] === value
        ? values
        : {
            ...values,
            [id]: value,
          },
    );
  const copyError = shallowRef('');

  const viewed = computed<ImagePreview[]>((previous = []) => {
    const retained = [
      ...previous.filter(
        (item) => item.id !== props.current.id && props.items.some((value) => value.id === item.id),
      ),
      props.current,
    ].slice(-8);
    while (
      retained.length > 1 &&
      retained.reduce((total, item) => total + item.size, 0) > 90 * 1024 * 1024
    )
      retained.shift();
    return retained;
  });
  const modesByFile = shallowRef(new Map<string, 'preview' | 'code'>());
  const copied = shallowRef(false);

  const closing = shallowRef(false);

  const stage = shallowRef('#f1f1f1');

  const index = computed(() => props.items.indexOf(props.current));
  const kind = computed(() =>
    props.current.presentation
      ? null
      : attachmentKind(props.current.mimeType ?? '', props.current.name),
  );
  onChanges(
    () => [props.current.id, props.current.presentation, kind.value, visible.value],
    () => {
      if (!visible.value || !root.value || props.current.presentation) return;
      return observeAnalyticsView(root.value, `${props.current.id}:drawer`, 'artifact_viewed', {
        kind: kind.value ?? 'file',
        location: 'drawer',
      });
    },
  );
  const vector = computed(
    () => kind.value === 'image' && vectorImage(props.current.mimeType ?? '', props.current.name),
  );
  const modes = computed(
    () =>
      kind.value === 'markdown' ||
      kind.value === 'html' ||
      kind.value === 'csv' ||
      kind.value === 'n8n-workflow' ||
      vector.value,
  );
  const copyable = computed(
    () =>
      Boolean(props.current.presentation) ||
      (['markdown', 'html', 'csv', 'text', 'n8n-workflow'].includes(kind.value ?? '') &&
        (ownedArtifactUrl(props.current.url) || localPreviewUrl(props.current.url))),
  );
  const overlay = computed(
    () =>
      expanded.value || (pageWidth.value > 0 && pageWidth.value < minimumWidth + minimumChat + 40),
  );
  const docked = computed(() =>
    Math.min(
      Math.max(width.value ?? Math.round(pageWidth.value * 0.5), minimumWidth),
      Math.max(minimumWidth, pageWidth.value - minimumChat),
    ),
  );
  onMount(() => {
    const page = root.value?.parentElement;
    if (!page) return;
    const measure = () => {
      pageWidth.value = page.clientWidth;
    };
    const paint = () => {
      stage.value =
        getComputedStyle(root.value!).getPropertyValue('--artifact-stage').trim() || '#f1f1f1';
    };
    measure();
    paint();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, {
      attributeFilter: ['data-theme'],
    });
    return () => {
      observer.disconnect();
      theme.disconnect();
    };
  });
  onMount(() => {
    const element = root.value;
    if (!element) return;
    const publish = () =>
      document.documentElement.style.setProperty(
        '--artifact-drawer-space',
        `${element.offsetWidth}px`,
      );
    publish();
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => {
      observer.disconnect();
      document.documentElement.style.removeProperty('--artifact-drawer-space');
    };
  });
  onChanges(
    () => [props.current.id, visible.value],
    () => {
      if (visible.value && !root.value?.contains(document.activeElement))
        root.value?.focus({
          preventScroll: true,
        });
    },
  );
  onChanges(
    () => [props.current.id, visible.value],
    () => {
      root.value?.querySelectorAll<HTMLMediaElement>('audio,video').forEach((media) => {
        if (!visible.value || media.closest('.artifact-retained[hidden]')) media.pause();
      });
    },
  );
  onChanges(
    () => [props.current.id, visible.value],
    () => {
      setMode('preview');
      copied.value = false;
      copyError.value = '';
      closing.value = false;
    },
  );
  onChanges(
    () => [copied.value],
    () => {
      if (!copied.value) return;
      const timer = setTimeout(() => {
        copied.value = false;
      }, 1600);
      return () => clearTimeout(timer);
    },
  );
  const close = () => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) props.onClose();
    else closing.value = true;
  };
  onChanges(
    () => [close],
    () => {
      const forward = (event: MessageEvent) => {
        if (
          event.data === 'nod:close' &&
          event.source &&
          event.source === root.value?.querySelector('iframe')?.contentWindow
        )
          close();
      };
      window.addEventListener('message', forward);
      return () => window.removeEventListener('message', forward);
    },
  );
  const move = (next: number) => {
    if (next < 0 || next >= props.items.length) return;
    props.onSelect(props.items[next].id);
  };
  onChanges(
    () => [close, index.value, props.items, props.onSelect, visible.value],
    () => {
      if (!visible.value) return;
      const navigate = (event: KeyboardEvent) => {
        const target = event.target;
        if (
          event.defaultPrevented ||
          !(target instanceof Element) ||
          (!root.value?.contains(target) && target !== document.body)
        )
          return;
        if (event.key === 'Escape') {
          if (target.closest('video:fullscreen')) return;
          event.preventDefault();
          close();
          return;
        }
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        if (window.getSelection()?.toString()) return;
        if (
          target.closest(
            'input,textarea,select,audio,video,[contenteditable]:not([contenteditable="false"]),[role="separator"],[role="slider"],[role="tablist"],[role="listbox"],[role="menu"],[role="tree"],[role="grid"]',
          ) ||
          (target.closest('.artifact-drawer-body') && target.closest('button,a,[role="button"]'))
        )
          return;
        const scroll = target.closest<HTMLElement>('[data-artifact-scroll]');
        if (
          scroll &&
          scroll.scrollWidth > scroll.clientWidth + 1 &&
          ['auto', 'scroll'].includes(getComputedStyle(scroll).overflowX)
        )
          return;
        const next = index.value + (event.key === 'ArrowLeft' ? -1 : 1);
        if (next < 0 || next >= props.items.length) return;
        event.preventDefault();
        props.onSelect(props.items[next].id);
      };
      document.addEventListener('keydown', navigate);
      return () => document.removeEventListener('keydown', navigate);
    },
  );
  return () => {
    const activeDocked = docked.value;
    modesByFile.value.set(props.current.id, mode.value);
    function resize(event: PointerEvent) {
      const page = root.value?.parentElement;
      if (!page || event.button !== 0) return;
      event.preventDefault();
      const handle = event.currentTarget as HTMLDivElement;
      handle.setPointerCapture(event.pointerId);
      const right = page.getBoundingClientRect().right;
      let latest = activeDocked;
      page.classList.add('is-resizing-artifact');
      const follow = (move: PointerEvent) => {
        latest = Math.round(
          Math.min(Math.max(right - move.clientX, minimumWidth), page.clientWidth - minimumChat),
        );
        width.value = latest;
      };
      const stop = () => {
        page.classList.remove('is-resizing-artifact');
        handle.removeEventListener('pointermove', follow);
        writeUiPreference('nod.artifact-width', String(latest));
      };
      handle.addEventListener('pointermove', follow);
      handle.addEventListener('pointerup', stop, {
        once: true,
      });
      handle.addEventListener('pointercancel', stop, {
        once: true,
      });
    }
    async function copy() {
      const capture = analyticsForCurrentSession();
      try {
        copyError.value = '';
        if (props.current.presentation) {
          await navigator.clipboard.writeText(presentationText(props.current.presentation));
          capture('presentation_action', {
            kind: props.current.presentation.type,
            location: 'drawer',
            action: 'copy',
          });
        } else {
          const response = await apiResponse(props.current.url);
          if (!response.ok) throw await responseError(response);
          await navigator.clipboard.writeText(await response.text());
          capture('artifact_action', {
            kind: kind.value ?? 'file',
            location: 'drawer',
            action: 'copy',
          });
        }
        copied.value = true;
      } catch (cause) {
        copyError.value = chatText.couldNotCopyValueSelectTheText(String(errorMessage(cause)));
      }
    }
    const meta = props.current.presentation
      ? props.current.presentation.type.charAt(0).toUpperCase() +
        props.current.presentation.type.slice(1)
      : [fileType(props.current.name), detail.value, fileSize(props.current.size)]
          .filter(Boolean)
          .join(' · ');
    return (
      <aside
        ref={root}
        hidden={!visible.value}
        class={`artifact-drawer${overlay.value ? ' is-overlay' : ''}${closing.value ? ' is-closing' : ''}`}
        style={
          overlay.value
            ? undefined
            : {
                width: activeDocked,
                ['--artifact-width' as string]: `${activeDocked}px`,
              }
        }
        aria-label={props.current.name}
        tabindex={-1}
        onAnimationend={(event) => {
          if (closing.value && event.target === (event.currentTarget as HTMLElement))
            props.onClose();
        }}
      >
        {!overlay.value && (
          <div
            class="artifact-drawer-resize"
            role="separator"
            aria-orientation="vertical"
            aria-label={chatText.resizePreview}
            aria-valuemin={minimumWidth}
            aria-valuemax={Math.max(minimumWidth, pageWidth.value - minimumChat)}
            aria-valuenow={activeDocked}
            tabindex={0}
            onPointerdown={resize}
            onDblclick={() => {
              width.value = null;
              writeUiPreference('nod.artifact-width', '');
            }}
            onKeydown={(event) => {
              if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
              event.preventDefault();
              const next = Math.min(
                Math.max(activeDocked + (event.key === 'ArrowLeft' ? 24 : -24), minimumWidth),
                pageWidth.value - minimumChat,
              );
              width.value = next;
              writeUiPreference('nod.artifact-width', String(next));
            }}
          />
        )}
        <div class="artifact-drawer-panel">
          <header class="artifact-drawer-header">
            <Tooltip
              content={
                props.current.presentation ? undefined : chatText.dragArtifact(props.current.name)
              }
            >
              <span
                class="artifact-drawer-glyph"
                draggable={!props.current.presentation}
                onPointerenter={() => !props.current.presentation && prepareFile(props.current)}
                onDragstart={(event) =>
                  !props.current.presentation && fileDrag(event, props.current)
                }
              >
                <FileGlyph name={props.current.name} mimeType={props.current.mimeType ?? ''} />
              </span>
            </Tooltip>
            <div class="artifact-drawer-title">
              <h2>
                {props.items.length > 1 ? (
                  <Select
                    className="artifact-drawer-picker"
                    aria-label={chatText.chooseAFile}
                    title={props.current.name}
                    options={props.items.map((item) => ({
                      value: item.id,
                      label: item.name,
                    }))}
                    value={props.current.id}
                    onValueChange={props.onSelect}
                  />
                ) : (
                  <Tooltip content={props.current.name}>
                    <span>{props.current.name}</span>
                  </Tooltip>
                )}
              </h2>
              <span>{meta}</span>
            </div>
            <div class="artifact-drawer-actions">
              {modes.value && (
                <ToggleGroup
                  className="artifact-segmented"
                  aria-label={commonText.view}
                  value={[mode.value]}
                  onValueChange={([value]) => value && setMode(value)}
                >
                  {(['preview', 'code'] as const).map((value) => (
                    <Tooltip
                      content={value === 'preview' ? chatText.preview : chatText.code}
                      key={value}
                    >
                      <Toggle
                        value={value}
                        aria-label={value === 'preview' ? chatText.preview : chatText.code}
                      >
                        {value === 'preview' ? <Eye size={16} /> : <CodeXml size={16} />}
                      </Toggle>
                    </Tooltip>
                  ))}
                </ToggleGroup>
              )}
              {props.items.length > 1 && (
                <div class="artifact-drawer-nav">
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={chatText.previousFile}
                    title={chatText.previousFile}
                    shortcut="←"
                    disabled={index.value <= 0}
                    onClick={() => move(index.value - 1)}
                  >
                    <ChevronLeft size={16} />
                  </Button>
                  <span aria-live="polite">
                    {index.value + 1} / {props.items.length}
                  </span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={chatText.nextFile}
                    title={chatText.nextFile}
                    shortcut="→"
                    disabled={index.value >= props.items.length - 1}
                    onClick={() => move(index.value + 1)}
                  >
                    <ChevronRight size={16} />
                  </Button>
                </div>
              )}
              {copyable.value && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={copied.value ? commonText.copied : chatText.copyContents}
                  title={copied.value ? commonText.copied : chatText.copyContents}
                  onClick={() => void copy()}
                >
                  {copied.value ? <Check size={16} /> : <Copy size={16} />}
                </Button>
              )}
              {!props.current.presentation && (
                <FileActions item={props.current} location="drawer" />
              )}
              <Button
                variant="ghost"
                size="icon"
                className="artifact-drawer-expand"
                aria-label={expanded.value ? chatText.showChat : chatText.fullWidth}
                aria-pressed={expanded.value}
                title={expanded.value ? chatText.showChat : chatText.fullWidth}
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded.value ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={chatText.closePreview}
                title={commonText.close}
                shortcut="Esc"
                onClick={close}
              >
                <X size={16} />
              </Button>
            </div>
          </header>
          {copyError.value && <p role="status">{copyError.value}</p>}
          <div class="artifact-drawer-body">
            {viewed.value.toSorted(byId).map((item) => (
              <div
                key={`${item.id}:${item.url}`}
                hidden={item.id !== props.current.id}
                class="artifact-retained"
              >
                <RetainedArtifact
                  item={item}
                  mode={modesByFile.value.get(item.id) ?? 'preview'}
                  stage={stage.value}
                  report={reportDetail}
                />
              </div>
            ))}
          </div>
        </div>
      </aside>
    );
  };
});
export const ArtifactWorkspace = defineView(function ArtifactWorkspace(
  props: {
    files: ImagePreview[];
    className: string;
    children: VNodeChild;
    aside?: VNodeChild;
  },
  renderSlotContent,
) {
  const state = shallowRef<{
    id: string;
    source?: 'drafts';
  } | null>(null);

  const drafts = shallowRef<ImagePreview[]>([]);
  const setDrafts = setter(drafts);
  const trigger = shallowRef<AttachmentTrigger | null>(null);
  const items = computed(() => (state.value?.source === 'drafts' ? drafts.value : props.files));

  const current = computed(() =>
    state.value ? items.value.find((item) => item.id === state.value?.id) : undefined,
  );
  const displayed = computed<ImagePreview | undefined>(
    (previous) => current.value ?? items.value.find((item) => item.id === previous?.id),
  );
  const open = (id: string, from?: AttachmentTrigger, source?: 'drafts') => {
    trigger.value = from ?? null;
    state.value = {
      id,
      source,
    };
  };
  const close = () => {
    state.value = null;
    restoreAttachmentFocus(trigger.value);
  };
  const value = computed(() => ({
    selectedId: current.value?.id ?? null,
    open,
    setDrafts,
  }));
  return () => (
    <ArtifactDrawerContext.Provider value={value.value}>
      <div
        class={props.className}
        onClick={(event) => {
          if (event.defaultPrevented || !(event.target instanceof Element)) return;
          const link = event.target.closest<HTMLAnchorElement>('a[download]');
          const url = link?.getAttribute('href');
          if (!url || !ownedArtifactUrl(url)) return;
          const file = [...props.files, ...drafts.value].find(
            (item) => item.url === url || item.downloadUrl === url,
          );
          if (!file) return;
          captureAnalytics('artifact_action', {
            kind: attachmentKind(file.mimeType ?? '', file.name) ?? 'file',
            location: link?.closest('.artifact-drawer') ? 'drawer' : 'message',
            action: 'download_requested',
          });
        }}
      >
        {renderSlotContent()}
        {displayed.value && (
          <ArtifactDrawer
            visible={Boolean(current.value)}
            items={items.value}
            current={displayed.value}
            onSelect={(id) => {
              state.value = {
                id,
                source: state.value?.source,
              };
            }}
            onClose={close}
          />
        )}
        {!current.value && props.aside}
      </div>
    </ArtifactDrawerContext.Provider>
  );
});
