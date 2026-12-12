import { setter, onMount, onChanges } from '../lib/view';
import { computed, shallowRef } from 'vue';
import type { ChannelProvider, ChannelSetupSummary } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import type { ChannelResponse, ChannelSettings } from '../lib/secondary-pages';
type SetupResult = {
  channel: ChannelSetupSummary;
  pairingUrl?: string;
};
export function telegramState(setup: ChannelSetupSummary | undefined) {
  const saved = Boolean(setup?.enabled);
  const needsDelivery = saved && setup?.webhookStatus === 'registration_pending';
  const ready = saved && !needsDelivery;
  const paired = Boolean(ready && setup?.allowedUserId);
  const expiry = saved ? setup?.pairingExpiresAt : undefined;
  const expired = Boolean(expiry && Date.parse(expiry) <= Date.now());
  return {
    saved,
    needsDelivery,
    ready,
    paired,
    expired,
    waiting: Boolean(ready && expiry && !expired),
  };
}
export function useChannelSettings(
  source: () => {
    watchTelegram: boolean;
    watchWhatsApp?: boolean;
  },
) {
  const options = computed(source);
  const data = shallowRef<ChannelResponse | null>(null);
  const setData = setter(data);
  const settings = shallowRef<ChannelSettings | null>(null);
  const setSettings = setter(settings);
  const error = shallowRef('');
  const setError = setter(error);
  const loadError = shallowRef('');

  const loading = shallowRef(false);

  const busy = shallowRef(false);

  const pairingUrl = shallowRef<string | null>(null);
  const setPairingUrl = setter(pairingUrl);
  const request = shallowRef<AbortController | null>(null);
  const action = shallowRef<AbortController | null>(null);
  const telegram = computed(() =>
    settings.value?.channels.find((item) => item.provider === 'telegram'),
  );
  const whatsapp = computed(() =>
    settings.value?.channels.find((item) => item.provider === 'whatsapp'),
  );
  const waiting = computed(
    () =>
      (options.value.watchTelegram && telegramState(telegram.value).waiting) ||
      ((options.value.watchWhatsApp ?? false) &&
        whatsapp.value?.enabled &&
        whatsapp.value.mode === 'linked'),
  );
  const enabled = computed(() => settings.value?.channels.some((channel) => channel.enabled));
  async function load() {
    request.value?.abort();
    const current = new AbortController();
    request.value = current;
    loading.value = true;
    try {
      const [status, setup] = await Promise.all([
        api<ChannelResponse>('/api/channels', {
          signal: current.signal,
        }),
        api<ChannelSettings>('/api/channel-settings', {
          signal: current.signal,
        }),
      ]);
      if (!current.signal.aborted) {
        setData(status);
        setSettings(setup);
        loadError.value = '';
        return setup;
      }
    } catch (cause) {
      if (!current.signal.aborted) loadError.value = errorMessage(cause);
    } finally {
      if (!current.signal.aborted) loading.value = false;
      if (request.value === current) request.value = null;
    }
  }
  onMount(() => {
    void load();
    const focus = () => void load();
    window.addEventListener('focus', focus);
    return () => {
      request.value?.abort();
      action.value?.abort();
      window.removeEventListener('focus', focus);
    };
  });
  onChanges(
    () => [waiting.value, enabled.value],
    () => {
      if (!waiting.value && !enabled.value) return;
      const timer = setInterval(
        () => {
          if (document.visibilityState === 'visible' && !request.value && !action.value)
            void load();
        },
        waiting.value ? 2000 : 5000,
      );
      return () => clearInterval(timer);
    },
  );
  function accept(channel: ChannelSetupSummary) {
    request.value?.abort();
    loadError.value = '';
    loading.value = false;
    const others = <
      T extends {
        provider: string;
      },
    >(
      items: T[],
    ) => items.filter((item) => item.provider !== channel.provider);
    setSettings((current) =>
      current
        ? {
            ...current,
            channels: [...others(current.channels), channel],
          }
        : current,
    );
    setData((current) =>
      current
        ? {
            ...current,
            error: null,
            channels: [
              ...others(current.channels),
              {
                provider: channel.provider,
                status: channel.enabled ? 'configured' : 'disabled',
                missing: [],
              },
            ],
          }
        : current,
    );
  }
  async function perform(
    path: string,
    init: RequestInit,
    failed: (message: string, signal: AbortSignal) => Promise<unknown> | void,
  ) {
    if (action.value) return;
    const current = new AbortController();
    action.value = current;
    busy.value = true;
    try {
      const result = await api<SetupResult>(path, {
        ...init,
        signal: AbortSignal.any([current.signal, ...(init.signal ? [init.signal] : [])]),
      });
      if (current.signal.aborted) return;
      accept(result.channel);
      return result;
    } catch (cause) {
      if (!current.signal.aborted) await failed(errorMessage(cause), current.signal);
    } finally {
      if (action.value === current) action.value = null;
      if (!current.signal.aborted) busy.value = false;
    }
  }
  async function save(provider: ChannelProvider, body: object) {
    if (action.value)
      return {
        ok: false,
      };
    setError('');
    let latest: ChannelSetupSummary | undefined;
    const result = await perform(
      `/api/channel-settings/${provider}`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      },
      async (message, signal) => {
        latest = (await load())?.channels.find((item) => item.provider === provider);
        if (!signal.aborted) setError(message);
      },
    );
    if (result) {
      if (provider === 'telegram') setPairingUrl(result.pairingUrl ?? null);
      void load();
    }
    return {
      ok: Boolean(result),
      channel: result?.channel ?? latest,
    };
  }
  async function pairingLink(provider: ChannelProvider) {
    if (action.value) return null;
    setError('');
    const result = await perform(
      provider === 'telegram'
        ? '/api/channel-settings/telegram/pairing'
        : '/api/channel-settings/whatsapp/phone',
      {
        method: 'POST',
        body: '{}',
      },
      async (message, signal) => {
        await load();
        if (!signal.aborted) setError(message);
      },
    );
    if (result) void load();
    if (result && provider === 'telegram') setPairingUrl(result.pairingUrl ?? null);
    return result?.pairingUrl ?? null;
  }
  async function remove(provider: ChannelProvider) {
    let failure = '';
    const result = await perform(
      `/api/channel-settings/${provider}`,
      {
        method: 'DELETE',
        signal: AbortSignal.timeout(15000),
      },
      (message) => {
        failure = message;
      },
    );
    if (result) void load();
    return result ? '' : failure || null;
  }
  async function reconnect(provider: ChannelProvider) {
    setError('');
    const result = await perform(
      `/api/channel-settings/${provider}/reconnect`,
      {
        method: 'POST',
      },
      (message) => setError(message),
    );
    if (result) await load();
    return Boolean(result);
  }
  return computed(() => ({
    data: data.value,
    settings: settings.value,
    telegram: telegram.value,
    error: error.value,
    setError,
    loadError: loadError.value,
    loading: loading.value,
    busy: busy.value,
    pairingUrl: pairingUrl.value,
    setPairingUrl,
    load,
    save,
    pairingLink,
    remove,
    reconnect,
  }));
}
