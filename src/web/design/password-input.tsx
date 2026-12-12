import { commonText } from '../strings/common';
import {
  setElement,
  setter,
  onMount,
  onChanges,
  defineView,
  type TextInputAttrs,
} from '../lib/view';

import { computed, shallowRef } from 'vue';
import { RevealSecret, ConcealSecret } from './icons';
import { clsx as cn } from 'clsx';
import { Tooltip } from './tooltip';
export const PasswordInput = defineView(function PasswordInput(
  inputProps: TextInputAttrs & {
    revealLabel?: string;
  },
) {
  const props = computed(() => {
    const {
      elementRef: _elementRef,
      className: _className,
      disabled: _disabled,
      revealLabel: _revealLabel,
      ...props
    } = inputProps;
    return props;
  });
  const visible = shallowRef(false);
  const setVisible = setter(visible);
  const input = shallowRef<HTMLInputElement | null>(null);

  const label = computed(
    () =>
      inputProps.revealLabel ??
      (props.value.name === 'password' ? commonText.password : commonText.value),
  );
  const action = computed(() =>
    visible.value ? commonText.hideSecret(label.value) : commonText.showSecret(label.value),
  );
  onMount(() => {
    const hide = () => setVisible(false);
    const form = input.value?.form;
    window.addEventListener('blur', hide);
    document.addEventListener('visibilitychange', hide);
    form?.addEventListener('reset', hide);
    return () => {
      window.removeEventListener('blur', hide);
      document.removeEventListener('visibilitychange', hide);
      form?.removeEventListener('reset', hide);
    };
  });
  onChanges(
    () => [inputProps.disabled],
    () => {
      if (inputProps.disabled) setVisible(false);
    },
  );
  return () => (
    <span class="password-input">
      <input
        {...(props.value as import('vue').InputHTMLAttributes)}
        ref={(elementRef) => {
          const node = elementRef as HTMLInputElement | null;
          input.value = node as HTMLInputElement | null;
          setElement(inputProps.elementRef, node);
        }}
        class={cn('input', inputProps.className)}
        type={visible.value ? 'text' : 'password'}
        disabled={inputProps.disabled}
        data-secret-input
        data-analytics-private
      />
      <Tooltip content={action.value}>
        <button
          type="button"
          class="button button-ghost button-icon password-input-toggle"
          disabled={inputProps.disabled}
          aria-label={action.value}
          aria-pressed={visible.value}
          onClick={(event) => {
            event.preventDefault();
            setVisible((current) => !current);
          }}
        >
          {visible.value ? (
            <ConcealSecret size={18} aria-hidden="true" />
          ) : (
            <RevealSecret size={18} aria-hidden="true" />
          )}
        </button>
      </Tooltip>
    </span>
  );
});
