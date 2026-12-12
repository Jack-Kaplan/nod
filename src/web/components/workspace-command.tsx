import { activityText } from '../strings/activity';
import { commonText } from '../strings/common';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { ChevronRight, LoaderCircle } from '../design/icons';
import type { WorkspaceCommand } from '../../shared/contracts';
import type { TrustStep } from '../../shared/trust';
import { usePageData } from '../hooks/use-page-data';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Loading,
  Notice,
} from '../design/ui';
type Command = NonNullable<TrustStep['command']>;
function commandStatus(command: Command) {
  if (command.state === 'running') return activityText.running;
  if (command.state === 'interrupted') return activityText.interrupted;
  if (command.state === 'failed') return activityText.failed;
  return command.exitCode === null ? activityText.finished : `Exit ${command.exitCode}`;
}
export function WorkspaceCommandLine({ command, onOpen }: { command: Command; onOpen(): void }) {
  return (
    <button
      type="button"
      class="workspace-command-line"
      onClick={onOpen}
      data-state={command.state}
      data-analytics-private
    >
      <code title={command.command}>{command.command}</code>
      <span class="workspace-command-status">
        {command.state === 'running' && (
          <LoaderCircle size={12} className="spin" aria-hidden="true" />
        )}
        {commandStatus(command)}
      </span>
      <ChevronRight size={12} aria-hidden="true" />
    </button>
  );
}
const CommandOutput = defineView(function CommandOutput(props: { id: string }) {
  const data = usePageData<{
    command: WorkspaceCommand;
  }>(() => `/api/trust/commands/${props.id}`);
  return () => {
    if (data.value.error) return <Notice>{data.value.error}</Notice>;
    if (!data.value.data) return <Loading label={activityText.loadingOutput} />;
    const { command } = data.value.data;
    return (
      <>
        <p
          class="workspace-command-result"
          data-state={command.state}
          data-exit={command.exitCode ?? ''}
        >
          {commandStatus(command)}
          {command.helper && <span>{commonText.helper}</span>}
        </p>
        <pre class="workspace-command-code" tabindex={0} aria-label={activityText.command}>
          <code>{command.command}</code>
        </pre>
        <h3 class="workspace-command-output-title">{activityText.savedOutput}</h3>
        {command.output ? (
          <pre class="workspace-command-output" tabindex={0}>
            {command.output}
          </pre>
        ) : (
          <p class="workspace-command-empty">
            {command.state === 'running'
              ? activityText.outputIsSavedWhenTheCommandEnds
              : activityText.noOutputWasRecorded}
          </p>
        )}
      </>
    );
  };
});
export const WorkspaceCommandDialog = defineView(function WorkspaceCommandDialog(props: {
  id: string;
  onClose(): void;
}) {
  const opener = shallowRef(document.activeElement);
  return () => (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="workspace-command-dialog"
        data-analytics-private
        finalFocus={() =>
          opener.value instanceof HTMLElement && opener.value.isConnected ? opener.value : true
        }
      >
        <DialogTitle>{activityText.workspaceCommand}</DialogTitle>
        <DialogDescription>{activityText.commandsRunInNodsIsolatedWorkspace}</DialogDescription>
        <CommandOutput id={props.id} />
      </DialogContent>
    </Dialog>
  );
});
