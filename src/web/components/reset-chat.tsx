import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { setter, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { RotateCcw } from '../design/icons';
import {
  AlertDialog,
  AlertDialogTrigger,
  Button,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Notice,
} from '../design/ui';
import { Tooltip } from '../design/tooltip';
import { errorMessage } from '../lib/api';
export const ResetChat = defineView(function ResetChat(props: { onReset(): Promise<unknown> }) {
  const open = shallowRef(false);
  const setOpen = setter(open);
  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    async function reset() {
      busy.value = true;
      error.value = '';
      try {
        await props.onReset();
        setOpen(false);
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    return (
      <AlertDialog open={open.value} onOpenChange={(value) => !busy.value && setOpen(value)}>
        <Tooltip content={workspaceText.resetChat}>
          <AlertDialogTrigger
            render={
              <Button
                variant="ghost"
                size="icon"
                aria-label={workspaceText.resetChat}
                onClick={() => {
                  error.value = '';
                }}
              />
            }
          >
            <RotateCcw size={16} />
          </AlertDialogTrigger>
        </Tooltip>
        <DialogContent className="delete-plan-dialog">
          <DialogTitle>{workspaceText.resetChat2}</DialogTitle>
          <DialogDescription>
            {workspaceText.startsAnEmptyChatAndForgetsEvery}
            <span>{workspaceText.runningWorkStopsPastTasksFilesConnected}</span>
          </DialogDescription>
          {error.value && <Notice kind="error">{error.value}</Notice>}
          <div class="delete-plan-actions">
            <Button variant="ghost" disabled={busy.value} onClick={() => setOpen(false)}>
              {commonText.cancel}
            </Button>
            <Button variant="destructive" disabled={busy.value} onClick={() => void reset()}>
              {busy.value ? workspaceText.resetting : workspaceText.resetChat}
            </Button>
          </div>
        </DialogContent>
      </AlertDialog>
    );
  };
});
