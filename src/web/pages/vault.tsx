import { commonText } from '../strings/common';
import { vaultText } from '../strings/vault';
import { setter, onChanges, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { ActionMenu, ActionMenuItem } from '../design/action-menu';
import { ChevronRight, CreditCard, Globe, Import, KeyRound, Plus } from '../design/icons';
import type { VaultListEntry } from '../../shared/contracts';
import { usePageData } from '../hooks/use-page-data';
import { usePhone } from '../hooks/use-phone';
import { VaultDetails } from '../components/vault-details';
import { VaultSiteAccess } from '../components/vault-site';
import { VaultEntryIcon, VaultSurface } from '../components/vault-surface';
import { formatCardExpiry, VaultItemForm } from '../components/vault-item-form';
import { VaultCardPayments } from '../components/vault-card';
import { VaultImportDialog } from '../components/vault-import-dialog';
import { originLabel } from '../lib/vault-name';
import { clsx as cn } from 'clsx';
import { Loading, Notice, SearchField } from '../design/ui';
function subtitle(item: VaultListEntry) {
  if (item.kind === 'card')
    return `${item.brand} •••• ${item.last4} · ${formatCardExpiry(item.expiryMonth, item.expiryYear)}`;
  if (item.unreadable) return vaultText.cantBeOpened;
  return item.username || originLabel(item.origin);
}
function requested() {
  const search =
    window.location.pathname === '/vault' && !window.location.hash ? window.location.search : '';
  return {
    add: search === '?add=login' ? 'login' : search === '?add=card' ? 'card' : null,
    item: /^\?item=([\w-]+)$/.exec(search)?.[1],
  } as const;
}
export const Vault = defineView(function Vault(props: { hidden?: boolean }) {
  const hidden = computed(() => props.hidden ?? false);
  const pageData = usePageData<VaultListEntry[]>('/api/vault');
  const phone = usePhone();
  const request = shallowRef(requested());
  const query = shallowRef('');

  const menu = shallowRef(false);

  const importing = shallowRef(false);
  const setImporting = setter(importing);
  const adding = shallowRef<'login' | 'card' | null>(request.value.add);

  const selectedId = shallowRef<string | null | undefined>(request.value.item);

  const fromUsage = shallowRef(request.value.item);

  const savingNew = shallowRef(false);
  const setSavingNew = setter(savingNew);
  const chosen = shallowRef(Boolean(request.value.add || request.value.item));

  const returnTo = shallowRef<string | null>(null);
  const newTrigger = shallowRef<HTMLButtonElement | null>(null);
  const openingDialog = shallowRef(false);
  const returnFromImportMenu = shallowRef(false);
  const items = computed(() => pageData.value.data ?? []);
  const empty = computed(() => Boolean(pageData.value.data) && !items.value.length);
  const split = computed(() => !phone.value && !empty.value);
  const deferredQuery = computed(() => query.value);
  const indexed = computed(() =>
    [...items.value]
      .sort((a, b) => a.label.localeCompare(b.label))
      .map((item) => ({
        item,
        haystack: [item.label, subtitle(item), item.kind === 'card' ? '' : originLabel(item.origin)]
          .join(' ')
          .toLowerCase(),
      })),
  );
  const search = computed(() => deferredQuery.value.trim().toLowerCase());
  const visible = computed(() =>
    search.value
      ? indexed.value
          .filter((entry) => entry.haystack.includes(search.value))
          .map((entry) => entry.item)
      : indexed.value.map((entry) => entry.item),
  );
  const selected = computed(
    () =>
      items.value.find((item) => item.id === selectedId.value) ??
      (selectedId.value === undefined && split.value && !adding.value
        ? visible.value[0]
        : undefined),
  );
  const pageMode = computed(() => Boolean(adding.value || selected.value) && !split.value);
  const backToUsage = computed(
    () => Boolean(fromUsage.value) && selected.value?.id === fromUsage.value,
  );
  onChanges(
    () => [importing.value],
    () => {
      if (importing.value || !returnFromImportMenu.value) return;
      returnFromImportMenu.value = false;
      newTrigger.value?.focus({
        preventScroll: true,
      });
    },
  );
  onChanges(
    () => [hidden.value],
    () => {
      if (hidden.value || !window.location.search) return;
      const { add, item } = requested();
      window.history.replaceState(null, '', '/vault');
      if (add) {
        adding.value = add;
        chosen.value = true;
      } else if (item) {
        adding.value = null;
        selectedId.value = item;
        fromUsage.value = item;
        chosen.value = true;
      }
    },
  );
  onChanges(
    () => [pageMode.value, adding.value, selectedId.value],
    () => {
      if (pageMode.value || !returnTo.value) return;
      const id = returnTo.value;
      returnTo.value = null;
      (id === 'new'
        ? newTrigger.value
        : [...document.querySelectorAll<HTMLElement>('[data-vault-item]')].find(
            (item) => item.dataset.vaultItem === id,
          )
      )?.focus();
    },
  );
  return () => {
    const activeSelected = selected.value;
    function save(entry: VaultListEntry) {
      pageData.value.update((current) => [
        entry,
        ...(current ?? []).filter((value) => value.id !== entry.id),
      ]);
      void pageData.value.refresh();
    }
    function open(item: VaultListEntry) {
      adding.value = null;
      chosen.value = true;
      selectedId.value = item.id;
    }
    function closeDetail() {
      if (split.value) return;
      if (backToUsage.value) {
        chosen.value = false;
        selectedId.value = null;
        fromUsage.value = undefined;
        window.history.back();
        return;
      }
      returnTo.value = selectedId.value ?? null;
      chosen.value = false;
      selectedId.value = null;
    }
    function start(kind: 'login' | 'card') {
      menu.value = false;
      chosen.value = true;
      adding.value = kind;
    }
    function closeAdd() {
      if (savingNew.value) return;
      returnTo.value = 'new';
      chosen.value = false;
      adding.value = null;
    }
    function removed(id: string) {
      const entry = pageData.value.data?.find((value) => value.id === id);
      const remaining =
        entry?.kind === 'login'
          ? pageData.value.data?.filter(
              (value) => value.id !== id && value.kind === 'login' && value.origin === entry.origin,
            )
          : undefined;
      const next =
        remaining?.find((value) => value.kind === 'login' && !value.unreadable) ?? remaining?.[0];
      pageData.value.update((current) => current?.filter((value) => value.id !== id) ?? current);
      returnTo.value = next?.id ?? 'new';
      selectedId.value = next?.id ?? null;
      void pageData.value.refresh();
    }
    function row(item: VaultListEntry) {
      const current = split.value && activeSelected?.id === item.id;
      return (
        <button
          key={item.id}
          type="button"
          class={cn('button vault-item', current ? 'button-secondary' : 'button-ghost')}
          data-vault-item={item.id}
          aria-current={current ? 'true' : undefined}
          onClick={() => open(item)}
        >
          <span class="vault-item-icon" aria-hidden="true">
            <VaultEntryIcon entry={item} size={24} />
          </span>
          <span class="vault-item-text">
            <strong>{item.label}</strong>
            <span>{subtitle(item)}</span>
          </span>
          {!split.value && (
            <ChevronRight className="vault-item-chevron" size={16} aria-hidden="true" />
          )}
        </button>
      );
    }
    const detail = adding.value ? (
      <VaultSurface
        key={`new-${adding.value}`}
        label={adding.value === 'card' ? vaultText.newPaymentCard : vaultText.newLogin}
        autoFocus={false}
        onClose={closeAdd}
      >
        <VaultItemForm
          kind={adding.value}
          onCancel={closeAdd}
          onSavingChange={setSavingNew}
          onSaved={(entry) => {
            setSavingNew(false);
            save(entry);
            adding.value = null;
            selectedId.value = entry.id;
          }}
        />
      </VaultSurface>
    ) : activeSelected ? (
      <VaultDetails
        key={activeSelected.id}
        entry={activeSelected}
        visible={!hidden.value}
        autoFocus={chosen.value && selectedId.value === activeSelected.id}
        backLabel={backToUsage.value ? commonText.usage : commonText.vault}
        onClose={closeDetail}
        onSaved={(entry) => {
          save(entry);
          selectedId.value = entry.id;
        }}
        onDeleted={removed}
      >
        {() => (
          <>
            {activeSelected.kind === 'login' && <VaultSiteAccess origin={activeSelected.origin} />}
            {activeSelected.kind === 'card' && <VaultCardPayments cardId={activeSelected.id} />}
          </>
        )}
      </VaultDetails>
    ) : null;
    return (
      <div
        class={cn(
          'content-page secondary-page vault-page',
          split.value && 'is-split',
          pageMode.value && 'is-detail',
        )}
        hidden={hidden.value}
      >
        {!pageMode.value && (
          <header class="page-heading secondary-heading">
            <div class="secondary-heading-actions">
              <ActionMenu
                label={vaultText.addToVault}
                open={menu.value}
                onOpenChange={(next) => {
                  if (next) openingDialog.value = false;
                  menu.value = next;
                }}
                contentClassName="vault-new-menu"
                finalFocus={() => !openingDialog.value}
                trigger={
                  <button ref={newTrigger} type="button" class="button button-primary button-sm">
                    <Plus size={16} aria-hidden="true" />
                    {commonText.add}
                  </button>
                }
              >
                <ActionMenuItem onClick={() => start('login')}>
                  <Globe size={16} aria-hidden="true" />
                  {vaultText.login}
                </ActionMenuItem>
                <ActionMenuItem onClick={() => start('card')}>
                  <CreditCard size={16} aria-hidden="true" />
                  {vaultText.paymentCard}
                </ActionMenuItem>
                <ActionMenuItem
                  onClick={() => {
                    openingDialog.value = true;
                    returnFromImportMenu.value = true;
                    menu.value = false;
                    setImporting(true);
                  }}
                >
                  <Import size={16} aria-hidden="true" />
                  {vaultText.importPasswords}
                </ActionMenuItem>
              </ActionMenu>
            </div>
          </header>
        )}
        {pageData.value.error && <Notice>{pageData.value.error}</Notice>}
        <div class="vault-layout">
          {!pageMode.value && empty.value && (
            <div class="statement vault-start">
              <p class="statement-summary">
                {vaultText.nodHas}
                <b>{vaultText.noLogins}</b>
                {commonText.and}
                <b>{vaultText.noCards}</b>
                {vaultText.yet}
              </p>
              <div class="vault-doors">
                {[
                  {
                    icon: Import,
                    label: vaultText.importPasswords,
                    detail: vaultText.fromChrome1passwordOrAnotherManager,
                    run: () => setImporting(true),
                  },
                  {
                    icon: KeyRound,
                    label: vaultText.addALogin,
                    detail: vaultText.nodSignsInWhenATaskNeedsIt,
                    run: () => start('login'),
                  },
                  {
                    icon: CreditCard,
                    label: vaultText.addACard,
                    detail: vaultText.youApproveEachPaymentWithItsSecurityCode,
                    run: () => start('card'),
                  },
                ].map(({ icon: Icon, label, detail, run }) => (
                  <button key={label} type="button" class="vault-door" onClick={run}>
                    <span class="vault-door-icon" aria-hidden="true">
                      <Icon size={20} />
                    </span>
                    <span class="vault-door-text">
                      <strong>{label}</strong>
                      <span>{detail}</span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
          {!pageMode.value && !empty.value && (
            <div class="vault-browser">
              <SearchField
                className="vault-search"
                type="search"
                value={query.value}
                placeholder={commonText.search}
                aria-label={vaultText.searchLoginsAndCards}
                onInput={(event) => {
                  query.value = event.target.value;
                }}
              />
              {!pageData.value.data ? (
                pageData.value.loading && <Loading label={vaultText.openingLoginsAndCards} />
              ) : visible.value.length ? (
                <div class="vault-items">{visible.value.map(row)}</div>
              ) : (
                items.value.length > 0 && (
                  <p class="vault-no-results">
                    {vaultText.noItemsMatch}
                    {query.value.trim()}”.
                  </p>
                )
              )}
            </div>
          )}
          {detail && <div class="vault-detail-column">{detail}</div>}
        </div>
        <VaultImportDialog
          open={importing.value}
          onOpenChange={setImporting}
          onImported={() => void pageData.value.refresh()}
        />
      </div>
    );
  };
});
