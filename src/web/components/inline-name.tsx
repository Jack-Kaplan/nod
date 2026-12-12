import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { onChanges, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import { Tooltip } from '../design/tooltip';
import { Button, Input, Notice } from '../design/ui';
import { errorMessage } from '../lib/api';
export const InlineName = defineView(function InlineName(props: {
  value: string;
  label: string;
  save(value: string): Promise<void>;
}) {
  const trigger = shallowRef<HTMLButtonElement | null>(null);
  const field = shallowRef<HTMLInputElement | null>(null);
  const wasEditing = shallowRef(false);
  const editing = shallowRef(false);

  const draft = shallowRef(props.value);

  const busy = shallowRef(false);

  const error = shallowRef('');

  onChanges(
    () => [editing.value],
    () => {
      if (!editing.value && wasEditing.value)
        trigger.value?.focus({
          preventScroll: true,
        });
      wasEditing.value = editing.value;
    },
  );
  onChanges(
    () => [error.value, busy.value],
    () => {
      if (error.value && !busy.value)
        field.value?.focus({
          preventScroll: true,
        });
    },
  );
  return () => {
    if (!editing.value)
      return (
        <Tooltip content={chatText.editValue(props.label)}>
          <button
            ref={trigger}
            type="button"
            class="inline-name"
            aria-label={chatText.editLabelProps(String(props.label), String(props.value))}
            onClick={() => {
              draft.value = props.value;
              error.value = '';
              editing.value = true;
            }}
          >
            {props.value}
          </button>
        </Tooltip>
      );
    return (
      <form
        class="inline-name-form"
        onClick={(event) => event.stopPropagation()}
        onSubmit={(event) => {
          event.preventDefault();
          if (busy.value || !draft.value.trim()) return;
          busy.value = true;
          void props
            .save(draft.value.trim())
            .then(() => {
              editing.value = false;
            })
            .catch((cause) => {
              error.value = errorMessage(cause);
            })
            .finally(() => {
              busy.value = false;
            });
        }}
        onKeydown={(event) => {
          event.stopPropagation();
          if (event.isComposing || event.keyCode === 229) return;
          if (event.key === 'Escape' && !busy.value) {
            event.preventDefault();
            editing.value = false;
          }
        }}
      >
        <Input
          elementRef={field}
          autofocus
          value={draft.value}
          maxlength={160}
          aria-label={props.label}
          disabled={busy.value}
          onFocus={(event) => (event.currentTarget as HTMLInputElement).select()}
          onInput={(event) => {
            draft.value = event.target.value;
          }}
        />
        <Button size="sm" type="submit" disabled={busy.value || !draft.value.trim()}>
          {busy.value ? commonText.saving : commonText.save}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          disabled={busy.value}
          onClick={() => {
            editing.value = false;
          }}
        >
          {commonText.cancel}
        </Button>
        {error.value && <Notice>{error.value}</Notice>}
      </form>
    );
  };
});
