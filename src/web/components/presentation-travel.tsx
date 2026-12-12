import { commonText } from '../strings/common';
import { presentationText } from '../strings/presentation';
import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef, useId, type VNodeChild } from 'vue';
import type { Presentation } from '../../shared/presentation';
import { AlertCircle, ArrowRight, Check, ChevronDown, ExternalLink, Plane } from '../design/icons';
import { Tooltip } from '../design/tooltip';
import { Toggle, ToggleGroup } from '../design/ui';
type FlightsVisual = Extract<
  Presentation,
  {
    type: 'flights';
  }
>;
type SeatsVisual = Extract<
  Presentation,
  {
    type: 'seats';
  }
>;
type Journey = FlightsVisual['options'][number]['journeys'][number];
function FlightAirport({
  point,
  compact = false,
  showDate = true,
}: {
  point: Journey['segments'][number]['departure'];
  compact?: boolean;
  showDate?: boolean;
}) {
  return (
    <div class="flight-airport">
      <strong>{point.time}</strong>
      <span class="flight-airport-code">{point.airport}</span>
      {showDate && point.date && <span class="flight-airport-date">{point.date}</span>}
      {!compact && point.terminal && (
        <span>
          {presentationText.terminal}
          {point.terminal}
        </span>
      )}
      {!compact && point.timeZone && <small>{point.timeZone}</small>}
    </div>
  );
}
function JourneyStops({ journey }: { journey: Journey }) {
  const stops = journey.segments.flatMap((segment, index) => [
    ...(segment.technicalStops ?? []).map((stop) => ({
      airport: stop.airport,
      duration: stop.duration,
      type: presentationText.technicalStop2,
    })),
    ...(segment.connectionAfter
      ? [
          {
            airport:
              segment.arrival.airport === journey.segments[index + 1]!.departure.airport
                ? segment.arrival.airport
                : `${segment.arrival.airport} → ${journey.segments[index + 1]!.departure.airport}`,
            duration: segment.connectionAfter.duration,
            type:
              segment.connectionAfter.airportChange === 'yes'
                ? presentationText.airportChange
                : presentationText.connection2,
          },
        ]
      : []),
  ]);
  if (!stops.length) return null;
  return (
    <ul
      class="flight-summary-stops"
      aria-label={presentationText.labelStops(String(journey.label))}
    >
      {stops.map((stop, index) => (
        <li key={index}>
          <span>{stop.type}</span>
          <strong>{stop.airport}</strong>
          {stop.duration && <span>{stop.duration}</span>}
        </li>
      ))}
    </ul>
  );
}
export function Flights({ visual, action }: { visual: FlightsVisual; action?: VNodeChild }) {
  return (
    <div class="flight-options">
      {visual.options.map((flight, optionIndex) => {
        const booked = flight.status === 'booked';
        const bookingUnknown = flight.status === 'unknown';
        const airlines = [
          ...new Set(
            flight.journeys.flatMap((journey) =>
              journey.segments.map((segment) => segment.airline),
            ),
          ),
        ].join(' + ');
        const warnings = [
          ...new Set(
            flight.journeys.flatMap((journey) =>
              journey.segments.flatMap((segment, index) => {
                const connection = segment.connectionAfter;
                return connection
                  ? [
                      connection.airportChange === 'yes'
                        ? `Airport change: ${segment.arrival.airport} → ${journey.segments[index + 1]!.departure.airport}`
                        : undefined,
                      connection.selfTransfer === 'yes' ? presentationText.selfTransfer : undefined,
                    ].filter((value): value is string => Boolean(value))
                  : [];
              }),
            ),
          ),
        ];
        const hasDetails = Boolean(
          flight.label ||
          flight.bookingReference ||
          flight.baggage ||
          flight.url ||
          visual.asOf ||
          visual.sources.length ||
          flight.journeys.some((journey) =>
            journey.segments.some(
              (segment) =>
                segment.departure.terminal ||
                segment.arrival.terminal ||
                segment.departure.timeZone ||
                segment.arrival.timeZone ||
                segment.operatedBy ||
                segment.aircraft ||
                segment.cabin ||
                segment.connectionAfter ||
                segment.technicalStops?.length,
            ),
          ),
        );
        return (
          <article
            class={`flight-option${flight.recommended && !booked && !bookingUnknown ? ' is-recommended' : ''}`}
            key={flight.id}
            aria-label={airlines}
          >
            <div class="flight-overview">
              <div class="flight-topline">
                <span class="flight-airline">
                  <span class="flight-airline-symbol">
                    <Plane size={16} aria-hidden="true" />
                    {!hasDetails && optionIndex === 0 && action}
                  </span>
                  <span>{airlines}</span>
                </span>
                <div class="flight-summary-meta">
                  {booked || bookingUnknown ? (
                    <span class="flight-status">
                      {booked && <Check size={12} aria-hidden="true" />}
                      {booked ? presentationText.booked : presentationText.bookingStatusUnknown}
                    </span>
                  ) : (
                    flight.recommended && (
                      <span class="presentation-tag">{commonText.recommended}</span>
                    )
                  )}
                  {flight.price && <span class="flight-price">{flight.price}</span>}
                </div>
              </div>
              {flight.journeys.map((journey) => {
                const departure = journey.segments[0]!.departure;
                const arrival = journey.segments.at(-1)!.arrival;
                const duration =
                  journey.duration ??
                  (journey.segments.length === 1 ? journey.segments[0]!.duration : undefined);
                const nonstop =
                  journey.segments.length === 1 &&
                  journey.segments[0]!.technicalStops?.length === 0;
                const flightNumbers = journey.segments
                  .map((segment) => segment.flightNumber)
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <div class="flight-summary-journey" key={journey.id}>
                    <div class="flight-journey-heading">
                      <span class="flight-journey-date">
                        <span>{journey.label}</span>
                        {departure.date && <strong>{departure.date}</strong>}
                      </span>
                      {flightNumbers && <span class="flight-numbers">{flightNumbers}</span>}
                    </div>
                    <div class="flight-route">
                      <FlightAirport point={departure} compact showDate={false} />
                      <div class="flight-journey">
                        <span class="flight-track" aria-hidden="true">
                          <i />
                          <Plane size={16} />
                          <i />
                        </span>
                        {duration && <span>{duration}</span>}
                        {nonstop && <span>{presentationText.nonstop}</span>}
                      </div>
                      <FlightAirport
                        point={arrival}
                        compact
                        showDate={arrival.date !== departure.date}
                      />
                    </div>
                    <JourneyStops journey={journey} />
                  </div>
                );
              })}
              {warnings.length > 0 && (
                <div class="flight-warnings">
                  <AlertCircle size={15} aria-hidden="true" />
                  <span>{warnings.join(' · ')}</span>
                </div>
              )}
            </div>
            {hasDetails && (
              <div class="flight-actions">
                <details class="flight-disclosure">
                  <summary class="flight-details-toggle">
                    <span class="flight-toggle-closed">{commonText.details}</span>
                    <span class="flight-toggle-open">{presentationText.hideDetails}</span>
                    <ChevronDown size={16} aria-hidden="true" />
                  </summary>
                  <div class="flight-details">
                    {flight.label && <p class="flight-description">{flight.label}</p>}
                    {(flight.bookingReference || flight.baggage) && (
                      <dl class="flight-facts">
                        {flight.bookingReference && (
                          <div>
                            <dt>{presentationText.bookingReference}</dt>
                            <dd>{flight.bookingReference}</dd>
                          </div>
                        )}
                        {flight.baggage && (
                          <div>
                            <dt>{presentationText.baggage}</dt>
                            <dd>{flight.baggage}</dd>
                          </div>
                        )}
                      </dl>
                    )}
                    {flight.journeys
                      .filter(
                        (journey) =>
                          journey.segments.length > 1 ||
                          journey.segments.some(
                            (segment) =>
                              segment.departure.terminal ||
                              segment.arrival.terminal ||
                              segment.departure.timeZone ||
                              segment.arrival.timeZone ||
                              segment.operatedBy ||
                              segment.aircraft ||
                              segment.cabin ||
                              segment.technicalStops?.length,
                          ),
                      )
                      .map((journey) => (
                        <section
                          class="flight-itinerary"
                          key={journey.id}
                          aria-label={journey.label}
                        >
                          <h4>{journey.label}</h4>
                          <ol class="flight-segments">
                            {journey.segments.map((segment, index) => (
                              <li key={index}>
                                {journey.segments.length > 1 && (
                                  <div class="flight-segment-heading">
                                    <strong>
                                      {[segment.airline, segment.flightNumber]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </strong>
                                    {segment.duration && <span>{segment.duration}</span>}
                                  </div>
                                )}
                                {segment.operatedBy && (
                                  <p class="flight-segment-meta">
                                    {presentationText.operatedBy}
                                    {segment.operatedBy}
                                  </p>
                                )}
                                {journey.segments.length > 1 ? (
                                  <div class="flight-segment-route">
                                    <FlightAirport point={segment.departure} />
                                    <ArrowRight size={16} aria-hidden="true" />
                                    <FlightAirport point={segment.arrival} />
                                  </div>
                                ) : (
                                  <dl class="flight-facts flight-endpoints">
                                    {(['departure', 'arrival'] as const).map((end) => {
                                      const point = segment[end];
                                      if (!point.terminal && !point.timeZone) return null;
                                      return (
                                        <div key={end}>
                                          <dt>
                                            {end === 'departure'
                                              ? presentationText.departure
                                              : presentationText.arrival}
                                          </dt>
                                          <dd>
                                            {point.terminal && (
                                              <span>
                                                {presentationText.terminal}
                                                {point.terminal}
                                              </span>
                                            )}
                                            {point.timeZone && <span>{point.timeZone}</span>}
                                          </dd>
                                        </div>
                                      );
                                    })}
                                  </dl>
                                )}
                                {(segment.aircraft || segment.cabin) && (
                                  <p class="flight-segment-meta">
                                    {[segment.aircraft, segment.cabin].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                                {segment.technicalStops?.map((stop, stopIndex) => (
                                  <div class="flight-stop" key={stopIndex}>
                                    <strong>
                                      {presentationText.technicalStop}
                                      {stop.airport}
                                    </strong>
                                    {stop.duration && <span>{stop.duration}</span>}
                                    {stop.details && <p>{stop.details}</p>}
                                  </div>
                                ))}
                                {segment.connectionAfter && (
                                  <div
                                    class={`flight-connection${segment.connectionAfter.airportChange === 'yes' || segment.connectionAfter.selfTransfer === 'yes' ? ' has-risk' : ''}`}
                                  >
                                    <strong>
                                      {presentationText.connection}
                                      {segment.arrival.airport}
                                      {segment.arrival.airport !==
                                        journey.segments[index + 1]!.departure.airport &&
                                        ` → ${journey.segments[index + 1]!.departure.airport}`}
                                    </strong>
                                    {segment.connectionAfter.duration && (
                                      <span>{segment.connectionAfter.duration}</span>
                                    )}
                                    {segment.connectionAfter.airportChange === 'yes' && (
                                      <p>{presentationText.airportChange}</p>
                                    )}
                                    {segment.connectionAfter.selfTransfer === 'yes' && (
                                      <p>{presentationText.selfTransfer}</p>
                                    )}
                                    {(segment.connectionAfter.airportChange === 'unknown' ||
                                      segment.connectionAfter.selfTransfer === 'unknown') && (
                                      <p>{presentationText.transferArrangementsUnconfirmed}</p>
                                    )}
                                    {segment.connectionAfter.details && (
                                      <p>{segment.connectionAfter.details}</p>
                                    )}
                                  </div>
                                )}
                              </li>
                            ))}
                          </ol>
                        </section>
                      ))}
                    {flight.url && (
                      <a
                        class="flight-source-link"
                        href={flight.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        referrerpolicy="no-referrer"
                      >
                        {booked ? presentationText.viewBooking : presentationText.viewFlight}{' '}
                        <ExternalLink size={14} aria-hidden="true" />
                      </a>
                    )}
                    {(visual.asOf || visual.sources.length > 0) && (
                      <div class="flight-evidence">
                        {visual.asOf && (
                          <span>
                            {commonText.asOf}
                            {visual.asOf}
                          </span>
                        )}
                        {visual.sources.length > 0 && (
                          <div class="flight-sources" aria-label={commonText.sources}>
                            {visual.sources.map((source, index) => (
                              <a
                                key={index}
                                href={source.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                referrerpolicy="no-referrer"
                              >
                                {source.label} <ExternalLink size={12} aria-hidden="true" />
                              </a>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </details>
                {optionIndex === 0 && action}
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}
export const Seats = defineView(function Seats(props: { visual: SeatsVisual }) {
  const seats = computed(() =>
    props.visual.sections.flatMap((section) =>
      section.rows.flatMap((row) =>
        row.groups.flatMap((group) =>
          group.flatMap((seat) =>
            seat
              ? [
                  {
                    seat,
                    section,
                  },
                ]
              : [],
          ),
        ),
      ),
    ),
  );
  const noted = computed(() => seats.value.filter(({ seat }) => seat.note));
  const notes = computed(() => new Set(noted.value.map(({ seat }) => seat.note)));
  const sharedNote = computed(() => (notes.value.size === 1 ? [...notes.value][0]! : undefined));
  const opening = computed(() => noted.value[0] ?? seats.value[0]!);
  const selected = shallowRef(
    props.visual.recommended ?? {
      sectionId: opening.value.section.id,
      seatLabel: opening.value.seat.label,
    },
  );

  const sectionFilter = shallowRef<string | null>(props.visual.recommended?.sectionId ?? null);

  const current = computed(() =>
    seats.value.find(
      ({ seat, section }) =>
        section.id === selected.value.sectionId && seat.label === selected.value.seatLabel,
    )!,
  );
  const recommended = computed(
    () =>
      props.visual.recommended?.sectionId === current.value.section.id &&
      props.visual.recommended.seatLabel === current.value.seat.label,
  );
  const detailId = useId();
  const sectionId = useId();
  const planId = useId();
  const planRef = shallowRef<HTMLDivElement | null>(null);
  const shown = computed(() =>
    props.visual.sections.filter(
      (section) => sectionFilter.value === null || section.id === sectionFilter.value,
    ),
  );
  const statuses = computed(() => new Set(seats.value.map(({ seat }) => seat.status)));
  onChanges(
    () => [sectionFilter.value, selected.value],
    () => {
      const plan = planRef.value;
      const seat = plan?.querySelector<HTMLButtonElement>('.seat[aria-pressed="true"]');
      if (!plan || !seat) return;
      const viewport = plan.getBoundingClientRect();
      const target = seat.getBoundingClientRect();
      if (target.top < viewport.top) plan.scrollTop += target.top - viewport.top - 16;
      else if (target.bottom > viewport.bottom)
        plan.scrollTop += target.bottom - viewport.bottom + 16;
      if (target.left < viewport.left) plan.scrollLeft += target.left - viewport.left - 16;
      else if (target.right > viewport.right) plan.scrollLeft += target.right - viewport.right + 16;
    },
  );
  return () => {
    function showSection(id: string | null) {
      sectionFilter.value = id;
      if (id && id !== selected.value.sectionId) {
        const next =
          seats.value.find(
            ({ section, seat }) =>
              section.id === id &&
              section.id === props.visual.recommended?.sectionId &&
              seat.label === props.visual.recommended.seatLabel,
          ) ??
          noted.value.find(({ section }) => section.id === id) ??
          seats.value.find(({ section }) => section.id === id)!;
        selected.value = {
          sectionId: id,
          seatLabel: next.seat.label,
        };
      }
    }
    return (
      <>
        <div class="seat-context">
          <div>
            <Plane size={18} aria-hidden="true" />
            <strong>{props.visual.aircraft || presentationText.seatPlan}</strong>
          </div>
          {props.visual.flight && <p>{props.visual.flight}</p>}
        </div>
        <p class="seat-coverage">
          {props.visual.coverage
            ? `${
                {
                  'full-aircraft': presentationText.fullAircraft,
                  cabin: presentationText.oneCabin,
                  selection: presentationText.selectedRows,
                }[props.visual.coverage.scope]
              } · ${props.visual.coverage.description}`
            : presentationText.onlyTheSuppliedRowsAreShownOther}
        </p>
        {props.visual.sections.length > 1 && (
          <ToggleGroup
            className="seat-section-controls"
            aria-label={presentationText.cabinAndDeck}
            aria-controls={planId}
            value={[sectionFilter.value ?? planId]}
            onValueChange={([value = sectionFilter.value ?? planId]) =>
              showSection(value === planId ? null : value)
            }
          >
            <Toggle value={planId} aria-controls={planId}>
              {presentationText.allSections}
            </Toggle>
            {props.visual.sections.map((section) => (
              <Toggle key={section.id} value={section.id} aria-controls={planId}>
                <span>{section.name}</span>
                {section.deck && <small>{section.deck}</small>}
              </Toggle>
            ))}
          </ToggleGroup>
        )}
        <div class="seat-legend">
          {(['available', 'unavailable', 'unknown'] as const)
            .filter((status) => statuses.value.has(status))
            .map((status) => (
              <span key={status}>
                <i class={`is-${status}`} />
                {status === 'available'
                  ? commonText.available
                  : status === 'unavailable'
                    ? presentationText.unavailable
                    : presentationText.unknown}
              </span>
            ))}
          {noted.value.length > 0 && (
            <span>
              <i class="has-note" />
              {sharedNote.value && sharedNote.value.length <= 60
                ? sharedNote.value
                : presentationText.hasANote}
            </span>
          )}
        </div>
        <div class="seat-layout">
          <div
            class="seat-plan-scroll"
            id={planId}
            ref={planRef}
            tabindex={0}
            role="region"
            aria-label={presentationText.seatPlan}
          >
            <div class="seat-plan">
              {shown.value.map((section, index) => (
                <section
                  class="seat-section"
                  key={section.id}
                  aria-labelledby={`${sectionId}-${index}`}
                >
                  <header class="seat-section-header">
                    <h4 id={`${sectionId}-${index}`}>{section.name}</h4>
                    {section.deck && <span>{section.deck}</span>}
                  </header>
                  <div class="seat-rows">
                    {section.rows.map((row) => (
                      <div
                        class="seat-row"
                        key={row.label}
                        role="group"
                        aria-label={presentationText.rowLabel(String(row.label))}
                      >
                        <span class="seat-row-label" aria-hidden="true">
                          {row.label}
                        </span>
                        <div class="seat-row-groups">
                          {row.groups.map((group, groupIndex) => (
                            <div
                              class="seat-group"
                              key={groupIndex}
                              role="group"
                              aria-label={presentationText.seatGroupValueOfLength(
                                String(groupIndex + 1),
                                String(row.groups.length),
                              )}
                            >
                              {group.map((item, index) => {
                                if (!item)
                                  return <span class="seat-empty" key={index} aria-hidden="true" />;
                                const active =
                                  selected.value.sectionId === section.id &&
                                  selected.value.seatLabel === item.label;
                                const suggested =
                                  props.visual.recommended?.sectionId === section.id &&
                                  props.visual.recommended.seatLabel === item.label;
                                return (
                                  <Tooltip key={item.label} content={item.label}>
                                    <button
                                      type="button"
                                      class={`seat is-${item.status}${suggested ? ' is-recommended' : ''}${item.note ? ' has-note' : ''}`}
                                      aria-label={presentationText.seatLabelStatusValueValue4Value5Value6(
                                        String(item.label),
                                        String(item.status),
                                        String(section.name),
                                        String(section.deck ? `, ${section.deck}` : ''),
                                        String(suggested ? ', recommended' : ''),
                                        String(item.note ? `, ${item.note}` : ''),
                                      )}
                                      aria-pressed={active}
                                      aria-describedby={active ? detailId : undefined}
                                      onClick={() => {
                                        selected.value = {
                                          sectionId: section.id,
                                          seatLabel: item.label,
                                        };
                                      }}
                                    >
                                      <span class="seat-label">{item.label}</span>
                                      {active && (
                                        <Check
                                          className="seat-selection-check"
                                          size={10}
                                          aria-hidden="true"
                                        />
                                      )}
                                    </button>
                                  </Tooltip>
                                );
                              })}
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </div>
          <div class="seat-inspector" id={detailId} aria-live="polite" aria-atomic="true">
            <strong class="seat-number">{current.value.seat.label}</strong>
            <div class="seat-inspector-facts">
              <span class="seat-location">
                {recommended.value ? commonText.recommended : presentationText.selected} ·{' '}
                {current.value.section.name}
                {current.value.section.deck ? ` · ${current.value.section.deck}` : ''}
              </span>
              <span class={`seat-status is-${current.value.seat.status}`}>
                {current.value.seat.status === 'unknown'
                  ? presentationText.availabilityUnknown
                  : current.value.seat.status === 'available'
                    ? presentationText.availableInSource
                    : presentationText.unavailableInSource}
              </span>
              {current.value.seat.price && (
                <strong class="seat-price">{current.value.seat.price}</strong>
              )}
              {current.value.seat.note && <p>{current.value.seat.note}</p>}
            </div>
            <p class="presentation-footnote">{presentationText.nothingIsReserved}</p>
          </div>
        </div>
      </>
    );
  };
});
