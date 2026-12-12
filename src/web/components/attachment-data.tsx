import { commonText } from '../strings/common';
import { mediaText } from '../strings/media';
import { setter, onChanges, defineView, Suspense } from '../lib/view';
import {
  useId,
  shallowRef,
  computed,
  defineAsyncComponent,
  type VNode,
  type VNodeChild,
} from 'vue';
import { Tooltip } from '../design/tooltip';
import Markdown from './markdown';
import remarkGfm from 'remark-gfm';
import { remarkLinkDestinations } from '../lib/markdown';
import { ExternalLink, FileText, Folder } from '../design/icons';
import { safeMessageLink } from '../lib/message-links';
import { formatNumber } from '../lib/date-format';
import { fileSize, textPreviewBytes } from '../lib/attachment-kind';
import { csvDelimiter, expandedBytes, expandedSize } from '../lib/convert';

import type { ImagePreview } from './attachment-images';
import { FileGlyph } from './attachment-glyph';
import { CodeView, codeLanguage, formatJson } from './attachment-code';
import {
  documentFrame,
  documentHtml,
  escapeForwarder,
  SandboxedFrame,
  sandboxedDocument,
} from './attachment-frame';
import { SlidesView } from './attachment-slides';
import { Tabs } from '../design/tabs';
type DataKind =
  | 'markdown'
  | 'text'
  | 'csv'
  | 'spreadsheet'
  | 'html'
  | 'document'
  | 'presentation'
  | 'archive'
  | 'n8n-workflow';
