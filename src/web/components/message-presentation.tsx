import { BotAvatar } from './bot-avatar';
import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { lengthStyle, onMount, onChanges, defineView, injectValue, Suspense } from '../lib/view';
import { computed, shallowRef, useId, defineAsyncComponent, type Ref } from 'vue';
import { parseClayAvatar } from '../../shared/clay-avatar';
import { ApiError, errorMessage } from '../lib/api';
import { botPath, ChatBots } from '../lib/bots';
import { navigate } from '../lib/navigation';
import { presentationSchema, type Presentation } from '../../shared/presentation';
import {
  ArrowRight,
  Check,
  ChevronDown,
  ExternalLink,
  LoaderCircle,
  Maximize2,
} from '../design/icons';
import { useArtifactDrawer } from './artifact-context';
import { useAnalyticsView } from '../hooks/use-analytics-view';
import { captureAnalytics } from '../lib/analytics';
import { Button, Notice } from '../design/ui';

const ConnectApps = defineAsyncComponent(() =>
  import('./presentation-apps').then((m) => m.ConnectApps),
);
const Booking = defineAsyncComponent(() => import('./presentation-booking').then((m) => m.Booking));
const PresentationChart = defineAsyncComponent(() =>
  import('./presentation-chart').then((m) => m.PresentationChart),
);
const Flights = defineAsyncComponent(() => import('./presentation-travel').then((m) => m.Flights));
const Seats = defineAsyncComponent(() => import('./presentation-travel').then((m) => m.Seats));
const Places = defineAsyncComponent(() => import('./presentation-places').then((m) => m.Places));
const PresentationCards = defineAsyncComponent(() =>
  import('./presentation-cards').then(
    (m) =>
      function PresentationCards({
        visual,
        preferList,
      }: {
        visual: Presentation;
        preferList?: boolean;
      }) {
        return (
          <>
            {(visual.type === 'items' ||
              visual.type === 'schedule' ||
              visual.type === 'facts' ||
              visual.type === 'compare') && <m.CardHead visual={visual} />}
            {visual.type === 'items' && (
              <m.Items key={JSON.stringify(visual)} visual={visual} preferList={preferList} />
            )}
            {visual.type === 'schedule' && <m.Schedule visual={visual} />}
            {visual.type === 'facts' && <m.FactList visual={visual} />}
            {visual.type === 'compare' && <m.Compare visual={visual} />}
            {visual.type === 'draft' && <m.Draft visual={visual} />}
            {'note' in visual && <m.CardNote note={visual.note} />}
            {visual.type === 'facts' && <m.FactAction action={visual.action} />}
            {(visual.type === 'items' || visual.type === 'compare') && (
              <m.CardPickSend links={m.pickLinks(visual)} />
            )}
          </>
        );
      },
  ),
);
type Visual<T extends Presentation['type']> = Extract<
  Presentation,
  {
    type: T;
  }
