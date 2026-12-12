import { mediaText } from '../strings/media';
import { setter, onMount, defineView, onChanges, ComponentProps, Suspense } from '../lib/view';
import { computed, shallowRef, defineAsyncComponent } from 'vue';
import { FileActions, fileDrag, prepareFile } from './file-actions';
import type { Artifact, Message } from '../../shared/contracts';
import { presentationSchema } from '../../shared/presentation';
import { attachmentKind, fileSize, fileType } from '../lib/attachment-kind';
import { FileGlyph } from './attachment-glyph';
import { AudioPlayer } from './audio-player';
import { SharedMessageCard } from './shared-message-card';
import { useArtifactDrawer } from './artifact-context';
import { observeAnalyticsView } from '../lib/analytics';
import {
  ImageGallery,
  ownedArtifactUrl,
  type AttachmentTrigger,
  type ImagePreview,
} from './attachment-images';
import type { loadPreviewPdf, PreviewPdfDocument, PreviewPdfLoading } from './attachment-pdf';
type LoadPdf = typeof loadPreviewPdf;
const defaultLoadPdf: LoadPdf = async (...args) =>
  (await import('./attachment-pdf')).loadPreviewPdf(...args);
const LazyPdfPage = defineAsyncComponent(async () => ({
  default: (await import('./attachment-pdf')).PdfPage,
}));
const AttachmentData = defineAsyncComponent(() => import('./attachment-data'));
type DataKind = ComponentProps<typeof AttachmentData>['kind'];
const ignoreDetail = () => {};
export const thumbnailKinds = new Set([
  'markdown',
  'text',
  'csv',
  'spreadsheet',
  'document',
  'presentation',
  'html',
  'archive',
  'n8n-workflow',
]);
export const DataThumbnail = defineView(function DataThumbnail(props: {
  item: ImagePreview;
  kind: DataKind;
  wide?: boolean;
}) {
  const wide = computed(() => props.wide ?? false);
  const element = shallowRef<HTMLDivElement | null>(null);
  const visible = shallowRef(false);

  onMount(() => {
    const target = element.value;
    if (!target) return;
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
    observer.observe(target);
    return () => observer.disconnect();
  });
  return () => (
    <div
      class={`attachment-card-preview is-data${wide.value ? ' is-wide' : ''}`}
      ref={element}
      aria-hidden="true"
      inert
    >
      {visible.value && (
        <div class="attachment-card-preview-content">
          <Suspense fallback={null}>
            <AttachmentData
              item={props.item}
              kind={props.kind}
              mode="preview"
              stage="#f1f1f1"
              thumbnail
              onDetail={ignoreDetail}
            />
          </Suspense>
        </div>
      )}
    </div>
  );
});
function CardDetails({ name, mimeType, meta }: { name: string; mimeType: string; meta: string }) {
  return (
    <span class="attachment-card-details">
      <FileGlyph name={name} mimeType={mimeType} size={24} className="attachment-card-glyph" />
      <span class="attachment-card-text">
        <span class="attachment-card-name">{name}</span>
        <span class="attachment-card-meta">{meta}</span>
      </span>
    </span>
  );
}
const PdfThumbnail = defineView(function PdfThumbnail(props: {
  url: string;
  loadDocument: LoadPdf;
  onPages(count: number): void;
  onThumbnail(available: boolean): void;
}) {
  const element = shallowRef<HTMLSpanElement | null>(null);
  const task = shallowRef<PreviewPdfLoading | undefined>(undefined);
  const width = shallowRef(0);

  const document = shallowRef<PreviewPdfDocument | null>(null);

  const hide = () => props.onThumbnail(false);
  const release = () => {
    void task.value?.destroy().catch(() => {});
    task.value = undefined;
  };
  onMount(() => {
    const target = element.value;
    if (!target) return;
    const show = () => {
      width.value = target.clientWidth > 32 ? target.clientWidth - 32 : 288;
    };
    if (typeof IntersectionObserver === 'undefined') {
      show();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        show();
      },
      {
        rootMargin: '200px',
      },
    );
    observer.observe(target);
    return () => observer.disconnect();
  });
  onChanges(
    () => [width.value, props.url, props.loadDocument, props.onPages, hide, release],
    () => {
      if (!width.value) return;
      const controller = new AbortController();
      void (async () => {
        try {
          const loading = await props.loadDocument(props.url, controller.signal);
          if (controller.signal.aborted) {
            void loading.promise.catch(() => {});
            await loading.destroy();
            return;
          }
          task.value = loading;
          const pdf = await loading.promise;
          if (controller.signal.aborted) return;
          props.onPages(pdf.numPages);
          document.value = pdf;
        } catch {
          if (!controller.signal.aborted) hide();
        }
      })();
      return () => {
        controller.abort();
        release();
      };
    },
  );
  return () => (
    <span class="attachment-card-preview" ref={element} aria-hidden="true">
      {document.value && (
        <Suspense fallback={null}>
          <LazyPdfPage
            document={document.value}
            number={1}
            width={width.value + 24}
            onError={hide}
            onRendered={release}
          />
        </Suspense>
      )}
    </span>
  );
});
const DocumentCard = defineView(function DocumentCard(props: {
  item: ImagePreview;
  selected: boolean;
  onOpen(trigger: AttachmentTrigger): void;
  loadDocument: LoadPdf;
}) {
  const mimeType = computed(() => props.item.mimeType ?? '');
  const kind = computed(() => attachmentKind(mimeType.value, props.item.name));
  const pages = shallowRef<number | null>(null);
  const setPages = setter(pages);
  const thumbnail = shallowRef(kind.value === 'pdf');
  const setThumbnail = setter(thumbnail);
  return () => {
    const dataThumbnail = thumbnailKinds.has(kind.value ?? '');
    const wide = Boolean(props.item.version) && kind.value === 'html';
    const meta = [
      wide ? mediaText.page : fileType(props.item.name),
      props.item.version && (wide || props.item.version.version > 1)
        ? `Version ${props.item.version.version}`
        : '',
      pages.value ? `${pages.value} ${pages.value === 1 ? 'page' : 'pages'}` : '',
      fileSize(props.item.size),
    ]
      .filter(Boolean)
      .join(' · ');
    return (
      <div
        draggable
        onDragstart={(event) => fileDrag(event, props.item)}
        onPointerenter={() => prepareFile(props.item)}
        class={`attachment-card is-${kind.value ?? 'file'}${wide ? ' is-page' : ''}${thumbnail.value || dataThumbnail ? ' has-preview' : ''}${props.selected ? ' is-selected' : ''}`}
      >
        {thumbnail.value && (
          <PdfThumbnail
            url={props.item.url}
            loadDocument={props.loadDocument}
            onPages={setPages}
            onThumbnail={setThumbnail}
          />
        )}
        {dataThumbnail && (
          <DataThumbnail item={props.item} kind={kind.value as DataKind} wide={wide} />
        )}
        <button
          type="button"
          class="attachment-card-open"
          aria-current={props.selected || undefined}
          onClick={(event) =>
            props.onOpen({
              element: event.currentTarget as HTMLButtonElement,
              keyboard: event.detail === 0,
            })
          }
        >
          <CardDetails
            name={wide ? (props.item.version?.title ?? props.item.name) : props.item.name}
            mimeType={mimeType.value}
            meta={meta}
          />
        </button>
        <FileActions item={props.item} />
      </div>
    );
  };
});
function messageFiles(attachments: Artifact[]) {
  const owned = [...new Map(attachments.map((artifact) => [artifact.id, artifact])).values()]
    .filter((artifact) => ownedArtifactUrl(artifact.url))
    .map((artifact): ImagePreview => ({
      ...artifact,
      downloadUrl: artifact.url,
    }));
  const animated = owned.some(
    (item) =>
      item.source === 'sticker' &&
      ['sticker', 'video'].includes(attachmentKind(item.mimeType ?? '', item.name) ?? ''),
  );
  const preview = (item: ImagePreview) =>
    animated &&
    (item.source === 'sticker-preview' ||
      (item.source === 'sticker' &&
        item.name === 'sticker-preview.jpg' &&
        item.mimeType === 'image/jpeg'));
  const all = owned.filter((item) => !preview(item));
  const visual = all.filter((item) =>
    ['image', 'video', 'sticker'].includes(attachmentKind(item.mimeType ?? '', item.name) ?? ''),
  );
  return {
    all,
    visual,
    rest: all.filter((item) => !visual.includes(item)),
  };
}
export function conversationFiles(
  messages: (Pick<Message, 'attachments'> & Partial<Pick<Message, 'id' | 'presentation'>>)[],
) {
  const files = messages.flatMap((message) => {
    const { all } = messageFiles(message.attachments);
    const parsed = presentationSchema.safeParse(message.presentation);
    const presentation: ImagePreview[] =
      message.id &&
      parsed.success &&
      !['image', 'apps', 'pass', 'bug-report', 'schedule-run'].includes(parsed.data.type)
        ? [
            {
              id: `presentation:${message.id}`,
              url: '',
              name: parsed.data.title,
              size: 0,
              presentation: parsed.data,
            },
          ]
        : [];
    return [...presentation, ...all];
  });
  return [...new Map(files.map((file) => [file.id, file])).values()];
}
export const MessageAttachments = defineView(function MessageAttachments(props: {
  attachments: Artifact[];
  loadDocument?: LoadPdf;
}) {
  const loadDocument = computed(() => props.loadDocument ?? defaultLoadPdf);
  const drawer = useArtifactDrawer();
  const container = shallowRef<HTMLDivElement | null>(null);
  const group = computed(() => messageFiles(props.attachments));
  const exposure = computed(() =>
    JSON.stringify(
      [...group.value.visual.slice(0, 4), ...group.value.rest].map((item) => [
        item.id,
        item.mimeType,
        item.name,
      ]),
    ),
  );
  onChanges(
    () => [exposure.value],
    () => {
      if (!container.value) return;
      const elements = [
        ...container.value.querySelectorAll<HTMLElement>('.attachment-image-item'),
        ...container.value.querySelectorAll<HTMLElement>('.attachment-cards > *'),
      ];
      const files = JSON.parse(exposure.value) as [string, string | undefined, string][];
      const stop = files.flatMap(([id, mimeType, name], index) =>
        elements[index]
          ? [
              observeAnalyticsView(elements[index], `${id}:message`, 'artifact_viewed', {
                kind: attachmentKind(mimeType ?? '', name) ?? 'file',
                location: 'message',
              }),
            ]
          : [],
      );
      return () => stop.forEach((release) => release());
    },
  );
  const selected = computed(() =>
    [...group.value.visual, ...group.value.rest].some((item) => item.id === drawer.value.selectedId)
      ? drawer.value.selectedId
      : null,
  );
  onChanges(
    () => [selected.value],
    () => {
      if (!selected.value) return;
      container.value?.querySelector('[aria-current="true"]')?.scrollIntoView({
        block: 'nearest',
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
          ? 'instant'
          : 'smooth',
      });
    },
  );
  return () => {
    if (!group.value.visual.length && !group.value.rest.length) return null;
    return (
      <div class="message-attachments" ref={container}>
        {group.value.visual.length > 0 && <ImageGallery images={group.value.visual} />}
        {group.value.rest.length > 0 && (
          <div class="attachment-cards">
            {group.value.rest.map((item) =>
              item.source === 'location' ||
              item.name === 'location.json' ||
              item.source === 'contact' ||
              /\.vcf$/i.test(item.name) ? (
                <SharedMessageCard
                  key={item.id}
                  item={item}
                  selected={drawer.value.selectedId === item.id}
                />
              ) : attachmentKind(item.mimeType ?? '', item.name) === 'audio' ? (
                <AudioPlayer
                  key={item.id}
                  item={item}
                  selected={drawer.value.selectedId === item.id}
                />
              ) : (
                <DocumentCard
                  key={item.id}
                  item={item}
                  selected={drawer.value.selectedId === item.id}
                  loadDocument={loadDocument.value}
                  onOpen={(trigger) => drawer.value.open(item.id, trigger)}
                />
              ),
            )}
          </div>
        )}
      </div>
    );
  };
});