type Sheet = {
  name: string;
  rows: string[][];
  header: boolean;
  total: number;
  columns: number;
};
const previewRows = 202;
const previewColumns = 100;
const previewCellLength = 10_000;
const limits: Record<DataKind, number> = {
  markdown: textPreviewBytes,
  text: textPreviewBytes,
  csv: textPreviewBytes,
  html: textPreviewBytes,
  spreadsheet: textPreviewBytes,
  document: 25_000_000,
  presentation: 60_000_000,
  archive: 100_000_000,
  'n8n-workflow': textPreviewBytes,
};
const WorkflowCanvas = defineAsyncComponent(() => import('./n8n-canvas'));
const numberLike = /^[-+(]?[$€£¥]?\s?\d[\d,.\s]*%?\)?(?:\s?[$€£¥]|\s?[A-Z]{3})?$/;
import { PreviewLoading, PreviewUnavailable } from './attachment-status';
export { PreviewLoading, PreviewUnavailable };
function SpreadsheetLink({ href }: { href: string }) {
  const host = new URL(href).hostname;
  return (
    <Tooltip content={href}>
      <a
        class="attachment-table-link"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        aria-label={mediaText.openHost(String(host))}
      >
        {host}
        <ExternalLink size={16} aria-hidden="true" />
      </a>
    </Tooltip>
  );
}
function SpreadsheetCell({ value }: { value: string }) {
  const parts = value.split(/[;\n]\s*(?=https?:\/\/)/i);
  if (parts.length > 1) {
    if (parts.length > 8) return value;
    const links = parts.map((part) => safeMessageLink(part.trim(), window.location.origin));
    if (links.some((link) => link?.kind !== 'external')) return value;
    return (
      <span class="attachment-table-links">
        {links.map((link, index) => (
          <SpreadsheetLink href={link!.href} key={`${link!.href}:${index}`} />
        ))}
      </span>
    );
  }
  const link = safeMessageLink(value, window.location.origin);
  if (link?.kind !== 'external') return value;
  return <SpreadsheetLink href={link.href} />;
}
function parseCsv(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let cellStarted = false;
  let total = 0;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      cellStarted = true;
      if (quoted && text[index + 1] === '"') {
        if (cell.length < previewCellLength) cell += '"';
        index += 1;
      } else if (!cell || quoted) quoted = !quoted;
      else if (cell.length < previewCellLength) cell += char;
    } else if (!quoted && (char === delimiter || char === '\n' || char === '\r')) {
      if (row.length < previewColumns) row.push(cell);
      cell = '';
      cellStarted = false;
      if (char !== delimiter) {
        total += 1;
        if (rows.length < previewRows) rows.push(row);
        row = [];
        if (char === '\r' && text[index + 1] === '\n') index += 1;
      }
    } else {
      cellStarted = true;
      if (cell.length < previewCellLength) cell += char;
    }
  }
  if (quoted) throw new Error(mediaText.invalidCsv);
  if (row.length || cellStarted) {
    total += 1;
    if (rows.length < previewRows) rows.push([...row, cell].slice(0, previewColumns));
  }
  return {
    rows,
    total,
  };
}
function columnName(index: number) {
  let value = index + 1;
  let label = '';
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}
const SheetView = defineView(function SheetView(props: {
  sheets: Sheet[];
  onDetail(detail: string): void;
}) {
  const tabsId = useId();
  const selected = shallowRef(0);

  const multiple = computed(() => props.sheets.length > 1);
  const sheet = computed(() => props.sheets[selected.value]);
  const width = computed(() => Math.max(0, ...sheet.value.rows.map((row) => row.length)));
  const headings = computed(() =>
    Array.from(
      {
        length: width.value,
      },
      (_, index) =>
        sheet.value.header ? sheet.value.rows[0]?.[index] || columnName(index) : columnName(index),
    ),
  );
  const rows = computed(() =>
    (sheet.value.header ? sheet.value.rows.slice(1) : sheet.value.rows).slice(0, 200),
  );
  const total = computed(() =>
    Math.max(0, sheet.value.header ? sheet.value.total - 1 : sheet.value.total),
  );
  const numeric = computed(() =>
    headings.value.map((_, column) => {
      const values = rows.value.map((row) => row[column]?.trim() ?? '').filter(Boolean);
      return (
        values.length > 0 &&
        values.filter((value) => numberLike.test(value)).length >= values.length * 0.8
      );
    }),
  );
  onChanges(
    () => [props.onDetail, total.value, sheet.value.columns],
    () =>
      props.onDetail(
        `${formatNumber(total.value)} ${total.value === 1 ? 'row' : 'rows'} · ${formatNumber(sheet.value.columns)} ${sheet.value.columns === 1 ? 'column' : 'columns'}`,
      ),
  );
  return () => (
    <div class="artifact-sheet">
      {width.value ? (
        <div
          class="artifact-sheet-scroll"
          id={`${tabsId}-content`}
          role={multiple.value ? 'tabpanel' : 'region'}
          aria-label={multiple.value ? undefined : sheet.value.name}
          aria-labelledby={multiple.value ? `${tabsId}-${selected.value}` : undefined}
          tabindex={0}
          data-artifact-scroll=""
        >
          <table>
            <thead>
              <tr>
                <th aria-label={mediaText.rowNumber} />
                {headings.value.map((heading, index) => (
                  <th
                    key={index}
                    scope="col"
                    class={numeric.value[index] ? 'is-number' : undefined}
                  >
                    {heading}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.value.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  <th scope="row">{rowIndex + 1}</th>
                  {headings.value.map((_, column) => {
                    const cell = (
                      <td key={column} class={numeric.value[column] ? 'is-number' : undefined}>
                        <SpreadsheetCell value={row[column] ?? ''} />
                      </td>
                    );
                    return (row[column]?.length ?? 0) > 40 ? (
                      <Tooltip key={column} content={row[column]}>
                        {cell}
                      </Tooltip>
                    ) : (
                      cell
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {total.value > rows.value.length && (
            <p class="artifact-sheet-limit">
              {mediaText.showingTheFirst}
              {rows.value.length}
              {mediaText.rows}
            </p>
          )}
        </div>
      ) : (
        <div
          class="artifact-empty"
          id={`${tabsId}-content`}
          role={multiple.value ? 'tabpanel' : undefined}
          aria-labelledby={multiple.value ? `${tabsId}-${selected.value}` : undefined}
          tabindex={multiple.value ? 0 : undefined}
        >
          <span role="status">{mediaText.thisSheetIsEmpty}</span>
        </div>
      )}
      {multiple.value && (
        <Tabs
          id={tabsId}
          panelId={`${tabsId}-content`}
          className="artifact-sheet-tabs"
          size="compact"
          label={mediaText.sheets}
          value={String(selected.value)}
          items={props.sheets.map((item, index) => ({
            value: String(index),
            label: item.name,
          }))}
          onValueChange={(value) => {
            selected.value = Number(value);
          }}
        />
      )}
    </div>
  );
});
async function readWorkbook(buffer: ArrayBuffer): Promise<Sheet[]> {
  const { read, utils } = await import('@e965/xlsx');
  const workbook = read(buffer, {
    type: 'array',
    cellText: true,
    sheetRows: previewRows,
  });
  return workbook.SheetNames.map((name) => {
    const sheet = workbook.Sheets[name];
    const range = sheet['!ref'] ? utils.decode_range(sheet['!ref']) : null;
    const whole = sheet['!fullref'] ? utils.decode_range(sheet['!fullref']) : range;
    if (
      range &&
      (!Number.isFinite(range.e.r) || !Number.isFinite(range.e.c) || range.e.r < 0 || range.e.c < 0)
    )
      throw new Error(mediaText.invalidSpreadsheetRange);
    const rows = range
      ? (
          utils.sheet_to_json(sheet, {
            header: 1,
            raw: false,
            defval: '',
            blankrows: true,
            range: {
              s: {
                r: 0,
                c: 0,
              },
              e: {
                r: Math.min(range.e.r, previewRows - 1),
                c: Math.min(range.e.c, previewColumns - 1),
              },
            },
          }) as unknown[][]
        )
          .slice(0, previewRows)
          .map((row) =>
            row
              .slice(0, previewColumns)
              .map((cell) => String(cell ?? '').slice(0, previewCellLength)),
          )
      : [];
    const [first = [], ...rest] = rows;
    const header =
      first.filter(Boolean).length >= 2 &&
      first.every((cell) => !cell || !numberLike.test(cell.trim())) &&
      rest.some((row) => row.some((cell, index) => first[index] && numberLike.test(cell.trim())));
    return {
      name,
      header,
      total: whole ? whole.e.r + 1 : 0,
      columns: whole ? whole.e.c + 1 : 0,
      rows,
    };
  });
}
type Entry = {
  path: string;
  parts: string[];
  folder: boolean;
  size: number;
};
async function readArchive(buffer: ArrayBuffer) {
  const { unzipSync } = await import('fflate');
  const files: Entry[] = [];
  const entry = (path: string, folder: boolean, size: number) => ({
    path,
    parts: path.replace(/\/$/, '').split('/', 32),
    folder,
    size,
  });
  unzipSync(new Uint8Array(buffer), {
    filter: (file) => {
      if (files.length < 5_000 && !/(?:^|\/)(?:__MACOSX\/|\.DS_Store$)/.test(file.name))
        files.push(entry(file.name, file.name.endsWith('/'), file.originalSize));
      return false;
    },
  });
  const paths = new Set(files.map((file) => file.path));
  for (const file of files.slice()) {
    let prefix = '';
    for (const part of file.parts.slice(0, -1)) {
      prefix += `${part}/`;
      if (paths.has(prefix) || files.length >= 10_000) continue;
      paths.add(prefix);
      files.push(entry(prefix, true, 0));
    }
  }
  return files.sort((a, b) => {
    const left = a.parts;
    const right = b.parts;
    for (let index = 0; index < Math.min(left.length, right.length); index += 1) {
      if (left[index] === right[index]) continue;
      const leftFolder = index < left.length - 1 || a.folder;
      const rightFolder = index < right.length - 1 || b.folder;
      if (leftFolder !== rightFolder) return leftFolder ? -1 : 1;
      return left[index].localeCompare(right[index], undefined, {
        numeric: true,
      });
    }
    return left.length - right.length;
  });
}
function ArchiveView({ entries }: { entries: Entry[] }) {
  return (
    <div class="artifact-archive" tabindex={0} data-artifact-scroll="">
      <ul>
        {entries.map((entry) => {
          const parts = entry.parts;
          const name = parts[parts.length - 1];
          return (
            <li
              key={entry.path}
              style={{
                paddingLeft: `${12 + (parts.length - 1) * 20}px`,
              }}
            >
              {entry.folder ? (
                <Folder size={16} aria-hidden="true" />
              ) : (
                <FileGlyph name={name} mimeType="" />
              )}
              <span class="artifact-archive-name">{name}</span>
              {!entry.folder && <span class="artifact-archive-size">{fileSize(entry.size)}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
function MarkdownView({ text }: { text: string }) {
  return (
    <div class="artifact-prose" tabindex={0} data-artifact-scroll="">
      <article>
        <Markdown
          remarkPlugins={[remarkGfm, remarkLinkDestinations]}
          skipHtml
          components={{
            a: ({ href, children }) => {
              const link = safeMessageLink(href ?? '', window.location.origin);
              return link ? (
                <a href={link.href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ) : (
                <span>{children}</span>
              );
            },
            img: ({ alt }) => <span>{alt || commonText.image}</span>,
            pre: ({ children }) => {
              const code = children as VNode<{
                className?: string;
                children?: VNodeChild;
              }>;
              const language = /language-([\w+-]+)/.exec(code?.props?.class ?? '')?.[1];
              return (
                <CodeView
                  text={String(code?.children ?? '')}
                  language={language ? codeLanguage(language) : null}
                  numbers={false}
                />
              );
            },
            table: ({ children }) => (
              <div class="artifact-prose-table">
                <table>{children}</table>
              </div>
            ),
          }}
        >
          {text}
        </Markdown>
      </article>
    </div>
  );
}
const DocumentView = defineView(function DocumentView(props: {
  buffer: ArrayBuffer;
  name: string;
  stage: string;
  onDetail(detail: string): void;
  onError(): void;
}) {
  const html = shallowRef<string | null>(null);
  const setHtml = setter(html);
  onChanges(
    () => [props.buffer, props.onDetail, props.onError],
    () => {
      let active = true;
      void documentHtml(props.buffer)
        .then(({ html, words }) => {
          if (!active) return;
          setHtml(html);
          props.onDetail(`${formatNumber(words)} ${words === 1 ? 'word' : 'words'}`);
        })
        .catch(() => {
          if (active) props.onError();
        });
      return () => {
        active = false;
      };
    },
  );
  const page = computed(() =>
    html.value === null ? null : documentFrame(html.value, props.stage),
  );
  return () => {
    return page.value === null ? (
      <PreviewLoading />
    ) : (
      <SandboxedFrame html={page.value} title={props.name} onLeave={props.onError} />
    );
  };
});
const AttachmentData = defineView(function AttachmentData(props: {
  item: ImagePreview;
  kind: DataKind;
  mode: 'preview' | 'code';
  stage: string;
  thumbnail?: boolean;
  onDetail(detail: string): void;
}) {
  const thumbnail = computed(() => props.thumbnail ?? false);
  const buffer = shallowRef<ArrayBuffer | null>(null);

  const content = shallowRef<
    | {
        kind: 'text';
        text: string;
      }
    | {
        kind: 'sheets';
        sheets: Sheet[];
      }
    | {
        kind: 'archive';
        entries: Entry[];
      }
    | null
  >(null);

  const error = shallowRef(false);

  const left = shallowRef(false);

  const fail = () => {
    error.value = true;
  };
  onChanges(
    () => [props.item.url, props.item.size, props.kind],
    () => {
      const controller = new AbortController();
      buffer.value = null;
      content.value = null;
      error.value = false;
      left.value = false;
      if (props.item.size > limits[props.kind]) {
        error.value = true;
        return () => controller.abort();
      }
      void (async () => {
        try {
          const response = await fetch(props.item.url, {
            signal: controller.signal,
            credentials: 'same-origin',
          });
          if (!response.ok) throw new Error(mediaText.fileUnavailable);
          const data = await response.arrayBuffer();
          if (data.byteLength > limits[props.kind]) throw new Error(mediaText.fileTooLarge);
          if (
            ['spreadsheet', 'document', 'presentation'].includes(props.kind) &&
            (await expandedSize(data)) > expandedBytes
          )
            throw new Error(mediaText.fileTooLarge);
          const next =
            props.kind === 'spreadsheet'
              ? {
                  kind: 'sheets' as const,
                  sheets: await readWorkbook(data),
                }
              : props.kind === 'archive'
                ? {
                    kind: 'archive' as const,
                    entries: await readArchive(data),
                  }
                : props.kind === 'document' || props.kind === 'presentation'
                  ? null
                  : {
                      kind: 'text' as const,
                      text: new TextDecoder().decode(data),
                    };
          if (controller.signal.aborted) return;
          buffer.value = data;
          content.value = next;
        } catch {
          if (!controller.signal.aborted) error.value = true;
        }
      })();
      return () => controller.abort();
    },
  );
  const text = computed(() => (content.value?.kind === 'text' ? content.value.text : null));
  const csv = computed(() => {
    if (props.kind !== 'csv' || text.value === null) return null;
    try {
      const { rows, total } = parseCsv(
        text.value,
        csvDelimiter(text.value, props.item.name, props.item.mimeType ?? ''),
      );
      return [
        {
          name: props.item.name,
          rows,
          header: true,
          total,
          columns: Math.max(0, ...rows.map((row) => row.length)),
        },
      ];
    } catch {
      return null;
    }
  });
  const language = computed(() => (props.kind === 'html' ? 'html' : codeLanguage(props.item.name)));
  const source = computed(() =>
    text.value !== null &&
    language.value === 'json' &&
    !/\.(?:jsonl|ndjson)$/i.test(props.item.name)
      ? formatJson(text.value)
      : text.value,
  );
  onChanges(
    () => [content.value, source.value, props.kind, props.mode, props.onDetail],
    () => {
      if (content.value?.kind === 'archive') {
        const files = content.value.entries.filter((entry) => !entry.folder);
        props.onDetail(`${formatNumber(files.length)} ${files.length === 1 ? 'file' : 'files'}`);
      } else if (source.value !== null && (props.kind === 'text' || props.mode === 'code')) {
        const lines = source.value.replace(/\r?\n$/, '').split('\n').length;
        props.onDetail(`${formatNumber(lines)} ${lines === 1 ? 'line' : 'lines'}`);
      } else if (source.value !== null && props.kind === 'markdown') {
        const words = source.value.split(/\s+/).filter(Boolean).length;
        props.onDetail(`${formatNumber(words)} ${words === 1 ? 'word' : 'words'}`);
      } else if (props.kind === 'html') props.onDetail('');
    },
  );
  const frame = computed(() =>
    props.kind === 'html' && text.value !== null
      ? sandboxedDocument(text.value, escapeForwarder)
      : null,
  );
  return () => {
    if (
      error.value ||
      left.value ||
      (props.kind === 'csv' && text.value !== null && !csv.value && props.mode === 'preview')
    )
      return (
        <PreviewUnavailable
          item={props.item}
          message={
            left.value
              ? mediaText.thisPageTriedToOpenAWebsite
              : props.item.size > limits[props.kind]
                ? mediaText.thisFileIsTooLargeToPreview
                : undefined
          }
        />
      );
    if (!buffer.value) return <PreviewLoading />;
    if (props.kind === 'document')
      return (
        <DocumentView
          buffer={buffer.value}
          name={props.item.name}
          stage={props.stage}
          onDetail={props.onDetail}
          onError={fail}
        />
      );
    if (props.kind === 'presentation')
      return <SlidesView buffer={buffer.value} onDetail={props.onDetail} onError={fail} />;
    if (content.value?.kind === 'sheets')
      return <SheetView sheets={content.value.sheets} onDetail={props.onDetail} />;
    if (content.value?.kind === 'archive')
      return content.value.entries.length ? (
        <ArchiveView entries={content.value.entries} />
      ) : (
        <PreviewUnavailable item={props.item} message="This archive is empty" />
      );
    if (source.value === null) return <PreviewLoading />;
    if (!source.value.trim())
      return (
        <div class="artifact-empty" role="status">
          <FileText size={32} aria-hidden="true" />
          {mediaText.thisFileIsEmpty}
        </div>
      );
    if (props.kind === 'n8n-workflow' && props.mode === 'preview')
      return (
        <Suspense fallback={<PreviewLoading />}>
          <WorkflowCanvas
            text={source.value}
            onDetail={props.onDetail}
            fallback={<PreviewUnavailable item={props.item} />}
          />
        </Suspense>
      );
    if (props.mode === 'code' || props.kind === 'text')
      return (
        <CodeView
          text={source.value}
          language={props.kind === 'markdown' || props.kind === 'csv' ? null : language.value}
          wrap={props.kind === 'markdown' || (props.kind === 'text' && !language.value)}
        />
      );
    if (props.kind === 'markdown') return <MarkdownView text={source.value} />;
    if (props.kind === 'html' && frame.value)
      return (
        <SandboxedFrame
          html={frame.value}
          title={props.item.name}
          scripts={!thumbnail.value}
          onLeave={() => {
            left.value = true;
          }}
        />
      );
    if (csv.value) return <SheetView sheets={csv.value} onDetail={props.onDetail} />;
    return <PreviewUnavailable item={props.item} />;
  };
});
export default AttachmentData;
