import { commonText } from '../strings/common';
import { vaultText } from '../strings/vault';
import { setter, defineView, onChanges, onMount } from '../lib/view';
import { shallowRef, useId } from 'vue';
import { CreditCard, Globe } from '../design/icons';
import type { VaultEntry, VaultEntryDetails, VaultListEntry } from '../../shared/contracts';
import { api, ApiError } from '../lib/api';
import { Button, Checkbox, Field, Input, Notice } from '../design/ui';
import { suggestLoginName } from '../lib/vault-name';
import { VaultTitle } from './vault-surface';
export function formatCardExpiry(month: number, year: number) {
  return `${String(month).padStart(2, '0')} / ${year}`;
}
export function parseCardExpiry(value: FormDataEntryValue | null) {
  const match = String(value ?? '').match(/^\s*(0?[1-9]|1[0-2])\s*\/\s*(\d{2}|\d{4})\s*$/);
  if (!match) return null;
  return {
    expiryMonth: Number(match[1]),
    expiryYear: match[2].length === 2 ? 2000 + Number(match[2]) : Number(match[2]),
  };
}
export function clearVaultSecret(form: HTMLFormElement | null) {
  form
    ?.querySelectorAll<HTMLInputElement>(
      'input[name="password"], input[name="cardNumber"], input[name="authenticatorKey"]',
    )
    .forEach((input) => {
      input.value = '';
    });
}
export type VaultSecretName = 'password' | 'cardNumber';
function VaultSecretField({
  name,
  label,
  editing,
  saved = true,
  disabled,
}: {
  name: VaultSecretName;
  label: string;
  editing: boolean;
  saved?: boolean;
  disabled: boolean;
}) {
  return (
    <Field label={name === 'password' ? vaultText.labelOptional(String(label)) : label}>
      <Input
        name={name}
        type="password"
        placeholder={
          editing ? (saved ? vaultText.leaveBlankToKeepCurrent : vaultText.notSaved) : undefined
        }
        inputmode={name === 'password' ? undefined : 'numeric'}
        autocomplete={name === 'cardNumber' ? 'cc-number' : 'new-password'}
        maxlength={name === 'cardNumber' ? 32 : 8192}
        required={!editing && name === 'cardNumber'}
        disabled={disabled}
      />
    </Field>
  );
}
const AuthenticatorKeyField = defineView(function AuthenticatorKeyField(props: {
  saved: boolean;
  disabled: boolean;
}) {
  const removing = shallowRef(false);
  const setRemoving = setter(removing);
  return () => {
    return (
      <>
        <Field label={vaultText.authenticatorKeyOptional}>
          <Input
            name="authenticatorKey"
            type="password"
            placeholder={
              removing.value
                ? vaultText.willBeRemoved
                : props.saved
                  ? vaultText.leaveBlankToKeepCurrent
                  : vaultText.setupKeyOrOtpauthLink
            }
            autocomplete="off"
            autocapitalize="none"
            spellcheck={false}
            maxlength={2048}
            disabled={props.disabled || removing.value}
          />
        </Field>
        {props.saved && (
          <label class="vault-check">
            <Checkbox
              name="removeAuthenticator"
              checked={removing.value}
              disabled={props.disabled}
              onCheckedChange={setRemoving}
            />
            <span>{vaultText.removeSavedKey}</span>
          </label>
        )}
      </>
    );
  };
});
export function VaultFields({
  kind,
  details,
  disabled,
}: {
  kind: 'login' | 'card';
  details?: VaultEntryDetails;
  disabled: boolean;
}) {
  const identityLabel =
    details?.kind === 'login'
      ? (details.identifierLabel ?? vaultText.usernameOrEmail)
      : kind === 'card'
        ? vaultText.cardholderName
        : vaultText.usernameOrEmail;
  return (
    <>
      <Field label={commonText.name}>
        <Input
          name="label"
          defaultValue={details?.label}
          placeholder={
            kind === 'card' ? vaultText.forExampleEverydayCard : vaultText.forExampleWorkAccount
          }
          required={kind === 'card'}
          maxlength={100}
          disabled={disabled}
        />
      </Field>
      {kind === 'login' && (
        <Field label={vaultText.websiteDomain}>
          <Input
            name="origin"
            defaultValue={details?.kind === 'login' ? details.origin : undefined}
            readonly={Boolean(details)}
            placeholder={vaultText.exampleCom}
            autocapitalize="none"
            spellcheck={false}
            required
            maxlength={2048}
            disabled={disabled}
          />
        </Field>
      )}
      <Field label={identityLabel}>
        <Input
          name={kind === 'card' ? 'cardholder' : 'username'}
          defaultValue={details?.kind === 'card' ? details.cardholder : (details?.username ?? '')}
          autocomplete={kind === 'card' ? 'cc-name' : 'username'}
          autocapitalize="none"
          spellcheck={false}
          maxlength={kind === 'card' ? 200 : 320}
          required={kind === 'card'}
          disabled={disabled}
        />
      </Field>
      <VaultSecretField
        name={kind === 'card' ? 'cardNumber' : 'password'}
        label={kind === 'card' ? vaultText.cardNumber : vaultText.password}
        editing={Boolean(details)}
        saved={details?.kind !== 'login' || details.hasPassword !== false}
        disabled={disabled}
      />
      {kind === 'login' && (
        <AuthenticatorKeyField
          saved={details?.kind === 'login' && details.hasAuthenticator}
          disabled={disabled}
        />
      )}
      {kind === 'card' && (
        <Field label={vaultText.expiryDate}>
          <Input
            name="expiry"
            defaultValue={
              details?.kind === 'card'
                ? formatCardExpiry(details.expiryMonth, details.expiryYear)
                : ''
            }
            placeholder={vaultText.mmYyyy}
            inputmode="numeric"
            autocomplete="cc-exp"
            maxlength={9}
            required
            disabled={disabled}
          />
        </Field>
      )}
    </>
  );
}
export const VaultItemForm = defineView(function VaultItemForm(props: {
  kind: 'login' | 'card';
  onSaved(entry: VaultListEntry): void;
  onCancel(): void;
  onSavingChange?(saving: boolean): void;
}) {
  const formId = useId();
  const saving = shallowRef(false);

  onChanges(
    () => [saving.value, props.onSavingChange],
    () => props.onSavingChange?.(saving.value),
  );
  const error = shallowRef('');
  const setError = setter(error);
  const form = shallowRef<HTMLFormElement | null>(null);
  const active = shallowRef(false);
  const request = shallowRef<AbortController | null>(null);
  onMount(() => {
    active.value = true;
    form.value?.querySelector<HTMLInputElement>('input[name="label"]')?.focus();
    const clear = () => clearVaultSecret(form.value);
    const hidden = () => document.hidden && clear();
    window.addEventListener('blur', clear);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      active.value = false;
      request.value?.abort();
      clear();
      window.removeEventListener('blur', clear);
      document.removeEventListener('visibilitychange', hidden);
    };
  });
  return () => {
    async function submit(event: Event) {
      event.preventDefault();
      if (saving.value || !active.value) return;
      const values = new FormData(event.currentTarget as HTMLFormElement);
      const expiry = props.kind === 'card' ? parseCardExpiry(values.get('expiry')) : null;
      if (props.kind === 'card' && !expiry) {
        setError(vaultText.enterAnExpiryDateAsMmYyyy);
        form.value?.querySelector<HTMLInputElement>('input[name="expiry"]')?.focus();
        return;
      }
      const origin = String(values.get('origin') ?? '').trim();
      const label =
        String(values.get('label') ?? '').trim() ||
        (props.kind === 'login'
          ? suggestLoginName(origin.includes('://') ? origin : `https://${origin}`)
          : '');
      const username = String(values.get('username') ?? '').trim();
      if (props.kind === 'login' && !username && !values.get('password')) {
        setError(vaultText.addAUsernameEmailOrPasswordFor);
        form.value?.querySelector<HTMLInputElement>('input[name="username"]')?.focus();
        return;
      }
      let body = JSON.stringify(
        props.kind === 'card'
          ? {
              kind: props.kind,
              label,
              cardholder: String(values.get('cardholder') ?? ''),
              cardNumber: String(values.get('cardNumber') ?? ''),
              ...expiry,
            }
          : {
              label,
              origin,
              username,
              password: String(values.get('password') ?? ''),
              ...(String(values.get('authenticatorKey') ?? '').trim()
                ? {
                    authenticatorKey: String(values.get('authenticatorKey')),
                  }
                : {}),
            },
      );
      values.delete('password');
      values.delete('cardNumber');
      values.delete('authenticatorKey');
      clearVaultSecret(form.value);
      const controller = new AbortController();
      request.value = controller;
      const current = () =>
        active.value && !controller.signal.aborted && request.value === controller;
      saving.value = true;
      setError('');
      try {
        const pending = api<VaultEntry>('/api/vault', {
          method: 'POST',
          body,
          cache: 'no-store',
          signal: controller.signal,
        });
        body = '';
        const entry = await pending;
        if (!current()) return;
        if (entry.kind !== props.kind) throw new Error(vaultText.unexpectedItem);
        form.value?.reset();
        props.onSaved(
          entry.kind === 'login'
            ? {
                ...entry,
                username,
              }
            : entry,
        );
      } catch (error) {
        if (current())
          setError(
            error instanceof ApiError
              ? error.message
              : props.kind === 'card'
                ? vaultText.thisCardCouldNotBeSavedTry
                : vaultText.thisLoginCouldNotBeSavedTry,
          );
      } finally {
        body = '';
        if (current()) {
          request.value = null;
          saving.value = false;
        }
      }
    }
    return (
      <>
        <div class="vault-hero vault-add-heading">
          <span class="vault-hero-icon" aria-hidden="true">
            {props.kind === 'card' ? <CreditCard size={48} /> : <Globe size={48} />}
          </span>
          <VaultTitle>
            {props.kind === 'card' ? vaultText.newPaymentCard : vaultText.newLogin}
          </VaultTitle>
        </div>
        <form
          id={formId}
          ref={form}
          onSubmit={(event) => void submit(event)}
          class="vault-inset vault-add-form"
          autocomplete="off"
        >
          <VaultFields kind={props.kind} disabled={saving.value} />
          <div class="vault-form-actions">
            <Button type="button" variant="ghost" disabled={saving.value} onClick={props.onCancel}>
              {commonText.cancel}
            </Button>
            <Button type="submit" disabled={saving.value}>
              {saving.value ? commonText.saving : commonText.save}
            </Button>
          </div>
        </form>
        {error.value && <Notice>{error.value}</Notice>}
      </>
    );
  };
});
