import { commonText } from '../strings/common';
import { vaultText } from '../strings/vault';
import { defineView, onChanges } from '../lib/view';
import { shallowRef, computed, type VNodeChild } from 'vue';
import type { PaymentRequest } from '../../shared/contracts';
import { api } from '../lib/api';
import { originLabel } from '../lib/vault-name';
import { returnToChat } from '../lib/navigation';
import { subscribeAppEvents } from '../lib/app-events';
import { Button, Field, Input, Loading, Notice } from '../design/ui';
import { BrandMark } from '../components/brand';
type PrivateFormProps = {
  id: string;
  embedded?: boolean;
  onClose?(): void;
};
const PrivateFormFrame = defineView(function PrivateFormFrame(
  props: {
    embedded?: boolean;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => {
    const Element = props.embedded ? 'div' : 'main';
    return (
      <Element class={props.embedded ? 'credential-embedded' : 'credential-page'}>
        {!props.embedded && (
          <a
            href="/"
            onClick={returnToChat}
            class="credential-brand"
            aria-label={commonText.nodHome}
          >
            <BrandMark />
            <span>{commonText.nod}</span>
          </a>
        )}
        {renderSlotContent()}
      </Element>
    );
  };
});
function BackToChat({ onClose }: { onClose?(): void }) {
  return (
    <Button
      variant="outline"
      render={
        <a
          href="/"
          onClick={(event) => {
            if (onClose) {
              event.preventDefault();
              onClose();
            } else returnToChat(event);
          }}
        />
      }
    >
      {commonText.backToChat}
    </Button>
  );
}
export function Payment(props: PrivateFormProps) {
  return <PaymentForm key={props.id} {...props} />;
}
type PaymentStatus = 'pending' | 'entering' | 'submitted' | 'uncertain' | 'expired';
const PaymentForm = defineView(function PaymentForm(props: PrivateFormProps) {
  const card = shallowRef<HTMLDivElement | null>(null);
  const request = shallowRef<PaymentRequest>();

  const status = shallowRef<PaymentStatus>();

  const notEntered = shallowRef(false);

  const error = shallowRef('');

  const saving = shallowRef(false);

  const action = shallowRef<AbortController | null>(null);
  const updates = shallowRef(0);
  const path = computed(() => `/api/payment-requests/${encodeURIComponent(props.id)}`);
  onChanges(
    () => [path.value],
    () => {
      const controller = new AbortController();
      const refresh = async () => {
        if (action.value) return;
        const version = ++updates.value;
        try {
          const result = await api<{
            status: PaymentStatus;
            notEntered?: boolean;
          }>(`${path.value}/status`, {
            signal: controller.signal,
            cache: 'no-store',
          });
          if (controller.signal.aborted || version !== updates.value) return;
          status.value = result.status;
          notEntered.value = result.notEntered === true;
          if (result.status !== 'pending') error.value = '';
          if (result.status === 'pending') {
            const value = await api<PaymentRequest>(path.value, {
              signal: controller.signal,
              cache: 'no-store',
            });
            if (!controller.signal.aborted && version === updates.value) request.value = value;
          }
        } catch {
          if (!controller.signal.aborted && version === updates.value)
            error.value = vaultText.thisPaymentRequestIsUnavailableAskNod;
        }
      };
      void refresh();
      const unsubscribe = subscribeAppEvents(undefined, {
        open: () => void refresh(),
        error() {},
        message: (event) => {
          if (JSON.parse(event.data).type === 'refresh') void refresh();
        },
      });
      const onFocus = () => void refresh();
      window.addEventListener('focus', onFocus);
      return () => {
        controller.abort();
        action.value?.abort();
        unsubscribe();
        window.removeEventListener('focus', onFocus);
      };
    },
  );
  return () => {
    async function submit(event: Event) {
      event.preventDefault();
      if (!request.value || action.value || status.value !== 'pending') return;
      updates.value++;
      const form = event.currentTarget as HTMLFormElement;
      const code = new FormData(form).get('code');
      form.reset();
      const controller = new AbortController();
      action.value = controller;
      if (props.embedded && card.value?.contains(document.activeElement)) card.value.focus();
      saving.value = true;
      error.value = '';
      try {
        const result = await api<{
          ok: boolean;
        }>(path.value, {
          method: 'POST',
          body: JSON.stringify({
            code,
          }),
          cache: 'no-store',
          signal: controller.signal,
        });
        if (result.ok !== true) throw new Error(vaultText.unconfirmedPaymentSubmission);
        if (!controller.signal.aborted) status.value = 'submitted';
      } catch {
        if (!controller.signal.aborted) {
          status.value = 'uncertain';
          error.value = vaultText.theResultIsNotConfirmedAskNod;
          try {
            const result = await api<{
              status: PaymentStatus;
              notEntered?: boolean;
            }>(`${path.value}/status`, {
              signal: controller.signal,
              cache: 'no-store',
            });
            if (!controller.signal.aborted) {
              status.value = result.status;
              notEntered.value = result.notEntered === true;
              if (
                result.notEntered ||
                result.status === 'submitted' ||
                result.status === 'entering'
              )
                error.value = '';
            }
          } catch {}
        }
      } finally {
        if (!controller.signal.aborted) saving.value = false;
        if (action.value === controller) action.value = null;
      }
    }
    return (
      <PrivateFormFrame embedded={props.embedded}>
        <div
          class="credential-card credential-payment"
          ref={card}
          tabindex={props.embedded ? -1 : undefined}
          data-analytics-private
          aria-busy={saving.value}
        >
          <h1>
            {notEntered.value
              ? vaultText.stoppedBeforeEntry
              : status.value === 'submitted'
                ? vaultText.cardSubmitted
                : status.value === 'uncertain'
                  ? vaultText.theResultIsUnknown
                  : status.value === 'expired'
                    ? vaultText.thisPaymentRequestHasExpired
                    : vaultText.approvePayment}
          </h1>
          {saving.value || status.value === 'entering' ? (
            <Loading label={vaultText.submittingYourCard} />
          ) : status.value === 'submitted' ? (
            <p>{vaultText.nodWillCheckTheResultAndContinue}</p>
          ) : notEntered.value ? (
            <p>{vaultText.noValuesWereEnteredInThisStep}</p>
          ) : status.value === 'uncertain' ? (
            <p>{vaultText.theCardMayHaveReachedTheWebsite}</p>
          ) : status.value === 'expired' ? (
            <p>{vaultText.returnToChatToCheckTheCheckout}</p>
          ) : request.value && status.value === 'pending' ? (
            <form class="form-stack" autocomplete="off" onSubmit={(event) => void submit(event)}>
              <p>
                {request.value.amount}
                {vaultText.at}
                {originLabel(request.value.origin)}
                {vaultText.with}
                {request.value.card}
              </p>
              <p>
                {vaultText.cardDetailsGoTo}
                {request.value.destinations.map(originLabel).join(' and ')}.
              </p>
              <Field label={vaultText.securityCode}>
                <Input
                  name="code"
                  type="password"
                  inputmode="numeric"
                  autocomplete="off"
                  pattern="[0-9]{3,4}"
                  minlength={3}
                  maxlength={4}
                  required
                  autofocus
                  disabled={saving.value}
                />
              </Field>
              <Button type="submit" disabled={saving.value}>
                {vaultText.pay}
                {request.value.amount}
              </Button>
            </form>
          ) : (
            !error.value && <Loading label={vaultText.openingSecurePayment} />
          )}
          {error.value && <Notice>{error.value}</Notice>}
          <BackToChat onClose={props.onClose} />
        </div>
      </PrivateFormFrame>
    );
  };
});
