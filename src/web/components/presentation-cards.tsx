import { commonText } from '../strings/common';
import { presentationText } from '../strings/presentation';
import { injectValue, defineView, setter, onChanges } from '../lib/view';
import { computed, shallowRef, Fragment, type VNodeChild } from 'vue';
import { appPagePath, appPages } from '../../shared/app-links';
import {
  compareColumn,
  draftSendLabel,
  mapLocationUrl,
  mapPoint,
  mapTileSize,
  type Presentation,
} from '../../shared/presentation';
import { copyContent } from '../lib/clipboard';
import { CardPickContext, type CardPick } from './card-pick-context';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  PenLine,
  Send,
} from '../design/icons';
export { CardPickContext, type CardPick };
const hostLabel = (link: string) => new URL(link).hostname.replace(/^www\./, '');
export function pickLinks(visual: Presentation) {
  if (visual.type === 'items') return visual.items.map(itemLink);
  if (visual.type === 'compare') return visual.columns.map((column) => compareColumn(column).url);
  return [];
}
export const CardPickSend = defineView(function CardPickSend(
  props: {
    placeholder?: string;
    action?: {
      label: string;
      icon?: VNodeChild;
    };
    links?: (string | undefined)[];
    children?: VNodeChild;
  },
  renderSlotContent,
) {
  const placeholder = computed(() => props.placeholder ?? presentationText.typeYourOwnAnswer);
  const pick = injectValue(CardPickContext);
  return () => {
    const activePick = pick.value;
    const link = activePick?.chosen.length === 1 ? props.links?.[activePick.chosen[0]!] : undefined;
    const extra =
      renderSlotContent() ??
      (link && (
        <a
          class="card-pick-open"
          href={link}
          target="_blank"
          rel="noopener noreferrer"
          referrerpolicy="no-referrer"
        >
          {presentationText.openOn}
          {hostLabel(link)}
          <ExternalLink size={14} aria-hidden="true" />
        </a>
      ));
    const open = activePick && !activePick.sent;
    if (!open && !extra) return null;
    const written = activePick?.written.trim() ?? '';
    const idle =
      !open || activePick.disabled || (!written && !props.action && !activePick.chosen.length);
    const send = () => {
      if (!idle)
        activePick.send(written || activePick.chosen.length ? undefined : props.action?.label);
    };
    const skip = () => {
      if (open && !activePick.disabled) activePick.skip();
    };
    const selectedCount = activePick?.chosen.length ?? 0;
    return (
      <div class="card-band card-pick-send">
        {open && (
          <div class="card-pick-input">
            <span class="choice-card-badge" data-on={written ? true : undefined} aria-hidden="true">
              <PenLine size={14} />
            </span>
            <input
              class="card-pick-write"
              value={activePick.written}
              maxlength={4000}
              placeholder={placeholder.value}
              aria-label={placeholder.value}
              readonly={activePick.disabled}
              onInput={(event) => activePick.write((event.currentTarget as HTMLInputElement).value)}
              onKeydown={(event) => {
                if (event.key !== 'Enter' || event.isComposing) return;
                event.preventDefault();
                send();
              }}
            />
          </div>
        )}
        <div class="card-pick-footer">
          {extra}
          {open && activePick.multiple && (
            <p class="card-pick-hint" aria-live="polite">
              {selectedCount
                ? presentationText.selectedcountSelected(String(selectedCount))
                : commonText.pickOneOrMore}
            </p>
          )}
          {open && (
            <div class="card-pick-actions">
              <button
                type="button"
                class="choice-card-skip"
                aria-disabled={activePick.disabled || undefined}
                onClick={skip}
              >
                {commonText.dismiss}
              </button>
              <button
                type="button"
                class="choice-card-done"
                aria-disabled={idle || undefined}
                onClick={send}
              >
                {props.action && !written && !activePick.multiple && !activePick.chosen.length ? (
                  <>
                    {props.action.icon}
                    {props.action.label}
                  </>
                ) : activePick.multiple && selectedCount > 0 ? (
                  presentationText.sendSelectedcount(String(selectedCount))
                ) : (
                  commonText.send
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };
});
type Visual<T extends Presentation['type']> = Extract<
  Presentation,
  {
    type: T;
  }
>;
type Item = Visual<'items'>['items'][number];
type Located = Item & {
  location: NonNullable<Item['location']>;
};
export function CardHead({
  visual,
}: {
  visual: Visual<'items' | 'schedule' | 'facts' | 'compare'>;
}) {
  return (
    <header class="card-head">
      <strong>{visual.title}</strong>
      {visual.type === 'facts' && visual.status && (
        <em class="card-status" data-tone={visual.status.tone}>
          {visual.status.label}
        </em>
      )}
    </header>
  );
}
export function CardNote({ note }: { note?: string }) {
  return note ? <p class="card-band card-note">{note}</p> : null;
}
function Chips({ badge, tags }: { badge?: string; tags?: string[] }) {
  if (!badge && !tags?.length) return null;
  return (
    <span class="card-chips">
      {badge && <span class="card-badge">{badge}</span>}
      {tags?.map((tag, index) => (
        <span key={index} class="card-tag">
          {tag}
        </span>
      ))}
    </span>
  );
}
const Choosable = defineView(function Choosable(
  props: {
    index: number;
    className: string;
    pick: CardPick;
    onChoose?(): void;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => {
    const chosen = props.pick.chosen.includes(props.index);
    const locked = props.pick.disabled || props.pick.sent;
    return (
      <button
        type="button"
        class={props.className}
        data-choice
        aria-pressed={chosen}
        aria-disabled={locked || undefined}
        onClick={() => {
          if (locked) return;
          props.pick.choose(props.index);
          props.onChoose?.();
        }}
      >
        {renderSlotContent()}
      </button>
    );
  };
});
function monogramLabel(text?: string) {
  const words = (text ?? '')
    .trim()
    .split(/[\s/&_-]+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word));
  if (!words.length) return '';
  if (words.length === 1) return Array.from(words[0]!)[0]?.toUpperCase() ?? '';
  const first = Array.from(words[0]!)[0] ?? '';
  const second = Array.from(words[1]!)[0] ?? '';
  return `${first}${second}`.toUpperCase();
}
const Picture = defineView(function Picture(props: {
  item: {
    image?: Item['image'];
  };
  className: string;
  keepSpace?: boolean;
  logo?: boolean;
  fallbackText?: string;
}) {
  const failed = shallowRef(false);

  return () => {
    if (!props.item.image || typeof props.item.image !== 'object' || failed.value) {
      if (!props.keepSpace) return null;
      const label = props.logo ? '' : monogramLabel(props.fallbackText);
      return (
        <span
          class={props.className}
          data-logo={props.logo || undefined}
          data-empty=""
          aria-hidden="true"
        >
          {label || null}
        </span>
      );
    }
    return (
      <img
        class={props.className}
        data-logo={props.logo || undefined}
        src={`/api/artifacts/${props.item.image.artifactId}`}
        alt={props.item.image.alt}
        loading="lazy"
        draggable={false}
        onError={() => {
          failed.value = true;
        }}
      />
    );
  };
});
const pictured = (item: Item) => Boolean(item.image && typeof item.image === 'object');
const itemLink = (item: Item) => item.url ?? (item.location && mapLocationUrl(item.location));
const Tiles = defineView(function Tiles(props: { visual: Visual<'items'> }) {
  const pick = injectValue(CardPickContext);
  const located = computed(() =>
    props.visual.items.every((item) => item.location) ? (props.visual.items as Located[]) : null,
  );
  const selected = shallowRef(0);
  const setSelected = setter(selected);
  return () => {
    const gallery = props.visual.items.some(pictured);
    return (
      <div class="card-band">
        {located.value && (
          <Pins
            items={located.value}
            map={props.visual.map}
            selected={selected.value}
            onSelect={setSelected}
          />
        )}
        <ul
          class="card-tiles"
          data-settled={(pick.value?.sent && pick.value.chosen.length > 0) || undefined}
          data-count={
            props.visual.items.length % 3 === 0 || props.visual.items.length === 5 ? 3 : 2
          }
          data-pictured={gallery || undefined}
        >
          {props.visual.items.map((item, index) => {
            const link = itemLink(item);
            const body = (
              <>
                <Picture
                  item={item}
                  className="card-tile-image"
                  keepSpace={gallery}
                  fallbackText={item.title}
                />
                <span class="card-tile-top">
                  {(props.visual.ranked || located.value) && (
                    <span class="card-rank">{index + 1}</span>
                  )}
                  {item.badge && <span class="card-badge">{item.badge}</span>}
                  {pick.value && (
                    <span
                      class="card-radio"
                      data-multiple={pick.value.multiple || undefined}
                      data-on={pick.value.chosen.includes(index) || undefined}
                    >
                      {pick.value.chosen.includes(index) && <Check size={12} aria-hidden="true" />}
                    </span>
                  )}
                </span>
                <span class="card-title">{item.title}</span>
                {item.sub && <span class="card-sub">{item.sub}</span>}
                {item.detail && <span class="card-tile-detail">{item.detail}</span>}
                {item.tags && <Chips tags={item.tags} />}
                {item.value && (
                  <span class="card-tile-value">
                    {item.value}
                    {item.valueSub && <small>{item.valueSub}</small>}
                  </span>
                )}
              </>
            );
            return (
              <li
                key={index}
                data-badge={item.badge ? true : undefined}
                data-chosen={pick.value?.chosen.includes(index) || undefined}
                data-selected={(located.value && selected.value === index) || undefined}
                onPointerenter={located.value ? () => setSelected(index) : undefined}
              >
                {pick.value ? (
                  <Choosable index={index} className="card-tile" pick={pick.value}>
                    {body}
                  </Choosable>
                ) : link ? (
                  <a
                    class="card-tile"
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerpolicy="no-referrer"
                  >
                    {body}
                  </a>
                ) : (
                  <div class="card-tile">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
  };
});
export const Items = defineView(function Items(props: {
  visual: Visual<'items'>;
  preferList?: boolean;
}) {
  const preferList = computed(() => props.preferList ?? false);
  const pick = injectValue(CardPickContext);
  return () => {
    const count = props.visual.items.length;
    const gallery =
      props.visual.items.filter(pictured).length >= Math.max(2, count - 1) &&
      props.visual.items.every(
        (item) => !item.status && !item.route && !item.facts?.length && !item.journeys,
      );
    const explicitTiles =
      props.visual.layout === 'tiles' &&
      !preferList.value &&
      !pick.value &&
      count <= 6 &&
      props.visual.items.every(
        (item) =>
          !item.status && !item.route && !item.warning && !item.facts?.length && !item.journeys,
      );
    if (props.visual.layout !== 'list' && count > 1 && (explicitTiles || (count <= 6 && gallery)))
      return <Tiles visual={props.visual} />;
    return <List visual={props.visual} />;
  };
});
const List = defineView(function List(props: { visual: Visual<'items'> }) {
  const located = computed(() =>
    props.visual.items.every((item) => item.location) ? (props.visual.items as Located[]) : null,
  );
  const open = shallowRef<number | null>(null);

  const selected = shallowRef(0);
  const setSelected = setter(selected);
  const pick = injectValue(CardPickContext);
  return () => {
    const dots = props.visual.items.some((item) => item.status);
    const pinned = Boolean(located.value && located.value.length > 1);
    const gutter = pick.value
      ? 'choice'
      : dots
        ? 'dot'
        : pinned || props.visual.ranked
          ? 'index'
          : undefined;
    const usualDate = mostCommon(props.visual.items.map((item) => item.route?.from.note));
    const hasImages = props.visual.items.some(pictured);
    const hasLogos = props.visual.items.some((item) => item.route && pictured(item));
    return (
      <div class="card-band">
        {props.visual.label && <p class="card-label">{props.visual.label}</p>}
        {located.value && located.value.length > 1 && (
          <Pins
            items={located.value}
            map={props.visual.map}
            selected={selected.value}
            onSelect={setSelected}
          />
        )}
        <ul
          class="card-items"
          data-gutter={gutter}
          data-pictured={hasImages || undefined}
          data-settled={(pick.value?.sent && pick.value.chosen.length > 0) || undefined}
        >
          {props.visual.items.map((item, index) => {
            const expandable = Boolean(item.detail || item.facts || item.journeys);
            const link = itemLink(item);
            const chosen = pick.value?.chosen.includes(index);
            const row = (
              <>
                {gutter === 'choice' && (
                  <span
                    class="card-radio"
                    data-multiple={pick.value?.multiple || undefined}
                    data-on={chosen || undefined}
                  >
                    {chosen && <Check size={12} aria-hidden="true" />}
                  </span>
                )}
                {gutter === 'dot' && (
                  <span class="card-dot" data-tone={item.status?.tone ?? 'none'} />
                )}
                {gutter === 'index' && <span class="card-index">{index + 1}</span>}
                {item.route && (
                  <Picture item={item} className="card-thumb" keepSpace={hasLogos} logo />
                )}
                <span class="card-main">
                  {item.route ? (
                    <RouteLine item={item} usualDate={usualDate} />
                  ) : (
                    <>
                      <span class="card-title-line">
                        <span class="card-title">{item.title}</span>
                        {item.badge && <span class="card-badge">{item.badge}</span>}
                      </span>
                      {(item.status || item.sub) && (
                        <span class="card-sub">
                          {item.status && <span class="card-row-status">{item.status.label}</span>}
                          {item.status && item.sub && ' · '}
                          {item.sub}
                        </span>
                      )}
                      {item.tags && <Chips tags={item.tags} />}
                    </>
                  )}
                  {item.warning && (
                    <span class="card-warning">
                      <AlertCircle size={13} aria-hidden="true" />
                      {item.warning}
                    </span>
                  )}
                </span>
                {item.value && (
                  <span class="card-value">
                    {item.value}
                    {item.valueSub && <small>{item.valueSub}</small>}
                  </span>
                )}
                {!item.route && <Picture item={item} className="card-thumb" />}
                {pick.value ? null : expandable ? (
                  <ChevronDown size={14} className="card-chevron" aria-hidden="true" />
                ) : (
                  link && <ExternalLink size={13} className="card-chevron" aria-hidden="true" />
                )}
              </>
            );
            const toggle = (
              <button
                type="button"
                class="card-toggle"
                aria-expanded={open.value === index}
                aria-label={
                  open.value === index ? presentationText.hideDetails : presentationText.showDetails
                }
                onClick={() => {
                  open.value = open.value === index ? null : index;
                }}
              >
                <ChevronDown size={14} aria-hidden="true" />
              </button>
            );
            return (
              <li
                key={index}
                data-open={open.value === index || undefined}
                data-tall={item.route || item.tags || item.warning ? true : undefined}
                data-chosen={chosen || undefined}
                data-selected={(located.value && selected.value === index) || undefined}
                onPointerenter={located.value ? () => setSelected(index) : undefined}
              >
                {pick.value ? (
                  <span class="card-row-pick">
                    <Choosable
                      index={index}
                      className="card-row"
                      pick={pick.value}
                      onChoose={
                        expandable
                          ? () => {
                              open.value = index;
                            }
                          : undefined
                      }
                    >
                      {row}
                    </Choosable>
                    {expandable && toggle}
                  </span>
                ) : expandable ? (
                  <button
                    type="button"
                    class="card-row"
                    aria-expanded={open.value === index}
                    onClick={() => {
                      open.value = open.value === index ? null : index;
                    }}
                  >
                    {row}
                  </button>
                ) : link ? (
                  <a
                    class="card-row"
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerpolicy="no-referrer"
                  >
                    {row}
                  </a>
                ) : (
                  <div class="card-row">{row}</div>
                )}
                {open.value === index && (
                  <div class="card-detail">
                    {item.detail && <p>{item.detail}</p>}
                    {item.journeys?.map((journey, index) => (
                      <Journey key={index} journey={journey} />
                    ))}
                    {item.facts && <Facts items={item.facts} />}
                    {link &&
                      !(pick.value?.chosen.length === 1 && pick.value.chosen[0] === index) && (
                        <a
                          class="button button-outline button-sm card-open"
                          href={link}
                          target="_blank"
                          rel="noopener noreferrer"
                          referrerpolicy="no-referrer"
                        >
                          {presentationText.openOn}
                          {hostLabel(link)}
                          <ExternalLink size={13} aria-hidden="true" />
                        </a>
                      )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    );
  };
});
function mostCommon(values: Array<string | undefined>) {
  const counts = new Map<string, number>();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
}
function RouteLine({ item, usualDate }: { item: Item; usualDate?: string }) {
  const route = item.route!;
  const timed = Boolean(route.from.time && route.to.time);
  const nextDay = Boolean(route.to.note && route.from.note && route.to.note !== route.from.note);
  const otherDate = route.from.note && route.from.note !== usualDate ? route.from.note : undefined;
  const places = `${route.from.place} → ${route.to.place}`;
  const via = route.middle && !item.valueSub ? `via ${route.middle.join(', ')}` : undefined;
  return (
    <>
      <span class="card-title-line">
        <span class="card-times">
          {timed ? (
            <>
              {route.from.time}
              <span class="card-dash"> – </span>
              {route.to.time}
              {nextDay && <sup>+1</sup>}
            </>
          ) : (
            places
          )}
        </span>
        {item.badge && <span class="card-badge">{item.badge}</span>}
      </span>
      <span class="card-sub">
        {[otherDate, item.title, timed ? places : undefined, via, route.duration, item.sub]
          .filter(Boolean)
          .join(' · ')}
      </span>
      {route.stops?.map((stop, index) => (
        <span class="card-stop" key={index}>
          {stop.label} · <b>{stop.place}</b>
          {stop.detail && ` · ${stop.detail}`}
        </span>
      ))}
    </>
  );
}
const Pins = defineView(function Pins(props: {
  items: Located[];
  map?: Visual<'items'>['map'];
  selected: number;
  onSelect: (index: number) => void;
}) {
  const broken = shallowRef(false);

  return () => {
    const activeMap = props.map;
    if (activeMap && !broken.value) {
      const rows = Math.ceil(activeMap.tiles.length / activeMap.columns);
      const width = activeMap.columns * mapTileSize;
      const height = rows * mapTileSize;
      return (
        <div
          class="card-map"
          style={{
            aspectRatio: `${width} / ${height}`,
          }}
        >
          <div
            class="card-map-tiles"
            style={{
              gridTemplateColumns: `repeat(${activeMap.columns}, 1fr)`,
            }}
          >
            {activeMap.tiles.map((tile) => (
              <img
                key={tile.artifactId}
                src={`/api/artifacts/${tile.artifactId}`}
                alt=""
                draggable={false}
                onError={() => {
                  broken.value = true;
                }}
              />
            ))}
          </div>
          {props.items.map((item, index) => {
            const point = mapPoint(item.location, activeMap.zoom, activeMap.x);
            return (
              <button
                key={index}
                type="button"
                class="card-map-pin"
                aria-label={presentationText.showTitle(String(item.title))}
                aria-pressed={props.selected === index}
                style={{
                  left: `${((point.x - activeMap.x * mapTileSize) / width) * 100}%`,
                  top: `${((point.y - activeMap.y * mapTileSize) / height) * 100}%`,
                }}
                onClick={() => props.onSelect(index)}
              >
                {index + 1}
              </button>
            );
          })}
          <a
            class="card-map-credit"
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
          >
            {presentationText.openstreetmap}
          </a>
        </div>
      );
    }
    const lat = props.items.map((item) => item.location.latitude);
    const lon = props.items.map((item) => item.location.longitude);
    const midLat = (Math.min(...lat) + Math.max(...lat)) / 2;
    const midLon = (Math.min(...lon) + Math.max(...lon)) / 2;
    const squash = Math.cos((midLat * Math.PI) / 180);
    const span = Math.max(
      (Math.max(...lon) - Math.min(...lon)) * squash,
      Math.max(...lat) - Math.min(...lat),
      0.001,
    );
    return (
      <div class="card-plot">
        <div class="places-plot">
          {props.items.map((item, index) => (
            <div
              key={index}
              class="place-marker-group"
              style={{
                left: `${50 + (((item.location.longitude - midLon) * squash) / span) * 70}%`,
                top: `${50 - ((item.location.latitude - midLat) / span) * 70}%`,
              }}
            >
              <button
                type="button"
                class="place-pin"
                aria-label={presentationText.showTitle(String(item.title))}
                aria-pressed={props.selected === index}
                onClick={() => props.onSelect(index)}
              >
                {index + 1}
              </button>
            </div>
          ))}
        </div>
        <span class="places-map-label">{presentationText.relativeLocations}</span>
      </div>
    );
  };
});
export function Schedule({ visual }: { visual: Visual<'schedule'> }) {
  const days: Array<{
    day?: string;
    items: Visual<'schedule'>['items'];
  }> = [];
  for (const item of visual.items) {
    const last = days.at(-1);
    if (last && (item.day === undefined || item.day === last.day)) last.items.push(item);
    else
      days.push({
        day: item.day,
        items: [item],
      });
  }
  return (
    <div class="card-band">
      {days.map((group, groupIndex) => (
        <section key={groupIndex} class="card-day">
          {group.day && <p class="card-label">{group.day}</p>}
          <ScheduleItems items={group.items} />
        </section>
      ))}
    </div>
  );
}
function ScheduleItems({ items }: { items: Visual<'schedule'>['items'] }) {
  return (
    <ol class="card-schedule">
      {items.map((item, index) => (
        <li key={index} data-quiet={item.quiet || undefined}>
          <span class="card-time">
            {item.start}
            {item.end && <small>{item.end}</small>}
          </span>
          <span class="card-bar" data-clash={item.clash || undefined} />
          <span class="card-main">
            <span class="card-title">{item.title}</span>
            {item.detail && <small>{item.detail}</small>}
          </span>
        </li>
      ))}
    </ol>
  );
}
function Journey({ journey }: { journey: NonNullable<Item['journeys']>[number] }) {
  return (
    <section class="card-journey">
      <header>
        <span>{journey.label}</span>
        {journey.summary && <small>{journey.summary}</small>}
      </header>
      <ol>
        {journey.legs.map((leg, index) => {
          const date = index === 0 || leg.from.note !== journey.legs[index - 1]!.to.note;
          return (
            <Fragment key={index}>
              <li data-kind="stop">
                <time>{leg.from.time}</time>
                <b>{leg.from.place}</b>
                {date && leg.from.note && <small>{leg.from.note}</small>}
              </li>
              <li data-kind="leg">
                <span>
                  {leg.name}
                  {leg.detail && <small> · {leg.detail}</small>}
                </span>
              </li>
              <li data-kind="stop">
                <time>{leg.to.time}</time>
                <b>{leg.to.place}</b>
                {leg.to.note && leg.to.note !== leg.from.note && <small>{leg.to.note}</small>}
              </li>
              {leg.after && (
                <li data-kind="wait">
                  <span>{leg.after}</span>
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
    </section>
  );
}
function useCopyState() {
  const state = shallowRef<'idle' | 'copied' | 'failed'>('idle');

  onChanges(
    () => [state.value],
    () => {
      if (state.value === 'idle') return;
      const timer = setTimeout(() => {
        state.value = 'idle';
      }, 2000);
      return () => clearTimeout(timer);
    },
  );
  const copy = (value: string) => {
    void copyContent(value)
      .then(() => {
        state.value = 'copied';
      })
      .catch(() => {
        state.value = 'failed';
      });
  };
  return computed(() => ({
    state: state.value,
    copy,
  }));
}
const CopyValueButton = defineView(function CopyValueButton(props: {
  value: string;
  label: string;
}) {
  const copyState = useCopyState();
  return () => {
    const statusText =
      copyState.value.state === 'copied'
        ? `Copied ${props.label}`
        : copyState.value.state === 'failed'
          ? `Could not copy ${props.label}`
          : `Copy ${props.label}`;
    return (
      <button
        type="button"
        class="card-copy"
        data-copy-state={copyState.value.state === 'idle' ? undefined : copyState.value.state}
        aria-label={statusText}
        title={
          copyState.value.state === 'copied'
            ? commonText.copied
            : copyState.value.state === 'failed'
              ? presentationText.couldNotCopy
              : presentationText.copyLabel(String(props.label))
        }
        onClick={() => copyState.value.copy(props.value)}
      >
        {copyState.value.state === 'copied' ? (
          <Check size={13} aria-hidden="true" />
        ) : (
          <Copy size={13} aria-hidden="true" />
        )}
      </button>
    );
  };
});
function Facts({
  items,
}: {
  items: Array<{
    label: string;
    value: string;
    strong?: boolean;
    copy?: boolean;
  }>;
}) {
  return (
    <dl class="card-facts">
      {items.map((item, index) => {
        const stacked =
          !item.copy &&
          (item.value.length > 56 ||
            item.label.length + item.value.length > 72 ||
            item.value.includes('\n'));
        return (
          <div
            key={index}
            data-strong={item.strong || undefined}
            data-stacked={stacked || undefined}
          >
            <dt>{item.label}</dt>
            <dd class={item.copy ? 'card-fact-copy' : undefined}>
              {item.copy ? <code>{item.value}</code> : item.value}
              {item.copy && <CopyValueButton value={item.value} label={item.label} />}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}
function Stats({ items }: { items: NonNullable<Visual<'facts'>['stats']> }) {
  return (
    <dl class="card-stats" data-count={items.length}>
      {items.map((item, index) => (
        <div key={index}>
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.sub && <dd class="card-stat-sub">{item.sub}</dd>}
        </div>
      ))}
    </dl>
  );
}
const FactReference = defineView(function FactReference(props: {
  reference: NonNullable<Visual<'facts'>['reference']>;
}) {
  const copyStatus = useCopyState();
  return () => {
    const ariaLabel =
      copyStatus.value.state === 'copied'
        ? `Copied ${props.reference.label}`
        : copyStatus.value.state === 'failed'
          ? `Could not copy ${props.reference.label}`
          : `Copy ${props.reference.label}`;
    return (
      <div class="card-band card-reference">
        <div class="card-reference-meta">
          <span class="card-reference-label">{props.reference.label}</span>
          <code class="card-reference-value">{props.reference.value}</code>
        </div>
        <button
          type="button"
          class="card-reference-copy"
          data-copy-state={copyStatus.value.state === 'idle' ? undefined : copyStatus.value.state}
          aria-label={ariaLabel}
          onClick={() => copyStatus.value.copy(props.reference.value)}
        >
          {copyStatus.value.state === 'copied' ? (
            <>
              <Check size={13} aria-hidden="true" />
              {commonText.copied}
            </>
          ) : copyStatus.value.state === 'failed' ? (
            <>
              <Copy size={13} aria-hidden="true" />
              {presentationText.couldNotCopy}
            </>
          ) : (
            <>
              <Copy size={13} aria-hidden="true" />
              {commonText.copy}
            </>
          )}
        </button>
      </div>
    );
  };
});
export function FactAction({ action }: { action?: Visual<'facts'>['action'] }) {
  if (!action) return null;
  const appPath = appPagePath(action.url);
  if (appPath) {
    const pageName = Object.hasOwn(appPages, appPath)
      ? appPages[appPath as keyof typeof appPages]
      : 'Nod';
    return (
      <div class="card-band card-action-bar">
        <a class="button button-outline button-sm card-action-link" href={appPath}>
          <span class="card-action-label">
            {action.label ?? presentationText.openPagename(String(pageName))}
          </span>
        </a>
      </div>
    );
  }
  const host = hostLabel(action.url);
  return (
    <div class="card-band card-action-bar">
      <a
        class="button button-outline button-sm card-action-link"
        href={action.url}
        target="_blank"
        rel="noopener noreferrer"
        referrerpolicy="no-referrer"
      >
        <span class="card-action-label">
          {action.label ?? presentationText.openOnHost(String(host))}
        </span>
        <ExternalLink size={13} aria-hidden="true" />
      </a>
      <span class="card-action-host">{host}</span>
    </div>
  );
}
export function FactList({ visual }: { visual: Visual<'facts'> }) {
  return (
    <>
      {visual.reference && <FactReference reference={visual.reference} />}
      {visual.stats && (
        <div class="card-band">
          <Stats items={visual.stats} />
        </div>
      )}
      {visual.items?.length ? (
        <div class="card-band">
          <Facts items={visual.items} />
        </div>
      ) : null}
    </>
  );
}
export const Compare = defineView(function Compare(props: { visual: Visual<'compare'> }) {
  const winner = computed(() => props.visual.winner);
  const columns = computed(() => props.visual.columns.map(compareColumn));
  const pick = injectValue(CardPickContext);
  return () => {
    return (
      <>
        {props.visual.verdict && <p class="card-band card-verdict">{props.visual.verdict}</p>}
        <div class="card-band">
          <div class="card-compare-scroll">
            <table
              class="card-compare"
              data-columns={props.visual.columns.length}
              data-settled={(pick.value?.sent && pick.value.chosen.length > 0) || undefined}
            >
              <thead>
                <tr>
                  <td />
                  {columns.value.map((column, index) => {
                    const chosen = pick.value?.chosen.includes(index) ?? false;
                    const body = (
                      <>
                        <Picture
                          item={column}
                          className="card-contender-image"
                          keepSpace={columns.value.some((other) => other.image)}
                          fallbackText={column.label}
                        />
                        <span class="card-contender-text">
                          <span class="card-title">
                            {column.url && !pick.value ? (
                              <a
                                href={column.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                referrerpolicy="no-referrer"
                              >
                                {column.label}
                              </a>
                            ) : (
                              column.label
                            )}
                          </span>
                          {column.sub && <span class="card-sub">{column.sub}</span>}
                        </span>
                        {winner.value === index && (
                          <span class="card-pick">{presentationText.pick}</span>
                        )}
                        {pick.value && (
                          <span
                            class="card-radio"
                            data-multiple={pick.value.multiple || undefined}
                            data-on={chosen || undefined}
                          >
                            {chosen && <Check size={12} aria-hidden="true" />}
                          </span>
                        )}
                      </>
                    );
                    return (
                      <th
                        key={index}
                        scope="col"
                        data-winner={winner.value === index || undefined}
                        data-chosen={chosen || undefined}
                      >
                        {pick.value ? (
                          <Choosable index={index} className="card-contender" pick={pick.value}>
                            {body}
                          </Choosable>
                        ) : (
                          <span class="card-contender">{body}</span>
                        )}
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {props.visual.rows.map((row, rowIndex) => {
                  const largest = Math.max(0, ...(row.amounts ?? []));
                  return (
                    <tr key={rowIndex}>
                      <th scope="row">{row.label}</th>
                      {row.values.map((value, index) => (
                        <td
                          key={index}
                          data-best={row.best === index || undefined}
                          data-winner={winner.value === index || undefined}
                        >
                          <span class="card-cell">
                            {row.best === index && (
                              <Check
                                size={12}
                                className="card-best"
                                aria-label={presentationText.better}
                              />
                            )}
                            {value}
                          </span>
                          {row.amounts && largest > 0 && (
                            <span class="card-barline" aria-hidden="true">
                              <i
                                style={{
                                  width: `${(row.amounts[index]! / largest) * 100}%`,
                                }}
                              />
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </>
    );
  };
});
const draftStatus = {
  draft: presentationText.draftNotSent,
  sent: presentationText.sent,
  scheduled: commonText.scheduled,
} as const;
export function Draft({ visual }: { visual: Visual<'draft'> }) {
  const people = [
    [presentationText.from, visual.from ? [visual.from] : undefined],
    [presentationText.to, visual.to],
    [presentationText.cc, visual.cc],
  ] as const;
  return (
    <>
      <header class="card-head card-draft-head">
        <strong>{visual.subject || visual.title}</strong>
        <em class="card-status" data-tone={visual.status === 'draft' ? undefined : 'done'}>
          {draftStatus[visual.status]}
          {visual.when ? ` · ${visual.when}` : ''}
        </em>
      </header>
      <div class="card-band">
        <Facts
          items={people.flatMap(([label, values]) =>
            values
              ? [
                  {
                    label,
                    value: values.join(', '),
                  },
                ]
              : [],
          )}
        />
      </div>
      <div class="card-band card-draft-body">{visual.body}</div>
      {visual.attachments && (
        <div class="card-band">
          <Chips tags={visual.attachments} />
        </div>
      )}
      <CardPickSend
        placeholder={presentationText.askForAChange}
        action={{
          label: draftSendLabel,
          icon: <Send size={14} aria-hidden="true" />,
        }}
      >
        {visual.open && (
          <a
            class="card-pick-open"
            href={visual.open}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
          >
            {commonText.open}
            {visual.via ? presentationText.inVia(String(visual.via)) : ''}
            <ExternalLink size={14} aria-hidden="true" />
          </a>
        )}
      </CardPickSend>
    </>
  );
}
