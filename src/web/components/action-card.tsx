import { approvalsText } from '../strings/approvals';
import { commonText } from '../strings/common';
import { defineView, onMount, onChanges } from '../lib/view';
import { computed, shallowRef, useId, Fragment, type VNodeChild } from 'vue';
import type { ApprovalState, MessageApproval } from '../../shared/contracts';
import { errorMessage } from '../lib/api';
import { ChoiceBadge, ChoiceCopy } from './answer-choices';
import { AlertCircle, ArrowDown, Check, LoaderCircle, X } from '../design/icons';
import { ServiceLogo } from './service-logo';
import { Button } from '../design/ui';
export const ActionCard = defineView(function ActionCard(
  props: {
    label: string;
    title?: VNodeChild;
    logo?: VNodeChild;
    settled?: boolean;
    footer?: VNodeChild;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const settled = computed(() => props.settled ?? false);
  return () => (
    <section
      class={`action-card${settled.value ? ' action-card-settled' : ''}`}
      aria-label={props.label}
      data-analytics-private
    >
      {props.title && (
        <>
          <header class="action-card-header">
            {props.logo}
            <h3 class="action-card-title">{props.title}</h3>
          </header>
          <div class="action-card-divider" aria-hidden="true" />
        </>
      )}
      <div class="action-card-body">{renderSlotContent()}</div>
      {props.footer}
    </section>
  );
});
export function ApprovalFields({
  fields,
  body,
  bodyCut = false,
}: {
  fields: Array<{
    label: string;
    value: string;
  }>;
  body?: string;
  bodyCut?: boolean;
}) {
  return (
    <>
      <dl class="action-card-fields">
        {fields.map((field) => (
          <Fragment key={field.label}>
            <dt>{field.label}</dt>
            <dd>{field.value}</dd>
          </Fragment>
        ))}
      </dl>
      {body && <div class="action-card-content">{body}</div>}
      {bodyCut && <p class="action-card-cut">{approvalsText.onlyTheStartIsShownTheRest}</p>}
    </>
  );
}
type Answer = (approved: boolean, label: string) => Promise<boolean | 'unavailable'>;
function useApproval(
  source: () => { approval: MessageApproval; disabled: boolean; onAnswer?: Answer },
) {
  const inputs = computed(source);
  const answered = shallowRef<ApprovalState | null>(null);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const mounted = shallowRef(true);
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
    };
  });
  onChanges(
    () => [inputs.value.approval.state],
    () => {
      if (inputs.value.approval.state === 'pending') return;
      answered.value = null;
      error.value = '';
    },
  );
  async function answer(approved: boolean, label: string) {
    if (!inputs.value.onAnswer || busy.value || inputs.value.disabled) return;
    busy.value = true;
    error.value = '';
    const focused = document.activeElement;
    const message = focused?.closest<HTMLElement>('[data-message-id]');
    try {
      const sent = await inputs.value.onAnswer(approved, label);
      if (
        sent === true &&
        message?.isConnected &&
        (document.activeElement === focused ||
          (document.activeElement === document.body && !focused?.isConnected))
      )
        message.focus({
          preventScroll: true,
        });
      if (!mounted.value) return;
      if (sent === 'unavailable') error.value = approvalsText.thisCanNoLongerBeAnsweredHere;
      else if (sent) answered.value = approved ? 'working' : 'declined';
      else error.value = commonText.yourAnswerCouldNotBeSentTry;
    } catch (cause) {
      if (mounted.value) error.value = errorMessage(cause);
    } finally {
      if (mounted.value) busy.value = false;
    }
  }
  return computed(() => ({
    state:
      inputs.value.approval.state === 'pending' && answered.value
        ? answered.value
        : inputs.value.approval.state,
    locked: busy.value || inputs.value.disabled || !inputs.value.onAnswer,
    error: error.value,
    answer,
  }));
}
function ApprovalStatus({
  state,
  sends = false,
  notRun = false,
}: {
  state: ApprovalState;
  sends?: boolean;
  notRun?: boolean;
}) {
  return (
    <span class="action-card-status" data-state={state} role="status">
      {state === 'working' && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
      {state === 'done' && <Check size={16} aria-hidden="true" />}
      {state === 'declined' && <X size={16} aria-hidden="true" />}
      {state === 'working'
        ? sends
          ? commonText.sending
          : commonText.working
        : state === 'done'
          ? sends
            ? approvalsText.sent
            : commonText.done
          : state === 'declined'
            ? approvalsText.cancelled
            : notRun
              ? approvalsText.notRun
              : commonText.expired}
    </span>
  );
}
function UncertainNote({ app }: { app: string }) {
  return (
    <div class="action-card-note" role="status">
      <p class="action-card-note-title">
        <AlertCircle size={16} aria-hidden="true" />
        {approvalsText.mayHaveRun}
      </p>
      <p>
        {app || approvalsText.theApp}
        {approvalsText.didntConfirmItAndNodWontRetry}
        {app || approvalsText.theApp2} {approvalsText.beforeTryingAgain}
      </p>
    </div>
  );
}
interface ApprovalProps {
  approval: MessageApproval;
  disabled?: boolean;
  onAnswer?: Answer;
  onStopTask?(): Promise<void>;
  taskStopped?: boolean;
  children?: VNodeChild;
}
function declineLabel(approval: MessageApproval) {
  return (
    approval.decline ?? (/^cancel\b/i.test(approval.title) ? approvalsText.no : commonText.cancel)
  );
}
export const ApprovalChoiceCard = defineView(function ApprovalChoiceCard(
  props: ApprovalProps,
  renderSlotContent,
) {
  const disabled = computed(() => props.disabled ?? false);
  const taskStopped = computed(() => props.taskStopped ?? false);
  const id = useId();
  const decision = useApproval(() => ({
    approval: props.approval,
    disabled: disabled.value,
    onAnswer: props.onAnswer,
  }));
  const stopping = shallowRef(false);

  const stopped = shallowRef(false);

  const stopError = shallowRef('');

  return () => {
    const task = Boolean(props.onStopTask);
    const rows = task
      ? [props.approval.title, approvalsText.skipThisStep, approvalsText.stopTheTask]
      : [props.approval.title, declineLabel(props.approval)];
    const ended =
      task &&
      (stopped.value || taskStopped.value) &&
      (decision.value.state === 'pending' ||
        (decision.value.state === 'expired' && !props.approval.failure));
    const chosen = ended ? 2 : decision.value.state === 'declined' ? 1 : 0;
    const stop = async () => {
      if (!props.onStopTask || stopping.value || decision.value.locked) return;
      stopping.value = true;
      stopError.value = '';
      try {
        await props.onStopTask();
        stopped.value = true;
      } catch (cause) {
        stopError.value = errorMessage(cause);
      } finally {
        stopping.value = false;
      }
    };
    return (
      <section
        class={`action-card choice-card${decision.value.state === 'pending' && !ended ? '' : ' action-card-settled'}`}
        aria-labelledby={`${id}-question`}
        data-analytics-private
      >
        <div class="choice-card-heading">
          <div id={`${id}-question`} class="choice-card-title">
            {renderSlotContent()}
          </div>
        </div>
        {decision.value.state === 'pending' && !ended ? (
          <div class="choice-card-list" role="group" aria-labelledby={`${id}-question`}>
            {rows.map((label, index) => (
              <button
                key={label}
                type="button"
                class="choice-card-row"
                aria-disabled={decision.value.locked || stopping.value}
                onClick={() => {
                  if (stopping.value) return;
                  stopError.value = '';
                  if (index === 2) void stop();
                  else void decision.value.answer(index === 0, label);
                }}
              >
                <ChoiceBadge index={index} />
                <ChoiceCopy label={stopping.value && index === 2 ? commonText.stopping : label} />
              </button>
            ))}
          </div>
        ) : (
          <div class="choice-card-list" role="group" aria-label={commonText.yourAnswer}>
            <div class="choice-card-row choice-card-chosen">
              {(ended || decision.value.state !== 'expired') && <ChoiceBadge index={chosen} on />}
              <ChoiceCopy
                label={
                  ended
                    ? approvalsText.taskStopped
                    : decision.value.state === 'expired'
                      ? props.approval.failure
                        ? approvalsText.notRun
                        : commonText.expired
                      : rows[chosen]!
                }
              />
              {(decision.value.state === 'working' || decision.value.state === 'done') && (
                <ApprovalStatus state={decision.value.state} />
              )}
            </div>
          </div>
        )}
        {stopError.value && (
          <div class="choice-card-footer">
            <p class="choice-card-error" role="alert">
              {stopError.value}
            </p>
          </div>
        )}
        {decision.value.state === 'uncertain' && <UncertainNote app={props.approval.app} />}
        {props.approval.failure && (
          <div class="choice-card-footer">
            <p class="choice-card-error" role="alert">
              {props.approval.failure}
            </p>
          </div>
        )}
        {decision.value.error && (
          <div class="choice-card-footer">
            <p class="choice-card-error" role="alert">
              {decision.value.error}
            </p>
          </div>
        )}
      </section>
    );
  };
});
export const ApprovalCard = defineView(function ApprovalCard(
  props: ApprovalProps,
  renderSlotContent,
) {
  const disabled = computed(() => props.disabled ?? false);
  const decision = useApproval(() => ({
    approval: props.approval,
    disabled: disabled.value,
    onAnswer: props.onAnswer,
  }));
  return () => {
    const verb = props.approval.title.split(' ')[0] || approvalsText.approve;
    const refusal = declineLabel(props.approval);
    return (
      <ActionCard
        label={
          props.approval.app
            ? `${props.approval.app}: ${props.approval.title}`
            : props.approval.title
        }
        title={props.approval.title}
        logo={
          props.approval.slug ? <ServiceLogo slug={props.approval.slug} size={20} /> : undefined
        }
        settled={decision.value.state !== 'pending'}
        footer={
          decision.value.state === 'pending' ? (
            <div class="action-card-actions">
              {decision.value.error && (
                <p class="action-card-error" role="alert">
                  {decision.value.error}
                </p>
              )}
              <Button
                type="button"
                variant="ghost"
                aria-disabled={decision.value.locked}
                onClick={() => void decision.value.answer(false, refusal)}
              >
                {refusal}
              </Button>
              <Button
                type="button"
                variant={/^(delete|remove|trash)\b/i.test(verb) ? 'destructive' : 'default'}
                aria-disabled={decision.value.locked}
                onClick={() => void decision.value.answer(true, verb)}
              >
                {verb}
              </Button>
            </div>
          ) : decision.value.state === 'uncertain' ? (
            <UncertainNote app={props.approval.app} />
          ) : (
            <div class="action-card-footer">
              <ApprovalStatus
                state={decision.value.state}
                sends={verb === 'Send'}
                notRun={Boolean(props.approval.failure)}
              />
            </div>
          )
        }
      >
        {renderSlotContent()}
        {props.approval.failure && (
          <p class="action-card-error" role="alert">
            {props.approval.failure}
          </p>
        )}
      </ActionCard>
    );
  };
});
export function CodeRequestCard() {
  return (
    <ActionCard
      label={approvalsText.waitingForASecurityCode}
      title={approvalsText.cardSecurityCode}
    >
      <div class="code-card-slots" aria-hidden="true">
        {Array.from(
          {
            length: 3,
          },
          (_, index) => (
            <span key={index} />
          ),
        )}
      </div>
      <p class="code-card-hint">
        <ArrowDown size={16} aria-hidden="true" />
        {approvalsText.sendThe3Or4DigitCode}
      </p>
    </ActionCard>
  );
}
