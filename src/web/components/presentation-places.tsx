import { commonText } from '../strings/common';
import { presentationText } from '../strings/presentation';
import { lengthStyle, setter, onChanges, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { mapLocationUrl, type Presentation } from '../../shared/presentation';
import { ExternalLink, MapPin } from '../design/icons';
import { Button, Toggle, ToggleGroup } from '../design/ui';
import { Tooltip } from '../design/tooltip';
type PlacesVisual = Extract<
  Presentation,
  {
    type: 'map';
  }
>;
export const Places = defineView(function Places(props: { visual: PlacesVisual }) {
  const selected = shallowRef(props.visual.places[0]!.id);

  const map = shallowRef(false);
  const setMap = setter(map);
  const plot = shallowRef<HTMLDivElement | null>(null);
  const plotSize = shallowRef({
    width: 256,
    height: 136,
  });

  onChanges(
    () => [map.value],
    () => {
      if (!plot.value) return;
      const observer = new ResizeObserver(([entry]) => {
        if (entry && entry.contentRect.width && entry.contentRect.height) {
          plotSize.value = {
            width: entry.contentRect.width,
            height: entry.contentRect.height,
          };
        }
      });
      observer.observe(plot.value);
      return () => observer.disconnect();
    },
  );
  return () => {
    const place = props.visual.places.find((item) => item.id === selected.value)!;
    const latitudes = props.visual.places.map(
      (item) =>
        (Math.log(
          Math.tan(Math.PI / 4 + (Math.max(-85, Math.min(85, item.latitude)) * Math.PI) / 360),
        ) *
          180) /
        Math.PI,
    );
    const normalized = props.visual.places.map((item) => (item.longitude + 360) % 360);
    const ordered = [...normalized].sort((a, b) => a - b);
    let start = ordered[0]!;
    let largestGap = 0;
    ordered.forEach((longitude, index) => {
      const next =
        ordered[(index + 1) % ordered.length]! + (index === ordered.length - 1 ? 360 : 0);
      if (next - longitude > largestGap) {
        largestGap = next - longitude;
        start = ordered[(index + 1) % ordered.length]!;
      }
    });
    const longitudes = normalized.map((longitude) =>
      longitude < start ? longitude + 360 : longitude,
    );
    const west = Math.min(...longitudes);
    const east = Math.max(...longitudes);
    const south = Math.min(...latitudes);
    const north = Math.max(...latitudes);
    const span = Math.max(east - west, north - south, 0.002);
    const points = props.visual.places.map((item, index) => ({
      item,
      index,
      x: 50 + ((longitudes[index]! - (west + east) / 2) / span) * 64,
      y: 50 - ((latitudes[index]! - (south + north) / 2) / span) * 62,
    }));
    function position(group: typeof points) {
      const columns = Math.min(4, group.length);
      const rows = Math.ceil(group.length / columns);
      const width = group.length === 1 ? 36 : columns * 32 + (columns - 1) * 4 + 10;
      const height = group.length === 1 ? 36 : rows * 32 + (rows - 1) * 4 + 10;
      const x =
        (group.reduce((sum, point) => sum + point.x, 0) / group.length / 100) *
        plotSize.value.width;
      const y =
        (group.reduce((sum, point) => sum + point.y, 0) / group.length / 100) *
        plotSize.value.height;
      return {
        columns,
        width,
        height,
        x: Math.max(width / 2, Math.min(plotSize.value.width - width / 2, x)),
        y: Math.max(height / 2, Math.min(plotSize.value.height - height / 2, y)),
      };
    }
    const groups = points.map((point) => [point]);
    for (let index = 0; index < groups.length; index += 1) {
      for (let other = index + 1; other < groups.length; other += 1) {
        const first = position(groups[index]!);
        const next = position(groups[other]!);
        if (
          Math.abs(first.x - next.x) < (first.width + next.width) / 2 + 8 &&
          Math.abs(first.y - next.y) < (first.height + next.height) / 2 + 8
        ) {
          groups[index]!.push(...groups[other]!);
          groups[index]!.sort((a, b) => a.index - b.index);
          groups.splice(other, 1);
          index = -1;
          break;
        }
      }
    }
    const centerLat = Math.max(-85, Math.min(85, place.latitude));
    const query = new URLSearchParams({
      bbox: [
        Math.max(-180, place.longitude - 0.014),
        Math.max(-85, centerLat - 0.008),
        Math.min(180, place.longitude + 0.014),
        Math.min(85, centerLat + 0.008),
      ].join(','),
      layer: 'mapnik',
      marker: `${place.latitude},${place.longitude}`,
    });
    function move(event: KeyboardEvent, index: number) {
      const next =
        event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? props.visual.places.length - 1
            : ['ArrowRight', 'ArrowDown'].includes(event.key)
              ? (index + 1) % props.visual.places.length
              : ['ArrowLeft', 'ArrowUp'].includes(event.key)
                ? (index - 1 + props.visual.places.length) % props.visual.places.length
                : undefined;
      if (next === undefined || event.altKey || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      event.stopPropagation();
      selected.value = props.visual.places[next]!.id;
      (event.currentTarget as HTMLButtonElement)
        .closest('[data-place-options]')
        ?.querySelector<HTMLButtonElement>(`[data-place-id="${props.visual.places[next]!.id}"]`)
        ?.focus();
    }
    return (
      <>
        <div class="places-toolbar">
          <span>
            <MapPin size={16} aria-hidden="true" />
            {props.visual.places.length}{' '}
            {props.visual.places.length === 1 ? presentationText.place : presentationText.places}
          </span>
          <ToggleGroup
            className="places-view"
            aria-label={presentationText.locationView}
            value={[map.value ? 'map' : 'overview']}
            onValueChange={([value]) => value && setMap(value === 'map')}
          >
            <Toggle value="overview" render={<Button variant="ghost" size="sm" />}>
              {presentationText.overview}
            </Toggle>
            <Toggle value="map" render={<Button variant="ghost" size="sm" />}>
              {presentationText.map}
            </Toggle>
          </ToggleGroup>
        </div>
        <div class="places-layout">
          <div class="places-map">
            {map.value ? (
              <iframe
                key={selected.value}
                title={presentationText.mapOfValue(String(place.name))}
                src={`https://www.openstreetmap.org/export/embed.html?${query}`}
                sandbox="allow-scripts allow-same-origin"
                referrerpolicy="no-referrer"
                loading="lazy"
              />
            ) : (
              <>
                <div
                  ref={plot}
                  class="places-plot"
                  aria-label={presentationText.relativeLocationOverview}
                  data-place-options
                >
                  {groups.map((group) => {
                    const { columns, x, y } = position(group);
                    return (
                      <div
                        key={group[0]!.item.id}
                        class={`place-marker-group${group.length > 1 ? ' is-cluster' : ''}`}
                        style={{
                          left: lengthStyle(x),
                          top: lengthStyle(y),
                          gridTemplateColumns: `repeat(${columns}, ${group.length === 1 ? 36 : 32}px)`,
                        }}
                      >
                        {group.map(({ item, index }) => (
                          <Tooltip key={item.id} content={item.name}>
                            <button
                              type="button"
                              class="place-pin"
                              data-place-id={item.id}
                              aria-label={presentationText.showValue(String(item.name))}
                              aria-pressed={item.id === selected.value}
                              onClick={() => {
                                selected.value = item.id;
                              }}
                              onKeydown={(event) => move(event, index)}
                            >
                              {index + 1}
                            </button>
                          </Tooltip>
                        ))}
                      </div>
                    );
                  })}
                </div>
                <span class="places-map-label">{presentationText.relativeLocations}</span>
              </>
            )}
          </div>
          <ol class="places-list" aria-label={presentationText.places2} data-place-options>
            {props.visual.places.map((item, index) => (
              <li key={item.id}>
                <button
                  type="button"
                  class="place-select"
                  data-place-id={item.id}
                  aria-pressed={item.id === selected.value}
                  onClick={() => {
                    selected.value = item.id;
                  }}
                  onKeydown={(event) => move(event, index)}
                >
                  <span class="place-index">{index + 1}</span>
                  <span>
                    <strong>{item.name}</strong>
                    {item.description && <span>{item.description}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
        <div class="place-actions">
          <Tooltip content={place.name}>
            <span aria-live="polite">{place.name}</span>
          </Tooltip>
          <div class="place-links">
            {place.url && (
              <a
                href={place.url}
                target="_blank"
                rel="noopener noreferrer"
                referrerpolicy="no-referrer"
              >
                {commonText.source}
                <span class="sr-only">
                  {presentationText.for}
                  {place.name}
                </span>
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            )}
            <a
              href={mapLocationUrl(place)}
              target="_blank"
              rel="noopener noreferrer"
              referrerpolicy="no-referrer"
            >
              {presentationText.openInMaps}
              <span class="sr-only">
                {presentationText.for}
                {place.name}
              </span>
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          </div>
        </div>
      </>
    );
  };
});
