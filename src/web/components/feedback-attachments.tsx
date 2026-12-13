import { feedbackText } from '../strings/feedback';
import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { lengthStyle, setter, onChanges, onMount, defineView } from '../lib/view';
import { computed, shallowRef, useId } from 'vue';
import { Tooltip } from '../design/tooltip';
import {
  FileJson,
  FileSpreadsheet,
  FileText,
  Hand,
  Highlighter,
  MessageSquare,
  MousePointer2,
  Minus,
  PenLine,
  Plus,
  Pencil,
  Redo2,
  Square,
  Trash2,
  Undo2,
  X,
} from '../design/icons';
import { feedbackLimits } from '../../shared/feedback';
import {
  feedbackAnnotationColors as annotationColors,
  type FeedbackAnnotationColor as AnnotationColor,
  type FeedbackAttachment,
  type FeedbackCommentMark as CommentMark,
  type FeedbackDrawingMark as DrawingMark,
  type FeedbackMark as Mark,
  type FeedbackPoint as Point,
} from '../lib/feedback-attachment';
import {
  AlertDialog,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Toggle,
  ToggleGroup,
} from '../design/ui';
import { isPrimaryModifier } from '../lib/navigation';
type Bounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};
type Corner = 'nw' | 'ne' | 'sw' | 'se';
const resizeCorners: {
  corner: Corner;
  label: string;
}[] = [
  {
    corner: 'nw',
    label: mediaText.topLeft,
  },
  {
    corner: 'ne',
    label: mediaText.topRight,
  },
  {
    corner: 'sw',
    label: mediaText.bottomLeft,
  },
  {
    corner: 'se',
    label: mediaText.bottomRight,
  },
];
function commentLayout(
  context: CanvasRenderingContext2D,
  mark: CommentMark,
  bounds: {
    width: number;
    height: number;
  },
) {
  const padding = mark.fontSize * 0.7;
  const lineHeight = mark.fontSize * 1.4;
  const maxWidth = Math.min(bounds.width, mark.width ?? mark.fontSize * 22);
  const textWidth = maxWidth - padding * 2;
  context.font = `${mark.fontSize}px system-ui, sans-serif`;
  const lines: string[] = [];
  for (const paragraph of mark.text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/)) {
      const candidate = line ? `${line} ${word}` : word;
      if (context.measureText(candidate).width <= textWidth) {
        line = candidate;
        continue;
      }
      if (line) lines.push(line);
      line = '';
      for (const character of word) {
        if (line && context.measureText(line + character).width > textWidth) {
          lines.push(line);
          line = '';
        }
        line += character;
      }
    }
    lines.push(line);
  }
  const width = Math.min(
    maxWidth,
    Math.max(mark.fontSize * 3, ...lines.map((line) => context.measureText(line).width)) +
      padding * 2,
  );
  const height = lines.length * lineHeight + padding * 2;
  return {
    x: Math.max(0, Math.min(mark.point.x, bounds.width - width)),
    y: Math.max(0, Math.min(mark.point.y, bounds.height - height)),
    width,
    height,
    padding,
    lineHeight,
    lines,
    fits:
      height <= bounds.height &&
      lines.every((line) => context.measureText(line).width <= textWidth),
  };
}
function markBounds(
  context: CanvasRenderingContext2D,
  mark: Mark,
  canvas: HTMLCanvasElement,
): Bounds {
  if (mark.tool === 'comment') return commentLayout(context, mark, canvas);
  if (mark.tool === 'redact')
    return {
      x: Math.min(mark.from.x, mark.to.x),
      y: Math.min(mark.from.y, mark.to.y),
      width: Math.abs(mark.to.x - mark.from.x),
      height: Math.abs(mark.to.y - mark.from.y),
    };
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const point of mark.points) {
    left = Math.min(left, point.x);
    top = Math.min(top, point.y);
    right = Math.max(right, point.x);
    bottom = Math.max(bottom, point.y);
  }
  return {
    x: left - mark.width / 2,
    y: top - mark.width / 2,
    width: right - left + mark.width,
    height: bottom - top + mark.width,
  };
}
function hitMark(
  context: CanvasRenderingContext2D,
  mark: Mark,
  canvas: HTMLCanvasElement,
  point: Point,
  tolerance: number,
) {
  if (mark.tool === 'redact' || mark.tool === 'comment') {
    const box = markBounds(context, mark, canvas);
    return (
      point.x >= box.x - tolerance &&
      point.x <= box.x + box.width + tolerance &&
      point.y >= box.y - tolerance &&
      point.y <= box.y + box.height + tolerance
    );
  }
  return mark.points.some((from, index) => {
    const to = mark.points[index + 1] ?? from;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const length = dx * dx + dy * dy;
    const fraction = length
      ? Math.max(0, Math.min(1, ((point.x - from.x) * dx + (point.y - from.y) * dy) / length))
      : 0;
    return (
      Math.hypot(point.x - from.x - fraction * dx, point.y - from.y - fraction * dy) <=
      mark.width / 2 + tolerance
    );
  });
}
function translateMark(
  context: CanvasRenderingContext2D,
  mark: Mark,
  canvas: HTMLCanvasElement,
  delta: Point,
): Mark {
  const box = markBounds(context, mark, canvas);
  const dx = Math.max(
    -Math.max(0, box.x),
    Math.min(delta.x, canvas.width - Math.min(canvas.width, box.x + box.width)),
  );
  const dy = Math.max(
    -Math.max(0, box.y),
    Math.min(delta.y, canvas.height - Math.min(canvas.height, box.y + box.height)),
  );
  if (!dx && !dy) return mark;
  const move = (point: Point) => ({
    x: point.x + dx,
    y: point.y + dy,
  });
  if (mark.tool === 'comment')
    return {
      ...mark,
      point: {
        x: box.x + dx,
        y: box.y + dy,
      },
    };
  if (mark.tool === 'redact')
    return {
      ...mark,
      from: move(mark.from),
      to: move(mark.to),
    };
  return {
    ...mark,
    points: mark.points.map(move),
  };
}
function resizeMark(
  context: CanvasRenderingContext2D,
  mark: Mark,
  canvas: HTMLCanvasElement,
  corner: Corner,
  delta: Point,
  minimum: number,
): Mark {
  const box = markBounds(context, mark, canvas);
  const east = corner.includes('e');
  const south = corner.includes('s');
  const anchor = {
    x: east ? box.x : box.x + box.width,
    y: south ? box.y : box.y + box.height,
  };
  const maxWidth = east
    ? Math.max(canvas.width, box.x + box.width) - anchor.x
    : anchor.x - Math.min(0, box.x);
  const maxHeight = south
    ? Math.max(canvas.height, box.y + box.height) - anchor.y
    : anchor.y - Math.min(0, box.y);
  const horizontal = east ? delta.x : -delta.x;
  const vertical = south ? delta.y : -delta.y;
  if (mark.tool === 'redact') {
    const width = Math.max(
      Math.min(minimum, box.width),
      Math.min(box.width + horizontal, maxWidth),
    );
    const height = Math.max(
      Math.min(minimum, box.height),
      Math.min(box.height + vertical, maxHeight),
    );
    if (width === box.width && height === box.height) return mark;
    const from = {
      x: east ? anchor.x : anchor.x - width,
      y: south ? anchor.y : anchor.y - height,
    };
    return {
      ...mark,
      from,
      to: {
        x: from.x + width,
        y: from.y + height,
      },
    };
  }
  const minScale = Math.min(
    1,
    Math.max(
      (mark.tool === 'pen' ? minimum / 12 : minimum) / box.width,
      (mark.tool === 'pen' ? minimum / 12 : minimum) / box.height,
      mark.tool === 'comment' ? (minimum * 5) / 6 / mark.fontSize : 0,
    ),
  );
  const desired =
    1 +
    (horizontal * box.width + vertical * box.height) /
      (box.width * box.width + box.height * box.height);
  let scale = Math.max(minScale, Math.min(desired, maxWidth / box.width, maxHeight / box.height));
  if (scale === 1) return mark;
  if (mark.tool !== 'comment')
    return {
      ...mark,
      points: mark.points.map((point) => ({
        x: anchor.x + (point.x - anchor.x) * scale,
        y: anchor.y + (point.y - anchor.y) * scale,
      })),
      width: mark.width * scale,
    };
  for (let attempt = 0; attempt < 4; attempt++) {
    const next = {
      ...mark,
      fontSize: mark.fontSize * scale,
      width: box.width * scale,
    };
    const note = commentLayout(context, next, canvas);
    if (note.fits && note.width <= maxWidth && note.height <= maxHeight)
      return {
        ...next,
        point: {
          x: east ? anchor.x : anchor.x - note.width,
          y: south ? anchor.y : anchor.y - note.height,
        },
      };
    scale *= Math.min(maxWidth / note.width, maxHeight / note.height) * 0.999;
    if (scale < minScale) break;
  }
  return mark;
}
function useImageUrl(source: () => File) {
  const file = computed(source);
  const image = shallowRef<{
    file: File;
    url: string;
  }>();

  onChanges(
    () => [file.value],
    () => {
      const url = URL.createObjectURL(file.value);
      image.value = {
        file: file.value,
        url,
      };
      return () => URL.revokeObjectURL(url);
    },
  );
  return computed(() => (image.value?.file === file.value ? image.value.url : undefined));
}
function paint(canvas: HTMLCanvasElement, image: HTMLImageElement, marks: Mark[]) {
  const context = canvas.getContext('2d');
  if (!context) throw new Error(feedbackText.imageEditingIsUnavailableInThisBrowser);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0);
  for (const mark of marks) {
    context.save();
    if (mark.tool === 'redact') {
      const x = Math.floor(Math.min(mark.from.x, mark.to.x));
      const y = Math.floor(Math.min(mark.from.y, mark.to.y));
      context.fillStyle = '#000000';
      context.fillRect(
        x,
        y,
        Math.ceil(Math.max(mark.from.x, mark.to.x)) - x,
        Math.ceil(Math.max(mark.from.y, mark.to.y)) - y,
      );
    } else if (mark.tool === 'comment') {
      const note = commentLayout(context, mark, canvas);
      context.fillStyle = mark.color.paper;
      context.fillRect(note.x, note.y, note.width, note.height);
      context.fillStyle = mark.color.ink;
      context.fillRect(note.x, note.y, mark.fontSize * 0.2, note.height);
      context.fillStyle = '#1f2937';
      context.textBaseline = 'top';
      note.lines.forEach((line, index) =>
        context.fillText(
          line,
          note.x + note.padding,
          note.y + note.padding + index * note.lineHeight,
        ),
      );
    } else {
      context.globalAlpha = mark.tool === 'pen' ? 1 : 0.4;
      context.strokeStyle = mark.color.ink;
      context.fillStyle = mark.color.ink;
      context.lineWidth = mark.width;
      context.lineCap = 'round';
      context.lineJoin = 'round';
      context.beginPath();
      if (
        mark.points.every((point) => point.x === mark.points[0].x && point.y === mark.points[0].y)
      ) {
        context.arc(mark.points[0].x, mark.points[0].y, mark.width / 2, 0, 2 * Math.PI);
        context.fill();
      } else {
        context.moveTo(mark.points[0].x, mark.points[0].y);
        for (const point of mark.points.slice(1)) context.lineTo(point.x, point.y);
        context.stroke();
      }
    }
    context.restore();
  }
}
async function encodeImage(canvas: HTMLCanvasElement, name: string) {
  const encode = (target: HTMLCanvasElement, type: string, quality?: number) =>
    new Promise<Blob>((resolve, reject) =>
      target.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error(feedbackText.couldntSaveThisImage))),
        type,
        quality,
      ),
    );
  let blob = await encode(canvas, 'image/png');
  if (blob.size > feedbackLimits.attachmentBytes) {
    const opaque = document.createElement('canvas');
    opaque.width = canvas.width;
    opaque.height = canvas.height;
    const context = opaque.getContext('2d');
    if (!context) throw new Error(feedbackText.couldntSaveThisImage);
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, opaque.width, opaque.height);
    context.drawImage(canvas, 0, 0);
    for (const quality of [0.9, 0.75, 0.6, 0.45]) {
      blob = await encode(opaque, 'image/jpeg', quality);
      if (blob.size <= feedbackLimits.attachmentBytes) break;
    }
  }
  if (blob.size > feedbackLimits.attachmentBytes)
    throw new Error(feedbackText.theEditedImageIsLargerThan2Mb);
  const base = name
    .replace(/\.[^.]*$/, '')
    .replace(/[/\\\u0000-\u001f]/g, '-')
    .slice(0, 150);
  return new File([blob], `${base || 'screenshot'}.${blob.type === 'image/png' ? 'png' : 'jpg'}`, {
    type: blob.type,
  });
}
const AttachmentEditor = defineView(function AttachmentEditor(props: {
  attachment: FeedbackAttachment;
  disabled: boolean;
  onClose(): void;
  onSave(attachment: FeedbackAttachment): boolean;
}) {
  const file = computed(() => props.attachment.image?.original ?? props.attachment.file);
  const url = useImageUrl(() => file.value);
  const description = useId();
  const canvas = shallowRef<HTMLCanvasElement | null>(null);
  const stage = shallowRef<HTMLDivElement | null>(null);
  const commentEditor = shallowRef<HTMLDivElement | null>(null);
  const commentInput = shallowRef<HTMLTextAreaElement | null>(null);
  const image = shallowRef<HTMLImageElement | null>(null);
  const marks = shallowRef<Mark[]>(props.attachment.image?.marks ?? []);
  const savedMarks = shallowRef(JSON.stringify(marks.value));
  const history = shallowRef<Mark[][]>([]);
  const future = shallowRef<Mark[][]>([]);
  const drawing = shallowRef<{
    pointer: number;
    mark: DrawingMark;
  } | null>(null);
  const moving = shallowRef<{
    pointer: number;
    index: number;
    from: Point;
    original: Mark;
    mark: Mark;
    moved: boolean;
    corner?: Corner;
  } | null>(null);
  const pan = shallowRef<{
    pointer: number;
    from: Point;
    scroll: Point;
  } | null>(null);
  const zoomAnchor = shallowRef<{
    image: Point;
    viewport: Point;
  } | null>(null);
  const zoomValue = shallowRef(1);
  const toolColors = shallowRef<Partial<Record<Mark['tool'], AnnotationColor>>>({
    highlight: annotationColors[0],
    pen: annotationColors[4],
    comment: annotationColors[0],
  });
  const mounted = shallowRef(true);
  const tool = shallowRef<Mark['tool'] | 'move'>('highlight');

  const selectedMark = shallowRef<number>();
  const setSelectedMark = setter(selectedMark);
  const movePreview = shallowRef<{
    index: number;
    mark: Mark;
    corner?: Corner;
  }>();

  const color = shallowRef<AnnotationColor>(annotationColors[0]);

  const draft = shallowRef<{
    mark: CommentMark;
    index?: number;
  }>();
  const setDraft = setter(draft);
  const editorPosition = shallowRef<Point>({
    x: 0,
    y: 0,
  });

  const ready = shallowRef(false);

  const zoom = shallowRef(1);

  const spaceHeld = shallowRef(false);

  const panMode = shallowRef(false);

  const panning = shallowRef(false);

  const scroll = shallowRef<Point>({
    x: 0,
    y: 0,
  });

  const fit = shallowRef<{
    width: number;
    height: number;
    areaWidth: number;
    areaHeight: number;
  }>();
  const setFit = setter(fit);
  const historySize = shallowRef(0);

  const futureSize = shallowRef(0);

  const discard = shallowRef<'editor' | 'comment'>();
  const setDiscard = setter(discard);
  const saving = shallowRef(false);

  const error = shallowRef('');

  const locked = computed(() => props.disabled || saving.value || !ready.value);
  const dirty = computed(() => JSON.stringify(marks.value) !== savedMarks.value);
  const draftChanged = computed(
    () =>
      !!draft.value &&
      (draft.value.index === undefined
        ? !!draft.value.mark.text.trim()
        : JSON.stringify(draft.value.mark) !== JSON.stringify(marks.value[draft.value.index])),
  );
  const fitted = computed(
    () =>
      fit.value && {
        width: fit.value.width * zoom.value,
        height: fit.value.height * zoom.value,
        areaWidth: Math.max(fit.value.areaWidth, fit.value.width * zoom.value),
        areaHeight: Math.max(fit.value.areaHeight, fit.value.height * zoom.value),
      },
  );
  const fitScale = computed(() =>
    fit.value && canvas.value ? fit.value.width / canvas.value.width : 1,
  );
  const minZoom = computed(() => Math.min(1, 0.25 / fitScale.value));
  const maxZoom = computed(() => Math.max(1, 4 / fitScale.value));
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
    };
  });
  onChanges(
    () => [draftChanged.value],
    () => {
      const beforeUnload = (event: BeforeUnloadEvent) => {
        if (
          draftChanged.value ||
          JSON.stringify(marks.value) !== savedMarks.value ||
          drawing.value ||
          moving.value?.moved
        ) {
          event.preventDefault();
          event.returnValue = '';
        }
      };
      window.addEventListener('beforeunload', beforeUnload);
      return () => window.removeEventListener('beforeunload', beforeUnload);
    },
  );
  onChanges(
    () => [url.value],
    () => {
      if (!url.value) return;
      let active = true;
      const source = new Image();
      source.onload = () => {
        if (!active || !canvas.value) return;
        if (
          source.naturalWidth > 16_384 ||
          source.naturalHeight > 16_384 ||
          source.naturalWidth * source.naturalHeight > 32_000_000
        ) {
          error.value = mediaText.thisImageIsTooLargeToEdit;
          return;
        }
        try {
          canvas.value.width = source.naturalWidth;
          canvas.value.height = source.naturalHeight;
          image.value = source;
          paint(canvas.value, source, marks.value);
          ready.value = true;
        } catch {
          error.value = mediaText.couldntOpenThisImageForEditingYour;
        }
      };
      source.onerror = () => {
        if (active) error.value = mediaText.couldntOpenThisImageYourOriginalIs;
      };
      source.src = url.value;
      return () => {
        active = false;
        image.value = null;
      };
    },
  );
  onChanges(
    () => [ready.value],
    () => {
      const area = stage.value;
      const target = canvas.value;
      if (!ready.value || !area || !target) return;
      const fit = () => {
        if (!area.clientWidth || !area.clientHeight) return;
        const scale = Math.min(area.clientWidth / target.width, area.clientHeight / target.height);
        const next = {
          width: target.width * scale,
          height: target.height * scale,
          areaWidth: area.clientWidth,
          areaHeight: area.clientHeight,
        };
        setFit((current) =>
          current?.width === next.width &&
          current.height === next.height &&
          current.areaWidth === next.areaWidth &&
          current.areaHeight === next.areaHeight
            ? current
            : next,
        );
      };
      fit();
      const observer = new ResizeObserver(fit);
      observer.observe(area);
      return () => observer.disconnect();
    },
  );
  onChanges(
    () => [fitted.value],
    () => {
      const area = stage.value;
      const anchor = zoomAnchor.value;
      if (!area || !fitted.value || !anchor) return;
      area.scrollLeft = Math.max(
        0,
        Math.min(
          fitted.value.areaWidth - area.clientWidth,
          (fitted.value.areaWidth - fitted.value.width) / 2 +
            anchor.image.x * fitted.value.width -
            anchor.viewport.x,
        ),
      );
      area.scrollTop = Math.max(
        0,
        Math.min(
          fitted.value.areaHeight - area.clientHeight,
          (fitted.value.areaHeight - fitted.value.height) / 2 +
            anchor.image.y * fitted.value.height -
            anchor.viewport.y,
        ),
      );
      zoomAnchor.value = null;
      scroll.value = {
        x: area.scrollLeft,
        y: area.scrollTop,
      };
    },
  );
  onChanges(
    () => [fitted.value, locked.value, draft.value],
    () => {
      const area = stage.value;
      if (!area) return;
      const wheel = (event: WheelEvent) => {
        if (
          (!event.metaKey && !event.ctrlKey) ||
          event.target instanceof HTMLTextAreaElement ||
          event.target instanceof HTMLInputElement
        )
          return;
        event.preventDefault();
        event.stopPropagation();
        const delta =
          event.deltaY *
          (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? area.clientHeight : 1);
        changeZoom(zoomValue.value * Math.exp(-delta * 0.005), {
          x: event.clientX,
          y: event.clientY,
        });
      };
      area.addEventListener('wheel', wheel, {
        passive: false,
      });
      return () => area.removeEventListener('wheel', wheel);
    },
  );
  onMount(() => {
    const release = () => {
      spaceHeld.value = false;
      endPan();
    };
    window.addEventListener('blur', release);
    return () => window.removeEventListener('blur', release);
  });
  onChanges(
    () => [draft.value, fitted.value, scroll.value],
    () => {
      const editor = commentEditor.value;
      const target = canvas.value;
      const area = stage.value;
      if (!draft.value || !fitted.value || !editor || !target || !area) return;
      const x =
        (fitted.value.areaWidth - fitted.value.width) / 2 +
        (draft.value.mark.point.x / target.width) * fitted.value.width;
      const y =
        (fitted.value.areaHeight - fitted.value.height) / 2 +
        (draft.value.mark.point.y / target.height) * fitted.value.height;
      editorPosition.value = {
        x: Math.max(
          area.scrollLeft,
          Math.min(x, area.scrollLeft + area.clientWidth - editor.offsetWidth),
        ),
        y: Math.max(
          area.scrollTop,
          Math.min(y, area.scrollTop + area.clientHeight - editor.offsetHeight),
        ),
      };
    },
  );
  onChanges(
    () => [!!draft.value],
    () => {
      if (draft.value)
        commentInput.value?.focus({
          preventScroll: true,
        });
    },
  );
  function changeTool(next: typeof tool.value) {
    panMode.value = false;
    tool.value = next;
    if (next !== 'move' && next !== 'comment') setSelectedMark(undefined);
    if (next !== 'move' && toolColors.value[next]) color.value = toolColors.value[next]!;
    canvas.value?.focus({
      preventScroll: true,
    });
  }
  function changeZoom(value: number, pointer?: Point) {
    const area = stage.value;
    const target = canvas.value;
    if (
      locked.value ||
      draft.value ||
      drawing.value ||
      moving.value ||
      pan.value ||
      !area ||
      !target ||
      !fitted.value
    )
      return;
    const next = Math.max(minZoom.value, Math.min(maxZoom.value, value));
    if (next === zoomValue.value) return;
    const viewport = area.getBoundingClientRect();
    const screen = pointer ?? {
      x: viewport.left + area.clientWidth / 2,
      y: viewport.top + area.clientHeight / 2,
    };
    const rect = target.getBoundingClientRect();
    zoomAnchor.value = {
      image: {
        x: Math.max(0, Math.min(1, (screen.x - rect.left) / rect.width)),
        y: Math.max(0, Math.min(1, (screen.y - rect.top) / rect.height)),
      },
      viewport: {
        x: screen.x - viewport.left,
        y: screen.y - viewport.top,
      },
    };
    zoomValue.value = next;
    zoom.value = next;
    target.focus({
      preventScroll: true,
    });
  }
  function beginPan(event: PointerEvent) {
    const area = stage.value;
    if (
      locked.value ||
      draft.value ||
      drawing.value ||
      moving.value ||
      pan.value ||
      !area ||
      event.isPrimary === false ||
      (event.button !== 0 && event.button !== 1) ||
      (area.scrollWidth <= area.clientWidth && area.scrollHeight <= area.clientHeight)
    )
      return;
    event.preventDefault();
    event.stopPropagation();
    pan.value = {
      pointer: event.pointerId,
      from: {
        x: event.clientX,
        y: event.clientY,
      },
      scroll: {
        x: area.scrollLeft,
        y: area.scrollTop,
      },
    };
    panning.value = true;
    canvas.value?.focus({
      preventScroll: true,
    });
    area.setPointerCapture(event.pointerId);
  }
  function movePan(event: PointerEvent) {
    const current = pan.value;
    if (!current || current.pointer !== event.pointerId || locked.value) return;
    event.preventDefault();
    event.stopPropagation();
    const area = event.currentTarget as HTMLDivElement;
    area.scrollLeft = current.scroll.x - event.clientX + current.from.x;
    area.scrollTop = current.scroll.y - event.clientY + current.from.y;
    scroll.value = {
      x: area.scrollLeft,
      y: area.scrollTop,
    };
  }
  function endPan(cancel = false) {
    const current = pan.value;
    const area = stage.value;
    pan.value = null;
    panning.value = false;
    if (!current || !area) return;
    if (cancel) {
      area.scrollLeft = current.scroll.x;
      area.scrollTop = current.scroll.y;
      scroll.value = current.scroll;
    }
    if (area.hasPointerCapture(current.pointer)) area.releasePointerCapture(current.pointer);
  }
  return () => {
    const activeFitted = fitted.value;
    const activeDraft = draft.value;
    function redraw() {
      if (canvas.value && image.value)
        paint(canvas.value, image.value, [
          ...marks.value.map((mark, index) =>
            moving.value?.index === index ? moving.value.mark : mark,
          ),
          ...(drawing.value ? [drawing.value.mark] : []),
        ]);
    }
    function position(
      target: HTMLCanvasElement,
      event: {
        clientX: number;
        clientY: number;
      },
    ): Point {
      const rect = target.getBoundingClientRect();
      return {
        x: Math.max(
          0,
          Math.min(target.width, ((event.clientX - rect.left) / rect.width) * target.width),
        ),
        y: Math.max(
          0,
          Math.min(target.height, ((event.clientY - rect.top) / rect.height) * target.height),
        ),
      };
    }
    function move(event: PointerEvent) {
      if (moving.value) {
        const current = moving.value;
        const target = canvas.value;
        const context = target?.getContext('2d');
        if (
          locked.value ||
          current.pointer !== event.pointerId ||
          !target ||
          !context ||
          !activeFitted
        )
          return;
        const point = position(target, event);
        const delta = {
          x: point.x - current.from.x,
          y: point.y - current.from.y,
        };
        if (
          !current.moved &&
          Math.hypot(delta.x, delta.y) < (3 * target.width) / activeFitted.width
        )
          return;
        current.moved = true;
        current.mark = current.corner
          ? resizeMark(
              context,
              current.original,
              target,
              current.corner,
              delta,
              (12 * target.width) / activeFitted.width,
            )
          : translateMark(context, current.original, target, delta);
        movePreview.value = {
          index: current.index,
          mark: current.mark,
          corner: current.corner,
        };
        redraw();
        return;
      }
      const current = drawing.value;
      if (locked.value || !current || current.pointer !== event.pointerId) return;
      const samples = event.getCoalescedEvents?.() ?? [];
      for (const sample of [...samples, event]) {
        const point = position(event.currentTarget as HTMLCanvasElement, sample);
        if (current.mark.tool !== 'redact') {
          const previous = current.mark.points.at(-1)!;
          if (point.x !== previous.x || point.y !== previous.y) current.mark.points.push(point);
        } else current.mark.to = point;
      }
      redraw();
    }
    function finish(event: PointerEvent, cancelled = false) {
      if (moving.value?.pointer === event.pointerId) {
        const cancel = cancelled || locked.value || event.type === 'lostpointercapture';
        if (!cancel) move(event);
        const current = moving.value;
        endMove();
        if (!cancel && current.moved && current.mark !== current.original)
          changeMarks(
            marks.value.map((mark, index) => (index === current.index ? current.mark : mark)),
            current.index,
          );
        redraw();
        if (
          !cancel &&
          !current.moved &&
          !current.corner &&
          tool.value === 'comment' &&
          current.original.tool === 'comment'
        )
          openComment(current.original.point, current.index);
        return;
      }
      if (drawing.value?.pointer !== event.pointerId) return;
      if (!cancelled && !locked.value) {
        if (event.type === 'pointerup') move(event);
        const mark = drawing.value.mark;
        if (mark.tool !== 'redact' || (mark.from.x !== mark.to.x && mark.from.y !== mark.to.y))
          changeMarks([...marks.value, mark]);
      }
      drawing.value = null;
      if ((event.currentTarget as HTMLCanvasElement).hasPointerCapture(event.pointerId))
        (event.currentTarget as HTMLCanvasElement).releasePointerCapture(event.pointerId);
      redraw();
    }
    function changeMarks(next: Mark[], selected?: number) {
      history.value.push(marks.value);
      future.value = [];
      marks.value = next;
      setSelectedMark(selected);
      historySize.value = history.value.length;
      futureSize.value = 0;
    }
    function beginMove(event: PointerEvent, index: number, corner?: Corner) {
      const target = canvas.value;
      if (
        locked.value ||
        activeDraft ||
        moving.value ||
        drawing.value ||
        event.button !== 0 ||
        event.isPrimary === false ||
        !target
      )
        return;
      event.preventDefault();
      const mark = marks.value[index];
      moving.value = {
        pointer: event.pointerId,
        index,
        from: position(target, event),
        original: mark,
        mark,
        moved: false,
        corner,
      };
      setSelectedMark(index);
      movePreview.value = {
        index,
        mark,
        corner,
      };
      target.focus({
        preventScroll: true,
      });
      target.setPointerCapture(event.pointerId);
    }
    function endMove() {
      const current = moving.value;
      moving.value = null;
      movePreview.value = undefined;
      if (current && canvas.value?.hasPointerCapture(current.pointer))
        canvas.value.releasePointerCapture(current.pointer);
    }
    function cancelMove() {
      endMove();
      redraw();
    }
    function closeComment() {
      setDraft(undefined);
      canvas.value?.focus({
        preventScroll: true,
      });
    }
    function requestClose(target: 'editor' | 'comment' = 'editor') {
      if (saving.value) return;
      if (
        draftChanged.value ||
        (target === 'editor' && (dirty.value || drawing.value || moving.value?.moved))
      ) {
        setDiscard(target);
        return;
      }
      if (target === 'comment') closeComment();
      else props.onClose();
    }
    function openComment(point: Point, index?: number) {
      const target = canvas.value;
      if (locked.value || activeDraft || moving.value || !target || !activeFitted) return;
      panMode.value = false;
      spaceHeld.value = false;
      const existing = index === undefined ? undefined : marks.value[index];
      const mark: CommentMark =
        existing?.tool === 'comment'
          ? existing
          : {
              tool: 'comment',
              point,
              text: '',
              color: color.value,
              fontSize: Math.min(
                (14 * target.width) / activeFitted.width,
                target.height / 4,
                target.width / 4,
              ),
            };
      color.value = mark.color;
      setDraft({
        mark,
        index,
      });
    }
    const context = canvas.value?.getContext('2d');
    const draftLayout =
      activeDraft && context && canvas.value
        ? commentLayout(
            context,
            {
              ...activeDraft.mark,
              text: activeDraft.mark.text.trim(),
            },
            canvas.value,
          )
        : undefined;
    const selected =
      movePreview.value?.mark ??
      (selectedMark.value === undefined ? undefined : marks.value[selectedMark.value]);
    const selectedBounds =
      selected && context && canvas.value ? markBounds(context, selected, canvas.value) : undefined;
    function saveComment() {
      if (locked.value || !activeDraft || !activeDraft.mark.text.trim() || !draftLayout?.fits)
        return;
      const mark = {
        ...activeDraft.mark,
        text: activeDraft.mark.text.trim(),
      };
      changeMarks(
        activeDraft.index === undefined
          ? [...marks.value, mark]
          : marks.value.map((current, index) => (index === activeDraft.index ? mark : current)),
      );
      closeComment();
      redraw();
    }
    function navigateHistory(redo = false) {
      if (locked.value || activeDraft || drawing.value || moving.value || pan.value) return;
      const from = redo ? future : history;
      const to = redo ? history : future;
      const next = from.value.pop();
      if (!next) return;
      to.value.push(marks.value);
      marks.value = next;
      setSelectedMark(undefined);
      historySize.value = history.value.length;
      futureSize.value = future.value.length;
      redraw();
    }
    function deleteSelected() {
      if (
        locked.value ||
        activeDraft ||
        drawing.value ||
        moving.value ||
        pan.value ||
        panMode.value ||
        spaceHeld.value ||
        selectedMark.value === undefined ||
        (tool.value !== 'move' && tool.value !== 'comment')
      )
        return;
      changeMarks(marks.value.filter((_, index) => index !== selectedMark.value));
      redraw();
      canvas.value?.focus({
        preventScroll: true,
      });
    }
    async function save() {
      if (
        locked.value ||
        activeDraft ||
        drawing.value ||
        moving.value ||
        pan.value ||
        !dirty.value ||
        !canvas.value
      )
        return;
      saving.value = true;
      error.value = '';
      try {
        const result: FeedbackAttachment = marks.value.length
          ? {
              id: props.attachment.id,
              file: await encodeImage(canvas.value, file.value.name),
              image: {
                original: file.value,
                marks: marks.value,
              },
            }
          : {
              id: props.attachment.id,
              file: file.value,
            };
        if (mounted.value && !props.onSave(result))
          error.value = mediaText.theEditedImageExceedsThe4Mb;
      } catch (cause) {
        if (mounted.value)
          error.value = cause instanceof Error ? cause.message : mediaText.couldntSaveThisImage;
      } finally {
        if (mounted.value) saving.value = false;
      }
    }
    return (
      <>
        <Dialog
          open
          onOpenChange={(open, details) => {
            if (open) return;
            if (
              details.reason === 'escape-key' &&
              (pan.value || drawing.value || moving.value || activeDraft)
            ) {
              details.cancel();
              if (pan.value) {
                endPan(true);
                spaceHeld.value = false;
              } else if (drawing.value) {
                const pointer = drawing.value.pointer;
                drawing.value = null;
                if (canvas.value?.hasPointerCapture(pointer))
                  canvas.value.releasePointerCapture(pointer);
                redraw();
              } else if (moving.value) cancelMove();
              else requestClose('comment');
              return;
            }
            requestClose();
          }}
        >
          <DialogContent
            className="feedback-image-dialog"
            aria-describedby={description}
            data-busy={saving.value}
            onPaste={(event) => event.stopPropagation()}
            onDragenter={(event) => {
              event.stopPropagation();
              if (event.dataTransfer!.types.includes('Files')) event.preventDefault();
            }}
            onDragover={(event) => {
              event.stopPropagation();
              if (event.dataTransfer!.types.includes('Files')) event.preventDefault();
            }}
            onDrop={(event) => {
              event.stopPropagation();
              if (event.dataTransfer!.files.length) event.preventDefault();
            }}
            onKeydown={(event) => {
              if (
                event.defaultPrevented ||
                event.isComposing ||
                event.keyCode === 229 ||
                event.target instanceof HTMLTextAreaElement ||
                event.target instanceof HTMLInputElement ||
                (event.target instanceof HTMLElement && event.target.isContentEditable)
              )
                return;
              if (
                (event.key === 'Delete' || event.key === 'Backspace') &&
                !event.isComposing &&
                event.keyCode !== 229 &&
                selectedMark.value !== undefined
              ) {
                event.preventDefault();
                event.stopPropagation();
                deleteSelected();
                return;
              }
              if (
                event.key === ' ' &&
                !(event.target instanceof Element && event.target.closest('button'))
              ) {
                event.preventDefault();
                spaceHeld.value = true;
                return;
              }
              if (
                isPrimaryModifier(event) &&
                !event.altKey &&
                ['+', '=', '-', '_', '0'].includes(event.key)
              ) {
                event.preventDefault();
                event.stopPropagation();
                changeZoom(
                  event.key === '0'
                    ? 1
                    : zoomValue.value * (event.key === '-' || event.key === '_' ? 0.8 : 1.25),
                );
                return;
              }
              if (
                isPrimaryModifier(event) &&
                !event.altKey &&
                (event.key.toLowerCase() === 'z' ||
                  (event.ctrlKey && !event.shiftKey && event.key.toLowerCase() === 'y'))
              ) {
                event.preventDefault();
                event.stopPropagation();
                navigateHistory(event.shiftKey || event.key.toLowerCase() === 'y');
              }
            }}
            onKeyup={(event) => {
              if (event.key === ' ') spaceHeld.value = false;
            }}
          >
            <header class="feedback-image-heading">
              <DialogTitle>{mediaText.annotateImage}</DialogTitle>
            </header>
            <div class="feedback-image-toolbar">
              <ToggleGroup
                className="feedback-image-tools"
                aria-label={mediaText.imageTools}
                value={[tool.value]}
                disabled={locked.value || !!activeDraft || !!movePreview.value || panning.value}
                onValueChange={([value]) => changeTool(value ?? tool.value)}
              >
                {(
                  [
                    ['move', feedbackText.move, <MousePointer2 size={15} aria-hidden="true" />],
                    ['pen', feedbackText.pen, <PenLine size={16} aria-hidden="true" />],
                    [
                      'highlight',
                      feedbackText.highlight,
                      <Highlighter size={16} aria-hidden="true" />,
                    ],
                    [
                      'redact',
                      feedbackText.cover,
                      <Square size={14} fill="currentColor" aria-hidden="true" />,
                    ],
                    [
                      'comment',
                      feedbackText.comment,
                      <MessageSquare size={15} aria-hidden="true" />,
                    ],
                  ] as const
                ).map(([value, label, icon]) => (
                  <Toggle key={value} value={value} render={<Button variant="ghost" size="sm" />}>
                    {icon}
                    {label}
                  </Toggle>
                ))}
              </ToggleGroup>
              <ToggleGroup
                className="feedback-image-colors"
                aria-label={mediaText.annotationColor}
                value={[color.value.name]}
                disabled={
                  locked.value ||
                  !!movePreview.value ||
                  panning.value ||
                  tool.value === 'redact' ||
                  tool.value === 'move'
                }
                onValueChange={([value]) => {
                  const option =
                    annotationColors.find((item) => item.name === value) ?? color.value;
                  color.value = option;
                  if (tool.value !== 'move') toolColors.value[tool.value] = option;
                  setDraft((current) =>
                    current
                      ? {
                          ...current,
                          mark: {
                            ...current.mark,
                            color: option,
                          },
                        }
                      : current,
                  );
                }}
              >
                {annotationColors.map((option) => (
                  <Toggle
                    key={option.name}
                    value={option.name}
                    aria-label={option.name}
                    style={{
                      backgroundColor: option.ink,
                    }}
                  />
                ))}
              </ToggleGroup>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={
                  locked.value ||
                  !!activeDraft ||
                  !!movePreview.value ||
                  panning.value ||
                  panMode.value ||
                  spaceHeld.value ||
                  selectedMark.value === undefined
                }
                onClick={deleteSelected}
              >
                <Trash2 size={16} aria-hidden="true" />
                {commonText.delete}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={
                  locked.value ||
                  !!activeDraft ||
                  !!movePreview.value ||
                  panning.value ||
                  !historySize.value
                }
                onClick={() => navigateHistory()}
              >
                <Undo2 size={16} aria-hidden="true" />
                {commonText.undo}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={
                  locked.value ||
                  !!activeDraft ||
                  !!movePreview.value ||
                  panning.value ||
                  !futureSize.value
                }
                onClick={() => navigateHistory(true)}
              >
                <Redo2 size={16} aria-hidden="true" />
                {mediaText.redo}
              </Button>
              <span id={description} class="feedback-image-help">
                {panMode.value || spaceHeld.value
                  ? mediaText.dragImageToPan
                  : tool.value === 'move'
                    ? mediaText.dragMarksToMoveDragEmptySpace
                    : tool.value === 'pen'
                      ? mediaText.drawWithPen
                      : tool.value === 'highlight'
                        ? mediaText.drawOverADetail
                        : tool.value === 'redact'
                          ? mediaText.dragOverPrivateInformation
                          : mediaText.clickToAddOrEditANote}
              </span>
            </div>
            <div class="feedback-image-stage">
              <div
                class="feedback-image-area"
                ref={stage}
                data-space-pan={spaceHeld.value || undefined}
                data-pan-mode={panMode.value || undefined}
                data-panning={panning.value || undefined}
                onScroll={(event) => {
                  scroll.value = {
                    x: (event.currentTarget as HTMLDivElement).scrollLeft,
                    y: (event.currentTarget as HTMLDivElement).scrollTop,
                  };
                }}
                onPointerdownCapture={(event) => {
                  if (!activeDraft && (panMode.value || spaceHeld.value || event.button === 1)) {
                    beginPan(event);
                    event.preventDefault();
                    event.stopPropagation();
                  }
                }}
                onPointermoveCapture={movePan}
                onPointerupCapture={(event) => {
                  if (pan.value?.pointer !== event.pointerId) return;
                  event.stopPropagation();
                  endPan(locked.value);
                }}
                onPointercancelCapture={(event) => {
                  if (pan.value?.pointer !== event.pointerId) return;
                  event.stopPropagation();
                  endPan(true);
                }}
                onLostpointercapture={(event) => {
                  if (pan.value?.pointer === event.pointerId) endPan(true);
                }}
              >
                <div
                  class="feedback-image-content"
                  style={
                    activeFitted && {
                      width: lengthStyle(activeFitted.areaWidth),
                      height: lengthStyle(activeFitted.areaHeight),
                    }
                  }
                >
                  <canvas
                    ref={canvas}
                    role="img"
                    aria-label={
                      mediaText.annotationInstructions[
                        panMode.value || spaceHeld.value ? 'pan' : tool.value
                      ]
                    }
                    tabindex={
                      (panMode.value || tool.value === 'comment' || tool.value === 'move') &&
                      !locked.value &&
                      !activeDraft
                        ? 0
                        : -1
                    }
                    data-ready={ready.value && !!activeFitted}
                    data-tool={tool.value}
                    data-moving={!!movePreview.value}
                    data-resizing={movePreview.value?.corner}
                    style={
                      activeFitted && {
                        width: lengthStyle(activeFitted.width),
                        height: lengthStyle(activeFitted.height),
                        left: lengthStyle((activeFitted.areaWidth - activeFitted.width) / 2),
                        top: lengthStyle((activeFitted.areaHeight - activeFitted.height) / 2),
                      }
                    }
                    onKeydown={(event) => {
                      const directions: Record<string, Point> = {
                        ArrowLeft: {
                          x: -1,
                          y: 0,
                        },
                        ArrowRight: {
                          x: 1,
                          y: 0,
                        },
                        ArrowUp: {
                          x: 0,
                          y: -1,
                        },
                        ArrowDown: {
                          x: 0,
                          y: 1,
                        },
                      };
                      const direction = directions[event.key];
                      if (panMode.value || spaceHeld.value) {
                        const area = stage.value;
                        if (direction && area && !locked.value && !activeDraft && !pan.value) {
                          event.preventDefault();
                          event.stopPropagation();
                          const distance = event.shiftKey ? 160 : 40;
                          area.scrollLeft += direction.x * distance;
                          area.scrollTop += direction.y * distance;
                          scroll.value = {
                            x: area.scrollLeft,
                            y: area.scrollTop,
                          };
                        }
                        return;
                      }
                      if (event.key === 'Escape' && moving.value) {
                        event.preventDefault();
                        event.stopPropagation();
                        cancelMove();
                        return;
                      }
                      if (
                        (tool.value === 'move' || tool.value === 'comment') &&
                        !locked.value &&
                        !activeDraft &&
                        !moving.value &&
                        activeFitted &&
                        context
                      ) {
                        if (tool.value === 'move' && event.key === 'Enter') {
                          event.preventDefault();
                          event.stopPropagation();
                          setSelectedMark((current) =>
                            marks.value.length
                              ? current === undefined
                                ? marks.value.length - 1
                                : (current + marks.value.length - 1) % marks.value.length
                              : undefined,
                          );
                          return;
                        }
                        if (direction && selectedMark.value !== undefined) {
                          event.preventDefault();
                          event.stopPropagation();
                          const mark = marks.value[selectedMark.value];
                          const distance =
                            ((event.shiftKey ? 10 : 1) *
                              (event.currentTarget as HTMLCanvasElement).width) /
                            activeFitted.width;
                          const next = translateMark(
                            context,
                            mark,
                            event.currentTarget as HTMLCanvasElement,
                            {
                              x: direction.x * distance,
                              y: direction.y * distance,
                            },
                          );
                          if (next !== mark)
                            changeMarks(
                              marks.value.map((current, index) =>
                                index === selectedMark.value ? next : current,
                              ),
                              selectedMark.value,
                            );
                          redraw();
                          return;
                        }
                      }
                      if (tool.value !== 'comment' || event.key !== 'Enter') return;
                      event.preventDefault();
                      event.stopPropagation();
                      openComment({
                        x: (event.currentTarget as HTMLCanvasElement).width / 2,
                        y: (event.currentTarget as HTMLCanvasElement).height / 2,
                      });
                    }}
                    onPointerdown={(event) => {
                      if (
                        locked.value ||
                        activeDraft ||
                        !activeFitted ||
                        event.button !== 0 ||
                        event.isPrimary === false ||
                        drawing.value ||
                        moving.value ||
                        pan.value
                      )
                        return;
                      event.preventDefault();
                      const point = position(event.currentTarget as HTMLCanvasElement, event);
                      if (tool.value === 'comment' || tool.value === 'move') {
                        const context = (event.currentTarget as HTMLCanvasElement).getContext('2d');
                        if (!context) return;
                        const tolerance =
                          (4 * (event.currentTarget as HTMLCanvasElement).width) /
                          activeFitted.width;
                        for (let index = marks.value.length - 1; index >= 0; index--) {
                          const mark = marks.value[index];
                          if (tool.value === 'comment' && mark.tool !== 'comment') continue;
                          if (
                            !hitMark(
                              context,
                              mark,
                              event.currentTarget as HTMLCanvasElement,
                              point,
                              tolerance,
                            )
                          )
                            continue;
                          beginMove(event, index);
                          return;
                        }
                        setSelectedMark(undefined);
                        if (tool.value === 'comment') openComment(point);
                        else beginPan(event);
                        return;
                      }
                      drawing.value = {
                        pointer: event.pointerId,
                        mark:
                          tool.value === 'highlight' || tool.value === 'pen'
                            ? {
                                tool: tool.value,
                                color: color.value,
                                points: [point],
                                width:
                                  ((tool.value === 'pen' ? 3 : 16) *
                                    (event.currentTarget as HTMLCanvasElement).width) /
                                  (fit.value?.width ?? activeFitted.width),
                              }
                            : {
                                tool: tool.value,
                                from: point,
                                to: point,
                              },
                      };
                      (event.currentTarget as HTMLCanvasElement).setPointerCapture(event.pointerId);
                      redraw();
                    }}
                    onPointermove={move}
                    onPointerup={(event) => finish(event)}
                    onPointercancel={(event) => finish(event, true)}
                    onLostpointercapture={(event) => finish(event, true)}
                  />
                  {tool.value === 'comment' &&
                    activeFitted &&
                    canvas.value &&
                    context &&
                    marks.value.map((mark, index) => {
                      if (mark.tool !== 'comment') return null;
                      const note = commentLayout(context, mark, canvas.value!);
                      const scale = activeFitted.width / canvas.value!.width;
                      return (
                        <button
                          type="button"
                          class="feedback-image-note"
                          key={index}
                          aria-label={mediaText.editCommentText(String(mark.text))}
                          disabled={locked.value || !!activeDraft || panMode.value}
                          style={{
                            left: lengthStyle(
                              (activeFitted.areaWidth - activeFitted.width) / 2 + note.x * scale,
                            ),
                            top: lengthStyle(
                              (activeFitted.areaHeight - activeFitted.height) / 2 + note.y * scale,
                            ),
                            width: lengthStyle(note.width * scale),
                            height: lengthStyle(note.height * scale),
                          }}
                          onPointerdown={(event) => beginMove(event, index)}
                          onClick={(event) => {
                            if (!event.detail) openComment(mark.point, index);
                          }}
                        />
                      );
                    })}
                  {selectedBounds &&
                    activeFitted &&
                    canvas.value &&
                    !activeDraft &&
                    (tool.value === 'move' || tool.value === 'comment') && (
                      <span
                        class="feedback-image-selection"
                        style={{
                          left: lengthStyle(
                            (activeFitted.areaWidth - activeFitted.width) / 2 +
                              (Math.max(0, selectedBounds.x) * activeFitted.width) /
                                canvas.value.width,
                          ),
                          top: lengthStyle(
                            (activeFitted.areaHeight - activeFitted.height) / 2 +
                              (Math.max(0, selectedBounds.y) * activeFitted.height) /
                                canvas.value.height,
                          ),
                          width: lengthStyle(
                            ((Math.min(
                              canvas.value.width,
                              selectedBounds.x + selectedBounds.width,
                            ) -
                              Math.max(0, selectedBounds.x)) *
                              activeFitted.width) /
                              canvas.value.width,
                          ),
                          height: lengthStyle(
                            ((Math.min(
                              canvas.value.height,
                              selectedBounds.y + selectedBounds.height,
                            ) -
                              Math.max(0, selectedBounds.y)) *
                              activeFitted.height) /
                              canvas.value.height,
                          ),
                        }}
                      >
                        {resizeCorners.map(({ corner, label }) => (
                          <button
                            type="button"
                            key={corner}
                            class="feedback-image-resize"
                            data-corner={corner}
                            aria-label={mediaText.resizeLabel(String(label))}
                            disabled={locked.value || panMode.value}
                            style={{
                              left: lengthStyle(corner.includes('e') ? '100%' : 0),
                              top: lengthStyle(corner.includes('s') ? '100%' : 0),
                            }}
                            onPointerdown={(event) => {
                              const activeSelectedMark = selectedMark.value;
                              event.stopPropagation();
                              if (activeSelectedMark !== undefined)
                                beginMove(event, activeSelectedMark, corner);
                            }}
                            onClick={(event) => event.stopPropagation()}
                            onKeydown={(event) => {
                              const x =
                                event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
                              const y =
                                event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0;
                              if (!x && !y) return;
                              event.stopPropagation();
                              event.preventDefault();
                              if (
                                locked.value ||
                                moving.value ||
                                selectedMark.value === undefined ||
                                !canvas.value ||
                                !context
                              )
                                return;
                              const distance =
                                ((event.shiftKey ? 10 : 1) * canvas.value.width) /
                                activeFitted.width;
                              const mark = marks.value[selectedMark.value];
                              const next = resizeMark(
                                context,
                                mark,
                                canvas.value,
                                corner,
                                {
                                  x: x * distance,
                                  y: y * distance,
                                },
                                (12 * canvas.value.width) / activeFitted.width,
                              );
                              if (next !== mark)
                                changeMarks(
                                  marks.value.map((current, index) =>
                                    index === selectedMark.value ? next : current,
                                  ),
                                  selectedMark.value,
                                );
                              redraw();
                            }}
                          />
                        ))}
                      </span>
                    )}
                  {activeDraft && (
                    <div
                      ref={commentEditor}
                      class="feedback-comment-editor"
                      style={{
                        left: lengthStyle(editorPosition.value.x),
                        top: lengthStyle(editorPosition.value.y),
                        width: lengthStyle(Math.min(288, fit.value?.areaWidth ?? 288)),
                        maxHeight: lengthStyle(fit.value?.areaHeight),
                      }}
                      onKeydown={(event) => {
                        event.stopPropagation();
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          requestClose('comment');
                        }
                      }}
                      onPaste={(event) => event.stopPropagation()}
                      onDragover={(event) => event.stopPropagation()}
                      onDrop={(event) => {
                        event.stopPropagation();
                        if (event.dataTransfer!.files.length) event.preventDefault();
                      }}
                    >
                      <label for={`${description}-comment`}>
                        {activeDraft.index === undefined
                          ? mediaText.addComment
                          : mediaText.editComment}
                      </label>
                      <textarea
                        id={`${description}-comment`}
                        ref={commentInput}
                        rows={3}
                        maxlength={600}
                        disabled={locked.value}
                        value={activeDraft.mark.text}
                        placeholder={mediaText.describeThisDetail}
                        onInput={(event) =>
                          setDraft({
                            ...activeDraft,
                            mark: {
                              ...activeDraft.mark,
                              text: (event.currentTarget as HTMLTextAreaElement).value,
                            },
                          })
                        }
                        onKeydown={(event) => {
                          if (
                            event.key !== 'Enter' ||
                            event.shiftKey ||
                            event.altKey ||
                            event.isComposing ||
                            event.keyCode === 229
                          )
                            return;
                          event.preventDefault();
                          event.stopPropagation();
                          saveComment();
                        }}
                      />
                      {draftLayout && !draftLayout.fits && (
                        <p role="alert">{mediaText.shortenThisCommentToFitTheImage}</p>
                      )}
                      <div class="feedback-comment-actions">
                        {activeDraft.index !== undefined && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={locked.value}
                            onClick={() => {
                              changeMarks(
                                marks.value.filter((_, index) => index !== activeDraft.index),
                              );
                              closeComment();
                              redraw();
                            }}
                          >
                            {commonText.delete}
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => requestClose('comment')}
                        >
                          {commonText.cancel}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          disabled={
                            locked.value || !activeDraft.mark.text.trim() || !draftLayout?.fits
                          }
                          onClick={saveComment}
                        >
                          {activeDraft.index === undefined ? commonText.add : mediaText.update}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
            {error.value && (
              <p class="feedback-image-error" role="alert">
                {error.value}
              </p>
            )}
            <footer class="feedback-image-footer">
              <div class="feedback-image-zoom" role="group" aria-label={mediaText.imageZoom}>
                <Toggle
                  aria-label={mediaText.panImage}
                  pressed={panMode.value}
                  disabled={locked.value || !!activeDraft || !!movePreview.value || panning.value}
                  onPressedChange={(pressed) => {
                    panMode.value = pressed;
                    canvas.value?.focus({
                      preventScroll: true,
                    });
                  }}
                  render={<Button variant="ghost" size="icon" />}
                >
                  <Hand size={15} aria-hidden="true" />
                </Toggle>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={mediaText.zoomOut}
                  disabled={
                    locked.value ||
                    !!activeDraft ||
                    !!movePreview.value ||
                    panning.value ||
                    zoom.value <= minZoom.value
                  }
                  onClick={() => changeZoom(zoomValue.value * 0.8)}
                >
                  <Minus size={15} aria-hidden="true" />
                </Button>
                <output aria-label={mediaText.zoomLevel}>
                  {Math.round(fitScale.value * zoom.value * 100)}%
                </output>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={mediaText.zoomIn}
                  disabled={
                    locked.value ||
                    !!activeDraft ||
                    !!movePreview.value ||
                    panning.value ||
                    zoom.value >= maxZoom.value
                  }
                  onClick={() => changeZoom(zoomValue.value * 1.25)}
                >
                  <Plus size={15} aria-hidden="true" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={locked.value || !!activeDraft || !!movePreview.value || panning.value}
                  onClick={() => changeZoom(1)}
                >
                  {mediaText.fit}
                </Button>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={saving.value}
                onClick={() => requestClose()}
              >
                {commonText.cancel}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={
                  locked.value ||
                  !!activeDraft ||
                  !!movePreview.value ||
                  panning.value ||
                  !dirty.value
                }
                onClick={() => void save()}
              >
                {saving.value ? commonText.saving : commonText.saveChanges}
              </Button>
            </footer>
            <AlertDialog
              open={!!discard.value}
              onOpenChange={(open) => !open && setDiscard(undefined)}
            >
              <DialogContent
                className="feedback-image-discard"
                aria-describedby={`${description}-discard`}
                finalFocus={() => commentInput.value ?? canvas.value}
                onKeydown={(event) => {
                  if (event.key !== 'Escape') event.stopPropagation();
                }}
                onPaste={(event) => event.stopPropagation()}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
              >
                <DialogTitle>{mediaText.discardChanges}</DialogTitle>
                <p id={`${description}-discard`}>
                  {discard.value === 'comment'
                    ? mediaText.yourCommentHasUnsavedChanges
                    : mediaText.yourImageHasUnsavedChanges}
                </p>
                <div>
                  <Button type="button" variant="ghost" onClick={() => setDiscard(undefined)}>
                    {commonText.keepEditing}
                  </Button>
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => {
                      if (discard.value === 'comment') closeComment();
                      else props.onClose();
                      setDiscard(undefined);
                    }}
                  >
                    {mediaText.discardChanges2}
                  </Button>
                </div>
              </DialogContent>
            </AlertDialog>
          </DialogContent>
        </Dialog>
      </>
    );
  };
});
const Thumbnail = defineView(function Thumbnail(props: { file: File; onOpen(): void }) {
  const url = useImageUrl(() => props.file);
  return () => (
    <button
      type="button"
      class="feedback-thumbnail"
      onClick={props.onOpen}
      aria-label={mediaText.previewAndAnnotateValue(String(props.file.name))}
    >
      {url.value && <img src={url.value} alt="" draggable={false} />}
      <span class="feedback-thumbnail-edit">
        <Pencil size={13} aria-hidden="true" />
        {mediaText.annotate}
      </span>
    </button>
  );
});
function DocumentPreview({ file }: { file: File }) {
  const type =
    file.type === 'application/pdf'
      ? 'PDF'
      : file.type === 'application/json'
        ? 'JSON'
        : file.type === 'text/csv'
          ? 'CSV'
          : feedbackText.text;
  const Icon = type === 'JSON' ? FileJson : type === 'CSV' ? FileSpreadsheet : FileText;
  const size =
    file.size >= 1024 * 1024
      ? `${(file.size / 1024 / 1024).toFixed(1)} MB`
      : `${Math.max(1, Math.round(file.size / 1024))} KB`;
  return (
    <div class="feedback-document">
      <Icon size={25} stroke-width={1.5} aria-hidden="true" />
      <Tooltip content={file.name}>
        <span class="feedback-document-name">{file.name}</span>
      </Tooltip>
      <span class="feedback-document-meta">
        <span>{type}</span>
        <span>{size}</span>
      </span>
    </div>
  );
}
export const FeedbackAttachments = defineView(function FeedbackAttachments(props: {
  files: FeedbackAttachment[];
  disabled: boolean;
  onRemove(index: number): void;
  onReplace(index: number, attachment: FeedbackAttachment): boolean;
}) {
  const selected = shallowRef<string | null>(null);

  return () => {
    const selectedIndex = props.files.findIndex((attachment) => attachment.id === selected.value);
    const attachment = props.files[selectedIndex];
    if (!props.files.length) return null;
    return (
      <>
        <div class="feedback-thumbnails">
          {props.files.map(({ id, file }, index) => (
            <div class="feedback-thumbnail-item" key={id}>
              {file.type.startsWith('image/') ? (
                <Thumbnail
                  file={file}
                  onOpen={() => {
                    selected.value = id;
                  }}
                />
              ) : (
                <DocumentPreview file={file} />
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="feedback-thumbnail-remove"
                disabled={props.disabled}
                aria-label={commonText.removeValue(String(file.name))}
                onClick={() => props.onRemove(index)}
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </div>
          ))}
        </div>
        {attachment && (
          <AttachmentEditor
            key={attachment.id}
            attachment={attachment}
            disabled={props.disabled}
            onClose={() => {
              selected.value = null;
            }}
            onSave={(result) => {
              if (!props.onReplace(selectedIndex, result)) return false;
              selected.value = null;
              return true;
            }}
          />
        )}
      </>
    );
  };
});
