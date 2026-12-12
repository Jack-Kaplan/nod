import { channelsText } from '../strings/channels';
import { commonText } from '../strings/common';
import { defineView, setter, onChanges } from '../lib/view';
import { shallowRef, computed, type VNodeChild } from 'vue';
import { QrcodeSvg as QRCodeSVG } from 'qrcode.vue';
import type { ChannelLinkStatus, ChannelSetupSummary } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { Check, LoaderCircle } from '../design/icons';
import { Button, Checkbox, Notice } from '../design/ui';
export type WhatsAppSetupStep = 'start' | 'link' | 'linked' | 'hello' | 'done' | 'reconnect';
const linking = {
  title: channelsText.connectWhatsapp,
  description: channelsText.step1Of2LinkYourWhatsapp,
};
const linked = {
  title: channelsText.whatsappIsLinked,
  description: channelsText.keepNodRunningToReceiveMessages,
};
export const whatsappSetupHeading: Record<
  WhatsAppSetupStep,
  {
    title: string;
    description: string;
  }
> = {
  start: linking,
  link: linking,
  linked: linking,
  hello: {
    title: channelsText.whatsappIsLinked,
    description: channelsText.step2Of2SayHiTo,
  },
  done: linked,
  reconnect: {
    title: channelsText.whatsapp,
    description: channelsText.keepNodRunningToReceiveMessages,
  },
};
const Viewfinder = defineView(function Viewfinder(
  props: {
    done: boolean;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => (
    <div class="whatsapp-viewfinder" data-done={props.done || undefined}>
      <i data-corner="top-left" aria-hidden="true" />
      <i data-corner="top-right" aria-hidden="true" />
      <i data-corner="bottom-left" aria-hidden="true" />
      <i data-corner="bottom-right" aria-hidden="true" />
      <div class="whatsapp-viewfinder-code">
        {props.done ? (
          <span class="whatsapp-viewfinder-check">
            <Check size={40} aria-hidden="true" />
          </span>
        ) : (
          renderSlotContent()
        )}
      </div>
    </div>
  );
});
const Waiting = defineView(function Waiting(
  props: {
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => (
    <p class="whatsapp-pill" role="status">
      <LoaderCircle className="whatsapp-spinner" size={16} aria-hidden="true" />
      {renderSlotContent()}
    </p>
  );
});
export const WhatsAppSetup = defineView(function WhatsAppSetup(props: {
  setup?: ChannelSetupSummary;
  busy: boolean;
  ready: boolean;
  error: string;
  onSave(input: { mode: 'linked'; policyConfirmed: true }): Promise<boolean>;
  onRefresh(): Promise<unknown>;
  onCloud?(): void;
  onDone(): void;
  onDisconnect?(): void;
  onPhone?(): Promise<string | null>;
  onStep?(step: WhatsAppSetupStep): void;
  lastMessageAt?: string | null;
}) {
  const policy = shallowRef(false);
  const setPolicy = setter(policy);
  const phoneUrl = shallowRef<string | null>(null);

  const link = shallowRef<ChannelLinkStatus>();
  const setLink = setter(link);
  const failure = shallowRef('');

  const restarting = shallowRef(false);

  const stuck = shallowRef(false);

  const justLinked = shallowRef(false);

  const pairing = shallowRef(false);

  const sawPairing = shallowRef(false);

  const currentLink = shallowRef<ChannelLinkStatus | undefined>(undefined);
  const visible = shallowRef(false);
  const restartPending = shallowRef(false);
  const revision = shallowRef(0);
  const sawCode = shallowRef(false);
  const saved = computed(() => Boolean(props.setup?.enabled && props.setup.mode === 'linked'));
  async function cancel(link?: ChannelLinkStatus) {
    if (props.setup?.managed) return;
    if (!link?.pairingId || link.state === 'connected') return;
    await api('/api/channel-settings/whatsapp/pairing', {
      method: 'DELETE',
      body: JSON.stringify({
        pairingId: link.pairingId,
      }),
    })
      .then(() => props.onRefresh())
      .catch(() => {});
  }
  onChanges(
    () => [saved.value],
    () => {
      if (!saved.value) return;
      visible.value = true;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout>;
      async function poll() {
        const version = revision.value;
        try {
          if (restartPending.value) return;
          const next = await api<ChannelLinkStatus>('/api/channel-settings/whatsapp/pairing', {
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
            cache: 'no-store',
          });
          if (controller.signal.aborted || restartPending.value || version !== revision.value)
            return;
          setLink(next);
          failure.value = '';
          if (next.state === 'connected' && currentLink.value?.state !== 'connected')
            void props.onRefresh();
          currentLink.value = next;
        } catch (cause) {
          if (!controller.signal.aborted && !restartPending.value && version === revision.value) {
            setLink((current) =>
              current
                ? {
                    ...current,
                    qr: undefined,
                  }
                : current,
            );
            failure.value = errorMessage(cause);
          }
        } finally {
          if (!controller.signal.aborted) timer = setTimeout(() => void poll(), 2000);
        }
      }
      void poll();
      return () => {
        visible.value = false;
        controller.abort();
        clearTimeout(timer);
        void cancel(currentLink.value);
      };
    },
  );
  const state = computed(() => link.value?.state ?? props.setup?.connectionState ?? 'connecting');
  const hasAccount = computed(
    () =>
      state.value === 'connected' ||
      Boolean(link.value?.accountHandle || props.setup?.accountHandle),
  );
  const canRestart = computed(
    () =>
      state.value === 'failed' ||
      state.value === 'expired' ||
      state.value === 'logged_out' ||
      stuck.value,
  );
  onChanges(
    () => [state.value],
    () => {
      stuck.value = false;
      if (state.value === 'awaiting_scan') sawCode.value = true;
      if (state.value === 'connected' && sawCode.value) {
        sawCode.value = false;
        justLinked.value = true;
      }
      if (state.value !== 'disconnected') return;
      const timer = setTimeout(() => {
        stuck.value = true;
      }, 20_000);
      return () => clearTimeout(timer);
    },
  );
  onChanges(
    () => [justLinked.value],
    () => {
      if (!justLinked.value) return;
      const timer = setTimeout(() => {
        justLinked.value = false;
      }, 1500);
      return () => clearTimeout(timer);
    },
  );
  onChanges(
    () => [link.value?.qr, link.value?.expiresAt],
    () => {
      const expiresAt = link.value?.expiresAt;
      if (!link.value?.qr || !expiresAt) return;
      const timer = setTimeout(
        () => {
          setLink((current) =>
            current?.expiresAt === expiresAt
              ? {
                  ...current,
                  qr: undefined,
                }
              : current,
          );
        },
        Math.max(0, Date.parse(expiresAt) - Date.now()),
      );
      return () => clearTimeout(timer);
    },
  );
  const waitingPhone = computed(() =>
    Boolean(props.setup?.pairingExpiresAt && Date.parse(props.setup.pairingExpiresAt) > Date.now()),
  );
  onChanges(
    () => [pairing.value, waitingPhone.value],
    () => {
      if (pairing.value && waitingPhone.value) sawPairing.value = true;
    },
  );
  const paired = computed(
    () => pairing.value && sawPairing.value && !props.setup?.pairingExpiresAt,
  );
  const pairingExpired = computed(
    () => pairing.value && sawPairing.value && !waitingPhone.value && !paired.value,
  );
  const step = computed<WhatsAppSetupStep>(() =>
    !saved.value
      ? 'start'
      : justLinked.value
        ? 'linked'
        : state.value === 'connected'
          ? (props.lastMessageAt &&
              (!link.value?.linkedAt ||
                Date.parse(props.lastMessageAt) >= Date.parse(link.value.linkedAt))) ||
            paired.value
            ? 'done'
            : 'hello'
          : hasAccount.value
            ? 'reconnect'
            : 'link',
  );
  onChanges(
    () => [step.value],
    () => props.onStep?.(step.value),
  );
  return () => {
    const activeOnPhone = props.onPhone;
    const activePairing = pairing.value;
    async function restart() {
      const pairingId = currentLink.value?.pairingId;
      if (props.busy || restartPending.value || !pairingId) return;
      restartPending.value = true;
      revision.value++;
      restarting.value = true;
      setLink((current) =>
        current
          ? {
              ...current,
              qr: undefined,
            }
          : current,
      );
      try {
        const next = await api<ChannelLinkStatus>('/api/channel-settings/whatsapp/pairing', {
          method: 'POST',
          body: JSON.stringify({
            pairingId,
          }),
        });
        currentLink.value = next;
        if (!visible.value) {
          await cancel(next);
          return;
        }
        setLink(next);
        failure.value = '';
        await props.onRefresh();
      } catch (cause) {
        if (visible.value) failure.value = errorMessage(cause);
      } finally {
        restartPending.value = false;
        if (visible.value) restarting.value = false;
      }
    }
    const accountName =
      link.value?.accountName || props.setup?.accountName || 'your WhatsApp account';
    const accountHandle = link.value?.accountHandle || props.setup?.accountHandle;
    const linkedNumber = accountHandle?.replace(/^\+/, '');
    const chatUrl =
      linkedNumber && /^\d{7,15}$/.test(linkedNumber) ? `https://wa.me/${linkedNumber}` : undefined;
    async function pairPhone() {
      if (!activeOnPhone) return;
      pairing.value = true;
      sawPairing.value = false;
      phoneUrl.value = await activeOnPhone();
    }
    const qr =
      link.value?.qr && link.value.expiresAt && Date.parse(link.value.expiresAt) > Date.now()
        ? link.value.qr
        : '';
    const rescan = Boolean(qr && state.value === 'awaiting_scan' && link.value?.rescan);
    const problem = canRestart.value
      ? (link.value?.error ??
        (state.value === 'expired'
          ? channelsText.theQrSetupExpiredStartAgainToGet
          : state.value === 'logged_out'
            ? channelsText.whatsappSignedOutThisDeviceLinkTheAccount
            : channelsText.whatsappCouldNotConnectCheckYourConnectionThen))
      : '';
    const startAgain = canRestart.value && (
      <Button
        type="button"
        onClick={() => void restart()}
        disabled={props.busy || restarting.value || !link.value?.pairingId}
      >
        {restarting.value ? channelsText.preparingConnection : commonText.startAgain}
      </Button>
    );
    const footer = (
      <div class="whatsapp-setup-footer">
        <span>
          {step.value === 'done' && (
            <>
              {channelsText.nodsNumber}
              <br />
              <strong>{accountHandle}</strong> · {accountName}
            </>
          )}
        </span>
        {props.onDisconnect && (
          <Button
            type="button"
            variant="ghost"
            disabled={props.busy || restarting.value}
            onClick={props.onDisconnect}
          >
            {commonText.disconnect}
          </Button>
        )}
        <Button type="button" onClick={props.onDone}>
          {commonText.done}
        </Button>
      </div>
    );
    return (
      <div class="channel-wizard-step whatsapp-setup" data-analytics-private>
        {(props.error || failure.value) && <Notice>{props.error || failure.value}</Notice>}
        {step.value === 'start' ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (policy.value)
                void props.onSave({
                  mode: 'linked',
                  policyConfirmed: true,
                });
            }}
          >
            <p>
              <strong>{channelsText.howItWorks}</strong>
              {channelsText.nodLinksToYourWhatsappTheWay}
              <strong>{channelsText.messageYourself}</strong>
              {channelsText.theChatWithYourOwnNumber}
            </p>
            <p>
              <strong>{channelsText.goodToKnow}</strong>
              {channelsText.yourPhoneWontNotifyYouWhenNod}
            </p>
            <label class="channel-policy whatsapp-consent">
              <Checkbox
                checked={policy.value}
                required
                disabled={props.busy}
                onCheckedChange={setPolicy}
              />
              <span>
                {channelsText.whatsappDoesntOfficiallySupportThisKindOf}{' '}
                <a
                  href="https://www.whatsapp.com/legal/terms-of-service"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {channelsText.whatsappTerms}
                </a>
                .
              </span>
            </label>
            <div class="channel-wizard-actions">
              <Button type="submit" disabled={props.busy || !props.ready || !policy.value}>
                {props.busy ? channelsText.preparingConnection : channelsText.showQrCode}
              </Button>
            </div>
            {props.onCloud && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={props.busy}
                onClick={props.onCloud}
              >
                {channelsText.useMetaCloudApiInstead}
              </Button>
            )}
          </form>
        ) : step.value === 'link' || step.value === 'linked' ? (
          <>
            <ol class="whatsapp-link-steps" data-done={step.value === 'linked' || undefined}>
              <li>
                <span class="whatsapp-step-marker">
                  {step.value === 'linked' ? <Check size={14} aria-hidden="true" /> : 1}
                </span>
                <span>{channelsText.openWhatsappOnYourPhone}</span>
              </li>
              <li>
                <span class="whatsapp-step-marker">
                  {step.value === 'linked' ? <Check size={14} aria-hidden="true" /> : 2}
                </span>
                <div>
                  {channelsText.goTo}
                  <strong>{channelsText.linkedDevices}</strong>.
                  <dl class="whatsapp-paths">
                    <dt>{channelsText.iphone}</dt>
                    <dd>{channelsText.settingsLinkedDevices}</dd>
                    <dt>{channelsText.android}</dt>
                    <dd>{channelsText.threeDotMenuLinkedDevices}</dd>
                  </dl>
                </div>
              </li>
              <li>
                <span class="whatsapp-step-marker">
                  {step.value === 'linked' ? <Check size={14} aria-hidden="true" /> : 3}
                </span>
                <span>
                  {channelsText.tap}
                  <strong>{channelsText.linkADevice}</strong>
                  {channelsText.andScanThisCode}
                </span>
              </li>
            </ol>
            <section
              class="whatsapp-panel"
              data-done={step.value === 'linked' || undefined}
              data-attention={rescan || undefined}
            >
              <Viewfinder done={step.value === 'linked'}>
                {qr && state.value === 'awaiting_scan' ? (
                  <QRCodeSVG
                    class="whatsapp-qr"
                    value={qr}
                    size={128}
                    margin={0}
                    level="M"
                    title={channelsText.linkWhatsappToNod}
                  />
                ) : (
                  <LoaderCircle className="whatsapp-spinner" size={28} aria-hidden="true" />
                )}
              </Viewfinder>
              {step.value === 'linked' ? (
                <p class="whatsapp-pill" role="status">
                  {channelsText.linkedAs}
                  {accountName}
                </p>
              ) : problem ? (
                <p class="whatsapp-pill" role="status">
                  {problem}
                </p>
              ) : rescan ? (
                <p class="whatsapp-pill" role="status" data-attention>
                  {channelsText.whatsappAskedToScanAgainScanThis}
                </p>
              ) : (
                <Waiting>
                  {qr && state.value === 'awaiting_scan'
                    ? channelsText.waitingForYouToScan
                    : sawCode.value
                      ? channelsText.linkingYourWhatsapp
                      : channelsText.connectingToWhatsapp}
                </Waiting>
              )}
            </section>
            {step.value === 'linked' ? (
              <p class="whatsapp-setup-hint">{channelsText.movingOnToStep2}</p>
            ) : startAgain ? (
              <div class="channel-wizard-actions">{startAgain}</div>
            ) : (
              link.value?.pairingId && (
                <p class="whatsapp-setup-hint">{channelsText.closingThisWindowCancelsSetup}</p>
              )
            )}
          </>
        ) : step.value === 'hello' || step.value === 'done' ? (
          <>
            {step.value === 'hello' && (
              <div class="whatsapp-number">
                <span>
                  <strong>{channelsText.nodsNumber2}</strong> {accountHandle} · {accountName}
                </span>
                {activeOnPhone && !activePairing && (
                  <span>
                    {channelsText.notYourOwnNumber}{' '}
                    <button type="button" disabled={props.busy} onClick={() => void pairPhone()}>
                      {channelsText.pairYourPhone}
                    </button>
                  </span>
                )}
              </div>
            )}
            <section class="whatsapp-panel" data-done={step.value === 'done' || undefined}>
              <h3>
                {step.value === 'hello'
                  ? activePairing
                    ? channelsText.pairYourPhone
                    : channelsText.nowSayHiToNod
                  : paired.value
                    ? channelsText.yourPhoneIsPaired
                    : channelsText.nodGotYourMessage}
              </h3>
              <Viewfinder done={step.value === 'done'}>
                {(activePairing ? phoneUrl.value : chatUrl) ? (
                  <QRCodeSVG
                    class="whatsapp-qr"
                    value={(activePairing ? phoneUrl.value : chatUrl)!}
                    size={128}
                    margin={0}
                    level="H"
                    title={
                      activePairing
                        ? channelsText.pairYourPhoneWithNod
                        : channelsText.openYourNodChatInWhatsapp
                    }
                    imageSettings={{
                      src: '/favicon.svg',
                      height: 32,
                      width: 32,
                      excavate: true,
                    }}
                  />
                ) : (
                  <LoaderCircle className="whatsapp-spinner" size={28} aria-hidden="true" />
                )}
              </Viewfinder>
              {step.value === 'done' ? (
                paired.value ? (
                  <p>
                    {channelsText.nodRepliesFrom}
                    <strong>{accountHandle}</strong>
                    {channelsText.soYouGetNotificationsLikeAnyOther}
                  </p>
                ) : (
                  <p>
                    {channelsText.youreAllSetKeepChattingWithNod}
                    <strong>{channelsText.messageYourself}</strong>.
                  </p>
                )
              ) : (
                <>
                  <ol class="whatsapp-hello-steps">
                    <li>
                      <span>1</span>
                      {channelsText.scanWithCamera}
                    </li>
                    <li>
                      <span>2</span>
                      {activePairing ? channelsText.sendTheCode : channelsText.openWhatsapp}
                    </li>
                    <li>
                      <span>3</span>
                      {activePairing ? channelsText.chatWithNod : channelsText.sendHi}
                    </li>
                  </ol>
                  {pairingExpired.value ? (
                    <p class="whatsapp-pill" role="status">
                      {channelsText.theCodeExpired}
                    </p>
                  ) : (
                    <Waiting>
                      {activePairing
                        ? channelsText.waitingForYourPhone
                        : channelsText.waitingForYourMessage}
                    </Waiting>
                  )}
                </>
              )}
            </section>
            {step.value === 'hello' && activePairing ? (
              <p class="whatsapp-setup-hint">
                {channelsText.scanWithThePhoneYoullChatFrom}
                <br />
                {pairingExpired.value && (
                  <>
                    <button type="button" disabled={props.busy} onClick={() => void pairPhone()}>
                      {channelsText.getANewCode}
                    </button>
                    {' · '}
                  </>
                )}
                <button
                  type="button"
                  onClick={() => {
                    pairing.value = false;
                  }}
                >
                  {channelsText.usingYourOwnNumberGoBack}
                </button>
              </p>
            ) : (
              chatUrl &&
              (step.value === 'done' ? (
                <a class="whatsapp-setup-link" href={chatUrl} target="_blank" rel="noreferrer">
                  {channelsText.openWhatsappOnYourComputer}
                </a>
              ) : (
                <p class="whatsapp-setup-hint">
                  {channelsText.youCanAlsoSayHiIn}
                  <strong>{channelsText.messageYourself}</strong>
                  <br />
                  {channelsText.onYourPhoneOr}{' '}
                  <a href={chatUrl} target="_blank" rel="noreferrer">
                    {channelsText.openWhatsappOnYourComputer2}
                  </a>
                  .
                </p>
              ))
            )}
            {step.value === 'done' &&
              !paired.value &&
              (phoneUrl.value && waitingPhone.value ? (
                <div class="whatsapp-setup-phone">
                  <div class="whatsapp-setup-qr">
                    <QRCodeSVG
                      value={phoneUrl.value}
                      size={152}
                      margin={4}
                      level="M"
                      title={channelsText.openWhatsappOnYourOtherPhone}
                    />
                  </div>
                  <p>{channelsText.scanWithYourOtherPhoneAndSend}</p>
                </div>
              ) : (
                <>
                  {props.setup?.pairedUser && (
                    <p>
                      {channelsText.alsoFrom}
                      {props.setup.pairedUser}.
                    </p>
                  )}
                  {activeOnPhone && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={props.busy}
                      onClick={async () => {
                        phoneUrl.value = await activeOnPhone();
                      }}
                    >
                      {channelsText.writeFromAnotherPhone}
                    </Button>
                  )}
                </>
              ))}
            {footer}
          </>
        ) : (
          <>
            <div class="whatsapp-connected-identity">
              <strong>{accountName}</strong>
              {accountHandle && <span>{accountHandle}</span>}
            </div>
            {problem ? (
              <Notice>{problem}</Notice>
            ) : (
              <Waiting>
                {state.value === 'disconnected'
                  ? (link.value?.error ?? channelsText.whatsappIsDisconnectedNodIsTryingTo)
                  : channelsText.connectingToWhatsapp}
              </Waiting>
            )}
            <div class="channel-wizard-actions">
              {props.onDisconnect && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={props.busy || restarting.value}
                  onClick={props.onDisconnect}
                >
                  {commonText.disconnect}
                </Button>
              )}
              {startAgain}
            </div>
          </>
        )}
      </div>
    );
  };
});
