import { channelsText } from '../strings/channels';
import { commonText } from '../strings/common';
import { defineView } from '../lib/view';
import { computed, shallowRef, type VNodeChild } from 'vue';
import { Check, ExternalLink, LoaderCircle } from '../design/icons';
import { QrcodeSvg as QRCodeSVG } from 'qrcode.vue';
import type { ChannelSetupSummary } from '../../shared/contracts';
import { telegramState } from '../hooks/use-channel-settings';
import { Button, Field, Input, Notice } from '../design/ui';
export const TelegramLink = defineView(function TelegramLink(
  props: {
    url: string;
    title: string;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => (
    <div class="telegram-setup-link">
      <div class="telegram-setup-qr" data-analytics-private>
        <QRCodeSVG value={props.url} size={152} margin={4} level="M" title={props.title} />
      </div>
      <div>
        <p>{renderSlotContent()}</p>
        <Button
          variant="outline"
          size="sm"
          render={
            <a data-telegram-primary href={props.url} target="_blank" rel="noopener noreferrer" />
          }
        >
          {commonText.openTelegram}
          <ExternalLink size={14} />
        </Button>
      </div>
    </div>
  );
});
export const TelegramSetup = defineView(function TelegramSetup(props: {
  setup?: ChannelSetupSummary;
  pairingUrl: string | null;
  fields: Record<string, string>;
  busy: boolean;
  error: string;
  unavailable?: boolean;
  onField(name: string, value: string): void;
  onVerify(event: Event): void;
  onNewLink(): void;
}) {
  const unavailable = computed(() => props.unavailable ?? false);
  const hasToken = shallowRef(false);

  const tokenError = shallowRef('');

  const copyResult = shallowRef<{
    url: string;
    ok: boolean;
  }>();

  return () => {
    const state = telegramState(props.setup);
    const disabled = props.busy || unavailable.value;
    const current = state.saved ? 3 : hasToken.value ? 2 : 1;
    const liveUrl = state.waiting ? props.pairingUrl : null;
    let pairingCommand = '';
    if (liveUrl && props.setup?.accountHandle) {
      try {
        const target = new URL(liveUrl);
        const code = target.searchParams.get('start');
        if (
          target.origin === 'https://t.me' &&
          !target.username &&
          !target.password &&
          !target.hash &&
          target.pathname.toLowerCase() ===
            `/${props.setup.accountHandle.slice(1).toLowerCase()}` &&
          [...target.searchParams].length === 1 &&
          code &&
          /^[A-Za-z0-9_-]{32}$/.test(code)
        )
          pairingCommand = `/start ${code}`;
      } catch {}
    }
    const steps = [channelsText.createABot, channelsText.addToken, channelsText.linkYourAccount];
    const setupError =
      props.error ||
      (unavailable.value && !state.paired && !props.setup?.managed
        ? channelsText.setUpNodsSecureKeyStoreToConnect
        : '');
    function verify(event: Event) {
      event.preventDefault();
      if (disabled) return;
      if (!props.fields.botToken?.trim()) {
        tokenError.value = channelsText.pasteYourBotTokenFirst;
        return;
      }
      tokenError.value = '';
      props.onVerify(event);
    }
    return (
      <div class="telegram-setup">
        {setupError && <Notice>{setupError}</Notice>}
        {props.setup?.managed && <p>{channelsText.telegramIsManagedByTheServerEnvironment}</p>}
        {state.paired || props.setup?.managed ? null : (
          <ol class="telegram-setup-steps">
            {steps.map((title, index) => {
              const step = index + 1;
              const active = current === step;
              const done = current > step;
              return (
                <li
                  key={title}
                  data-state={done ? 'done' : active ? 'active' : 'next'}
                  aria-current={active ? 'step' : undefined}
                >
                  <span class="telegram-setup-marker" aria-hidden="true">
                    {done ? <Check size={14} /> : step}
                  </span>
                  <div class="telegram-setup-step">
                    <strong>{title}</strong>
                    {active && step === 1 && (
                      <div class="telegram-setup-content">
                        <TelegramLink
                          url="https://t.me/BotFather"
                          title={channelsText.scanToOpenBotfatherInTelegram}
                        >
                          {commonText.open2}
                          <strong>{channelsText.botfather}</strong>
                          {channelsText.orScanTheCode}
                        </TelegramLink>
                        <p>
                          {channelsText.send}
                          <code>{channelsText.newBotCommand}</code>
                          {channelsText.andFollowTheInstructionsToCreateYour}
                        </p>
                        <Button
                          size="sm"
                          data-telegram-token-step
                          onClick={() => {
                            tokenError.value = '';
                            hasToken.value = true;
                          }}
                        >
                          {channelsText.iHaveMyToken}
                        </Button>
                      </div>
                    )}
                    {active && step === 2 && (
                      <form class="telegram-setup-content" onSubmit={verify}>
                        <p>{channelsText.pasteTheTokenOrFullReplyFrom}</p>
                        <Field label={channelsText.botToken}>
                          <Input
                            type="password"
                            autocomplete="off"
                            autofocus
                            required
                            spellcheck={false}
                            placeholder={channelsText.text123456789Aaf}
                            aria-invalid={Boolean(tokenError.value) || undefined}
                            data-analytics-private
                            value={props.fields.botToken ?? ''}
                            disabled={disabled}
                            onInput={(event) => {
                              tokenError.value = '';
                              props.onField('botToken', event.target.value);
                            }}
                            onPaste={(event) => {
                              const text = event.clipboardData!.getData('text/plain');
                              if (!/[\r\n]/.test(text)) return;
                              event.preventDefault();
                              const input = event.currentTarget as HTMLInputElement;
                              input.setRangeText(
                                text.replace(/[\r\n]+/g, ' '),
                                input.selectionStart ?? input.value.length,
                                input.selectionEnd ?? input.value.length,
                                'end',
                              );
                              tokenError.value = '';
                              props.onField('botToken', input.value);
                            }}
                          />
                        </Field>
                        {tokenError.value && <p role="alert">{tokenError.value}</p>}
                        <div class="telegram-setup-actions">
                          <Button type="submit" size="sm" disabled={disabled}>
                            {props.busy ? commonText.connecting : channelsText.connectBot}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={props.busy}
                            onClick={() => {
                              tokenError.value = '';
                              hasToken.value = false;
                            }}
                          >
                            {commonText.back}
                          </Button>
                        </div>
                      </form>
                    )}
                    {active && step === 3 && (
                      <div class="telegram-setup-content">
                        {state.needsDelivery ? (
                          <>
                            <p>{channelsText.yourBotIsSavedButNodCould}</p>
                            <Button
                              size="sm"
                              data-telegram-primary
                              disabled={disabled}
                              onClick={props.onNewLink}
                            >
                              {props.busy ? commonText.connecting : channelsText.retryConnection}
                            </Button>
                          </>
                        ) : (
                          <>
                            {liveUrl ? (
                              <>
                                <TelegramLink
                                  url={liveUrl}
                                  title={channelsText.scanToOpenYourBotAndPair}
                                >
                                  {channelsText.openYourBotOrScanTheCode}
                                  <strong>{channelsText.start}</strong>.
                                </TelegramLink>
                                {pairingCommand && (
                                  <div data-analytics-private>
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      disabled={disabled}
                                      onClick={async () => {
                                        try {
                                          await navigator.clipboard.writeText(pairingCommand);
                                          copyResult.value = {
                                            url: liveUrl,
                                            ok: true,
                                          };
                                        } catch {
                                          copyResult.value = {
                                            url: liveUrl,
                                            ok: false,
                                          };
                                        }
                                      }}
                                    >
                                      {copyResult.value?.url === liveUrl && copyResult.value.ok
                                        ? commonText.copied
                                        : channelsText.copyPairingCommand}
                                    </Button>

                                    {copyResult.value?.url === liveUrl && !copyResult.value.ok && (
                                      <Input
                                        aria-label={channelsText.pairingCommand}
                                        readonly
                                        value={pairingCommand}
                                      />
                                    )}
                                  </div>
                                )}
                                <p class="telegram-setup-waiting" role="status">
                                  <LoaderCircle size={14} aria-hidden="true" />
                                  {channelsText.waitingForStart}
                                </p>
                                <p>{channelsText.linkExpiresIn15Minutes}</p>
                              </>
                            ) : (
                              <>
                                <p>
                                  {state.expired
                                    ? channelsText.thisCodeHasExpiredGetANew
                                    : channelsText.getACodeToOpenYourBot}
                                </p>
                                <Button
                                  size="sm"
                                  data-telegram-primary
                                  disabled={disabled}
                                  onClick={props.onNewLink}
                                >
                                  {props.busy
                                    ? channelsText.creatingCode
                                    : channelsText.getANewCode}
                                </Button>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    );
  };
});
