import { presentationText } from '../strings/presentation';
import { lengthStyle, onMount, defineView } from '../lib/view';
import { shallowRef, computed, useId } from 'vue';
import type { Presentation } from '../../shared/presentation';
import { shorten } from '../../shared/text.ts';
import { Toggle, ToggleGroup } from '../design/ui';
type ChartVisual = Extract<
  Presentation,
  {
    type: 'chart';
  }
>;
type Series = ChartVisual['series'][number];
const colours = Array.from(
  {
    length: 12,
  },
  (_, index) => `var(--chart-${index + 1})`,
);
const outlines = Array.from(
  {
    length: 3,
  },
  (_, index) => `var(--chart-line-${index + 1})`,
);
const exact = (value: number) =>
  value !== 0 && (Math.abs(value) < 0.0001 || Math.abs(value) >= 1e15)
    ? String(value)
    : new Intl.NumberFormat(undefined, {
        maximumSignificantDigits: 21,
      }).format(value);
const tick = (value: number) =>
  new Intl.NumberFormat(undefined, {
    notation:
      Math.abs(value) >= 1e15 || (value !== 0 && Math.abs(value) < 0.01) ? 'scientific' : 'compact',
    maximumFractionDigits: 1,
  }).format(value);
function nextPoint(event: KeyboardEvent, index: number, count: number) {
  const next = {
    ArrowLeft: Math.max(0, index - 1),
    ArrowRight: Math.min(count - 1, index + 1),
    ArrowUp: Math.max(0, index - 1),
    ArrowDown: Math.min(count - 1, index + 1),
    Home: 0,
    End: count - 1,
  }[event.key];
  if (next !== undefined) event.preventDefault();
  return next;
}
function Reading({
  visual,
  series,
  label,
  id,
  left,
  top,
}: {
  visual: ChartVisual;
  series: Series[];
  label: string;
  id: string;
  left?: boolean;
  top?: number;
}) {
  return (
    <div
      class={`chart-reading${left ? ' is-left' : ''}`}
      id={id}
      ref={(elementRef) => {
        const node = elementRef as HTMLDivElement | null;
        if (node && top !== undefined)
          node.style.top = `${Math.max(8, Math.min(top, (node.parentElement?.clientHeight ?? 0) - node.offsetHeight - 8))}px`;
      }}
      role="status"
      aria-atomic="true"
    >
      <span class="chart-reading-label">{label}</span>
      {visual.unit && (
        <span class="chart-reading-unit">
          {presentationText.valuesIn}
          {visual.unit}
        </span>
      )}
      <dl>
        {series.map((item) => {
          const point = item.points.find((point) => point.label === label);
          return (
            <div key={item.id}>
              <dt>
                <i
                  style={{
                    background: colours[visual.series.indexOf(item)],
                  }}
                />
                {item.label}
              </dt>
              <dd>{point ? exact(point.value) : presentationText.notSupplied}</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
function measure(visual: ChartVisual) {
  const label = visual.yLabel?.trim();
  const unit = visual.unit?.trim();
  if (!label || !unit) return label || unit;
  return label.endsWith(')') || label.endsWith(` ${unit}`) ? label : `${label} (${unit})`;
}
const CartesianChart = defineView(function CartesianChart(props: { visual: ChartVisual }) {
  const canvas = shallowRef<SVGSVGElement | null>(null);
  const width = shallowRef(560);

  const hidden = shallowRef<ReadonlySet<string>>(new Set());

  const labels = computed(() => [
    ...new Set(props.visual.series.flatMap((series) => series.points.map((point) => point.label))),
  ]);
  const selection = shallowRef(props.visual.chart === 'line' ? labels.value.length - 1 : 0);

  const selected = computed(() => Math.min(selection.value, labels.value.length - 1));
  const active = shallowRef(false);

  const readingTop = shallowRef(8);

  const readingId = useId();
  const visible = computed(() =>
    props.visual.series.filter((series) => !hidden.value.has(series.id)),
  );
  const values = computed(() =>
    visible.value.flatMap((series) => series.points.map((point) => point.value)),
  );
  const magnitude = computed(() => Math.max(...values.value.map(Math.abs)) || 1);
  const low = computed(() => Math.min(0, ...values.value.map((value) => value / magnitude.value)));
  const high = computed(() => Math.max(0, ...values.value.map((value) => value / magnitude.value)));
  const span = computed(() => high.value - low.value || 1);
  const ratio = (value: number) => (value / magnitude.value - low.value) / span.value;
  const y = (value: number) => 190 - ratio(value) * 166;
  const plotWidth = computed(() => Math.max(80, width.value - 76));
  const x = (index: number) =>
    54 + (labels.value.length === 1 ? 0.5 : index / (labels.value.length - 1)) * plotWidth.value;
  const ticks = computed(() => [low.value, low.value + span.value / 2, low.value + span.value]);
  const step = computed(() =>
    Math.max(
      1,
      Math.ceil((labels.value.length - 1) / Math.max(1, Math.floor(plotWidth.value / 110))),
    ),
  );
  const inspect = (event: PointerEvent) => {
    const bounds = (event.currentTarget as SVGSVGElement).getBoundingClientRect();
    if (!bounds.width) return;
    const position =
      (((event.clientX - bounds.left) / bounds.width) * width.value - 54) / plotWidth.value;
    selection.value = Math.max(
      0,
      Math.min(labels.value.length - 1, Math.round(position * (labels.value.length - 1))),
    );
    active.value = true;
  };
  onMount(() => {
    if (!canvas.value || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) width.value = entry.contentRect.width;
    });
    observer.observe(canvas.value);
    return () => observer.disconnect();
  });
  return () => {
    return (
      <>
        <div class="chart-header">
          {props.visual.series.length > 1 ? (
            <ToggleGroup
              multiple
              className="chart-legend"
              aria-label={presentationText.chartSeries}
              value={visible.value.map((series) => series.id)}
              onValueChange={(shown) => {
                hidden.value = new Set(
                  props.visual.series
                    .filter((series) => !shown.includes(series.id))
                    .map((series) => series.id),
                );
              }}
            >
              {props.visual.series.map((series, index) => (
                <Toggle
                  key={series.id}
                  value={series.id}
                  disabled={visible.value.length === 1 && !hidden.value.has(series.id)}
                >
                  <i
                    style={{
                      background: colours[index],
                    }}
                  />
                  {series.label}
                </Toggle>
              ))}
            </ToggleGroup>
          ) : (
            <div class="chart-legend" aria-label={presentationText.chartSeries}>
              {props.visual.series.map((series, index) => (
                <span class="chart-series" key={series.id}>
                  <i
                    style={{
                      background: colours[index],
                    }}
                  />
                  {series.label}
                </span>
              ))}
            </div>
          )}
          {(props.visual.chart === 'line' ? measure(props.visual) : props.visual.xLabel) && (
            <span class="chart-measure">
              {props.visual.chart === 'line' ? measure(props.visual) : props.visual.xLabel}
            </span>
          )}
        </div>
        <div
          class="chart-plot"
          onPointerleave={(event) => {
            if (event.pointerType === 'mouse') active.value = false;
          }}
          onBlur={(event) => {
            if (
              !(event.currentTarget as HTMLDivElement).contains(event.relatedTarget as Node | null)
            )
              active.value = false;
          }}
          onKeydown={(event) => {
            if (event.key === 'Escape' && active.value) {
              event.stopPropagation();
              active.value = false;
            }
          }}
        >
          {active.value && (props.visual.chart === 'line' || visible.value.length > 1) && (
            <Reading
              visual={props.visual}
              series={visible.value}
              label={labels.value[selected.value]!}
              id={readingId}
              left={props.visual.chart === 'line' && selected.value >= labels.value.length / 2}
              top={props.visual.chart === 'bar' ? readingTop.value : undefined}
            />
          )}
          {props.visual.chart === 'line' ? (
            <>
              <svg
                ref={canvas}
                class="presentation-chart chart-line-plot"
                viewBox={`0 0 ${width.value} 224`}
                tabindex={0}
                role="group"
                aria-label={presentationText.titleValueUseArrowKeysToInspect(
                  String(props.visual.title),
                  String([props.visual.xLabel, props.visual.yLabel].filter(Boolean).join('. ')),
                )}
                aria-describedby={active.value ? readingId : undefined}
                onFocus={() => {
                  active.value = true;
                }}
                onKeydown={(event) => {
                  const next = nextPoint(event, selected.value, labels.value.length);
                  if (next !== undefined) {
                    selection.value = next;
                    active.value = true;
                  }
                }}
                onPointermove={(event) => {
                  if (event.pointerType === 'mouse') inspect(event);
                }}
                onPointerdown={(event) => {
                  (event.currentTarget as SVGSVGElement).focus();
                  inspect(event);
                }}
                onPointercancel={() => {
                  active.value = false;
                }}
              >
                <g aria-hidden="true">
                  {ticks.value.map((value, index) => (
                    <g key={index}>
                      <line
                        x1="54"
                        x2={width.value - 22}
                        y1={190 - ((value - low.value) / span.value) * 166}
                        y2={190 - ((value - low.value) / span.value) * 166}
                        class="chart-gridline"
                      />
                      <text
                        x="43"
                        y={194 - ((value - low.value) / span.value) * 166}
                        text-anchor="end"
                      >
                        {tick(value * magnitude.value)}
                      </text>
                    </g>
                  ))}
                  <line x1="54" x2={width.value - 22} y1={y(0)} y2={y(0)} class="chart-baseline" />
                  {active.value && (
                    <line
                      x1={x(selected.value)}
                      x2={x(selected.value)}
                      y1="20"
                      y2="194"
                      class="chart-crosshair"
                    />
                  )}
                  {visible.value.map((series) => {
                    const index = props.visual.series.indexOf(series);
                    return (
                      <g
                        key={series.id}
                        style={{
                          color: colours[index],
                        }}
                      >
                        <polyline
                          fill="none"
                          stroke="currentColor"
                          stroke-width="2.5"
                          stroke-linecap="round"
                          stroke-linejoin="round"
                          stroke-dasharray={index === 1 ? '6 4' : index === 2 ? '2 4' : undefined}
                          points={series.points
                            .map(
                              (point) =>
                                `${x(labels.value.indexOf(point.label))},${y(point.value)}`,
                            )
                            .join(' ')}
                        />
                        {series.points.map((point) => (
                          <circle
                            key={point.label}
                            cx={x(labels.value.indexOf(point.label))}
                            cy={y(point.value)}
                            r={active.value && point.label === labels.value[selected.value] ? 5 : 3}
                            fill="currentColor"
                            stroke="var(--surface)"
                            stroke-width="2"
                          ></circle>
                        ))}
                      </g>
                    );
                  })}
                  {labels.value.map(
                    (label, index) =>
                      (index === labels.value.length - 1 ||
                        (index % step.value === 0 &&
                          labels.value.length - 1 - index >= step.value)) && (
                        <text
                          key={label}
                          x={x(index)}
                          y="215"
                          text-anchor={
                            labels.value.length === 1
                              ? 'middle'
                              : index === 0
                                ? 'start'
                                : index === labels.value.length - 1
                                  ? 'end'
                                  : 'middle'
                          }
                        >
                          {shorten(label, 14)}
                        </text>
                      ),
                  )}
                </g>
              </svg>
            </>
          ) : (
            <div
              class="chart-bars"
              aria-label={props.visual.xLabel || presentationText.chartCategories}
            >
              {labels.value.map((label, index) => (
                <button
                  type="button"
                  key={label}
                  class="chart-bar-row"
                  tabindex={selected.value === index ? 0 : -1}
                  aria-pressed={active.value && selected.value === index}
                  aria-label={`${label}. ${visible.value.map((series) => `${series.label}: ${series.points.find((point) => point.label === label)?.value ?? 'not supplied'} ${props.visual.unit || ''}`).join('. ')}`}
                  onFocus={(event) => {
                    selection.value = index;
                    readingTop.value = (event.currentTarget as HTMLButtonElement).offsetTop;
                    active.value = true;
                  }}
                  onPointerenter={(event) => {
                    if (event.pointerType === 'mouse') {
                      selection.value = index;
                      readingTop.value = (event.currentTarget as HTMLButtonElement).offsetTop;
                      active.value = true;
                    }
                  }}
                  onClick={(event) => {
                    selection.value = index;
                    readingTop.value = (event.currentTarget as HTMLButtonElement).offsetTop;
                    active.value = true;
                  }}
                  onKeydown={(event) => {
                    const next = nextPoint(event, index, labels.value.length);
                    if (next !== undefined)
                      (event.currentTarget as HTMLButtonElement).parentElement
                        ?.querySelectorAll('button')
                        [next]?.focus();
                  }}
                >
                  <span class="chart-bar-heading">
                    <span>{label}</span>
                    {visible.value.length === 1 && (
                      <strong>
                        {visible.value[0]!.points.some((point) => point.label === label)
                          ? exact(
                              visible.value[0]!.points.find((point) => point.label === label)!
                                .value,
                            )
                          : '—'}
                      </strong>
                    )}
                  </span>
                  <svg
                    class="presentation-chart chart-bars-plot"
                    viewBox={`0 0 100 ${visible.value.length * 10 + 4}`}
                    style={{
                      height: lengthStyle(visible.value.length * 10 + 4),
                    }}
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <line
                      x1={ratio(0) * 100}
                      x2={ratio(0) * 100}
                      y1="0"
                      y2={visible.value.length * 10 + 4}
                      class="chart-baseline"
                      vector-effect="non-scaling-stroke"
                    />
                    {visible.value.map((series, seriesIndex) => {
                      const point = series.points.find((point) => point.label === label);
                      return point ? (
                        <g
                          key={series.id}
                          style={{
                            color: colours[props.visual.series.indexOf(series)],
                          }}
                        >
                          <rect
                            x={Math.min(ratio(0), ratio(point.value)) * 100}
                            y={seriesIndex * 10 + 2}
                            width={Math.abs(ratio(point.value) - ratio(0)) * 100}
                            height="7"
                            rx="1"
                            fill="currentColor"
                            stroke={outlines[props.visual.series.indexOf(series)]}
                            stroke-width="1"
                            vector-effect="non-scaling-stroke"
                          />
                          {point.value === 0 && (
                            <line
                              x1={ratio(0) * 100}
                              x2={ratio(0) * 100}
                              y1={seriesIndex * 10 + 1}
                              y2={seriesIndex * 10 + 10}
                              stroke={outlines[props.visual.series.indexOf(series)]}
                              stroke-width="3"
                              vector-effect="non-scaling-stroke"
                            />
                          )}
                        </g>
                      ) : null;
                    })}
                  </svg>
                </button>
              ))}
              <div class="chart-scale" aria-hidden="true">
                <span>{tick(low.value * magnitude.value)}</span>
                <span>{tick((low.value + span.value) * magnitude.value)}</span>
              </div>
            </div>
          )}
        </div>
        {(props.visual.chart === 'line' ? props.visual.xLabel : measure(props.visual)) && (
          <p class="chart-axis-label">
            {props.visual.chart === 'line' ? props.visual.xLabel : measure(props.visual)}
          </p>
        )}
        <div class="sr-only">
          <table>
            <caption>{props.visual.title}</caption>
            <thead>
              <tr>
                <th scope="col">{props.visual.xLabel || presentationText.category}</th>
                {props.visual.series.map((series) => (
                  <th scope="col" key={series.id}>
                    {series.label}
                    {props.visual.unit ? ` (${props.visual.unit})` : ''}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.value.map((label) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {props.visual.series.map((series) => {
                    const point = series.points.find((point) => point.label === label);
                    return (
                      <td key={series.id}>
                        {point ? exact(point.value) : presentationText.notSupplied}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </>
    );
  };
});
function slicePath(start: number, end: number, inner: number) {
  const point = (radius: number, angle: number) =>
    `${120 + Math.cos(angle) * radius} ${120 + Math.sin(angle) * radius}`;
  if (end - start >= Math.PI * 2 - 1e-10)
    return `M 120 24 A 96 96 0 1 1 120 216 A 96 96 0 1 1 120 24 Z${inner ? ` M 120 ${120 - inner} A ${inner} ${inner} 0 1 0 120 ${120 + inner} A ${inner} ${inner} 0 1 0 120 ${120 - inner} Z` : ''}`;
  const large = end - start > Math.PI ? 1 : 0;
  return `M ${point(96, start)} A 96 96 0 ${large} 1 ${point(96, end)} ${inner ? `L ${point(inner, end)} A ${inner} ${inner} 0 ${large} 0 ${point(inner, start)}` : 'L 120 120'} Z`;
}
const RadialChart = defineView(function RadialChart(props: { visual: ChartVisual }) {
  const points = computed(() => props.visual.series[0]!.points);
  const percentages = computed(() => props.visual.unit?.trim() === '%');
  const selected = shallowRef<number | null>(null);

  return () => {
    const scale = Math.max(...points.value.map((point) => point.value));
    const sum = points.value.reduce((total, point) => total + point.value / scale, 0);
    const total = points.value.reduce((total, point) => total + point.value, 0);
    const share = (value: number) => value / scale / sum;
    const percent = (value: number) =>
      value > 0 && share(value) < 0.001
        ? '<0.1%'
        : new Intl.NumberFormat(undefined, {
            style: 'percent',
            maximumFractionDigits: 1,
          }).format(share(value));
    const current = selected.value === null ? undefined : points.value[selected.value];
    let angle = -Math.PI / 2;
    return (
      <>
        <div class="chart-header">
          <span class="chart-series">{props.visual.series[0]!.label}</span>
        </div>
        <div
          class="chart-radial-layout"
          onPointerleave={(event) => {
            if (event.pointerType === 'mouse') selected.value = null;
          }}
          onBlur={(event) => {
            if (
              !(event.currentTarget as HTMLDivElement).contains(event.relatedTarget as Node | null)
            )
              selected.value = null;
          }}
        >
          <div class="chart-radial-figure">
            <svg
              class={`presentation-chart chart-radial-plot${current ? ' has-selection' : ''}`}
              viewBox="12 12 216 216"
              role="img"
              aria-label={presentationText.titleTotalValueValue3SelectACategory(
                String(props.visual.title),
                String(exact(Number(total.toPrecision(15)))),
                String(props.visual.unit || ''),
              )}
            >
              {points.value.map((point, index) => {
                const start = angle;
                angle += share(point.value) * Math.PI * 2;
                return (
                  point.value > 0 && (
                    <path
                      key={point.label}
                      d={slicePath(start, angle, props.visual.chart === 'donut' ? 64 : 0)}
                      fill={colours[index]}
                      fill-rule="evenodd"
                      stroke="var(--surface)"
                      stroke-width="2"
                      class={selected.value === index ? 'is-selected' : ''}
                      onPointerenter={(event) => {
                        if (event.pointerType === 'mouse') selected.value = index;
                      }}
                      onClick={() => {
                        selected.value = index;
                      }}
                    >
                      <title>{`${point.label}: ${point.value} ${props.visual.unit || ''}${percentages.value ? '' : `, ${percent(point.value)}`}`}</title>
                    </path>
                  )
                );
              })}
            </svg>
            {props.visual.chart === 'donut' && (
              <div class="chart-donut-centre" aria-hidden="true">
                <strong>
                  {tick(current?.value ?? total)}
                  {percentages.value ? '%' : ''}
                </strong>
                <span>{current?.label ?? presentationText.total}</span>
              </div>
            )}
          </div>
          <div class="chart-slices" aria-label={presentationText.chartCategories}>
            {points.value.map((point, index) => (
              <button
                type="button"
                key={point.label}
                class="chart-slice-option"
                tabindex={index === (selected.value ?? 0) ? 0 : -1}
                aria-label={`${point.label}: ${exact(point.value)} ${props.visual.unit || ''}${percentages.value ? '' : `, ${percent(point.value)}`}`}
                aria-pressed={selected.value === index}
                onFocus={() => {
                  selected.value = index;
                }}
                onPointerenter={(event) => {
                  if (event.pointerType === 'mouse') selected.value = index;
                }}
                onClick={() => {
                  selected.value = index;
                }}
                onKeydown={(event) => {
                  const next = nextPoint(event, index, points.value.length);
                  if (next !== undefined)
                    (event.currentTarget as HTMLButtonElement).parentElement
                      ?.querySelectorAll('button')
                      [next]?.focus();
                  if (event.key === 'Escape' && selected.value !== null) {
                    event.stopPropagation();
                    selected.value = null;
                  }
                }}
              >
                <i
                  style={{
                    background: colours[index],
                  }}
                />
                <span class="chart-slice-label">{point.label}</span>
                <span class="chart-slice-value">
                  <strong>
                    {exact(point.value)}
                    {props.visual.unit ? `${percentages.value ? '' : ' '}${props.visual.unit}` : ''}
                  </strong>
                  {!percentages.value && <small>{percent(point.value)}</small>}
                </span>
              </button>
            ))}
          </div>
        </div>
      </>
    );
  };
});
export function PresentationChart({ visual }: { visual: ChartVisual }) {
  return (
    <div class={`chart-content chart-${visual.chart}`}>
      {visual.chart === 'pie' || visual.chart === 'donut' ? (
        <RadialChart visual={visual} />
      ) : (
        <CartesianChart visual={visual} />
      )}
    </div>
  );
}