>;
const PassCard = defineView(function PassCard(props: {
  visual: Visual<'pass'>;
  analyticsRef: Ref<HTMLElement | null>;
  passed?: boolean;
  disabled?: boolean;
  onPass?(): Promise<{
    botId: string;
    alreadySent: boolean;
  }>;
}) {
  const passed = computed(() => props.passed ?? false);
  const disabled = computed(() => props.disabled ?? false);
  const bots = injectValue(ChatBots);
  const bot = computed(() => bots.value.find((item) => item.id === props.visual.botId));
  const sending = shallowRef(false);

  const localSent = shallowRef(false);

  const issue = shallowRef<{
    text: string;
    waiting?: boolean;
  } | null>(null);

  const mounted = shallowRef(true);
  const sendingRef = shallowRef(false);
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
    };
  });
  const sent = computed(() => passed.value || localSent.value);
  onChanges(
    () => [sent.value, props.onPass, bot.value],
    () => {
      if (sent.value || !props.onPass || !bot.value) issue.value = null;
    },
  );
  return () => {
    const tone = bot.value ? parseClayAvatar(bot.value.avatar)?.color : undefined;
    const openBot = () => {
      if (bot.value) navigate(botPath(bot.value.id));
    };
    async function send() {
      if (
        !bot.value ||
        !props.onPass ||
        sendingRef.value ||
        sending.value ||
        sent.value ||
        disabled.value
      )
        return;
      sendingRef.value = true;
      sending.value = true;
      issue.value = null;
      try {
        await props.onPass();
        if (mounted.value) localSent.value = true;
      } catch (cause) {
        if (!mounted.value) return;
        const waiting = cause instanceof ApiError && cause.code === 'bot_waiting';
        issue.value = {
          text: errorMessage(cause),
          waiting,
        };
      } finally {
        sendingRef.value = false;
        if (mounted.value) sending.value = false;
      }
    }
    return (
      <section
        ref={props.analyticsRef}
        data-analytics-private
        class="message-presentation presentation-pass"
        aria-label={props.visual.title}
      >
        <blockquote class="pass-body">{props.visual.body}</blockquote>
        {bot.value ? (
          sent.value ? (
            <div class="message-schedule">
              <a
                href={botPath(bot.value.id)}
                class="message-schedule-button pass-button pass-sent bot-tone"
                data-tone={tone}
                onClick={(event) => {
                  if (
                    event.metaKey ||
                    event.ctrlKey ||
                    event.shiftKey ||
                    event.altKey ||
                    event.button !== 0
                  )
                    return;
                  event.preventDefault();
                  openBot();
                }}
              >
                <BotAvatar name={bot.value.name} avatar={bot.value.avatar} size="sm" />
                <Check size={14} aria-hidden="true" />
                {chatText.sentTo}
                {bot.value.name}
              </a>
            </div>
          ) : props.onPass ? (
            <div class="message-schedule">
              <button
                type="button"
                class="message-schedule-button pass-button bot-tone"
                data-tone={tone}
                disabled={disabled.value || sending.value}
                onClick={() => void send()}
              >
                <BotAvatar name={bot.value.name} avatar={bot.value.avatar} size="sm" />
                {sending.value ? (
                  <>
                    <LoaderCircle size={14} className="spin" aria-hidden="true" />
                    {commonText.sending}
                  </>
                ) : (
                  chatText.sendToValue(String(bot.value.name))
                )}
              </button>
            </div>
          ) : null
        ) : sent.value || props.onPass ? (
          <p class="pass-gone">
            {sent.value ? chatText.sentToARemovedBot : chatText.thisBotWasRemoved}
          </p>
        ) : null}
        {issue.value && (
          <Notice kind={issue.value.waiting ? 'info' : 'error'}>
            {issue.value.text}
            {issue.value.waiting && bot.value && (
              <>
                {' '}
                <Button type="button" variant="ghost" size="sm" onClick={openBot}>
                  {commonText.open2}
                  {bot.value.name}
                </Button>
              </>
            )}
          </Notice>
        )}
      </section>
    );
  };
});
export const MessagePresentation = defineView(function MessagePresentation(props: {
  value: unknown;
  messageId?: string;
  analyticsKey?: string;
  preferList?: boolean;
  passed?: boolean;
  passDisabled?: boolean;
  onPass?(): Promise<{
    botId: string;
    alreadySent: boolean;
  }>;
}) {
  const parsed = computed(() => presentationSchema.safeParse(props.value));
  const drawer = useArtifactDrawer();
  const titleId = useId();
  const root = useAnalyticsView<HTMLElement, 'presentation_viewed'>(() => ({
    event: 'presentation_viewed',
    properties: {
      kind: parsed.value.success ? parsed.value.data.type : 'image',
    },
    key: props.analyticsKey ?? props.messageId ?? titleId,
    enabled: parsed.value.success,
  }));
  return () => {
    if (!parsed.value.success)
      return (
        <p class="presentation-unavailable" role="status">
          {chatText.thisVisualIsUnavailableTheAnswerIs}
        </p>
      );
    const visual = parsed.value.data;
    if (visual.type === 'apps')
      return (
        <Suspense fallback={null}>
          <ConnectApps visual={visual} analyticsRef={root} />
        </Suspense>
      );
    if (visual.type === 'pass')
      return (
        <PassCard
          visual={visual}
          analyticsRef={root}
          passed={props.passed}
          disabled={props.passDisabled}
          onPass={props.onPass}
        />
      );
    const expandAction =
      props.messageId && visual.type !== 'image' ? (
        <Button
          variant="ghost"
          size="icon"
          className="presentation-expand"
          aria-label={chatText.openTitle(String(visual.title))}
          title={chatText.openVisual}
          onClick={(event) => {
            drawer.value.open(`presentation:${props.messageId}`, {
              element: event.currentTarget as HTMLButtonElement,
              keyboard: event.detail === 0,
            });
            captureAnalytics('presentation_action', {
              kind: visual.type,
              location: 'message',
              action: 'open',
            });
          }}
        >
          <Maximize2 size={16} aria-hidden="true" />
        </Button>
      ) : null;
    return (
      <section
        ref={root}
        data-analytics-private
        class={`message-presentation presentation-${visual.type}`}
        aria-label={visual.title}
      >
        {visual.type !== 'flights' && visual.type !== 'booking' && expandAction}
        <Suspense fallback={null}>
          {visual.type === 'image' && <PresentedImage key={visual.artifactId} visual={visual} />}
          {visual.type === 'flights' && (
            <Flights key={JSON.stringify(visual)} visual={visual} action={expandAction} />
          )}
          {visual.type === 'seats' && <Seats key={JSON.stringify(visual)} visual={visual} />}
          {visual.type === 'map' && <Places key={JSON.stringify(visual)} visual={visual} />}
          {visual.type === 'booking' && <Booking visual={visual} action={expandAction} />}
          {visual.type === 'diagram' && <Diagram key={JSON.stringify(visual)} visual={visual} />}
          {visual.type === 'chart' && (
            <PresentationChart key={JSON.stringify(visual)} visual={visual} />
          )}
          {(visual.type === 'items' ||
            visual.type === 'schedule' ||
            visual.type === 'facts' ||
            visual.type === 'compare' ||
            visual.type === 'draft' ||
            'note' in visual) && (
            <PresentationCards visual={visual} preferList={props.preferList} />
          )}
        </Suspense>
        {visual.type !== 'flights' && (visual.asOf || visual.sources.length > 0) && (
          <details class="presentation-sources">
            <summary>
              {visual.sources.length ? commonText.sources : chatText.dataDetails}
              <ChevronDown size={14} aria-hidden="true" />
            </summary>
            <div>
              {visual.asOf && (
                <p>
                  {commonText.asOf}
                  {visual.asOf}
                </p>
              )}
              {visual.sources.length > 0 && (
                <ul>
                  {visual.sources.map((source, index) => (
                    <li key={index}>
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        referrerpolicy="no-referrer"
                      >
                        {source.label}
                        <ExternalLink size={12} aria-hidden="true" />
                      </a>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </details>
        )}
      </section>
    );
  };
});
const PresentedImage = defineView(function PresentedImage(props: { visual: Visual<'image'> }) {
  const drawer = useArtifactDrawer();
  const failed = shallowRef(false);

  return () => {
    return failed.value ? (
      <p class="presentation-empty">
        {props.visual.alt}
        <br />
        {chatText.theImageCouldNotBeLoaded}
      </p>
    ) : (
      <button
        type="button"
        class="presentation-image-button"
        aria-label={chatText.openImageAlt(String(props.visual.alt))}
        onClick={(event) => {
          drawer.value.open(props.visual.artifactId, {
            element: event.currentTarget as HTMLButtonElement,
            keyboard: event.detail === 0,
          });
          captureAnalytics('presentation_action', {
            kind: props.visual.type,
            location: 'message',
            action: 'open',
          });
        }}
      >
        <img
          src={`/api/artifacts/${props.visual.artifactId}`}
          alt={props.visual.alt}
          loading="lazy"
          onError={() => {
            failed.value = true;
          }}
        />
      </button>
    );
  };
});
const Diagram = defineView(function Diagram(props: { visual: Visual<'diagram'> }) {
  const viewport = shallowRef<HTMLDivElement | null>(null);
  const availableWidth = shallowRef(0);

  onMount(() => {
    const element = viewport.value;
    if (!element) return;
    const measure = () => {
      availableWidth.value = element.clientWidth;
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  });
  const selected = shallowRef<string | null>(null);

  const markerId = computed(() => useId().replaceAll(':', ''));
  return () => {
    const nodes = new Map(
      props.visual.nodes.map((node, index) => [
        node.id,
        {
          ...node,
          index,
        },
      ]),
    );
    const active = new Set<string>();
    const visited = new Set<string>();
    const returns = new Set<(typeof props.visual.edges)[number]>();
    const visit = (id: string) => {
      if (visited.has(id)) return;
      active.add(id);
      for (const edge of props.visual.edges.filter((edge) => edge.from === id)) {
        if (active.has(edge.to)) returns.add(edge);
        else visit(edge.to);
      }
      active.delete(id);
      visited.add(id);
    };
    for (const id of nodes.keys())
      if (!props.visual.edges.some((edge) => edge.to === id && edge.from !== id)) visit(id);
    for (const id of nodes.keys()) visit(id);
    const rows = new Map<string, number>();
    const pending = new Set(nodes.keys());
    for (let pass = 0; pass < nodes.size; pass++) {
      for (const id of pending) {
        const parents = props.visual.edges.filter((edge) => edge.to === id && !returns.has(edge));
        if (parents.some((edge) => !rows.has(edge.from))) continue;
        rows.set(id, Math.max(-1, ...parents.map((edge) => rows.get(edge.from)!)) + 1);
        pending.delete(id);
      }
    }
    for (const id of pending) rows.set(id, Math.max(-1, ...rows.values()) + 1);
    const levels = Array.from(new Set(rows.values())).sort((a, b) => a - b);
    const width = Math.max(
      260,
      ...levels.map((level) => [...rows.values()].filter((row) => row === level).length * 180 + 80),
    );
    const points = new Map<
      string,
      {
        x: number;
        y: number;
      }
    >();
    for (const level of levels) {
      const ids = [...rows].filter(([, row]) => row === level).map(([id]) => id);
      ids.forEach((id, index) =>
        points.set(id, {
          x: 40 + ((index + 0.5) * (width - 80)) / ids.length,
          y: level * 140 + 64,
        }),
      );
    }
    const scale = availableWidth.value ? Math.min(1, availableWidth.value / width) : 1;
    const height = levels.length * 140;
    const edgeLabels: Array<{
      key: number;
      text: string;
      x: number;
      y: number;
    }> = [];
    const railTargets = [
      ...new Set(
        props.visual.edges
          .filter(
            (edge) =>
              edge.from !== edge.to && points.get(edge.to)!.y - points.get(edge.from)!.y !== 140,
          )
          .map((edge) => edge.to),
      ),
    ];
    const node = selected.value ? nodes.get(selected.value) : undefined;
    const connections = props.visual.edges.filter(
      (edge) => edge.from === selected.value || edge.to === selected.value,
    );
    return (
      <>
        <div class="diagram-scroll" ref={viewport} role="group" aria-label={chatText.diagram}>
          <div
            class="diagram-fit"
            style={{
              width: lengthStyle(width * scale),
              height: lengthStyle(height * scale),
            }}
          >
            <div
              class="diagram-canvas"
              style={{
                width: lengthStyle(width),
                height: lengthStyle(height),
                transform: `scale(${scale})`,
              }}
            >
              <svg width={width} height={height} aria-hidden="true">
                <defs>
                  <marker
                    id={markerId.value}
                    viewBox="0 0 10 10"
                    refX="9"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
                  </marker>
                </defs>
                {props.visual.edges.map((edge, index) => {
                  const a = points.get(edge.from)!,
                    b = points.get(edge.to)!;
                  const y1 = a.y + 42,
                    y2 = b.y - 44;
                  const slot = railTargets.indexOf(edge.to);
                  const rail = width - 12 - (slot % 6) * 6;
                  const loop = edge.from === edge.to;
                  const direct = b.y - a.y === 140;
                  const path = loop
                    ? `M ${a.x + 78} ${a.y - 14} H ${a.x + 98} V ${a.y + 58} H ${a.x} V ${a.y + 44}`
                    : direct
                      ? `M ${a.x} ${y1} C ${a.x} ${(y1 + y2) / 2}, ${b.x} ${(y1 + y2) / 2}, ${b.x} ${y2}`
                      : `M ${a.x} ${y1} V ${y1 + 16} H ${rail} V ${y2 - 16 - (slot % 4) * 6} H ${b.x} V ${y2}`;
                  const crowded = (key: 'from' | 'to', id: string) =>
                    props.visual.edges.filter(
                      (other) =>
                        other[key] === id &&
                        points.get(other.to)!.y - points.get(other.from)!.y === 140,
                    ).length > 1;
                  const along = crowded('to', edge.to)
                    ? crowded('from', edge.from)
                      ? 0
                      : 0.3
                    : 0.7;
                  if (edge.label && direct && along)
                    edgeLabels.push({
                      key: index,
                      text: edge.label,
                      x: a.x + (b.x - a.x) * along,
                      y: (y1 + y2) / 2,
                    });
                  return (
                    <path
                      key={index}
                      d={path}
                      marker-end={`url(#${markerId.value})`}
                      class={
                        edge.from === selected.value || edge.to === selected.value
                          ? 'is-selected'
                          : ''
                      }
                    />
                  );
                })}
              </svg>
              {edgeLabels.map((label) => (
                <span
                  key={label.key}
                  class="diagram-edge-label"
                  style={{
                    left: lengthStyle(label.x),
                    top: lengthStyle(label.y),
                  }}
                >
                  {label.text}
                </span>
              ))}
              {props.visual.nodes.map((item) => {
                const point = points.get(item.id)!;
                return (
                  <button
                    key={item.id}
                    type="button"
                    class="diagram-node"
                    style={{
                      left: lengthStyle(point.x - 78),
                      top: lengthStyle(point.y - 42),
                    }}
                    aria-pressed={item.id === selected.value}
                    title={item.label}
                    onClick={() => {
                      selected.value = item.id;
                    }}
                  >
                    <span>{item.label}</span>
                    {item.detail && <small>{item.detail}</small>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
        {node && (
          <div class="diagram-detail" aria-live="polite">
            <strong>{node.label}</strong>
            {node.detail && <p>{node.detail}</p>}
            {connections.length > 0 && (
              <ul>
                {connections.map((edge, index) => (
                  <li key={index}>
                    {nodes.get(edge.from)!.label}
                    <ArrowRight size={13} aria-label={chatText.to} />
                    {nodes.get(edge.to)!.label}
                    {edge.label && <span>{edge.label}</span>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </>
    );
  };
});
