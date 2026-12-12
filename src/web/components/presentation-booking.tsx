import { presentationText } from '../strings/presentation';
import { setter, defineView } from '../lib/view';
import { shallowRef, type VNodeChild } from 'vue';
import { Collapsible } from '../design/controls';
import { reviewCount, type Presentation } from '../../shared/presentation';
import { useArtifactDrawer } from './artifact-context';
import { ArrowUpRight, CalendarClock, ChevronDown, ExternalLink, Maximize2 } from '../design/icons';
import { Toggle, ToggleGroup } from '../design/ui';
const priceLabel = /price|fare|cost|total|cena|preis|prix|precio|prezzo/i;
function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}
type BookingVisual = Extract<
  Presentation,
  {
    type: 'booking';
  }
>;
type Venue = Omit<
  BookingVisual,
  'version' | 'type' | 'title' | 'caption' | 'sources' | 'asOf' | 'alternatives'
>;
const VenuePhotos = defineView(function VenuePhotos(props: {
  photos: NonNullable<Venue['photos']>;
  name: string;
  action?: VNodeChild;
}) {
  const drawer = useArtifactDrawer();
  const active = shallowRef(0);
  const setActive = setter(active);
  const failed = shallowRef<ReadonlySet<string>>(new Set());
  const setFailed = setter(failed);
  return () => {
    const photo = props.photos[active.value]!;
    return (
      <div class="booking-photos">
        <div class="booking-photo-frame">
          {failed.value.has(photo.artifactId) ? (
            <div class="booking-photo-unavailable" role="status">
              <span>{photo.alt}</span>
              <small>{presentationText.thisPhotoIsUnavailable}</small>
            </div>
          ) : (
            <button
              class="booking-photo"
              type="button"
              aria-label={presentationText.openPhotoOfValueAlt(
                String(props.name),
                String(photo.alt),
              )}
              onClick={(event) =>
                drawer.value.open(photo.artifactId, {
                  element: event.currentTarget as HTMLButtonElement,
                  keyboard: event.detail === 0,
                })
              }
            >
              <img
                src={`/api/artifacts/${photo.artifactId}`}
                alt={photo.alt}
                loading="lazy"
                onError={() => setFailed((current) => new Set([...current, photo.artifactId]))}
              />
              {!props.action && (
                <span aria-hidden="true">
                  <Maximize2 size={14} />
                </span>
              )}
            </button>
          )}
          {props.action}
        </div>
        {props.photos.length > 1 && (
          <ToggleGroup
            className="booking-photo-picker"
            aria-label={presentationText.photosOfValue(String(props.name))}
            value={[String(active.value)]}
            onValueChange={([value]) => value && setActive(Number(value))}
          >
            {props.photos.map((item, index) => (
              <Toggle
                key={`${item.artifactId}-${index}`}
                value={String(index)}
                aria-label={presentationText.photoValueAlt(String(index + 1), String(item.alt))}
              >
                {failed.value.has(item.artifactId) ? (
                  <span>{index + 1}</span>
                ) : (
                  <img
                    src={`/api/artifacts/${item.artifactId}`}
                    alt=""
                    loading="lazy"
                    onError={() => setFailed((current) => new Set([...current, item.artifactId]))}
                  />
                )}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
      </div>
    );
  };
});
const VenueCard = defineView(function VenueCard(props: { venue: Venue; action?: VNodeChild }) {
  const open = shallowRef(false);
  const setOpen = setter(open);
  return () => {
    const hasPhotos = Boolean(props.venue.photos?.length);
    const first = props.venue.facts.findIndex((fact) => priceLabel.test(fact.label));
    const price = first > 1 ? first : -1;
    const summary = props.venue.facts.filter((_, index) => index < 2 || index === price);
    const rest = props.venue.facts.filter((_, index) => index >= 2 && index !== price);
    const more =
      rest.length > 0 || Boolean(props.venue.notes?.length) || Boolean(props.venue.rating);
    const host = props.venue.url ? hostOf(props.venue.url) : null;
    const labels = {
      option: presentationText.notBooked,
      pending: presentationText.pendingConfirmation,
      confirmed: presentationText.confirmed,
      cancelled: presentationText.cancelled,
    };
    return (
      <Collapsible.Root
        class="booking-summary"
        render={<section aria-label={props.venue.name} />}
        open={open.value}
        onOpenChange={setOpen}
      >
        <div class="booking-content">
          <div class="booking-name">
            <div class="booking-title">
              {!hasPhotos && (
                <span class="booking-symbol">
                  <CalendarClock size={16} aria-hidden="true" />
                  {!props.venue.url && props.action}
                </span>
              )}
              <h4>{props.venue.name}</h4>
            </div>
            <span class={`booking-status is-${props.venue.status}`}>
              {labels[props.venue.status]}
            </span>
          </div>
          <div class="booking-overview">
            <dl class="booking-facts">
              {summary.map((fact, index) => (
                <div key={index}>
                  <dt>{fact.label}</dt>
                  <dd>{fact.value}</dd>
                </div>
              ))}
            </dl>
            {props.venue.photos && props.venue.photos.length > 0 && (
              <VenuePhotos
                key={JSON.stringify(props.venue.photos)}
                photos={props.venue.photos}
                name={props.venue.name}
                action={!props.venue.url ? props.action : undefined}
              />
            )}
          </div>
          {more && (
            <Collapsible.Panel class="booking-details">
              {rest.length > 0 && (
                <dl class="booking-facts">
                  {rest.map((fact, index) => (
                    <div key={index}>
                      <dt>{fact.label}</dt>
                      <dd>{fact.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {props.venue.rating && <Rating rating={props.venue.rating} />}
              {props.venue.notes && props.venue.notes.length > 0 && (
                <div class="booking-notes">
                  <ul aria-label={presentationText.bookingNotes}>
                    {props.venue.notes.map((note, index) => (
                      <li key={index}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </Collapsible.Panel>
          )}
          {(props.venue.url || more) && (
            <div class="booking-actions">
              <div class="booking-buttons">
                {props.venue.url && (
                  <a
                    class="booking-check"
                    href={props.venue.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    referrerpolicy="no-referrer"
                  >
                    {props.venue.status === 'option'
                      ? host
                        ? presentationText.checkOnHost(String(host))
                        : presentationText.checkOnTheSite
                      : presentationText.viewBooking}
                    <ArrowUpRight size={16} aria-hidden="true" />
                  </a>
                )}
                {more && (
                  <Collapsible.Trigger class="booking-more">
                    {open.value ? presentationText.hideDetails : presentationText.seeDetails}
                    <ChevronDown size={14} aria-hidden="true" />
                  </Collapsible.Trigger>
                )}
              </div>
              {props.venue.url && props.action}
            </div>
          )}
        </div>
      </Collapsible.Root>
    );
  };
});
function Rating({ rating }: { rating: NonNullable<Venue['rating']> }) {
  return (
    <div class="booking-review">
      <a href={rating.url} target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">
        <span class="booking-rating">
          <strong>{rating.value}</strong>
          <span>/{rating.scale}</span>
        </span>
        <span class="booking-rating-source">
          <strong>{rating.sourceLabel}</strong>
          {rating.count !== undefined && <span>{reviewCount(rating.count)}</span>}
        </span>
        <ExternalLink size={14} aria-hidden="true" />
      </a>
      {rating.summary && <p class="booking-review-summary">{rating.summary}</p>}
    </div>
  );
}
export function Booking({ visual, action }: { visual: BookingVisual; action?: VNodeChild }) {
  return (
    <div class={`booking-venues${visual.alternatives?.length ? ' is-comparison' : ''}`}>
      {[visual, ...(visual.alternatives ?? [])].map((venue, index) => (
        <VenueCard key={index} venue={venue} action={index === 0 ? action : undefined} />
      ))}
    </div>
  );
}
