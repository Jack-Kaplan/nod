import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { setter, onMount, defineView, onChanges, onEachRender } from '../lib/view';
import { shallowRef, useId, computed } from 'vue';
import {
  captureSurvey,
  surveyKey,
  watchAnalyticsSurvey,
  type AnalyticsSurvey,
} from '../lib/analytics';
import { BrandMark } from './brand';
import { X } from '../design/icons';
import { Button } from '../design/ui';
function withBrand(text: string) {
  return text.split(/\b(Nod)\b/).map((part, index) =>
    index % 2 ? (
      <span key={index} class="survey-brand">
        <BrandMark />
        {part}
      </span>
    ) : (
      part
    ),
  );
}
export const SurveyCard = defineView(function SurveyCard() {
  const survey = shallowRef<AnalyticsSurvey>();
  const setSurvey = setter(survey);
  const closed = shallowRef(new Set<string>());
  onMount(() =>
    watchAnalyticsSurvey((next) =>
      setSurvey((current) =>
        !next ? undefined : (current ?? (closed.value.has(surveyKey(next)) ? undefined : next)),
      ),
    ),
  );
  return () => {
    const activeSurvey = survey.value;
    if (!activeSurvey) return null;
    return (
      <SurveyForm
        key={surveyKey(activeSurvey)}
        survey={activeSurvey}
        onClose={() => {
          closed.value.add(surveyKey(activeSurvey));
          setSurvey(undefined);
        }}
      />
    );
  };
});
const SurveyForm = defineView(function SurveyForm(props: {
  survey: AnalyticsSurvey;
  onClose(): void;
}) {
  const card = shallowRef<HTMLElement | null>(null);
  const input = shallowRef<HTMLTextAreaElement | null>(null);
  const shown = shallowRef(false);
  const partial = shallowRef(false);
  const close = shallowRef(props.onClose);
  const title = useId();
  const step = shallowRef(0);

  const answers = shallowRef<Record<string, number | string>>({});

  const text = shallowRef('');

  const submission = shallowRef(crypto.randomUUID());
  const sent = shallowRef(false);

  const question = computed(() => props.survey.questions[step.value]);
  const last = computed(() => step.value === props.survey.questions.length - 1);
  onChanges(
    () => [props.survey],
    () => {
      const show = () => {
        if (shown.value || document.visibilityState !== 'visible' || !card.value?.isConnected)
          return;
        shown.value = true;
        captureSurvey('shown', props.survey);
      };
      show();
      document.addEventListener('visibilitychange', show);
      return () => document.removeEventListener('visibilitychange', show);
    },
  );
  onChanges(
    () => [step.value],
    () => {
      if (step.value > 0)
        input.value?.focus({
          preventScroll: true,
        });
    },
  );
  onChanges(
    () => [sent.value],
    () => {
      if (!sent.value) return;
      const timer = window.setTimeout(() => close.value(), 2500);
      return () => window.clearTimeout(timer);
    },
  );
  function answer(value: number | string) {
    const next =
      value === ''
        ? answers.value
        : {
            ...answers.value,
            [question.value.id]: value,
          };
    captureSurvey('sent', props.survey, {
      submission: submission.value,
      answers: next,
      completed: last.value,
    });
    partial.value = !last.value;
    answers.value = next;
    text.value = '';
    if (last.value) sent.value = true;
    else step.value = step.value + 1;
  }
  function dismiss() {
    if (!sent.value)
      captureSurvey(
        'dismissed',
        props.survey,
        partial.value
          ? {
              submission: submission.value,
            }
          : undefined,
      );
    props.onClose();
  }
  onEachRender(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (!card.value?.contains(document.activeElement)) return;
      event.preventDefault();
      dismiss();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  });
  return () => {
    const activeQuestion = question.value;
    close.value = props.onClose;
    function submit(event: Event) {
      event.preventDefault();
      if (sent.value || (!activeQuestion.optional && !text.value.trim())) return;
      answer(text.value.trim());
    }
    return (
      <aside ref={card} class="survey-card" aria-labelledby={title} data-analytics-private>
        <button
          type="button"
          class="survey-card-close"
          aria-label={commonText.close}
          onClick={dismiss}
        >
          <X size={14} aria-hidden="true" />
        </button>
        {sent.value ? (
          <p id={title} class="survey-card-thanks" role="status">
            {settingsText.thanksThatHelps}
          </p>
        ) : activeQuestion.kind === 'rating' ? (
          <fieldset key={activeQuestion.id} class="survey-question">
            <legend id={title}>{withBrand(activeQuestion.text)}</legend>
            <div
              class="survey-scale"
              style={{
                gridTemplateColumns: `repeat(${activeQuestion.scale === 10 ? 11 : activeQuestion.scale}, 1fr)`,
              }}
            >
              {Array.from(
                {
                  length: activeQuestion.scale === 10 ? 11 : activeQuestion.scale,
                },
                (_, value) => (activeQuestion.scale === 10 ? value : value + 1),
              ).map((value) => (
                <button
                  key={value}
                  type="button"
                  class="survey-scale-option"
                  onClick={() => answer(value)}
                >
                  {value}
                </button>
              ))}
            </div>
            {(activeQuestion.low || activeQuestion.high) && (
              <div class="survey-scale-labels" aria-hidden="true">
                <span>{activeQuestion.low}</span>
                <span>{activeQuestion.high}</span>
              </div>
            )}
          </fieldset>
        ) : (
          <form key={activeQuestion.id} onSubmit={submit}>
            <label class="survey-question">
              <span id={title}>{withBrand(activeQuestion.text)}</span>
              <textarea
                ref={input}
                class="input"
                rows={3}
                maxlength={2000}
                value={text.value}
                onInput={(event) => {
                  text.value = (event.currentTarget as HTMLTextAreaElement).value;
                }}
              />
              <small class="survey-card-hint">{settingsText.pleaseDoNotEnterPersonalData}</small>
            </label>
            <div class="survey-card-footer">
              <span>{settingsText.yourAnswerGoesToTheNodTeam}</span>
              <Button
                type="submit"
                size="sm"
                disabled={!activeQuestion.optional && !text.value.trim()}
              >
                {last.value ? commonText.send : settingsText.next}
              </Button>
            </div>
          </form>
        )}
      </aside>
    );
  };
});
