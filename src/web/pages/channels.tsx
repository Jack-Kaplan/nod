import { channelsText } from '../strings/channels';
import { commonText } from '../strings/common';
import { defineView, setter, onChanges } from '../lib/view';
import { useId, shallowRef, computed, type VNodeChild } from 'vue';
import { QrcodeSvg as QRCodeSVG } from 'qrcode.vue';
import { Collapsible } from '../design/controls';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  CircleCheck,
  ExternalLink,
  Settings,
  Unlink,
  UserRound,
} from '../design/icons';
import { IntegrationCard } from '../components/integration-card';
import { TelegramLink, TelegramSetup } from '../components/telegram-setup';
import {
  WhatsAppSetup,
  whatsappSetupHeading,
  type WhatsAppSetupStep,
} from '../components/whatsapp-setup';
import type { ChannelProvider, ChannelSetupSummary } from '../../shared/contracts';
import { telegramState, useChannelSettings } from '../hooks/use-channel-settings';
import { channelSetupBody, telegramBotUrl } from '../lib/secondary-pages';
import { formatDateTime } from '../lib/date-format';
import {
  AlertDialog,
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  Field,
  Input,
  Loading,
  Notice,
} from '../design/ui';
const providers = [
  {
    id: 'telegram' as const,
    name: 'Telegram',
    description: channelsText.messageNodInAPrivateChatWith,
  },
  {
    id: 'whatsapp' as const,
    name: 'WhatsApp',
    description: channelsText.chatWithNodInWhatsapp,
  },
];
const channelStatus = {
  'needs-setup': channelsText.needsSetup,
  'coming-soon': channelsText.comingSoon,
  'connection-failed': channelsText.connectionFailed,
  connecting: channelsText.connecting,
};
const whatsappSteps = [
  channelsText.beforeYouBegin,
  channelsText.chooseTheNumbers,
  channelsText.verifyYourBusinessApp,
  channelsText.setUpMessageDelivery,
];
const ExternalLinkText = defineView(function ExternalLinkText(
  props: {
    href: string;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  return () => (
    <a class="channel-external-link" href={props.href} target="_blank" rel="noopener noreferrer">
      {renderSlotContent()}
      <ExternalLink size={16} />
    </a>
  );
});
const TelegramChat = defineView(function TelegramChat(props: { url: string }) {
  const id = useId();
  return () => (
    <Collapsible.Root class="channel-chat" render={<section aria-labelledby={`${id}-title`} />}>
      <h3 id={`${id}-title`}>{channelsText.chatFromTelegram}</h3>
      <div class="channel-chat-actions">
        <Button render={<a href={props.url} target="_blank" rel="noopener noreferrer" />}>
          {channelsText.openOnThisComputer}
          <ExternalLink size={16} aria-hidden="true" />
        </Button>
        <Collapsible.Trigger render={<Button variant="outline" />}>
          {channelsText.scanOnPhone}
        </Collapsible.Trigger>
      </div>
      <Collapsible.Panel class="channel-chat-phone">
        <div class="channel-chat-qr" data-analytics-private>
          <QRCodeSVG
            value={props.url}
            size={160}
            margin={4}
            level="M"
            title={channelsText.openYourTelegramBotOnYourPhone}
          />
        </div>
        <p>{channelsText.scanWithYourPhoneCameraToOpen}</p>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
});
function ChannelSetupStep({
  step,
  fields,
  onField,
  policy,
  onPolicy,
}: {
  step: number;
  fields: Record<string, string>;
  onField(name: string, value: string): void;
  policy: boolean;
  onPolicy(value: boolean): void;
}) {
  const field = (name: string) => ({
    value: fields[name] ?? '',
    onInput: (event: Event) => onField(name, (event.currentTarget as HTMLInputElement).value),
  });
  if (step === 0)
    return (
      <>
        <p>{channelsText.useABusinessBotNumberWithMetas}</p>
        <ul class="channel-requirements">
          <li>{channelsText.aMetaAppWithWhatsappEnabled}</li>
          <li>{channelsText.aBusinessSenderNumberAndItsCredentials}</li>
          <li>{channelsText.aPublicHttpsCallbackForMessages}</li>
        </ul>
        <p>{channelsText.repliesAreAvailableFor24HoursAfter}</p>
        <label class="channel-policy">
          <Checkbox checked={policy} required onCheckedChange={onPolicy} />
          <span>
            {channelsText.iHaveCheckedThatMyUseIs}{' '}
            <ExternalLinkText href="https://www.whatsapp.com/legal/business-solution-terms">
              {channelsText.currentWhatsappTerms}
            </ExternalLinkText>
            .
          </span>
        </label>
      </>
    );
  if (step === 1)
    return (
      <>
        <Field
          label={channelsText.businessPhoneNumberId}
          hint={channelsText.findTheSenderIdInMetasWhatsapp}
        >
          <Input
            inputmode="numeric"
            pattern="[0-9]+"
            required
            autofocus
            {...field('phoneNumberId')}
          />
        </Field>
        <Field
          label={channelsText.yourWhatsappNumber}
          hint={channelsText.internationalDigitsWithoutOnlyMessagesFromThis}
        >
          <Input
            inputmode="tel"
            pattern="[0-9]{7,15}"
            placeholder="351910000000"
            required
            {...field('allowedNumber')}
          />
        </Field>
      </>
    );
  if (step === 2)
    return (
      <>
        <p>{channelsText.copyTheseFromYourMetaAppThey}</p>
        <Field label={channelsText.businessAccessToken}>
          <Input type="password" autocomplete="off" required autofocus {...field('accessToken')} />
        </Field>
        <Field label={channelsText.metaAppSecret}>
          <Input type="password" autocomplete="off" required {...field('appSecret')} />
        </Field>
      </>
    );
  return (
    <>
      <p>{channelsText.useTheseSameCallbackSettingsInMeta}</p>
      <Field
        label={channelsText.publicHttpsCallback}
        hint={channelsText.youCanLeaveThisBlankAndFinish}
      >
        <Input
          type="url"
          pattern="https://.*"
          placeholder={channelsText.webhookExample}
          autofocus
          {...field('webhookUrl')}
        />
      </Field>
      <Field
        label={channelsText.webhookVerificationToken}
        hint={channelsText.choose16256LettersDigitsUnderscoresOr}
      >
        <Input
          type="password"
          autocomplete="off"
          minlength={16}
          maxlength={256}
          pattern="[A-Za-z0-9_-]{16,256}"
          required
          {...field('verifyToken')}
        />
      </Field>
    </>
  );
}
function ChannelCard({
  provider,
  setup,
  configured,
  connected,
  busy,
  onConnect,
  onPair,
  onReconnect,
  available,
  error,
  lastMessageAt,
}: {
  provider: (typeof providers)[number];
  setup?: ChannelSetupSummary;
  configured: boolean;
  connected: boolean;
  busy: boolean;
  onConnect(): void;
  onPair(): void;
  onReconnect(): void;
  available?: boolean;
  error?: string;
  lastMessageAt?: string | null;
}) {
  const comingSoon = 'comingSoon' in provider;
  const needsDelivery = Boolean(
    setup?.enabled &&
    (setup.webhookStatus === 'registration_pending' ||
      (setup.mode === 'webhook' && setup.webhookStatus !== 'registered')),
  );
  const needsPairing = Boolean(
    setup?.enabled &&
    ((provider.id === 'telegram' && !setup.allowedUserId) ||
      (setup.mode === 'linked' && setup.connectionState !== 'connected')),
  );
  const retrying =
    setup?.mode === 'linked' &&
    (setup.connectionState === 'connecting' || setup.connectionState === 'disconnected');
  const status: keyof typeof channelStatus | null = connected
    ? retrying
      ? 'connecting'
      : setup?.connectionState === 'awaiting_scan'
        ? 'needs-setup'
        : available === false
          ? 'connection-failed'
          : needsDelivery || needsPairing || !configured
            ? 'needs-setup'
            : null
    : comingSoon
      ? 'coming-soon'
      : null;
  const reconnect = setup?.enabled ? (
    <Button
      variant="outline"
      size="sm"
      aria-label={channelsText.reconnectValue(String(provider.name))}
      disabled={busy}
      onClick={onReconnect}
    >
      {commonText.reconnect}
    </Button>
  ) : null;
  return (
    <IntegrationCard
      id={`channel-${provider.id}`}
      className="channel-option"
      name={provider.name}
      logo={<img src={`/logos/${provider.id}.svg`} alt="" width={24} height={24} />}
      description={provider.description}
      detail={
        [
          setup?.managed ? channelsText.managedByYourServer : '',
          error ||
            (connected && !needsDelivery && !needsPairing && lastMessageAt !== undefined
              ? lastMessageAt
                ? `Last message from you: ${formatDateTime(lastMessageAt)}.`
                : channelsText.noMessageFromYouYet
              : ''),
        ]
          .filter(Boolean)
          .join(' ') || undefined
      }
      badge={
        status && (
          <span class="channel-chip" data-status={status}>
            {channelStatus[status]}
          </span>
        )
      }
      actions={
        setup?.managed ? (
          reconnect
        ) : connected ? (
          <div class="channel-account-actions">
            {reconnect}
            {provider.id === 'telegram' && (needsDelivery || needsPairing) ? (
              <Button variant="outline" size="sm" disabled={busy} onClick={onPair}>
                {needsDelivery ? channelsText.retryConnection : channelsText.finishSetup}
                <ArrowRight size={16} />
              </Button>
            ) : needsDelivery ? (
              <Dialog>
                <DialogTrigger render={<Button variant="outline" size="sm" disabled={busy} />}>
                  {channelsText.finishSetup}
                  <ArrowRight size={16} />
                </DialogTrigger>
                <DialogContent>
                  <DialogTitle>
                    {channelsText.finish}
                    {provider.name}
                    {channelsText.setup}
                  </DialogTitle>
                  <DialogDescription>
                    {setup?.webhookStatus === 'registration_pending'
                      ? channelsText.restartNodToRetryTheSavedSetup
                      : channelsText.finishTheCallbackInMetaAndSubscribe}
                  </DialogDescription>
                  {setup?.webhookUrl && (
                    <div class="channel-delivery-address">
                      <span>{commonText.callbackUrl}</span>
                      <code>{setup.webhookUrl}</code>
                    </div>
                  )}
                  {setup?.webhookStatus !== 'registration_pending' && (
                    <p>{channelsText.useTheVerificationTokenYouSavedWhen}</p>
                  )}
                </DialogContent>
              </Dialog>
            ) : null}
            <Button
              variant="ghost"
              size="icon"
              data-manage-channel={provider.id}
              title={commonText.manageValue(String(provider.name))}
              aria-label={commonText.manageValue(String(provider.name))}
              disabled={busy}
              onClick={onConnect}
            >
              <Settings size={16} aria-hidden="true" />
            </Button>
          </div>
        ) : (
          !comingSoon && (
            <Button
              variant="outline"
              size="sm"
              className="channel-connect"
              aria-label={commonText.connectValue(String(provider.name))}
              data-connect-channel={provider.id}
              disabled={busy}
              onClick={onConnect}
            >
              {commonText.connect}
            </Button>
          )
        )
      }
    />
  );
}
export const Channels = defineView(function Channels() {
  const editing = shallowRef<ChannelProvider | null>(null);

  const channelSettings = useChannelSettings(() => ({
    watchTelegram: editing.value === 'telegram',
    watchWhatsApp: editing.value === 'whatsapp',
  }));
  const step = shallowRef(0);
  const setStep = setter(step);
  const fields = shallowRef<Record<string, string>>({});
  const setFields = setter(fields);
  const whatsappCloud = computed(() => fields.value.connection === 'cloud');
  const policy = shallowRef(false);
  const setPolicy = setter(policy);
  const resuming = shallowRef(false);

  const whatsappStep = shallowRef<WhatsAppSetupStep>('start');
  const setWhatsappStep = setter(whatsappStep);
  const removing = shallowRef<ChannelProvider | null>(null);

  const removeError = shallowRef('');

  const page = shallowRef<HTMLDivElement | null>(null);
  const removeTrigger = shallowRef<HTMLButtonElement | null>(null);
  const setupTrigger = shallowRef<HTMLButtonElement | null>(null);
  const manageTitle = shallowRef<HTMLHeadingElement | null>(null);
  const returnToDisconnect = shallowRef(false);
  const removeProvider = shallowRef<ChannelProvider | null>(null);
  const channels = computed(() =>
    providers.map((provider) => {
      const setup = channelSettings.value.settings?.channels.find(
        (item) => item.provider === provider.id,
      );
      const live = channelSettings.value.data?.channels.find(
        (item) => item.provider === provider.id,
      );
      const configured = Boolean(
        channelSettings.value.data?.channels.some(
          (item) => item.provider === provider.id && item.status === 'configured',
        ),
      );
      return {
        provider,
        setup,
        configured,
        connected: Boolean(setup?.enabled || configured),
        available: live?.available,
        error: live?.error,
        lastMessageAt: live?.lastMessageAt,
      };
    }),
  );
  const telegramSetup = computed(() => channels.value[0].setup);
  const telegramStatus = computed(() => telegramState(telegramSetup.value));
  const telegramUrl = computed(() => telegramBotUrl(telegramSetup.value?.accountHandle));
  const telegramWaiting = computed(
    () => editing.value === 'telegram' && telegramStatus.value.waiting,
  );
  const telegramStage = computed(() =>
    editing.value !== 'telegram'
      ? ''
      : [
          telegramSetup.value?.enabled,
          telegramSetup.value?.webhookStatus,
          telegramSetup.value?.allowedUserId,
          telegramWaiting.value,
          channelSettings.value.pairingUrl,
        ].join(':'),
  );
  const connected = computed(() => channels.value.filter((channel) => channel.connected));
  const available = computed(() => channels.value.filter((channel) => !channel.connected));
  onChanges(
    () => [telegramStage.value],
    () => {
      if (telegramStage.value)
        document.querySelector<HTMLElement>('[role="dialog"] [data-telegram-primary]')?.focus({
          preventScroll: true,
        });
    },
  );
  function close() {
    returnToDisconnect.value = false;
    editing.value = null;
    setFields({});
    setPolicy(false);
    setStep(0);
    channelSettings.value.setError('');
    channelSettings.value.setPairingUrl(null);
  }
  onChanges(
    () => [channelSettings.value.settings?.ready],
    () => {
      if (!channelSettings.value.settings?.ready) return;
      const openRequested = () => {
        const url = new URL(window.location.href);
        if (!url.searchParams.has('connect')) return;
        const requested = providers.find(({ id }) => id === url.searchParams.get('connect'))?.id;
        url.searchParams.delete('connect');
        window.history.replaceState(
          window.history.state,
          '',
          `${url.pathname}${url.search}${url.hash}`,
        );
        if (requested) open(requested);
      };
      openRequested();
      window.addEventListener('popstate', openRequested);
      return () => window.removeEventListener('popstate', openRequested);
    },
  );
  return () => {
    const activeChannelSettings = channelSettings.value;
    function open(provider: ChannelProvider) {
      setupTrigger.value =
        document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
      setFields({});
      setPolicy(false);
      activeChannelSettings.setError('');
      setStep(0);
      editing.value = provider;
    }
    async function submit(event: Event) {
      event.preventDefault();
      if (!editing.value || activeChannelSettings.busy || !activeChannelSettings.settings?.ready)
        return;
      if (
        editing.value === 'whatsapp' &&
        whatsappCloud.value &&
        step.value < whatsappSteps.length - 1
      ) {
        setStep((value) => value + 1);
        return;
      }
      const provider = editing.value;
      const result = await activeChannelSettings.save(
        provider,
        channelSetupBody(provider, fields.value, policy.value),
      );
      if (provider === 'telegram') {
        if (result.ok && telegramState(result.channel).paired) close();
        else if (result.ok || result.channel?.enabled) setFields({});
      } else if (result.ok) close();
    }
    async function newTelegramLink() {
      if (activeChannelSettings.busy || !activeChannelSettings.settings?.ready) return;
      if (!(await activeChannelSettings.pairingLink('telegram'))) return;
      setFields({});
      editing.value = 'telegram';
    }
    async function resumeTelegram() {
      if (activeChannelSettings.busy || resuming.value) return;
      setupTrigger.value =
        document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
      activeChannelSettings.setError('');
      editing.value = 'telegram';
      resuming.value = true;
      try {
        const latest = await activeChannelSettings.load();
        if (!latest?.ready) return;
        const state = telegramState(
          latest.channels.find((channel) => channel.provider === 'telegram'),
        );
        if (state.saved && !state.paired && !state.waiting) await newTelegramLink();
      } finally {
        resuming.value = false;
      }
    }
    async function disconnect() {
      const provider = removing.value;
      if (!provider || activeChannelSettings.busy) return;
      removeError.value = '';
      const failure = await activeChannelSettings.remove(provider);
      if (failure === '') {
        removing.value = null;
        close();
      } else if (failure) removeError.value = failure;
    }
    function confirmDisconnect(provider: ChannelProvider) {
      removeTrigger.value =
        document.activeElement instanceof HTMLButtonElement ? document.activeElement : null;
      removeProvider.value = provider;
      returnToDisconnect.value = true;
      removeError.value = '';
      removing.value = provider;
    }
    const selected = channels.value.find((channel) => channel.provider.id === editing.value);
    const managing = Boolean(
      selected?.setup?.enabled &&
      !whatsappCloud.value &&
      (editing.value === 'telegram'
        ? telegramStatus.value.paired
        : selected.setup.mode !== 'linked'),
    );
    function cards(items: typeof channels.value) {
      return (
        <div class="channel-options">
          {items.map((channel) => (
            <ChannelCard
              key={channel.provider.id}
              {...channel}
              busy={
                activeChannelSettings.busy ||
                resuming.value ||
                (!activeChannelSettings.settings?.ready && !channel.setup?.managed)
              }
              onConnect={() => open(channel.provider.id)}
              onPair={() =>
                channel.provider.id === 'whatsapp' ? open('whatsapp') : void resumeTelegram()
              }
              onReconnect={async () => {
                if (
                  (await activeChannelSettings.reconnect(channel.provider.id)) &&
                  channel.setup?.mode === 'linked'
                )
                  open('whatsapp');
              }}
            />
          ))}
        </div>
      );
    }
    return (
      <div class="content-page secondary-page channels-page" ref={page}>
        <header class="page-heading secondary-heading">
          <p class="channel-runtime-note">{channelsText.nodMustBeRunningToReceiveMessages}</p>
        </header>
        {(activeChannelSettings.error || activeChannelSettings.loadError) && !editing.value && (
          <Notice>{activeChannelSettings.error || activeChannelSettings.loadError}</Notice>
        )}
        {activeChannelSettings.loadError && !editing.value && (
          <Button
            variant="outline"
            size="sm"
            disabled={activeChannelSettings.loading || activeChannelSettings.busy}
            onClick={() => void activeChannelSettings.load()}
          >
            {activeChannelSettings.loading ? commonText.retrying : channelsText.retryLoading}
          </Button>
        )}
        {activeChannelSettings.data?.error &&
          !activeChannelSettings.data.channels.some(
            (channel) => channel.error === activeChannelSettings.data?.error,
          ) && <Notice>{activeChannelSettings.data.error}</Notice>}
        {activeChannelSettings.settings && !activeChannelSettings.settings.ready && (
          <Notice>{channelsText.theSecureKeyStoreNeedsLocalSetup}</Notice>
        )}
        {!activeChannelSettings.data || !activeChannelSettings.settings ? (
          activeChannelSettings.loading ? (
            <Loading label={channelsText.checkingChannels} />
          ) : null
        ) : (
          <>
            {connected.value.length > 0 && (
              <section class="channels-group" aria-labelledby="channels-connected">
                <h2 id="channels-connected">{channelsText.yourChannels}</h2>
                {cards(connected.value)}
              </section>
            )}
            {available.value.length > 0 && (
              <section class="channels-group" aria-labelledby="channels-available">
                <h2 id="channels-available">
                  {connected.value.length ? commonText.more : commonText.available}
                </h2>
                {cards(available.value)}
              </section>
            )}
          </>
        )}
        <AlertDialog
          open={Boolean(removing.value)}
          onOpenChange={(value) => {
            if (!value && !activeChannelSettings.busy) removing.value = null;
          }}
          onOpenChangeComplete={(open) => {
            if (open || editing.value) return;
            const trigger = removeTrigger.value;
            if (trigger?.isConnected)
              trigger.focus({
                preventScroll: true,
              });
            else
              (
                document.querySelector<HTMLButtonElement>('[data-channel-disconnect]') ??
                page.value?.querySelector<HTMLButtonElement>(
                  `[data-connect-channel="${removeProvider.value}"]`,
                ) ??
                document.querySelector<HTMLElement>('#workspace')
              )?.focus({
                preventScroll: true,
              });
          }}
        >
          <DialogContent
            className="channel-remove-dialog"
            aria-busy={activeChannelSettings.busy}
            initialFocus={() => document.querySelector<HTMLButtonElement>('[data-keep-channel]')}
            finalFocus={false}
          >
            <DialogTitle>
              {commonText.disconnect2}
              {removing.value === 'whatsapp' ? channelsText.whatsapp : commonText.telegram}?
            </DialogTitle>
            <DialogDescription>
              {channelsText.nodWillStopReceivingMessagesHereYou}
            </DialogDescription>
            {removeError.value && <Notice>{removeError.value}</Notice>}
            <div class="channel-remove-actions">
              <Button
                data-keep-channel
                variant="outline"
                disabled={activeChannelSettings.busy}
                onClick={() => {
                  removing.value = null;
                }}
              >
                {channelsText.keepConnected}
              </Button>
              <Button
                variant="destructive"
                disabled={activeChannelSettings.busy}
                onClick={() => void disconnect()}
              >
                {activeChannelSettings.busy ? commonText.disconnecting : commonText.disconnect}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog>
        <Dialog
          open={Boolean(editing.value) && !removing.value}
          onOpenChange={(value) => {
            if (!value && !activeChannelSettings.busy && !resuming.value) close();
          }}
          onOpenChangeComplete={(open) => {
            if (open || removing.value) return;
            const trigger = setupTrigger.value;
            if (trigger?.isConnected)
              trigger.focus({
                preventScroll: true,
              });
            else
              (
                page.value?.querySelector<HTMLElement>(
                  '[data-manage-channel], [data-connect-channel]',
                ) ?? document.querySelector<HTMLElement>('#workspace')
              )?.focus({
                preventScroll: true,
              });
          }}
        >
          <DialogContent
            className={
              managing ? 'channel-wizard app-manage-dialog channel-manage-dialog' : 'channel-wizard'
            }
            initialFocus={() => {
              const back = returnToDisconnect.value;
              returnToDisconnect.value = false;
              const disconnect = back
                ? document.querySelector<HTMLButtonElement>('[data-channel-disconnect]')
                : null;
              return disconnect ?? (managing ? manageTitle.value : true);
            }}
            finalFocus={false}
          >
            {managing ? (
              <>
                <div class="dialog-heading app-manage-heading">
                  <img src={`/logos/${editing.value}.svg`} alt="" width={28} height={28} />
                  <DialogTitle elementRef={manageTitle} tabindex={-1}>
                    {selected?.provider.name}
                  </DialogTitle>
                </div>
                <div class="compact-account" data-analytics-private>
                  <span class="app-account-avatar" aria-hidden="true">
                    {editing.value === 'telegram' ? <Bot size={18} /> : <UserRound size={18} />}
                  </span>
                  <div class="compact-account-details">
                    <span class="compact-account-name">
                      {selected?.setup?.accountName ||
                        selected?.setup?.accountHandle ||
                        channelsText.yourAccount}
                    </span>
                    {selected?.setup?.accountName && selected.setup.accountHandle && (
                      <span class="compact-account-email">{selected.setup.accountHandle}</span>
                    )}
                    <span class="app-account-status">
                      <CircleCheck size={12} aria-hidden="true" />
                      {commonText.connected}
                    </span>
                  </div>
                  <div class="app-account-actions">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="account-disconnect"
                      data-channel-disconnect
                      aria-label={channelsText.disconnectValue(String(selected?.provider.name))}
                      title={channelsText.disconnectValue(String(selected?.provider.name))}
                      disabled={activeChannelSettings.busy}
                      onClick={() => confirmDisconnect(editing.value!)}
                    >
                      <Unlink size={16} aria-hidden="true" />
                    </Button>
                  </div>
                </div>
                {editing.value === 'telegram' && (
                  <div class="channel-authorized-account" data-analytics-private>
                    <span class="app-account-avatar" aria-hidden="true">
                      <UserRound size={18} />
                    </span>
                    <div class="compact-account-details">
                      <span class="channel-identity-label">{channelsText.allowedAccount}</span>
                      <span class="compact-account-name">
                        {telegramSetup.value?.pairedUser || channelsText.yourTelegramAccount}
                      </span>
                      {telegramSetup.value?.pairedUsername && (
                        <span class="compact-account-email">
                          @{telegramSetup.value.pairedUsername.replace(/^@/, '')}
                        </span>
                      )}
                    </div>
                  </div>
                )}
                {editing.value === 'telegram' &&
                  !telegramSetup.value?.managed &&
                  (telegramStatus.value.waiting && activeChannelSettings.pairingUrl ? (
                    <TelegramLink
                      url={activeChannelSettings.pairingUrl}
                      title={channelsText.scanToLinkAnotherTelegramAccount}
                    >
                      {channelsText.openTheBotFromTheAccountYou}
                      <strong>{channelsText.start}</strong>
                      {channelsText.itReplacesTheCurrentAccountTheCode}
                    </TelegramLink>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={activeChannelSettings.busy}
                      onClick={() => void activeChannelSettings.pairingLink('telegram')}
                    >
                      {channelsText.linkAnotherAccount}
                    </Button>
                  ))}
                {editing.value === 'telegram' && telegramUrl.value ? (
                  <TelegramChat key={telegramUrl.value} url={telegramUrl.value} />
                ) : editing.value === 'whatsapp' ? (
                  <div class="dialog-actions app-manage-actions">
                    <Button
                      variant="outline"
                      disabled={activeChannelSettings.busy}
                      onClick={() => {
                        setFields({
                          connection: 'cloud',
                        });
                        setStep(0);
                        setPolicy(false);
                      }}
                    >
                      {channelsText.updateConnection}
                    </Button>
                  </div>
                ) : null}
              </>
            ) : editing.value === 'telegram' ? (
              <>
                <DialogTitle className="channel-wizard-title">
                  <img src="/logos/telegram.svg" alt="" width={24} height={24} />
                  {telegramStatus.value.paired ? commonText.telegram : channelsText.connectTelegram}
                </DialogTitle>
                <DialogDescription>
                  {channelsText.nodRepliesOnlyInYourPrivateChat}
                </DialogDescription>
                <TelegramSetup
                  setup={telegramSetup.value}
                  pairingUrl={activeChannelSettings.pairingUrl}
                  fields={fields.value}
                  busy={activeChannelSettings.busy || resuming.value}
                  error={activeChannelSettings.error || activeChannelSettings.loadError}
                  unavailable={!activeChannelSettings.settings?.ready}
                  onField={(name, value) =>
                    setFields((current) => ({
                      ...current,
                      [name]: value,
                    }))
                  }
                  onVerify={(event) => void submit(event)}
                  onNewLink={() => void newTelegramLink()}
                />
                <div class="channel-wizard-actions">
                  {telegramSetup.value?.enabled && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={activeChannelSettings.busy || resuming.value}
                      onClick={() => confirmDisconnect('telegram')}
                    >
                      {commonText.disconnect}
                    </Button>
                  )}
                  {activeChannelSettings.loadError && (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={
                        activeChannelSettings.loading ||
                        activeChannelSettings.busy ||
                        resuming.value
                      }
                      onClick={() => void activeChannelSettings.load()}
                    >
                      {activeChannelSettings.loading
                        ? commonText.retrying
                        : channelsText.retryLoading}
                    </Button>
                  )}
                </div>
              </>
            ) : !whatsappCloud.value ? (
              <>
                <DialogTitle className="channel-wizard-title">
                  <img src="/logos/whatsapp.svg" alt="" width={24} height={24} />
                  {whatsappSetupHeading[whatsappStep.value].title}
                </DialogTitle>
                <DialogDescription>
                  {whatsappSetupHeading[whatsappStep.value].description}
                </DialogDescription>
                <WhatsAppSetup
                  setup={channels.value.find((item) => item.provider.id === 'whatsapp')?.setup}
                  busy={activeChannelSettings.busy}
                  ready={Boolean(activeChannelSettings.settings?.ready)}
                  error={activeChannelSettings.error}
                  onSave={async (input) => (await activeChannelSettings.save('whatsapp', input)).ok}
                  onRefresh={activeChannelSettings.load}
                  onDisconnect={
                    selected?.setup?.managed ? undefined : () => confirmDisconnect('whatsapp')
                  }
                  onCloud={() => {
                    setFields({
                      connection: 'cloud',
                    });
                    setPolicy(false);
                    setStep(0);
                  }}
                  onDone={close}
                  onPhone={
                    selected?.setup?.managed
                      ? undefined
                      : () => activeChannelSettings.pairingLink('whatsapp')
                  }
                  onStep={setWhatsappStep}
                  lastMessageAt={
                    channels.value.find((item) => item.provider.id === 'whatsapp')?.lastMessageAt
                  }
                />
              </>
            ) : (
              <>
                <div class="channel-wizard-heading">
                  <img src="/logos/whatsapp.svg" alt="" width={24} height={24} />
                  <span>{channelsText.whatsapp}</span>
                  <small>
                    {channelsText.step}
                    {step.value + 1}
                    {channelsText.of}
                    {whatsappSteps.length}
                  </small>
                </div>
                <DialogTitle>{whatsappSteps[step.value]}</DialogTitle>
                <DialogDescription>
                  {step.value === 0
                    ? channelsText.connectInAFewSmallStepsNod
                    : channelsText.credentialsStayInThisSecureFormOutside}
                </DialogDescription>
                {activeChannelSettings.error && <Notice>{activeChannelSettings.error}</Notice>}
                <form onSubmit={(event) => void submit(event)}>
                  <div class="channel-wizard-step" key={`${editing.value}:${step.value}`}>
                    <ChannelSetupStep
                      step={step.value}
                      fields={fields.value}
                      onField={(name, value) =>
                        setFields((current) => ({
                          ...current,
                          [name]: value,
                        }))
                      }
                      policy={policy.value}
                      onPolicy={setPolicy}
                    />
                  </div>
                  <div class="channel-wizard-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={activeChannelSettings.busy}
                      onClick={() => (step.value ? setStep((value) => value - 1) : close())}
                    >
                      {step.value ? <ArrowLeft size={16} /> : null}
                      {step.value ? commonText.back : commonText.cancel}
                    </Button>
                    <Button type="submit" disabled={activeChannelSettings.busy}>
                      {activeChannelSettings.busy
                        ? channelsText.verifying
                        : step.value === whatsappSteps.length - 1
                          ? channelsText.verifyAndSave
                          : commonText.continue}
                      {!activeChannelSettings.busy && step.value < whatsappSteps.length - 1 && (
                        <ArrowRight size={16} />
                      )}
                    </Button>
                  </div>
                </form>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    );
  };
});
