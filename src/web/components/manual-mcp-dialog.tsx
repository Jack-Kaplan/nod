import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { setter, onMount, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { Link2 } from '../design/icons';
import { api, errorMessage } from '../lib/api';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Notice,
  Select,
} from '../design/ui';
const authOptions = [
  {
    value: 'oauth',
    label: appsText.signInThroughYourBrowser,
  },
  {
    value: 'bearer',
    label: appsText.accessToken,
  },
  {
    value: 'x-api-key',
    label: commonText.apiKey,
  },
];
export const ManualMcpDialog = defineView(function ManualMcpDialog(props: {
  onClose(): void;
  onCreated(id: string): void;
  returnFocus(): HTMLElement | null;
}) {
  const saving = shallowRef(false);

  const error = shallowRef('');

  const auth = shallowRef('oauth');
  const setAuth = setter(auth);
  const clientIdRequired = shallowRef(false);
  const setClientIdRequired = setter(clientIdRequired);
  const request = shallowRef<AbortController | null>(null);
  const continuing = shallowRef(false);
  onMount(() => () => request.value?.abort());
  return () => {
    async function submit(event: Event) {
      event.preventDefault();
      if (request.value) return;
      const values = new FormData(event.currentTarget as HTMLFormElement);
      const controller = new AbortController();
      request.value = controller;
      saving.value = true;
      error.value = '';
      try {
        const result = await api<{
          id: string;
        }>('/api/apps/mcp', {
          method: 'POST',
          body: JSON.stringify({
            ...Object.fromEntries(values),
            ...(auth.value === 'oauth' && clientIdRequired.value
              ? {
                  clientIdRequired: true,
                }
              : {}),
          }),
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        continuing.value = true;
        props.onCreated(result.id);
      } catch (cause) {
        if (!controller.signal.aborted) error.value = errorMessage(cause);
      } finally {
        if (request.value === controller) request.value = null;
        if (!controller.signal.aborted) saving.value = false;
      }
    }
    return (
      <Dialog open onOpenChange={(open) => !open && !saving.value && props.onClose()}>
        <DialogContent
          className="app-discovery-dialog"
          aria-busy={saving.value}
          finalFocus={() => (continuing.value ? false : (props.returnFocus() ?? false))}
        >
          <div class="app-discovery-heading">
            <span class="app-discovery-logo">
              <Link2 size={24} aria-hidden="true" />
            </span>
            <div>
              <DialogTitle>{appsText.connectAnMcpServer}</DialogTitle>
              <DialogDescription>{appsText.addAServerToUseItsTools}</DialogDescription>
            </div>
          </div>
          <form onSubmit={(event) => void submit(event)} autocomplete="off">
            <Field label={commonText.name}>
              <Input
                name="name"
                placeholder={appsText.myWorkspace}
                required
                maxlength={80}
                disabled={saving.value}
              />
            </Field>
            <Field label={appsText.serverUrl}>
              <Input
                name="endpoint"
                placeholder={appsText.endpointExample}
                required
                maxlength={2048}
                spellcheck={false}
                disabled={saving.value}
              />
            </Field>
            <Field label={appsText.authentication}>
              <Select
                className="input"
                name="auth"
                options={authOptions}
                value={auth.value}
                onValueChange={setAuth}
                disabled={saving.value}
              />
            </Field>
            {auth.value === 'oauth' && (
              <label class="app-discovery-client">
                <Checkbox
                  checked={clientIdRequired.value}
                  onCheckedChange={setClientIdRequired}
                  disabled={saving.value}
                />
                <span>{appsText.thisServerRequiresAClientId}</span>
              </label>
            )}
            {error.value && <Notice>{error.value}</Notice>}
            <Button type="submit" disabled={saving.value}>
              {saving.value ? appsText.checkingServer : commonText.continue}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    );
  };
});
