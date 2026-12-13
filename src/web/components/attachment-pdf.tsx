import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { lengthStyle, setter, onChanges, defineView } from '../lib/view';
import { computed, shallowRef, type ShallowRef } from 'vue';
import { FileText, Minus, Plus } from '../design/icons';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { localPreviewUrl, ownedArtifactUrl } from '../lib/attachment-url';
import { Button, Toggle, ToggleGroup } from '../design/ui';
import { PreviewLoading } from './attachment-status';
export type PreviewPdfDocument = Pick<PDFDocumentProxy, 'numPages' | 'getPage'>;
export type PreviewPdfLoading = {
  promise: Promise<PreviewPdfDocument>;
  destroy(): Promise<void>;
};
type LoadPdf = (url: string, signal: AbortSignal) => Promise<PreviewPdfLoading>;
export const loadPreviewPdf: LoadPdf = async (url, signal) => {
  if (!ownedArtifactUrl(url) && !localPreviewUrl(url)) throw new Error(mediaText.invalidPdfSource);
  if (typeof Worker === 'undefined') throw new Error(mediaText.pdfWorkerUnavailable);
  const [pdf, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  signal.throwIfAborted();
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  return pdf.getDocument({
    url,
    verbosity: 0,
    enableXfa: false,
    useWasm: false,
    useWorkerFetch: false,
    maxImageSize: 16_777_216,
    canvasMaxAreaInBytes: 67_108_864,
  });
};
export const PdfPage = defineView(function PdfPage(props: {
  document: PreviewPdfDocument;
  number: number;
  width: number;
  height?: number;
  zoom?: number;
  scrollRoot?: ShallowRef<HTMLDivElement | null>;
  onError(): void;
  onRendered?(): void;
}) {
  const zoom = computed(() => props.zoom ?? 1);
  const element = shallowRef<HTMLDivElement | null>(null);
  const canvas = shallowRef<HTMLCanvasElement | null>(null);
  const page = shallowRef<{
    source: PDFPageProxy;
    width: number;
    height: number;
  } | null>(null);

  const visible = shallowRef(!props.scrollRoot);

  const loading = shallowRef(true);

  onChanges(
    () => [props.document, props.number, props.onError],
    () => {
      let active = true;
      page.value = null;
      loading.value = true;
      void props.document
        .getPage(props.number)
        .then((source) => {
          if (!active) return;
          const viewport = source.getViewport({
            scale: 1,
          });
          if (
            !Number.isFinite(viewport.width) ||
            !Number.isFinite(viewport.height) ||
            !(viewport.width > 0 && viewport.height > 0)
          )
            throw new Error(mediaText.invalidPdfPage);
          page.value = {
            source,
            width: viewport.width,
            height: viewport.height,
          };
        })
        .catch(() => {
          if (active) props.onError();
        });
      return () => {
        active = false;
      };
    },
  );
  onChanges(
    () => [props.scrollRoot],
    () => {
      if (!props.scrollRoot || !element.value || typeof IntersectionObserver === 'undefined') {
        visible.value = true;
        return;
      }
      const observer = new IntersectionObserver(
        (entries) => {
          visible.value = entries.some((entry) => entry.isIntersecting);
        },
        {
          root: props.scrollRoot.value,
          rootMargin: '100% 0px',
        },
      );
      observer.observe(element.value);
      return () => observer.disconnect();
    },
  );
  const original = computed(
    () =>
      page.value ?? {
        width: 612,
        height: 792,
      },
  );
  const scale = computed(
    () =>
      Math.min(
        Math.max(props.width - 24, 1) / original.value.width,
        props.height === undefined
          ? Infinity
          : Math.max(props.height - 24, 1) / original.value.height,
      ) * zoom.value,
  );
  const displayWidth = computed(() => original.value.width * scale.value);
  const displayHeight = computed(() => original.value.height * scale.value);
  onChanges(
    () => [page.value, visible.value, scale.value, props.onError, props.onRendered],
    () => {
      const target = canvas.value;
      const activePage = page.value;
      if (!activePage || !visible.value || !target) return;
      let active = true;
      let rendering: RenderTask | undefined;
      loading.value = true;
      void (async () => {
        try {
          const viewport = activePage.source.getViewport({
            scale: scale.value,
          });
          const density = Math.min(
            window.devicePixelRatio || 1,
            2,
            Math.sqrt(8_388_608 / (viewport.width * viewport.height)),
            8192 / Math.max(viewport.width, viewport.height),
          );
          const context = target.getContext('2d');
          if (!context) throw new Error(mediaText.pdfCanvasUnavailable);
          target.width = Math.max(1, Math.floor(viewport.width * density));
          target.height = Math.max(1, Math.floor(viewport.height * density));
          rendering = activePage.source.render({
            canvas: target,
            canvasContext: context,
            viewport,
            transform: density === 1 ? undefined : [density, 0, 0, density, 0, 0],
          });
          await rendering.promise;
          if (!active) return;
          loading.value = false;
          props.onRendered?.();
        } catch {
          if (active) props.onError();
        }
      })();
      return () => {
        active = false;
        rendering?.cancel();
        target.width = 0;
        target.height = 0;
        activePage.source.cleanup();
      };
    },
  );
  return () => (
    <div
      class="attachment-pdf-page"
      ref={element}
      aria-busy={visible.value && loading.value}
      style={
        props.scrollRoot
          ? {
              width: lengthStyle(displayWidth.value),
              height: lengthStyle(displayHeight.value),
            }
          : undefined
      }
    >
      {loading.value && visible.value && (
        <span class="attachment-pdf-loading" role="status">
          {mediaText.loadingPage}
        </span>
      )}
      <canvas
        key={scale.value}
        ref={canvas}
        width={0}
        height={0}
        role="img"
        aria-label={mediaText.pdfPageValue(String(props.number))}
        hidden={!visible.value || loading.value}
        style={{
          width: lengthStyle(displayWidth.value),
          height: lengthStyle(displayHeight.value),
        }}
      />
    </div>
  );
});
const PdfPreview = defineView(function PdfPreview(props: {
  url: string;
  onDetail(detail: string): void;
  loadDocument?: LoadPdf;
}) {
  const loadDocument = computed(() => props.loadDocument ?? loadPreviewPdf);
  const scroll = shallowRef<HTMLDivElement | null>(null);
  const document = shallowRef<PreviewPdfDocument | null>(null);

  const size = shallowRef({
    width: 720,
    height: 600,
  });
  const fit = shallowRef<'page' | 'width'>('width');

  const zoom = shallowRef(1);
  const setZoom = setter(zoom);
  const failed = shallowRef(false);

  const attempt = shallowRef(0);
  const setAttempt = setter(attempt);
  const safe = computed(() => ownedArtifactUrl(props.url) || localPreviewUrl(props.url));
  onChanges(
    () => [props.url, safe.value, attempt.value, loadDocument.value, props.onDetail],
    () => {
      if (!safe.value) return;
      const controller = new AbortController();
      let task: PreviewPdfLoading | undefined;
      document.value = null;
      fit.value = 'width';
      setZoom(1);
      failed.value = false;
      void (async () => {
        try {
          const loading = await loadDocument.value(props.url, controller.signal);
          if (controller.signal.aborted) {
            void loading.promise.catch(() => {});
            await loading.destroy();
            return;
          }
          task = loading;
          const pdf = await loading.promise;
          if (controller.signal.aborted) return;
          document.value = pdf;
          props.onDetail(`${pdf.numPages} ${pdf.numPages === 1 ? 'page' : 'pages'}`);
        } catch {
          if (!controller.signal.aborted) failed.value = true;
        }
      })();
      return () => {
        controller.abort();
        void task?.destroy().catch(() => {});
      };
    },
  );
  onChanges(
    () => [document.value, failed.value],
    () => {
      const element = scroll.value;
      if (!element) return;
      let frame = 0;
      const resize = () => {
        const { clientWidth: width, clientHeight: height } = element;
        if (width && height && (size.value.width !== width || size.value.height !== height))
          size.value = { width, height };
      };
      const schedule = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(resize);
      };
      resize();
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule);
      observer?.observe(element);
      if (!observer) window.addEventListener('resize', schedule);
      return () => {
        observer?.disconnect();
        window.removeEventListener('resize', schedule);
        cancelAnimationFrame(frame);
      };
    },
  );
  const fail = () => {
    failed.value = true;
  };
  return () => {
    function fitTo(value: 'page' | 'width') {
      fit.value = value;
      setZoom(1);
    }
    const pdf = document.value;
    if (!safe.value) return <div role="status">{commonText.previewUnavailable}</div>;
    return (
      <div class="attachment-pdf-preview">
        {failed.value ? (
          <div class="artifact-empty" role="status">
            <FileText size={32} aria-hidden="true" />
            <span>{mediaText.pdfPreviewUnavailable}</span>
            <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
              {commonText.tryAgain}
            </Button>
          </div>
        ) : pdf ? (
          <>
            <div
              class="attachment-pdf-scroll"
              ref={scroll}
              tabindex={0}
              role="region"
              aria-label={mediaText.pdfDocument}
              data-artifact-scroll=""
            >
              <div class="attachment-pdf-pages">
                {Array.from(
                  {
                    length: pdf.numPages,
                  },
                  (_, index) => (
                    <PdfPage
                      key={index + 1}
                      document={pdf}
                      number={index + 1}
                      width={Math.max(1, size.value.width - 24)}
                      height={
                        fit.value === 'page' ? Math.max(1, size.value.height - 88) : undefined
                      }
                      zoom={zoom.value}
                      scrollRoot={scroll}
                      onError={fail}
                    />
                  ),
                )}
              </div>
            </div>
            <div class="artifact-zoom" role="group" aria-label={mediaText.pdfView}>
              <ToggleGroup
                className="artifact-zoom-fit"
                aria-label={mediaText.fit}
                value={zoom.value === 1 ? [fit.value] : []}
                onValueChange={([value]) => fitTo(value ?? fit.value)}
              >
                <Toggle value="page" render={<Button variant="ghost" size="sm" />}>
                  {mediaText.fitPage}
                </Toggle>
                <Toggle value="width" render={<Button variant="ghost" size="sm" />}>
                  {mediaText.fitWidth}
                </Toggle>
              </ToggleGroup>
              <span class="artifact-zoom-divider" aria-hidden="true" />
              <Button
                variant="ghost"
                size="icon"
                aria-label={mediaText.zoomOut}
                disabled={zoom.value <= 0.25}
                onClick={() => setZoom((value) => Math.max(0.25, value - 0.25))}
              >
                <Minus size={16} aria-hidden="true" />
              </Button>
              <span class="artifact-zoom-value">{Math.round(zoom.value * 100)}%</span>
              <Button
                variant="ghost"
                size="icon"
                aria-label={mediaText.zoomIn}
                disabled={zoom.value >= 4}
                onClick={() => setZoom((value) => Math.min(4, value + 0.25))}
              >
                <Plus size={16} aria-hidden="true" />
              </Button>
            </div>
          </>
        ) : (
          <PreviewLoading />
        )}
      </div>
    );
  };
});
export default PdfPreview;
