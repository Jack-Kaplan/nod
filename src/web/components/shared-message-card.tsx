import { commonText } from '../strings/common';
import { presentationText } from '../strings/presentation';
import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { Download, ExternalLink, MapPin, UserRound } from '../design/icons';
import { contactCards, sharedLocation, type SharedLocation } from '../../shared/channel-content';
import { textPreviewBytes } from '../lib/attachment-kind';
import { apiBytes } from '../lib/api';
import { ownedArtifactUrl } from '../lib/attachment-url';
import type { ImagePreview } from './attachment-images';
import { Button } from '../design/ui';
export const SharedMessageCard = defineView(function SharedMessageCard(props: {
  item: ImagePreview;
  selected?: boolean;
}) {
  const selected = computed(() => props.selected ?? false);
  const locationFile = computed(
    () => props.item.source === 'location' || props.item.name === 'location.json',
  );
  const content = shallowRef<
    | {
        location: SharedLocation;
      }
    | {
        contacts: ReturnType<typeof contactCards>;
      }
  >();

  const failed = shallowRef(false);

  const map = shallowRef(false);

  onChanges(
    () => [props.item.url, props.item.size, locationFile.value],
    () => {
      const controller = new AbortController();
      const limit = locationFile.value ? 4096 : textPreviewBytes;
      if (!ownedArtifactUrl(props.item.url) || props.item.size > limit) {
        failed.value = true;
        return;
      }
      void apiBytes(props.item.url, limit, {
        signal: controller.signal,
        redirect: 'error',
      })
        .then((bytes) => {
          if (controller.signal.aborted) return;
          const text = new TextDecoder().decode(bytes);
          if (locationFile.value)
            content.value = {
              location: sharedLocation.parse(JSON.parse(text)),
            };
          else {
            const contacts = contactCards(text);
            if (!contacts.length) throw new Error(presentationText.contactPreviewUnavailable);
            content.value = {
              contacts,
            };
          }
        })
        .catch(() => {
          if (!controller.signal.aborted) failed.value = true;
        });
      return () => controller.abort();
    },
  );
  return () => {
    if (!ownedArtifactUrl(props.item.url)) return null;
    const location =
      content.value && 'location' in content.value ? content.value.location : undefined;
    const lat = location?.latitude ?? 0;
    const lon = location?.longitude ?? 0;
    const centerLat = Math.max(-85, Math.min(85, lat));
    const query = new URLSearchParams({
      bbox: [
        Math.max(-180, lon - 0.008),
        Math.max(-85, centerLat - 0.005),
        Math.min(180, lon + 0.008),
        Math.min(85, centerLat + 0.005),
      ].join(','),
      layer: 'mapnik',
      marker: `${lat},${lon}`,
    });
    const mapUrl = `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=16/${lat}/${lon}`;
    return (
      <div class="shared-message-card" aria-current={selected.value || undefined}>
        {location ? (
          <>
            {map.value ? (
              <iframe
                title={presentationText.sharedLocationMap}
                src={`https://www.openstreetmap.org/export/embed.html?${query}`}
                sandbox="allow-scripts allow-same-origin"
                referrerpolicy="no-referrer"
                loading="lazy"
              />
            ) : (
              <button
                type="button"
                class="shared-location-preview"
                onClick={() => {
                  map.value = true;
                }}
              >
                <MapPin size={32} aria-hidden="true" />
                <span>{presentationText.viewMap}</span>
                <small>{presentationText.loadFromOpenstreetmap}</small>
              </button>
            )}
            <div class="shared-location-details">
              <strong>{location.name || presentationText.sharedLocation}</strong>
              {location.address && <span>{location.address}</span>}
              <span>
                {lat.toFixed(5)}, {lon.toFixed(5)}
              </span>
              <a href={mapUrl} target="_blank" rel="noopener noreferrer">
                {presentationText.openInOpenstreetmap}
                <ExternalLink size={12} aria-hidden="true" />
              </a>
            </div>
          </>
        ) : content.value && 'contacts' in content.value ? (
          content.value.contacts.slice(0, 3).map((contact, index) => (
            <div class="shared-contact" key={index}>
              <span class="shared-contact-avatar" aria-hidden="true">
                <UserRound size={22} />
              </span>
              <div>
                <strong>{contact.name}</strong>
                {contact.organization && <span>{contact.organization}</span>}
                {contact.title && <span>{contact.title}</span>}
                {contact.phones.map((phone, index) => (
                  <span key={index}>{phone}</span>
                ))}
                {contact.emails.map((email, index) => (
                  <span key={index}>{email}</span>
                ))}
                {contact.addresses.map((address, index) => (
                  <span key={index}>{address}</span>
                ))}
                {contact.urls.map((url, index) => (
                  <span key={index}>{url}</span>
                ))}
              </div>
            </div>
          ))
        ) : (
          <p role="status">{failed.value ? commonText.previewUnavailable : commonText.loading}</p>
        )}
        {content.value && 'contacts' in content.value && content.value.contacts.length > 3 && (
          <p>
            {content.value.contacts.length - 3}
            {presentationText.moreContactsInTheFile}
          </p>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="shared-message-download"
          render={<a href={props.item.url} download={props.item.name} />}
        >
          <Download size={14} aria-hidden="true" />
          {locationFile.value ? presentationText.locationFile : presentationText.saveContact}
        </Button>
      </div>
    );
  };
});
