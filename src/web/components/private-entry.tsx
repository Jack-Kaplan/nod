import { commonText } from '../strings/common';
import { vaultText } from '../strings/vault';
import { defineView, onChanges, onMount, injection, injectValue, Suspense } from '../lib/view';
import { shallowRef, computed, defineAsyncComponent, type VNodeChild } from 'vue';
import { Check, X } from '../design/icons';
import type { VaultListEntry } from '../../shared/contracts';
import { pageDataCache } from '../lib/page-data-cache';
import { Button } from '../design/ui';
const VaultItemForm = defineAsyncComponent(() =>
  import('./vault-item-form').then((m) => m.VaultItemForm),
);
const Payment = defineAsyncComponent(() => import('../pages/payment').then((m) => m.Payment));
type Entry = {
  kind: 'payment' | 'card';
  id: string;
  path: string;
  serial: number;
};
type PrivateEntry = {
  open(href: string, trigger?: HTMLElement): boolean;
  close(): void;
};
const PrivateEntryContext = injection<PrivateEntry | null>(null);
export function usePrivateEntry() {
  return injectValue(PrivateEntryContext);
}
function privateRequest(href: string) {
  let url: URL;
  try {
    url = new URL(href, window.location.origin);
  } catch {
    return null;
  }
  if (url.origin !== window.location.origin || url.username || url.password || url.hash)
    return null;
  if (url.pathname === '/vault' && url.search === '?add=card')
    return {
      kind: 'card' as const,
      id: 'new',
      path: '/vault?add=card',
    };
  if (url.search) return null;
  const payment =
    /^\/payments\/([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})\/?$/i.exec(
      url.pathname,
    );
  return payment
    ? {
        kind: 'payment' as const,
        id: payment[1],
        path: `/payments/${payment[1]}`,
      }
    : null;
}
const NewPaymentCard = defineView(function NewPaymentCard(props: { onClose(): void }) {
  const saved = shallowRef(false);

  return () => (
    <div class="private-entry-card">
      {saved.value ? (
        <div class="credential-complete" role="status">
          <div class="success-mark">
            <Check size={24} />
          </div>
          <h2>{vaultText.cardSaved}</h2>
          <p>{vaultText.returnToChatToContinueEachPayment}</p>
          <Button onClick={props.onClose}>{commonText.backToChat}</Button>
        </div>
      ) : (
        <VaultItemForm
          kind="card"
          onCancel={props.onClose}
          onSaved={(entry) => {
            pageDataCache.update<VaultListEntry[]>('/api/vault', (current) => [
              entry,
              ...(current ?? []).filter((value) => value.id !== entry.id),
            ]);
            saved.value = true;
          }}
        />
      )}
    </div>
  );
});
export const PrivateEntryWorkspace = defineView(function PrivateEntryWorkspace(
  props: {
    active?: boolean;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const active = computed(() => props.active ?? true);
  const entry = shallowRef<Entry | null>(null);

  const narrow = shallowRef(false);

  const workspace = shallowRef<HTMLDivElement | null>(null);
  const panel = shallowRef<HTMLElement | null>(null);
  const trigger = shallowRef<HTMLElement | undefined>(undefined);
  const serial = shallowRef(0);
  const close = () => {
    entry.value = null;
    window.requestAnimationFrame(() => {
      if (trigger.value?.isConnected) trigger.value.focus();
      else workspace.value?.querySelector<HTMLElement>('[role="textbox"]')?.focus();
    });
  };
  onChanges(
    () => [active.value],
    () => {
      if (!active.value) entry.value = null;
    },
  );
  onMount(() => {
    const element = workspace.value;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([value]) => {
      narrow.value = value.contentRect.width < 800;
    });
    observer.observe(element);
    return () => observer.disconnect();
  });
  onChanges(
    () => [entry.value?.serial],
    () => {
      if (entry.value && panel.value && !panel.value.contains(document.activeElement))
        panel.value.focus();
    },
  );
  const shown = computed(() => active.value && entry.value);
  onChanges(
    () => [entry.value?.serial, active.value],
    () => {
      const element = panel.value;
      if (!shown.value || !element) return;
      const update = () =>
        document.documentElement.style.setProperty(
          '--private-entry-space',
          `${element.getBoundingClientRect().width}px`,
        );
      update();
      const observer =
        typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
      observer?.observe(element);
      return () => {
        observer?.disconnect();
        document.documentElement.style.removeProperty('--private-entry-space');
      };
    },
  );
  return () => {
    const activeEntry = entry.value;
    return (
      <PrivateEntryContext.Provider
        value={{
          open(href, element) {
            const requested = privateRequest(href);
            if (!active.value || !requested) return false;
            trigger.value = element;
            entry.value = {
              ...requested,
              serial: ++serial.value,
            };
            return true;
          },
          close,
        }}
      >
        <div
          ref={workspace}
          class={`private-entry-workspace${shown.value ? ' has-private-entry' : ''}${narrow.value ? ' is-narrow' : ''}`}
        >
          <div class="private-entry-chat" inert={Boolean(shown.value && narrow.value)}>
            {renderSlotContent()}
          </div>
          {shown.value && activeEntry && (
            <aside
              key={activeEntry.serial}
              ref={panel}
              class="private-entry-panel"
              role={narrow.value ? 'dialog' : undefined}
              aria-modal={narrow.value || undefined}
              aria-label={
                activeEntry.kind === 'card' ? vaultText.newPaymentCard : vaultText.privatePayment
              }
              tabindex={-1}
              data-analytics-private
              onKeydown={(event) => {
                if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  close();
                }
                if (event.key !== 'Tab' || !narrow.value) return;
                const controls = Array.from(
                  (event.currentTarget as HTMLElement).querySelectorAll<HTMLElement>(
                    'button:not([disabled]), input:not([disabled]), a[href], [tabindex="0"]',
                  ),
                ).filter((element) => !element.hidden && element.getClientRects().length);
                const first = controls[0];
                const last = controls.at(-1);
                if (
                  event.shiftKey &&
                  (document.activeElement === first || document.activeElement === panel.value)
                ) {
                  event.preventDefault();
                  last?.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault();
                  first?.focus();
                }
              }}
            >
              <div class="private-entry-toolbar">
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={vaultText.closePrivateEntry}
                  onClick={close}
                >
                  <X size={18} aria-hidden="true" />
                </Button>
              </div>
              <Suspense fallback={null}>
                {activeEntry.kind === 'card' ? (
                  <NewPaymentCard onClose={close} />
                ) : (
                  <Payment id={activeEntry.id} embedded onClose={close} />
                )}
              </Suspense>
            </aside>
          )}
        </div>
      </PrivateEntryContext.Provider>
    );
  };
});
