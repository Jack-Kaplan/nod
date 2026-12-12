import { commonText } from '../strings/common';
import { vaultText } from '../strings/vault';
import { setter, onChanges, defineView } from '../lib/view';
import { computed, shallowRef, useId, type VNodeChild } from 'vue';
import { Copy, Eye, EyeOff } from '../design/icons';
import type {
  VaultEntry,
  VaultEntryDetails,
  VaultEntryPassword,
  VaultCardNumber,
  VaultListEntry,
} from '../../shared/contracts';
import { api, ApiError } from '../lib/api';
import { originLabel, suggestLoginName } from '../lib/vault-name';
import {
  clearVaultSecret,
  formatCardExpiry,
  parseCardExpiry,
  VaultFields,
  type VaultSecretName,
} from './vault-item-form';
import { VaultBackButton, VaultEntryIcon, VaultSurface, VaultTitle } from './vault-surface';
import {
  AlertDialog,
  Button,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Loading,
  Notice,
} from '../design/ui';
function hasChanges(form: HTMLFormElement, details: VaultEntryDetails) {
  const data = new FormData(form);
  if (String(data.get('label') ?? '') !== details.label) return true;
  if (
    String(data.get('cardNumber') ?? '').trim() ||
    Boolean(data.get('password')) ||
    String(data.get('authenticatorKey') ?? '').trim() ||
    data.get('removeAuthenticator')
  )
    return true;
  if (details.kind === 'login') return String(data.get('username') ?? '') !== details.username;
  const expiry = parseCardExpiry(data.get('expiry'));
  return (
    String(data.get('cardholder') ?? '') !== details.cardholder ||
    expiry?.expiryMonth !== details.expiryMonth ||
    expiry?.expiryYear !== details.expiryYear
  );
}
export const VaultDetails = defineView(function VaultDetails(
  props: {
    entry: VaultEntry;
    visible?: boolean;
    autoFocus?: boolean;
    backLabel: string;
    onClose(): void;
    onSaved(entry: VaultListEntry): void;
    onDeleted(id: string): void;
    children?: VNodeChild | ((details: VaultEntryDetails) => VNodeChild);
  },
  renderSlotContent,
) {
  const visible = computed(() => props.visible ?? true);
  const details = shallowRef<VaultEntryDetails | null>(null);

  const detailsError = shallowRef(false);

  const secrets = shallowRef<Partial<Record<VaultSecretName, string>>>({});
  const setSecrets = setter(secrets);
  const busy = shallowRef<{
    action: 'identity' | 'show' | 'copy';
    name?: VaultSecretName;
  } | null>(null);

  const error = shallowRef('');
  const setError = setter(error);
  const notice = shallowRef('');

  const deleting = shallowRef(false);

  const editing = shallowRef(false);

  const deleteTrigger = shallowRef<HTMLButtonElement | null>(null);
  const saving = shallowRef(false);

  const dirty = shallowRef(false);

  const formRevision = shallowRef(0);
  const setFormRevision = setter(formRevision);
  const formId = useId();
  const bar = shallowRef<HTMLDivElement | null>(null);
  const editForm = shallowRef<HTMLFormElement | null>(null);
  const editField = shallowRef('label');
  const footer = shallowRef<HTMLDivElement | null>(null);
  const previousDeleting = shallowRef(deleting.value);
  const active = shallowRef(false);
  const detailsRequest = shallowRef<AbortController | null>(null);
  const actionRequest = shallowRef<AbortController | null>(null);
  const saveRequest = shallowRef<AbortController | null>(null);
  const actionGeneration = shallowRef(0);
  const isCard = computed(() => props.entry.kind === 'card');
  const unreadable = computed(() => 'unreadable' in props.entry && props.entry.unreadable === true);
  const item = computed(() => (isCard.value ? 'card' : 'login'));
  const identityName = computed(() =>
    details.value?.kind === 'login'
      ? (details.value.identifierLabel ?? vaultText.usernameOrEmail)
      : isCard.value
        ? vaultText.cardholderName
        : vaultText.usernameOrEmail,
  );
  function cancelAction() {
    actionGeneration.value += 1;
    actionRequest.value?.abort();
    actionRequest.value = null;
  }
  function hideRevealed() {
    cancelAction();
    setSecrets({});
    busy.value = null;
    setError('');
    notice.value = '';
  }
  function hideSecrets() {
    hideRevealed();
    clearVaultSecret(editForm.value);
    updateDirty();
  }
  function updateDirty() {
    if (details.value && editForm.value && !saving.value)
      dirty.value = hasChanges(editForm.value, details.value);
  }
  const hideSecretsRef = shallowRef(hideSecrets);
  onChanges(
    () => [visible.value],
    () => {
      if (!visible.value) hideRevealed();
    },
  );
  async function loadDetails() {
    detailsRequest.value?.abort();
    const request = new AbortController();
    detailsRequest.value = request;
    detailsError.value = false;
    try {
      const value = await api<VaultEntryDetails>(
        `/api/vault/${encodeURIComponent(props.entry.id)}/details`,
        {
          method: 'POST',
          body: '{}',
          cache: 'no-store',
          signal: request.signal,
        },
      );
      if (!active.value || request.signal.aborted || detailsRequest.value !== request) return;
      if (value.id !== props.entry.id || value.kind !== props.entry.kind)
        throw new Error(vaultText.unexpectedItem);
      details.value = value;
    } catch {
      if (active.value && !request.signal.aborted && detailsRequest.value === request)
        detailsError.value = true;
    }
  }
  onChanges(
    () => [props.entry.id],
    () => {
      active.value = true;
      if (unreadable.value) detailsError.value = true;
      else void loadDetails();
      const clear = () => hideSecretsRef.value();
      const hidden = () => {
        if (document.hidden) clear();
      };
      window.addEventListener('blur', clear);
      document.addEventListener('visibilitychange', hidden);
      return () => {
        active.value = false;
        detailsRequest.value?.abort();
        saveRequest.value?.abort();
        cancelAction();
        clearVaultSecret(editForm.value);
        window.removeEventListener('blur', clear);
        document.removeEventListener('visibilitychange', hidden);
      };
    },
  );
  onChanges(
    () => [deleting.value],
    () => {
      if (previousDeleting.value === deleting.value) return;
      previousDeleting.value = deleting.value;
      if (deleting.value) footer.value?.querySelector<HTMLButtonElement>('button')?.focus();
      else deleteTrigger.value?.focus();
    },
  );
  onChanges(
    () => [editing.value],
    () => {
      if (editing.value)
        editForm.value
          ?.querySelector<HTMLInputElement>(`input[name="${editField.value}"]`)
          ?.focus();
    },
  );
  onChanges(
    () => [formRevision.value],
    () => {
      if (formRevision.value)
        bar.value?.querySelector<HTMLButtonElement>('[data-vault-edit]')?.focus();
    },
  );
  return () => {
    hideSecretsRef.value = hideSecrets;
    function discardChanges() {
      hideSecrets();
      setFormRevision((value) => value + 1);
      dirty.value = false;
      editing.value = false;
    }
    async function saveChanges(event: Event) {
      event.preventDefault();
      if (
        !details.value ||
        saving.value ||
        deleting.value ||
        !active.value ||
        !(event.currentTarget as HTMLFormElement).reportValidity() ||
        !hasChanges(event.currentTarget as HTMLFormElement, details.value)
      )
        return;
      const data = new FormData(event.currentTarget as HTMLFormElement);
      const expiry = isCard.value ? parseCardExpiry(data.get('expiry')) : null;
      if (isCard.value && !expiry) {
        setError(vaultText.enterAnExpiryDateAsMmYyyy);
        editForm.value?.querySelector<HTMLInputElement>('input[name="expiry"]')?.focus();
        return;
      }
      const username = String(data.get('username') ?? '');
      const cardholder = String(data.get('cardholder') ?? '');
      let replacement = String(data.get(isCard.value ? 'cardNumber' : 'password') ?? '');
      if (isCard.value && !replacement.trim()) replacement = '';
      const hasPassword =
        details.value.kind === 'login' &&
        (Boolean(replacement) || details.value.hasPassword !== false);
      let authenticatorKey = data.get('removeAuthenticator')
        ? ''
        : String(data.get('authenticatorKey') ?? '').trim() || undefined;
      const hasAuthenticator =
        details.value.kind === 'login' &&
        (authenticatorKey === undefined
          ? details.value.hasAuthenticator
          : Boolean(authenticatorKey));
      let body = JSON.stringify(
        isCard.value
          ? {
              kind: 'card',
              label: String(data.get('label') ?? ''),
              cardholder,
              ...expiry,
              ...(replacement
                ? {
                    cardNumber: replacement,
                  }
                : {}),
            }
          : {
              label:
                String(data.get('label') ?? '').trim() ||
                suggestLoginName(props.entry.kind === 'login' ? props.entry.origin : ''),
              username,
              ...(replacement
                ? {
                    password: replacement,
                  }
                : {}),
              ...(authenticatorKey === undefined
                ? {}
                : {
                    authenticatorKey,
                  }),
            },
      );
      replacement = '';
      authenticatorKey = undefined;
      data.delete('password');
      data.delete('cardNumber');
      data.delete('authenticatorKey');
      hideSecrets();
      const request = new AbortController();
      saveRequest.value = request;
      const current = () =>
        active.value && !request.signal.aborted && saveRequest.value === request;
      saving.value = true;
      try {
        const pending = api<VaultEntry>(`/api/vault/${encodeURIComponent(props.entry.id)}`, {
          method: 'PATCH',
          body,
          cache: 'no-store',
          signal: request.signal,
        });
        body = '';
        const updated = await pending;
        if (!current()) return;
        if (
          updated.id !== props.entry.id ||
          updated.kind !== details.value.kind ||
          (updated.kind === 'login' &&
            details.value.kind === 'login' &&
            updated.origin !== details.value.origin)
        )
          throw new Error(vaultText.unexpectedItem);
        details.value =
          updated.kind === 'card'
            ? {
                ...updated,
                cardholder,
              }
            : {
                ...updated,
                username,
                hasPassword,
                hasAuthenticator,
              };
        setFormRevision((value) => value + 1);
        dirty.value = false;
        editing.value = false;
        notice.value = isCard.value ? vaultText.cardUpdated : vaultText.loginUpdated;
        props.onSaved(
          updated.kind === 'card'
            ? updated
            : {
                ...updated,
                username,
              },
        );
      } catch (error) {
        if (current())
          setError(
            error instanceof ApiError
              ? error.message
              : isCard.value
                ? vaultText.thisCardCouldNotBeUpdatedTry
                : vaultText.thisLoginCouldNotBeUpdatedTry,
          );
      } finally {
        body = '';
        if (current()) {
          saveRequest.value = null;
          saving.value = false;
        }
      }
    }
    async function remove() {
      if (saving.value || !active.value || !deleting.value) return;
      const request = new AbortController();
      saveRequest.value = request;
      const current = () =>
        active.value && !request.signal.aborted && saveRequest.value === request;
      saving.value = true;
      setError('');
      try {
        await api(`/api/vault/${encodeURIComponent(props.entry.id)}`, {
          method: 'DELETE',
          cache: 'no-store',
          signal: request.signal,
        });
        if (!current()) return;
        active.value = false;
        detailsRequest.value?.abort();
        hideSecrets();
        details.value = null;
        props.onDeleted(props.entry.id);
      } catch {
        if (current()) setError(vaultText.thisItemCouldNotBeDeletedTry(String(item.value)));
      } finally {
        if (current()) {
          saveRequest.value = null;
          saving.value = false;
        }
      }
    }
    async function performAction(action: 'identity' | 'show' | 'copy', name?: VaultSecretName) {
      if (
        !details.value ||
        busy.value ||
        saving.value ||
        deleting.value ||
        !active.value ||
        document.hidden
      )
        return;
      cancelAction();
      const generation = actionGeneration.value;
      const request = new AbortController();
      actionRequest.value = request;
      const current = () =>
        active.value &&
        generation === actionGeneration.value &&
        !request.signal.aborted &&
        !document.hidden;
      const secretLabel = name === 'cardNumber' ? 'card number' : 'password';
      busy.value = {
        action,
        name,
      };
      setError('');
      notice.value = '';
      let value = '';
      try {
        if (action === 'identity')
          value = details.value.kind === 'card' ? details.value.cardholder : details.value.username;
        else if (name && secrets.value[name] !== undefined) value = secrets.value[name]!;
        else if (name) {
          const result = await api<VaultEntryPassword | VaultCardNumber>(
            `/api/vault/${encodeURIComponent(props.entry.id)}/${name === 'cardNumber' ? 'card-number' : 'password'}`,
            {
              method: 'POST',
              body: '{}',
              cache: 'no-store',
              signal: request.signal,
            },
          );
          if (!current()) return;
          value = 'password' in result ? result.password : result.cardNumber;
        }
        if (!current()) return;
        if (action === 'show' && name) {
          const revealed = value;
          setSecrets((previous) => ({
            ...previous,
            [name]: revealed,
          }));
        } else {
          const copying = navigator.clipboard.writeText(value);
          value = '';
          await copying;
          if (current())
            notice.value =
              action === 'identity'
                ? vaultText.identitynameCopied(String(identityName.value))
                : vaultText.valueValue2Copied(
                    String(secretLabel[0].toUpperCase()),
                    String(secretLabel.slice(1)),
                  );
        }
      } catch {
        if (current()) {
          setSecrets({});
          setError(
            action === 'show'
              ? vaultText.theSecretlabelCouldNotBeShownTry(String(secretLabel))
              : vaultText.couldNotCopyToTheClipboardTry,
          );
        }
      } finally {
        value = '';
        if (current()) {
          actionRequest.value = null;
          busy.value = null;
        }
      }
    }
    function secretControls(name: VaultSecretName, label: string, mask: string) {
      const value = secrets.value[name];
      return (
        <>
          {value === undefined ? (
            editableValue(
              name,
              <span class="vault-password-mask" aria-label={vaultText.labelHidden(String(label))}>
                {mask}
              </span>,
            )
          ) : (
            <span class="vault-detail-value vault-password-visible">{value}</span>
          )}
          <div class="vault-detail-actions">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={`${value === undefined ? vaultText.show : commonText.hide} ${label.toLowerCase()}`}
              aria-pressed={value !== undefined}
              disabled={saving.value || (value === undefined && busy.value !== null)}
              onClick={() =>
                value === undefined ? void performAction('show', name) : hideRevealed()
              }
            >
              {value === undefined ? <Eye size={16} /> : <EyeOff size={16} />}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={vaultText.copyValue(String(label.toLowerCase()))}
              disabled={saving.value || busy.value !== null}
              onClick={() => void performAction('copy', name)}
            >
              <Copy size={16} aria-hidden="true" />
            </Button>
          </div>
        </>
      );
    }
    function close() {
      if (saving.value) return;
      if (editing.value) {
        discardChanges();
        return;
      }
      hideSecrets();
      props.onClose();
    }
    function startEditing(field = 'label') {
      hideRevealed();
      editField.value = field;
      editing.value = true;
    }
    function editableValue(field: string, value: VNodeChild) {
      const label = `Edit ${field === 'label' ? 'name' : field === 'username' ? identityName.value.toLowerCase() : field === 'authenticatorKey' ? 'authenticator key' : field}`;
      return (
        <button
          type="button"
          class="vault-detail-value vault-field-edit"
          title={label}
          data-vault-field={field}
          onClick={() => startEditing(field)}
        >
          <span class="sr-only">{label}: </span>
          {value}
        </button>
      );
    }
    const host = props.entry.kind === 'login' ? originLabel(props.entry.origin) : '';
    const name = details.value?.label ?? props.entry.label;
    const removal = `Nod will remove “${name}”${host ? ` for ${host}` : ''} from your vault. You cannot undo this.`;
    const copyButton = (label: string, onClick: () => void) => (
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={vaultText.copyValue(String(label.toLowerCase()))}
        disabled={saving.value || busy.value !== null}
        onClick={onClick}
      >
        <Copy size={16} aria-hidden="true" />
      </Button>
    );
    const field = (label: string, value: VNodeChild, actions?: VNodeChild) => (
      <div class="vault-inset-row">
        <span class="vault-inset-label">{label}</span>
        <div class="vault-inset-value">
          {value}
          {actions && <div class="vault-detail-actions">{actions}</div>}
        </div>
      </div>
    );
    return (
      <VaultSurface label={name} autoFocus={props.autoFocus} onClose={close}>
        <div class="vault-bar" ref={bar}>
          <VaultBackButton label={props.backLabel} onClick={close} />
          <div class="vault-bar-actions">
            {editing.value ? (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={saving.value}
                  onClick={discardChanges}
                >
                  {commonText.cancel}
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  form={formId}
                  disabled={saving.value || !dirty.value}
                >
                  {saving.value ? commonText.saving : commonText.save}
                </Button>
              </>
            ) : (
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-vault-edit
                disabled={!details.value || saving.value}
                onClick={() => startEditing()}
              >
                {commonText.edit}
              </Button>
            )}
          </div>
        </div>
        <div class="vault-hero">
          <span class="vault-hero-icon" aria-hidden="true">
            <VaultEntryIcon entry={props.entry} size={56} />
          </span>
          <VaultTitle>{name}</VaultTitle>
          <p>
            {props.entry.kind === 'card' ? (
              `${props.entry.brand} •••• ${props.entry.last4}`
            ) : (
              <a href={props.entry.origin} target="_blank" rel="noopener noreferrer">
                {host}
              </a>
            )}
          </p>
        </div>
        {!details.value ? (
          detailsError.value ? (
            <div class="vault-inset-note">
              <Notice>
                {unreadable.value
                  ? vaultText.theCurrentVaultKeyCantOpenThis
                  : vaultText.thisItemCouldNotBeOpenedTry(String(item.value))}
              </Notice>
              {!unreadable.value && (
                <Button variant="outline" onClick={() => void loadDetails()}>
                  {commonText.tryAgain}
                </Button>
              )}
            </div>
          ) : (
            <Loading label={vaultText.openingItem(String(item.value))} />
          )
        ) : editing.value ? (
          <form
            id={formId}
            key={formRevision.value}
            ref={editForm}
            onSubmit={(event) => void saveChanges(event)}
            onInput={updateDirty}
            class="vault-inset vault-edit-form"
            autocomplete="off"
          >
            <VaultFields kind={props.entry.kind} details={details.value} disabled={saving.value} />
          </form>
        ) : (
          <div class="vault-inset">
            {field(
              identityName.value,
              editableValue(
                details.value.kind === 'card' ? 'cardholder' : 'username',
                details.value.kind === 'card'
                  ? details.value.cardholder
                  : details.value.username || '—',
              ),
              copyButton(identityName.value, () => void performAction('identity')),
            )}
            {details.value.kind === 'card' ? (
              <>
                {field(
                  vaultText.cardNumber,
                  secretControls('cardNumber', vaultText.cardNumber, `•••• ${details.value.last4}`),
                )}
                {field(
                  vaultText.expiryDate,
                  editableValue(
                    'expiry',
                    formatCardExpiry(details.value.expiryMonth, details.value.expiryYear),
                  ),
                )}
              </>
            ) : (
              <>
                {field(
                  vaultText.password,
                  details.value.hasPassword === false
                    ? editableValue(
                        'password',
                        <span class="vault-secret-empty">{vaultText.notSaved}</span>,
                      )
                    : secretControls('password', vaultText.password, '••••••••'),
                )}
                {field(
                  vaultText.authenticator,
                  editableValue(
                    'authenticatorKey',
                    details.value.hasAuthenticator ? (
                      vaultText.saved
                    ) : (
                      <span class="vault-secret-empty">{vaultText.notSaved}</span>
                    ),
                  ),
                )}
              </>
            )}
          </div>
        )}
        {error.value && !deleting.value && <Notice>{error.value}</Notice>}
        <p
          class={notice.value ? 'vault-detail-status' : 'sr-only'}
          role="status"
          aria-live="polite"
        >
          {notice.value}
        </p>
        {details.value && !editing.value && renderSlotContent(details.value)}
        {(details.value || detailsError.value) && (
          <button
            ref={deleteTrigger}
            type="button"
            class="vault-delete"
            disabled={saving.value}
            onClick={() => {
              hideSecrets();
              deleting.value = true;
            }}
          >
            {commonText.delete2}
            {item.value}
          </button>
        )}
        <AlertDialog
          open={deleting.value}
          onOpenChange={(open) => {
            if (!open && !saving.value) {
              setError('');
              deleting.value = false;
            }
          }}
        >
          <DialogContent
            className="vault-confirm"
            initialFocus={() => footer.value?.querySelector<HTMLButtonElement>('button') ?? true}
            finalFocus={false}
          >
            <DialogTitle>
              {vaultText.deleteThis}
              {item.value}?
            </DialogTitle>
            <DialogDescription>{removal}</DialogDescription>
            {error.value && <Notice>{error.value}</Notice>}
            <div ref={footer} class="vault-confirm-actions">
              <Button
                variant="outline"
                disabled={saving.value}
                onClick={() => {
                  setError('');
                  deleting.value = false;
                }}
              >
                {commonText.cancel}
              </Button>
              <Button variant="destructive" disabled={saving.value} onClick={() => void remove()}>
                {saving.value ? commonText.deleting : vaultText.deleteItem(String(item.value))}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog>
      </VaultSurface>
    );
  };
});
