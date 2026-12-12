import { commonText } from '../strings/common';
import { chatText } from '../strings/chat';
import { injectValue, defineView } from '../lib/view';
import { ChatBot, focusMessage } from '../lib/bots';
import { JumpDown } from '../design/icons';
import type { Task } from '../../shared/contracts';
const started = (task: Task) => task.status === 'queued' || task.status === 'working';
export const TaskChip = defineView(function TaskChip(props: {
  task: Task;
  running: boolean;
  answerId?: string;
}) {
  const botId = injectValue(ChatBot);
  return () => {
    const inStack =
      started(props.task) ||
      props.task.status === 'needs_you' ||
      props.task.status === 'failed' ||
      props.running;
    const doneTarget = props.task.finishMessageId ?? props.answerId;
    const state =
      props.task.status === 'needs_you'
        ? 'needs_you'
        : props.task.status === 'failed'
          ? 'failed'
          : inStack
            ? 'working'
            : props.task.status === 'done'
              ? 'done'
              : 'idle';
    const kicker =
      props.task.status === 'needs_you'
        ? commonText.needsYou
        : props.task.status === 'failed'
          ? chatText.taskFailed
          : inStack
            ? started(props.task)
              ? chatText.taskRunning
              : chatText.finishing
            : props.task.status === 'done'
              ? chatText.taskDone
              : props.task.status === 'cancelled'
                ? chatText.taskStopped
                : chatText.taskWaiting;
    const action = inStack
      ? props.task.status === 'needs_you'
        ? chatText.reply
        : chatText.show
      : props.task.status === 'done' && doneTarget
        ? chatText.seeAnswer
        : null;
    const link = (taskId: string | null) =>
      window.dispatchEvent(
        new CustomEvent('nod:hover-task', {
          detail: {
            taskId,
          },
        }),
      );
    const content = (
      <>
        <span class="task-chip-kicker">{kicker}</span>
        <span class="task-chip-title">{props.task.title}</span>
        {action && (
          <span class="task-chip-action">
            {action}
            <JumpDown size={14} aria-hidden="true" />
          </span>
        )}
      </>
    );
    if (!action)
      return (
        <div class="task-chip" data-status={state}>
          {content}
        </div>
      );
    return (
      <button
        type="button"
        class="task-chip"
        data-status={state}
        aria-label={
          inStack
            ? `${action}: ${props.task.title}`
            : chatText.seeTheAnswerToTitle(String(props.task.title))
        }
        onPointerenter={() => inStack && link(props.task.id)}
        onPointerleave={() => link(null)}
        onFocus={() => inStack && link(props.task.id)}
        onBlur={() => link(null)}
        onClick={() => {
          link(null);
          if (inStack) {
            window.dispatchEvent(
              new CustomEvent('nod:open-task', {
                detail: {
                  taskId: props.task.id,
                },
                cancelable: true,
              }),
            );
            return;
          }
          if (doneTarget) focusMessage(doneTarget, botId.value);
        }}
      >
        {content}
      </button>
    );
  };
});
