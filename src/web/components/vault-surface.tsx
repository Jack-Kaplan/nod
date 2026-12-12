import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef, type VNodeChild } from 'vue';
import { ChevronLeft, CreditCard, Globe } from '../design/icons';
import type { VaultEntry } from '../../shared/contracts';
import { Button } from '../design/ui';
import { apiResponse } from '../lib/api';
export const VaultEntryIcon = defineView(function VaultEntryIcon(props: {
  entry: VaultEntry;
  size?: number;
}) {
  const size = computed(() => props.size ?? 20);
  const loaded = shallowRef(false);

  const url = shallowRef<string | null>(null);

  onChanges(
    () => [props.entry.id, props.entry.kind],
    () => {
      const controller = new AbortController();
      let objectUrl: string | undefined;
      loaded.value = false;
      url.value = null;
      if (props.entry.kind === 'login')
        void apiResponse(`/api/vault/${encodeURIComponent(props.entry.id)}/icon`, {
          cache: 'no-store',
          signal: controller.signal,
        })
          .then(async (response) => {
            if (!response.ok || response.status === 204) return;
            const blob = await response.blob();
            if (controller.signal.aborted) return;
            objectUrl = URL.createObjectURL(blob);
            url.value = objectUrl;
          })
          .catch(() => {});
      return () => {
        controller.abort();
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    },
  );
  return () => {
    if (props.entry.kind === 'card') return <CreditCard size={size.value} aria-hidden="true" />;
    return (
      <>
        {!loaded.value && <Globe size={size.value} aria-hidden="true" />}
        {url.value && (
          <img
            class="vault-site-icon"
            src={url.value}
            alt=""
            width={size.value}
            height={size.value}
            decoding="async"
            referrerpolicy="no-referrer"
            hidden={!loaded.value}
            onLoad={() => {
              loaded.value = true;
            }}
            onError={() => {
              url.value = null;
            }}
          />
        )}
      </>
    );
  };
});
export const VaultTitle = defineView(function VaultTitle(
  props: {
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => (
    <h2 class="vault-hero-title" data-vault-title tabindex={-1}>
      {renderSlotContent()}
    </h2>
  );
});
export const VaultSurface = defineView(function VaultSurface(
  props: {
    label: string;
    autoFocus?: boolean;
    onClose(): void;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const autoFocus = computed(() => props.autoFocus ?? true);
  const section = shallowRef<HTMLElement | null>(null);
  onChanges(
    () => [autoFocus.value],
    () => {
      if (autoFocus.value) section.value?.querySelector<HTMLElement>('[data-vault-title]')?.focus();
    },
  );
  return () => (
    <section
      ref={section}
      class="vault-surface"
      aria-label={props.label}
      onKeydown={(event) => {
        if (event.isComposing || event.keyCode === 229) return;
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          (event.currentTarget as HTMLElement).contains(event.target as Node)
        )
          props.onClose();
      }}
    >
      {renderSlotContent()}
    </section>
  );
});
export function VaultBackButton({ label, onClick }: { label: string; onClick(): void }) {
  return (
    <Button type="button" variant="ghost" size="sm" className="vault-back" onClick={onClick}>
      <ChevronLeft size={16} aria-hidden="true" />
      {label}
    </Button>
  );
}
