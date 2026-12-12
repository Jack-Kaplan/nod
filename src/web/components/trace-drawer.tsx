import { activityText } from '../strings/activity';
import { commonText } from '../strings/common';
import { setter, onChanges, defineView, onMount } from '../lib/view';
import { shallowRef, useId, computed, type VNodeChild } from 'vue';
import { api, errorMessage } from '../lib/api';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import { Tabs } from '../design/tabs';
import { Button, Loading, SearchField, Select } from '../design/ui';
import { Check, Copy, Maximize2, Minimize2, RefreshCw, X } from '../design/icons';
type Block = {
  type: string;
  text?: string;
  thinking?: string;
  name?: string;
  id?: string;
  arguments?: unknown;
  mimeType?: string;
};
type TraceMessage = {
  role: string;
  content?: string | Block[];
  toolName?: string;
  toolCallId?: string;
  isError?: boolean;
  [key: string]: unknown;
};
type TraceTool = {
  name: string;
  description: string;
  parameters: unknown;
};
export type TraceCall = {
  id: string;
  source: string;
  task?: string;
  turnId: string;
  runId?: string;
  parentRunId?: string;
  provider: string;
  model: string;
  startedAt: string;
  endedAt: string;
  systemPrompt: string;
  tools: TraceTool[];
  messages: TraceMessage[];
  output: {
    content: Block[];
    stopReason: string;
  };
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    costUsd: number | null;
  };
  stopReason: string;
  requestKind?: string;
  error?: string;
};
type TraceStep = {
  id: string;
  type: string;
  summary: string;
  detail: string | null;
  runId: string | null;
  createdAt: string;
};
type TurnTrace = {
  turn: {
    id: string;
    source: string;
    status: string;
    prompt: string;
    createdAt: string;
    startedAt: string | null;
    finishedAt: string | null;
  };
  calls: TraceCall[];
  steps: TraceStep[];
};
type TraceTurn = {
  id: string;
  source: string;
  status: string;
  prompt: string;
  startedAt: string;
};
type View = 'timeline' | 'prompt' | 'tools' | 'messages' | 'raw';
const views: {
  value: View;
  label: string;
}[] = [
  {
    value: 'timeline',
    label: activityText.timeline,
  },
  {
    value: 'prompt',
    label: activityText.systemPrompt,
  },
  {
    value: 'tools',
    label: activityText.tools,
  },
  {
    value: 'messages',
    label: activityText.messages,
  },
  {
    value: 'raw',
    label: activityText.raw,
  },
];
const minimumWidth = 360;
const time = (value: string) => new Date(value).getTime();
const seconds = (ms: number) => `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
const tokens = (value: number) =>
  value >= 1000 ? `${(value / 1000).toFixed(value >= 100_000 ? 0 : 1)}k` : String(value);
const json = (value: unknown) => JSON.stringify(value, null, 2);
function blocks(content: TraceMessage['content']): Block[] {
  if (typeof content === 'string')
    return [
      {
        type: 'text',
        text: content,
      },
    ];
  return Array.isArray(content) ? content : [];
}
function callLabel(call: TraceCall) {
  if (call.source === 'curator') return call.task ? `curator · ${call.task}` : 'curator';
  return call.parentRunId ? 'subagent' : 'agent';
}
function toolCalls(call: TraceCall) {
  return (call.output?.content ?? []).filter((block) => block.type === 'toolCall');
}
const Copyable = defineView(function Copyable(props: { text: string; label: string }) {
  const copied = shallowRef(false);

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
  return () => (
    <Button
      variant="ghost"
      size="icon"
      aria-label={copied.value ? commonText.copied : props.label}
      title={copied.value ? commonText.copied : props.label}
      onClick={() =>
        void navigator.clipboard?.writeText(props.text).then(
          () => {
            copied.value = true;
          },
          () => undefined,
        )
      }
    >
      {copied.value ? <Check size={16} /> : <Copy size={16} />}
    </Button>
  );
});
function parsed(text: string):
  | {
      value: unknown;
    }
  | undefined {
  const trimmed = text.trim();
  if (!/^[[{]/.test(trimmed) || trimmed.length < 2) return undefined;
  try {
    const value: unknown = JSON.parse(trimmed);
    return value && typeof value === 'object'
      ? {
          value,
        }
      : undefined;
  } catch {
    return undefined;
  }
}
function JsonValue({ value }: { value: unknown }): VNodeChild {
  if (typeof value === 'string') {
    const inner = parsed(value);
    if (inner) return <JsonValue value={inner.value} />;
    return <span class="trace-json-string">{value}</span>;
  }
  if (value === null || typeof value !== 'object')
    return <span class="trace-json-scalar">{String(value)}</span>;
  const entries = Array.isArray(value)
    ? value.map((item, index) => [String(index), item] as const)
    : Object.entries(value);
  if (!entries.length)
    return <span class="trace-json-scalar">{Array.isArray(value) ? '[]' : '{}'}</span>;
  return (
    <div class="trace-json">
      {entries.map(([key, item]) =>
        item && typeof item === 'object' && Object.keys(item).length ? (
          <details key={key} open>
            <summary>
              <span class="trace-json-key">{key}</span>
              <span class="trace-json-count">
                {Array.isArray(item)
                  ? activityText.lengthItems(String(item.length))
                  : activityText.lengthKeys(String(Object.keys(item).length))}
              </span>
            </summary>
            <JsonValue value={item} />
          </details>
        ) : (
          <div key={key} class="trace-json-row">
            <span class="trace-json-key">{key}</span>
            <JsonValue value={item} />
          </div>
        ),
      )}
    </div>
  );
}
function TextView({ text }: { text: string }) {
  const whole = parsed(text);
  if (whole) return <JsonValue value={whole.value} />;
  const parts: VNodeChild[] = [];
  let prose: string[] = [];
  const flush = () => {
    if (prose.join('').trim())
      parts.push(
        <p key={parts.length} class="trace-text">
          {prose.join('\n').trim()}
        </p>,
      );
    prose = [];
  };
  for (const line of text.split('\n')) {
    const data = parsed(line);
    if (!data) {
      prose.push(line);
      continue;
    }
    flush();
    parts.push(<JsonValue key={parts.length} value={data.value} />);
  }
  flush();
  return <>{parts}</>;
}
function BlockView({ block }: { block: Block }) {
  if (block.type === 'text') return <TextView text={block.text ?? ''} />;
  if (block.type === 'thinking')
    return (
      <div class="trace-block">
        <span class="trace-label">{activityText.thinking}</span>
        <p class="trace-text is-muted">{block.thinking}</p>
      </div>
    );
  if (block.type === 'toolCall')
    return (
      <div class="trace-block">
        <span class="trace-label">
          {activityText.toolCall}
          <code>{block.name}</code>
        </span>
        <JsonValue value={block.arguments} />
      </div>
    );
  return <JsonValue value={block} />;
}
function messageSize(message: TraceMessage) {
  return JSON.stringify(message.content ?? '').length;
}
function MessageView({
  message,
  index,
  open,
}: {
  message: TraceMessage;
  index: number;
  open: boolean;
}) {
  const role =
    message.role === 'toolResult'
      ? `tool result · ${message.toolName ?? ''}${message.isError ? ' · error' : ''}`
      : message.role;
  const extra =
    message.role === 'system'
      ? Object.fromEntries(
          Object.entries(message).filter(
            ([key]) => !['role', 'content', 'timestamp'].includes(key),
          ),
        )
      : {};
  return (
    <details class={`trace-message is-${message.role}`} open={open}>
      <summary>
        <span class="trace-label">{index + 1}</span>
        <span class="trace-message-role">{role}</span>
        <span class="trace-label">
          {tokens(Math.round(messageSize(message) / 4))}
          {activityText.tokens}
        </span>
      </summary>
      {blocks(message.content).map((block, position) => (
        <BlockView key={position} block={block} />
      ))}
      {Object.keys(extra).length > 0 && <JsonValue value={extra} />}
    </details>
  );
}
function Timeline({
  trace,
  selected,
  onSelect,
}: {
  trace: TurnTrace;
  selected?: TraceCall;
  onSelect(call: TraceCall): void;
}) {
  const start = Math.min(
    ...trace.calls.map((call) => time(call.startedAt)),
    time(trace.turn.startedAt ?? trace.turn.createdAt),
  );
  const end = Math.max(
    ...trace.calls.map((call) => time(call.endedAt)),
    trace.turn.finishedAt ? time(trace.turn.finishedAt) : start,
  );
  const span = Math.max(end - start, 1);
  if (!trace.calls.length)
    return <p class="trace-empty">{activityText.noModelCallsRecordedForThisTurn}</p>;
  return (
    <ol class="trace-timeline">
      {trace.calls.map((call, index) => {
        const left = ((time(call.startedAt) - start) / span) * 100;
        const width = Math.max(((time(call.endedAt) - time(call.startedAt)) / span) * 100, 0.5);
        const used = toolCalls(call);
        return (
          <li
            key={call.id}
            class={`trace-call${call.parentRunId || call.source === 'curator' ? ' is-nested' : ''}`}
          >
            <button
              type="button"
              aria-pressed={selected?.id === call.id}
              onClick={() => onSelect(call)}
            >
              <span class="trace-call-name">
                <span class="trace-label">{index + 1}</span>
                {callLabel(call)} · {call.model}
              </span>
              <span class="trace-call-meta">
                {seconds(time(call.endedAt) - time(call.startedAt))} ·{' '}
                {tokens(call.usage.inputTokens)}
                {activityText.in}
                {tokens(call.usage.outputTokens)}
                {activityText.out}
                {call.usage.costUsd !== null && ` · $${call.usage.costUsd.toFixed(4)}`}
                {call.error && ` · ${call.error}`}
              </span>
              <span class="trace-track" aria-hidden="true">
                <span
                  class={`trace-bar${call.error ? ' is-error' : ''}`}
                  style={{
                    left: `${left}%`,
                    width: `${width}%`,
                  }}
                />
              </span>
            </button>
            {used.length > 0 && (
              <ul class="trace-tools-used">
                {used.map((block) => (
                  <li key={block.id}>
                    <code>{block.name}</code>
                    <span>{JSON.stringify(block.arguments)}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ol>
  );
}
const ToolList = defineView(function ToolList(props: { tools: TraceTool[] }) {
  const query = shallowRef('');

  return () => {
    const shown = props.tools.filter((tool) =>
      `${tool.name} ${tool.description}`.toLowerCase().includes(query.value.toLowerCase()),
    );
    return (
      <>
        <div class="trace-toolbar">
          <span>
            {props.tools.length}
            {activityText.tools2}
            {tokens(Math.round(JSON.stringify(props.tools).length / 4))}
            {activityText.tokens}
          </span>
          <SearchField
            aria-label={activityText.filterTools}
            placeholder={activityText.filterTools}
            value={query.value}
            onInput={(event) => {
              query.value = event.target.value;
            }}
            onClear={() => {
              query.value = '';
            }}
          />
        </div>
        {shown.map((tool) => (
          <details key={tool.name} class="trace-tool" open>
            <summary>
              <code>{tool.name}</code>
              <span>
                {tokens(Math.round(JSON.stringify(tool).length / 4))}
                {activityText.tokens}
              </span>
            </summary>
            <pre>{tool.description}</pre>
            <span class="trace-label">{activityText.inputSchema}</span>
            <pre>{json(tool.parameters)}</pre>
          </details>
        ))}
      </>
    );
  };
});
function storedWidth() {
  const value = Number(readUiPreference('nod.trace-width'));
  return Number.isFinite(value) && value >= minimumWidth ? value : 520;
}
export const TraceDrawer = defineView(function TraceDrawer(props: {
  changed: unknown;
  onClose(): void;
}) {
  const id = useId();
  const recent = shallowRef<TraceTurn[]>([]);

  onChanges(
    () => [props.changed],
    () => {
      const controller = new AbortController();
      const refresh = () =>
        api<{
          turns: TraceTurn[];
        }>('/api/traces', {
          signal: controller.signal,
        })
          .then((found) => {
            recent.value = found.turns;
          })
          .catch(() => {});
      void refresh();
      window.addEventListener('nod:trace', refresh);
      return () => {
        controller.abort();
        window.removeEventListener('nod:trace', refresh);
      };
    },
  );
  const follow = shallowRef(true);

  const turnId = shallowRef(recent.value[0]?.id);

  const current = computed(() => (follow.value ? recent.value[0]?.id : turnId.value));
  const trace = shallowRef<TurnTrace>();

  const error = shallowRef('');

  const loading = shallowRef(false);

  const view = shallowRef<View>('timeline');
  const setView = setter(view);
  const selectedId = shallowRef<string>();

  const width = shallowRef(storedWidth());

  const expanded = shallowRef(false);

  const pageWidth = shallowRef(0);

  const widest = (page: number) => Math.max(minimumWidth, page - minimumWidth);
  onMount(() => {
    const page = root.value?.parentElement;
    if (!page) return;
    const measure = () => {
      pageWidth.value = page.clientWidth;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    return () => observer.disconnect();
  });
  const messagesOpen = shallowRef(true);

  onChanges(
    () => [expanded.value],
    () => {
      if (!expanded.value) return;
      const leave = (event: KeyboardEvent) => {
        if (event.key === 'Escape' && !event.defaultPrevented) expanded.value = false;
      };
      window.addEventListener('keydown', leave);
      return () => window.removeEventListener('keydown', leave);
    },
  );
  const root = shallowRef<HTMLElement | null>(null);
  const load = async (turn: string, signal?: AbortSignal) => {
    loading.value = true;
    try {
      const found = await api<TurnTrace>(`/api/turns/${turn}/trace`, {
        signal,
      });
      if (!signal?.aborted) {
        trace.value = found;
        error.value = '';
      }
    } catch (cause) {
      if (!signal?.aborted) error.value = errorMessage(cause);
    } finally {
      if (!signal?.aborted) loading.value = false;
    }
  };
  onChanges(
    () => [current.value, load],
    () => {
      if (!current.value) return;
      const controller = new AbortController();
      selectedId.value = undefined;
      error.value = '';
      void load(current.value, controller.signal);
      const updated = (event: Event) => {
        if (
          (
            event as CustomEvent<{
              turnId: string;
            }>
          ).detail?.turnId === current.value
        )
          void load(current.value, controller.signal);
      };
      window.addEventListener('nod:trace', updated);
      return () => {
        controller.abort();
        window.removeEventListener('nod:trace', updated);
      };
    },
  );
  onChanges(
    () => [recent.value],
    () => {
      const open = (event: Event) => {
        const turn = (
          event as CustomEvent<{
            turnId: string;
          }>
        ).detail?.turnId;
        if (!turn) return;
        follow.value = turn === recent.value[0]?.id;
        turnId.value = turn;
      };
      window.addEventListener('nod:open-trace', open);
      return () => window.removeEventListener('nod:open-trace', open);
    },
  );
  return () => {
    const shown = trace.value && trace.value.turn.id === current.value ? trace.value : undefined;
    const selected =
      shown?.calls.find((call) => call.id === selectedId.value) ??
      shown?.calls.find((call) => call.source === 'agent' && !call.parentRunId) ??
      shown?.calls[0];
    const totals = shown?.calls.reduce(
      (sum, call) => ({
        input: sum.input + call.usage.inputTokens,
        cached: sum.cached + call.usage.cacheReadTokens,
        output: sum.output + call.usage.outputTokens,
        cost: sum.cost + (call.usage.costUsd ?? 0),
        tools: sum.tools + toolCalls(call).length,
      }),
      {
        input: 0,
        cached: 0,
        output: 0,
        cost: 0,
        tools: 0,
      },
    );
    const duration =
      shown?.turn.startedAt &&
      (shown.turn.finishedAt ? time(shown.turn.finishedAt) : Date.now()) -
        time(shown.turn.startedAt);
    let body: VNodeChild = null;
    if (!current.value) body = <p class="trace-empty">{activityText.noTurnsInThisChatYet}</p>;
    else if (!shown)
      body = error.value ? (
        <p role="alert">{error.value}</p>
      ) : loading.value ? (
        <Loading label={activityText.loadingTrace} />
      ) : null;
    else if (view.value === 'timeline')
      body = (
        <>
          <Timeline
            trace={shown}
            selected={selected}
            onSelect={(call) => {
              selectedId.value = call.id;
              setView('messages');
            }}
          />
          {shown.steps.length > 0 && (
            <>
              <span class="trace-label">{activityText.turnEvents}</span>
              <ol class="trace-steps">
                {shown.steps.map((step) => (
                  <li key={step.id}>
                    <time>
                      +
                      {seconds(
                        time(step.createdAt) - time(shown.turn.startedAt ?? shown.turn.createdAt),
                      )}
                    </time>
                    <code>{step.type}</code>
                    <span>{step.summary}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </>
      );
    else if (!selected)
      body = <p class="trace-empty">{activityText.noModelCallsRecordedForThisTurn}</p>;
    else if (view.value === 'prompt')
      body = (
        <>
          <div class="trace-toolbar">
            <span>
              {activityText.call}
              {shown.calls.indexOf(selected) + 1} · {callLabel(selected)} ·{' '}
              {selected.systemPrompt.length.toLocaleString()}
              {activityText.characters}
            </span>
            <Copyable text={selected.systemPrompt} label={activityText.copySystemPrompt} />
          </div>
          <pre>{selected.systemPrompt}</pre>
        </>
      );
    else if (view.value === 'tools') body = <ToolList key={selected.id} tools={selected.tools} />;
    else if (view.value === 'messages')
      body = (
        <>
          <div class="trace-toolbar">
            <span>
              {activityText.call}
              {shown.calls.indexOf(selected) + 1} · {callLabel(selected)} · {selected.provider} ·{' '}
              {selected.model} · {selected.messages.length}
              {activityText.messagesSent}
            </span>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                messagesOpen.value = !messagesOpen.value;
              }}
            >
              {messagesOpen.value ? activityText.collapseAll : activityText.expandAll}
            </Button>
          </div>
          {selected.messages.map((message, index) => (
            <MessageView
              key={`${selected.id}.${index}.${messagesOpen.value}`}
              message={message}
              index={index}
              open={messagesOpen.value}
            />
          ))}
          <details class="trace-message is-output" open>
            <summary>
              <span class="trace-message-role">{activityText.response}</span>
              <span class="trace-label">{selected.stopReason}</span>
            </summary>
            {(selected.output?.content ?? []).map((block, index) => (
              <BlockView key={index} block={block} />
            ))}
            {selected.error && <pre role="alert">{selected.error}</pre>}
          </details>
        </>
      );
    else
      body = (
        <>
          <div class="trace-toolbar">
            <span>{activityText.everythingStoredForThisTurn}</span>
            <Copyable text={json(shown)} label={activityText.copyRawTrace} />
          </div>
          <pre>{json(shown)}</pre>
        </>
      );
    return (
      <aside
        ref={root}
        class={`artifact-drawer trace-drawer${expanded.value ? ' is-expanded' : ''}`}
        style={
          expanded.value
            ? undefined
            : {
                width: width.value,
                ['--artifact-width' as string]: `${width.value}px`,
              }
        }
        aria-label={activityText.turnTrace}
      >
        <div
          class="artifact-drawer-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label={activityText.resizeTrace}
          aria-valuemin={minimumWidth}
          aria-valuemax={widest(pageWidth.value)}
          aria-valuenow={width.value}
          tabindex={0}
          onKeydown={(event) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            const page = root.value?.parentElement;
            if (!page) return;
            event.preventDefault();
            const next = Math.min(
              Math.max(width.value + (event.key === 'ArrowLeft' ? 24 : -24), minimumWidth),
              widest(page.clientWidth),
            );
            width.value = next;
            writeUiPreference('nod.trace-width', String(next));
          }}
          onPointerdown={(event) => {
            const page = root.value?.parentElement;
            if (!page || event.button !== 0) return;
            event.preventDefault();
            const handle = event.currentTarget as HTMLDivElement;
            handle.setPointerCapture(event.pointerId);
            const right = page.getBoundingClientRect().right;
            let latest = width.value;
            page.classList.add('is-resizing-artifact');
            const follow = (move: PointerEvent) => {
              latest = Math.round(
                Math.min(Math.max(right - move.clientX, minimumWidth), widest(page.clientWidth)),
              );
              width.value = latest;
            };
            const stop = () => {
              page.classList.remove('is-resizing-artifact');
              handle.removeEventListener('pointermove', follow);
              handle.removeEventListener('pointerup', stop);
              handle.removeEventListener('pointercancel', stop);
              writeUiPreference('nod.trace-width', String(latest));
            };
            handle.addEventListener('pointermove', follow);
            handle.addEventListener('pointerup', stop);
            handle.addEventListener('pointercancel', stop);
          }}
        />
        <div class="artifact-drawer-panel">
          <header class="artifact-drawer-header">
            <div class="artifact-drawer-title">
              <h2>{activityText.trace}</h2>
              <Select
                className="trace-turn-picker"
                aria-label={activityText.turn}
                options={[
                  {
                    value: 'latest',
                    label: `Latest turn${recent.value[0] ? ` · ${recent.value[0].status}` : ''}`,
                  },
                  ...recent.value.map((turn) => ({
                    value: turn.id,
                    label: `${new Date(turn.startedAt).toLocaleTimeString()} · ${turn.source} · ${turn.status} · ${turn.prompt.replace(/\s+/g, ' ').slice(0, 48)}`,
                  })),
                ]}
                value={follow.value ? 'latest' : (current.value ?? '')}
                onValueChange={(next) => {
                  follow.value = next === 'latest';
                  turnId.value = next === 'latest' ? recent.value[0]?.id : next;
                }}
              />
            </div>
            <div class="artifact-drawer-actions">
              <Button
                variant="ghost"
                size="icon"
                aria-label={expanded.value ? activityText.exitFullScreen : activityText.fullScreen}
                title={expanded.value ? activityText.exitFullScreen : activityText.fullScreen}
                aria-pressed={expanded.value}
                onClick={() => {
                  expanded.value = !expanded.value;
                }}
              >
                {expanded.value ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={activityText.reloadTrace}
                title={commonText.reload}
                disabled={!current.value || loading.value}
                onClick={() => current.value && void load(current.value)}
              >
                <RefreshCw size={16} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                aria-label={activityText.closeTrace}
                title={commonText.close}
                onClick={props.onClose}
              >
                <X size={16} />
              </Button>
            </div>
          </header>
          {shown && totals && (
            <dl class="trace-stats">
              <div>
                <dt>{activityText.duration}</dt>
                <dd>{duration ? seconds(duration) : '–'}</dd>
              </div>
              <div>
                <dt>{activityText.modelCalls}</dt>
                <dd>{shown.calls.length}</dd>
              </div>
              <div>
                <dt>{activityText.toolCalls}</dt>
                <dd>{totals.tools}</dd>
              </div>
              <div>
                <dt>{activityText.tokensIn}</dt>
                <dd>
                  {tokens(totals.input)}
                  {totals.cached > 0 && (
                    <small>
                      {' '}
                      · {tokens(totals.cached)}
                      {activityText.cached}
                    </small>
                  )}
                </dd>
              </div>
              <div>
                <dt>{activityText.tokensOut}</dt>
                <dd>{tokens(totals.output)}</dd>
              </div>
              <div>
                <dt>{activityText.cost}</dt>
                <dd>${totals.cost.toFixed(3)}</dd>
              </div>
            </dl>
          )}
          <Tabs
            id={id}
            panelId={`${id}-panel`}
            label={activityText.traceView}
            items={views}
            value={view.value}
            onValueChange={setView}
            variant="underline"
            size="compact"
            className="trace-tabs"
          />
          <div id={`${id}-panel`} role="tabpanel" class="artifact-drawer-body trace-body">
            {body}
          </div>
        </div>
      </aside>
    );
  };
});
