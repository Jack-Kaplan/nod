import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef, type ShallowRef } from 'vue';
import type { Connection } from '../../shared/contracts';
import { errorMessage } from '../lib/api';
import { connectionIdentity, connectionIssue } from '../lib/secondary-pages';
import {
  CircleAlert,
  CircleCheck,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Unlink,
  UserRound,
} from '../design/icons';
import { ServiceLogo } from './service-logo';
import {
  AlertDialog,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Notice,
} from '../design/ui';
function accountLabel(account: Connection) {
  const identity = connectionIdentity(account);
  return account.slug === 'notion' && identity.secondary
    ? `${identity.primary} · ${identity.secondary}`
    : (identity.secondary ?? identity.primary);
}
export const AppAccountManager = defineView(function AppAccountManager(props: {
  group?: {
    key: string;
    service: Connection;
    accounts: Connection[];
  };
  suspended?: boolean;
  busy: boolean;
  error?: string;
  titleRef?: ShallowRef<HTMLHeadingElement | null>;
  onDismissError(): void;
  onClose(): void;
  onConnect(account: Connection, addAccount: boolean): void;
  onDisconnect(account: Connection): Promise<void>;
  onRename?(service: string, name: string): Promise<void>;
  onRestoreFocus(): void;
  onKeyboard?(): void;
}) {
  const suspended = computed(() => props.suspended ?? false);
  const ownTitle = shallowRef<HTMLHeadingElement | null>(null);
  const title = computed(() => props.titleRef ?? ownTitle);
  const accountTrigger = shallowRef<HTMLButtonElement | null>(null);
  const keepAccount = shallowRef<HTMLButtonElement | null>(null);
  const removing = shallowRef(false);
  const renameButton = shallowRef<HTMLButtonElement | null>(null);
  const renameInput = shallowRef<HTMLInputElement | null>(null);
  const restoreRenameFocus = shallowRef(false);
  const selected = shallowRef<Connection>();

  const disconnecting = shallowRef(false);

  const disconnectError = shallowRef('');

  const nameDraft = shallowRef<string>();

  const savingName = shallowRef(false);

  const renameError = shallowRef('');

  const editingName = computed(() => nameDraft.value !== undefined);
  const name = computed(() => nameDraft.value?.trim());
  const addAccount = computed(
    () =>
      props.group?.accounts.find(
        (account) =>
          account.slug === props.group?.service.slug && account.status !== 'not_configured',
      ) ??
      (props.group?.service.direct ? props.group.service : undefined) ??
      props.group?.accounts.find((account) => account.status !== 'not_configured') ??
      props.group?.service,
  );
  const showAddAccount = computed(
    () => !addAccount.value?.browserUrl && !addAccount.value?.savedLogin,
  );
  onChanges(
    () => [props.group?.key],
    () => {
      selected.value = undefined;
      disconnectError.value = '';
      nameDraft.value = undefined;
      renameError.value = '';
      accountTrigger.value = null;
    },
  );
  onChanges(
    () => [editingName.value],
    () => {
      if (!editingName.value && restoreRenameFocus.value) {
        restoreRenameFocus.value = false;
        renameButton.value?.focus({
          preventScroll: true,
        });
      }
    },
  );
  onChanges(
    () => [renameError.value, savingName.value],
    () => {
      if (renameError.value && !savingName.value)
        renameInput.value?.focus({
          preventScroll: true,
        });
    },
  );
  return () => {
    const activeGroup = props.group;
    function finishRenaming() {
      restoreRenameFocus.value = true;
      nameDraft.value = undefined;
      renameError.value = '';
    }
    async function saveName(event: Event) {
      event.preventDefault();
      if (
        !activeGroup ||
        !props.onRename ||
        props.busy ||
        savingName.value ||
        !name.value ||
        name.value === activeGroup.service.name
      )
        return;
      savingName.value = true;
      renameError.value = '';
      try {
        await props.onRename(activeGroup.service.slug, name.value);
        finishRenaming();
      } catch (cause) {
        renameError.value = errorMessage(cause);
      } finally {
        savingName.value = false;
      }
    }
    function accountFocusTarget() {
      const id = accountTrigger.value?.dataset.disconnectAccount;
      const previous = Array.from(
        title.value.value
          ?.closest('[role="dialog"]')
          ?.querySelectorAll<HTMLButtonElement>('[data-disconnect-account]') ?? [],
      ).find((button) => button.dataset.disconnectAccount === id);
      return previous ?? title.value.value;
    }
    function restoreAccountFocus() {
      const target = accountFocusTarget();
      if (target?.isConnected)
        target.focus({
          preventScroll: true,
        });
      else props.onRestoreFocus();
    }
    async function disconnect() {
      if (!selected.value || removing.value || props.busy) return;
      removing.value = true;
      disconnecting.value = true;
      disconnectError.value = '';
      try {
        await props.onDisconnect(selected.value);
        selected.value = undefined;
      } catch (cause) {
        disconnectError.value = errorMessage(cause);
      } finally {
        removing.value = false;
        disconnecting.value = false;
      }
    }
    return (
      <>
        <Dialog
          open={Boolean(activeGroup?.accounts.length) && !suspended.value && !selected.value}
          onOpenChange={(open, details) => {
            if (!open && details.reason === 'escape-key' && editingName.value) {
              details.cancel();
              if (!savingName.value) finishRenaming();
              return;
            }
            if (!open && !selected.value && !savingName.value) props.onClose();
          }}
          onOpenChangeComplete={(open) => {
            if (!open && !suspended.value && !selected.value) props.onRestoreFocus();
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            className="app-manage-dialog"
            aria-busy={savingName.value || undefined}
            onKeydownCapture={(event) => {
              if (event.key !== 'Escape') props.onKeyboard?.();
            }}
            initialFocus={accountFocusTarget}
            finalFocus={false}
          >
            <div class="dialog-heading app-manage-heading">
              {activeGroup && <ServiceLogo {...activeGroup.service} size={28} />}
              <DialogTitle elementRef={title.value} tabindex={-1}>
                {activeGroup?.service.name}
                {appsText.accounts}
              </DialogTitle>
            </div>
            {props.error && (
              <div data-analytics-private>
                <Notice onDismiss={props.onDismissError}>{props.error}</Notice>
              </div>
            )}
            <div class="app-manage-accounts" role="list">
              {activeGroup?.accounts.map((account) => {
                const identity = connectionIdentity(account);
                const issue = connectionIssue(account);
                const label = accountLabel(account);
                return (
                  <div class="compact-account" key={account.connectionId} role="listitem">
                    <span class="app-account-avatar" aria-hidden="true">
                      <UserRound size={18} />
                    </span>
                    <div class="compact-account-details" data-analytics-private>
                      <span class="compact-account-name">{identity.primary}</span>
                      {identity.secondary && (
                        <span class="compact-account-email">{identity.secondary}</span>
                      )}
                      <span class="app-account-status" data-attention={Boolean(issue) || undefined}>
                        {issue ? (
                          <CircleAlert size={12} aria-hidden="true" />
                        ) : (
                          <CircleCheck size={12} aria-hidden="true" />
                        )}
                        {issue ?? commonText.connected}
                      </span>
                    </div>
                    <div class="app-account-actions">
                      {account.canReconnect && (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="account-reconnect"
                          aria-label={appsText.reconnectLabelToValue(
                            String(label),
                            String(account.name),
                          )}
                          title={appsText.reconnectLabel(String(label))}
                          disabled={props.busy || editingName.value}
                          onClick={() => props.onConnect(account, false)}
                        >
                          <RefreshCw size={16} aria-hidden="true" />
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        className="account-disconnect"
                        data-disconnect-account={account.connectionId}
                        aria-label={appsText.disconnectLabelFromValue(
                          String(label),
                          String(account.name),
                        )}
                        title={appsText.disconnectLabel(String(label))}
                        disabled={props.busy || editingName.value}
                        onClick={(event) => {
                          accountTrigger.value = event.currentTarget as HTMLButtonElement;
                          disconnectError.value = '';
                          selected.value = account;
                        }}
                      >
                        <Unlink size={16} aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
            {editingName.value && (
              <form class="app-rename-form" onSubmit={(event) => void saveName(event)}>
                <Field label={appsText.appName}>
                  <Input
                    elementRef={renameInput}
                    autofocus
                    value={nameDraft.value}
                    required
                    maxlength={80}
                    readonly={savingName.value}
                    data-analytics-private
                    onFocus={(event) => (event.currentTarget as HTMLInputElement).select()}
                    onInput={(event) => {
                      nameDraft.value = event.target.value;
                    }}
                  />
                </Field>
                {renameError.value && (
                  <div data-analytics-private>
                    <Notice>{renameError.value}</Notice>
                  </div>
                )}
                <div class="dialog-actions">
                  <Button
                    type="button"
                    variant="outline"
                    disabled={savingName.value}
                    onClick={finishRenaming}
                  >
                    {commonText.cancel}
                  </Button>
                  <Button
                    type="submit"
                    disabled={
                      props.busy ||
                      savingName.value ||
                      !name.value ||
                      name.value === activeGroup?.service.name
                    }
                  >
                    {savingName.value ? commonText.saving : commonText.save}
                  </Button>
                </div>
              </form>
            )}
            {!editingName.value && (props.onRename || showAddAccount.value) && (
              <div class="dialog-actions app-manage-actions">
                {props.onRename && activeGroup && (
                  <Button
                    elementRef={renameButton}
                    variant="outline"
                    disabled={props.busy}
                    onClick={() => {
                      nameDraft.value = activeGroup.service.name;
                    }}
                  >
                    <Pencil size={16} aria-hidden="true" />
                    {appsText.rename}
                  </Button>
                )}
                {showAddAccount.value && (
                  <Button
                    data-add-account
                    disabled={props.busy || addAccount.value?.status === 'not_configured'}
                    onClick={() => addAccount.value && props.onConnect(addAccount.value, true)}
                  >
                    {props.busy ? (
                      <LoaderCircle size={16} className="spin" aria-hidden="true" />
                    ) : (
                      <Plus size={16} aria-hidden="true" />
                    )}
                    {appsText.addAccount}
                  </Button>
                )}
              </div>
            )}
          </DialogContent>
        </Dialog>
        <AlertDialog
          open={Boolean(selected.value)}
          onOpenChange={(open) => {
            if (!open && !disconnecting.value) selected.value = undefined;
          }}
          onOpenChangeComplete={(open) => {
            if (!open) restoreAccountFocus();
          }}
        >
          <DialogContent
            className="app-disconnect-dialog"
            aria-busy={disconnecting.value}
            onKeydownCapture={(event) => {
              if (event.key !== 'Escape') props.onKeyboard?.();
            }}
            initialFocus={keepAccount}
            finalFocus={false}
          >
            <DialogTitle>
              {appsText.disconnectFrom}{' '}
              {selected.value?.canRename
                ? selected.value.name
                : selected.value?.name.replace(/\s+MCP$/i, '')}
              ?
            </DialogTitle>
            <DialogDescription data-analytics-private>
              {selected.value && accountLabel(selected.value)}
              <span>{appsText.nodWillLoseAccessToThisAccount}</span>
            </DialogDescription>
            {disconnectError.value && (
              <div data-analytics-private>
                <Notice>{disconnectError.value}</Notice>
              </div>
            )}
            <div class="app-disconnect-actions">
              <Button
                elementRef={keepAccount}
                data-keep-account
                variant="outline"
                disabled={disconnecting.value}
                onClick={() => {
                  selected.value = undefined;
                }}
              >
                {appsText.keepAccount}
              </Button>
              <Button
                variant="destructive"
                disabled={disconnecting.value}
                onClick={() => void disconnect()}
              >
                {disconnecting.value ? commonText.disconnecting : commonText.disconnect}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog>
      </>
    );
  };
});
