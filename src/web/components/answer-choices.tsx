import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { defineView, setter, onMount, onChanges } from '../lib/view';
import { computed, useId, shallowRef, type VNodeChild } from 'vue';
import { Radio, RadioGroup } from '../design/controls';

import {
  choiceAnswerText,
  type AnswerChoices as AnswerChoicesValue,
  type QuestionAnswer,
} from '../../shared/answer-choices';
import type { Message } from '../../shared/contracts';
import { errorMessage } from '../lib/api';
import { analyticsForCurrentSession, observeAnalyticsView } from '../lib/analytics';
import { PenLine } from '../design/icons';
export interface AnswerChoicesProps {
  choices: AnswerChoicesValue;
  question: {
    id: string;
    text: string;
  };
  title: VNodeChild;
  disabled?: boolean;
  track?: boolean;
  onAnswer(
    text: string,
    answer: QuestionAnswer,
    displayText?: string,
  ): Promise<boolean | 'unavailable'>;
  onDismiss?(): Promise<boolean>;
}
type GivenAnswer = NonNullable<Message['choiceAnswer']>;
export const ChoiceBadge = defineView(function ChoiceBadge(
  props: {
    index?: number;
    on?: boolean;
    children?: VNodeChild;
  },
  renderSlotContent,
) {
  const on = computed(() => props.on ?? false);
  return () => (
    <span class="choice-card-badge" data-on={on.value || undefined} aria-hidden="true">
      {renderSlotContent() ??
        (props.index === undefined ? null : String.fromCharCode(65 + props.index))}
    </span>
  );
});
export function ChoiceCopy({ label }: { label: string }) {
  return (
    <span class="choice-card-copy" title={label}>
      {label}
    </span>
  );
}
export const AnswerChoices = defineView(function AnswerChoices(props: AnswerChoicesProps) {
  const disabled = computed(() => props.disabled ?? false);
  const track = computed(() => props.track ?? true);
  const id = useId();
  const root = shallowRef<HTMLElement | null>(null);
  const mounted = shallowRef(true);
  const pending = shallowRef(false);
  const unavailable = shallowRef(disabled.value);
  const text = shallowRef('');

  const selected = shallowRef<string[]>([]);
  const setSelected = setter(selected);
  const busy = shallowRef(false);

  const submitted = shallowRef<GivenAnswer | 'unavailable' | null>(null);

  const error = shallowRef('');

  const group = computed(() => props.choices);
  const locked = computed(() => disabled.value || busy.value);
  const typed = computed(() => text.value.trim());
  const picked = computed(() =>
    group.value.options.filter(
      (option) => selected.value.includes(option.id) && (group.value.multiple || !typed.value),
    ),
  );
  const count = computed(() => picked.value.length + (typed.value ? 1 : 0));
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
    };
  });
  onChanges(
    () => [
      group.value.multiple,
      group.value.options.length,
      props.question.id,
      submitted.value,
      track.value,
    ],
    () => {
      if (submitted.value || !root.value || !track.value) return;
      return observeAnalyticsView(root.value, props.question.id, 'answer_choices_viewed', {
        multiple: group.value.multiple,
        option_count: group.value.options.length,
      });
    },
  );
  return () => {
    unavailable.value = disabled.value;
    async function answer(chosen: typeof group.value.options, written: string) {
      if (!mounted.value || unavailable.value || pending.value) return;
      if (!chosen.length && !written) return;
      const choiceIds = chosen.map((option) => option.id);
      const selection: QuestionAnswer = !chosen.length
        ? {
            custom: true,
          }
        : written
          ? {
              choiceIds,
              custom: true,
            }
          : {
              choiceIds,
            };
      const value = [...(chosen.length ? [choiceAnswerText(chosen)] : []), written]
        .filter(Boolean)
        .join('\n');
      const capture = analyticsForCurrentSession();
      pending.value = true;
      busy.value = true;
      error.value = '';
      const focused = document.activeElement;
      const message = root.value?.closest<HTMLElement>('[data-message-id]');
      try {
        const outcome = await props.onAnswer(value, selection);
        if (outcome === true && chosen.length && track.value)
          capture('answer_choices_selected', {
            multiple: group.value.multiple,
            option_count: group.value.options.length,
            selected_count: chosen.length,
          });
        if (outcome === true || outcome === 'unavailable') {
          if (
            message?.isConnected &&
            (root.value?.contains(document.activeElement) ||
              (document.activeElement === document.body && focused && !focused.isConnected))
          )
            message.focus({
              preventScroll: true,
            });
          if (mounted.value)
            submitted.value =
              outcome === 'unavailable'
                ? 'unavailable'
                : {
                    choiceIds,
                    ...(written
                      ? {
                          text: written,
                        }
                      : {}),
                  };
          return;
        }
        if (mounted.value) error.value = commonText.yourAnswerCouldNotBeSentTry;
      } catch (cause) {
        if (mounted.value) error.value = errorMessage(cause);
      }
      pending.value = false;
      if (mounted.value) busy.value = false;
    }
    function finish() {
      void answer(picked.value, typed.value);
    }
    async function dismiss() {
      if (!props.onDismiss || locked.value || pending.value) return;
      const focused = document.activeElement;
      const message = root.value?.closest<HTMLElement>('[data-message-id]');
      const restoreFocus = () => {
        if (
          message?.isConnected &&
          (root.value?.contains(document.activeElement) ||
            (document.activeElement === document.body && focused && !focused.isConnected))
        )
          message.focus({
            preventScroll: true,
          });
      };
      pending.value = true;
      busy.value = true;
      error.value = '';
      try {
        const ok = await props.onDismiss();
        if (ok) {
          restoreFocus();
          if (mounted.value) submitted.value = 'unavailable';
          return;
        }
        if (mounted.value) error.value = chatText.couldNotDismissThisPromptTryAgain;
      } catch (cause) {
        if (mounted.value) error.value = errorMessage(cause);
      }
      pending.value = false;
      if (mounted.value) busy.value = false;
    }
    if (submitted.value === 'unavailable' || !group.value.options.length) return <>{props.title}</>;
    if (submitted.value)
      return <ChoiceAnswer choices={props.choices} answer={submitted.value} title={props.title} />;
    return (
      <section
        ref={root}
        class="action-card answer-choices choice-card"
        data-analytics-private
        data-question-id={props.question.id}
        aria-labelledby={`${id}-question`}
        aria-busy={busy.value}
      >
        {(props.title || group.value.multiple) && (
          <div class="choice-card-heading">
            {props.title && (
              <div id={`${id}-question`} class="choice-card-title">
                {props.title}
              </div>
            )}
            {group.value.multiple && (
              <p class="choice-card-count" aria-live="polite">
                {count.value
                  ? chatText.countSelected(String(count.value))
                  : commonText.pickOneOrMore}
              </p>
            )}
          </div>
        )}
        <div
          class="choice-card-list"
          role={group.value.multiple ? 'group' : undefined}
          aria-labelledby={group.value.multiple && props.title ? `${id}-question` : undefined}
        >
          {group.value.multiple ? (
            group.value.options.map((option, index) => {
              const on = picked.value.includes(option);
              return (
                <button
                  key={option.id}
                  type="button"
                  class="answer-choice choice-card-row"
                  data-chosen={on || undefined}
                  aria-pressed={on}
                  aria-disabled={locked.value}
                  onClick={() => {
                    if (unavailable.value || pending.value) return;
                    error.value = '';
                    setSelected((current) =>
                      on ? current.filter((value) => value !== option.id) : [...current, option.id],
                    );
                  }}
                >
                  <ChoiceBadge index={index} on={on} />
                  <ChoiceCopy label={choiceAnswerText([option])} />
                </button>
              );
            })
          ) : (
            <RadioGroup
              className="choice-card-options"
              aria-labelledby={props.title ? `${id}-question` : undefined}
              value={picked.value[0]?.id ?? null}
              readonly={locked.value}
              onValueChange={(value: string | null) => {
                if (!value || unavailable.value || pending.value) return;
                error.value = '';
                text.value = '';
                setSelected([value]);
              }}
            >
              {group.value.options.map((option, index) => {
                const on = picked.value.includes(option);
                return (
                  <Radio.Root
                    key={option.id}
                    value={option.id}
                    class="answer-choice choice-card-row"
                    data-chosen={on || undefined}
                  >
                    <ChoiceBadge index={index} on={on} />
                    <ChoiceCopy label={choiceAnswerText([option])} />
                  </Radio.Root>
                );
              })}
            </RadioGroup>
          )}
          <div class="choice-card-row choice-card-input">
            <ChoiceBadge on={Boolean(typed.value)}>
              <PenLine size={14} />
            </ChoiceBadge>
            <input
              class="answer-choices-write"
              value={text.value}
              maxlength={4000}
              placeholder={chatText.typeYourOwnAnswer}
              aria-label={chatText.typeYourOwnAnswer}
              readonly={locked.value}
              onInput={(event) => {
                text.value = (event.currentTarget as HTMLInputElement).value;
                error.value = '';
              }}
              onKeydown={(event) => {
                if (event.key !== 'Enter' || event.isComposing) return;
                event.preventDefault();
                finish();
              }}
            />
          </div>
        </div>
        <div class="choice-card-footer">
          {error.value && (
            <p class="choice-card-error" role="alert">
              {error.value}
            </p>
          )}
          {props.onDismiss && (
            <button
              type="button"
              class="choice-card-skip"
              aria-disabled={locked.value || undefined}
              onClick={() => void dismiss()}
            >
              {commonText.dismiss}
            </button>
          )}
          <button
            type="button"
            class="answer-choices-done choice-card-done"
            aria-disabled={locked.value || !count.value}
            onClick={finish}
          >
            {commonText.send}
          </button>
        </div>
      </section>
    );
  };
});
export function ChoiceAnswer({
  choices,
  answer,
  title,
}: {
  choices: AnswerChoicesValue;
  answer: GivenAnswer;
  title: VNodeChild;
}) {
  return (
    <section class="action-card action-card-settled choice-card" data-analytics-private>
      {title && (
        <div class="choice-card-heading">
          <div class="choice-card-title">{title}</div>
        </div>
      )}
      <div class="choice-card-list" role="group" aria-label={commonText.yourAnswer}>
        {choices.options.map(
          (option, index) =>
            answer.choiceIds.includes(option.id) && (
              <div key={option.id} class="choice-card-row choice-card-chosen">
                <ChoiceBadge index={index} on />
                <ChoiceCopy label={choiceAnswerText([option])} />
              </div>
            ),
        )}
        {answer.text && (
          <div class="choice-card-row choice-card-chosen">
            <ChoiceBadge on>
              <PenLine size={14} />
            </ChoiceBadge>
            <span class="choice-card-written">{answer.text}</span>
          </div>
        )}
      </div>
    </section>
  );
}
