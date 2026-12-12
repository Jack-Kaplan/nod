import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { apiResponse, responseError } from '../lib/api';
import { shorten } from '../../shared/text.ts';
import { NodGlyph } from './motion';
import { Button, Field, Input, Notice } from '../design/ui';
export const ServerAccess = defineView(function ServerAccess(props: {
  onConnected(): Promise<boolean>;
}) {
  const key = shallowRef('');

  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    async function connect(event: Event) {
      event.preventDefault();
      if (busy.value || !key.value.trim()) return;
      busy.value = true;
      error.value = '';
      try {
        const response = await apiResponse('/api/access', {
          method: 'POST',
          redirect: 'error',
          body: JSON.stringify({
            key: key.value.trim(),
          }),
        });
        if (!response.ok) {
          const { message } = await responseError(response);
          error.value =
            response.status === 401
              ? workspaceText.checkYourTokenAndTryAgain
              : workspaceText.couldNotConnectHttpStatusValue(
                  String(response.status),
                  String(shorten(message, 200)),
                );
          return;
        }
        if (!(await props.onConnected()))
          throw new Error(workspaceText.theServerSessionCouldNotBeOpened);
        key.value = '';
      } catch {
        error.value = workspaceText.couldNotConnectTryAgain;
      } finally {
        busy.value = false;
      }
    }
    return (
      <main class="server-access-page">
        <form
          class="server-access"
          aria-labelledby="server-access-title"
          onSubmit={(event) => void connect(event)}
        >
          <header class="server-access-header">
            <NodGlyph size={72} mode="still" />
            <h1 id="server-access-title">{workspaceText.connectToNod}</h1>
            <p>{workspaceText.thisServerRunsYourAssistantEveryBrowser}</p>
          </header>
          <Field
            label={commonText.authenticationToken}
            hint={workspaceText.onASelfHostedServerFindNod}
          >
            <Input
              type="password"
              autocomplete="current-password"
              name="token"
              value={key.value}
              onInput={(event) => {
                key.value = event.target.value;
              }}
              required
              disabled={busy.value}
            />
          </Field>
          {error.value && <Notice>{error.value}</Notice>}
          <Button type="submit" disabled={busy.value || !key.value.trim()}>
            {busy.value ? commonText.connecting : commonText.connect}
          </Button>
          <p class="server-access-note">
            {workspaceText.keepThisTokenPrivateItGivesFull}{' '}
            <a
              class="ob-link"
              href="https://nod.n8n.io/docs/deploy/self-host/"
              target="_blank"
              rel="noreferrer"
            >
              {workspaceText.readTheSelfHostGuide}
            </a>
          </p>
        </form>
      </main>
    );
  };
});
