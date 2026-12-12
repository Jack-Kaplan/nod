import { settingsText } from '../strings/settings';
import { setter, onMount, onChanges } from '../lib/view';
import { shallowRef, computed, watchEffect } from 'vue';
import type {
  ModelConnection,
  ModelProvider,
  ModelSelection,
  ModelsResponse,
  ModelWorkspace,
  SignInModelProvider,
} from '../../shared/models';
import { usePageData } from './use-page-data';
import { defaultEffort, defaultModel } from '../../shared/model-defaults';
import { ApiError, api, errorMessage, post } from '../lib/api';
import { connectionUrl } from '../lib/connection-url';
import { desktopLinksAvailable, openConnection } from '../lib/desktop';
type Models = ReturnType<typeof useModels>['value'];
export const localServerAddress = 'http://localhost:11434/v1';
export interface KeySettings {
  workspaceId: string;
  region: string;
  url: string;
  model: string;
  deployment: string;
  accountId: string;
  gatewayId: string;
}
export const noKeySettings: KeySettings = {
  workspaceId: '',
  region: '',
  url: '',
  model: '',
  deployment: '',
  accountId: '',
  gatewayId: '',
};
export function keySettingsReady(provider: ModelProvider, settings: KeySettings) {
  if (provider === 'amazon-bedrock') return !!settings.region.trim();
  if (provider === 'azure')
    return !!(settings.url.trim() && settings.deployment.trim() && settings.model);
  if (provider === 'cloudflare-workers-ai') return !!settings.accountId.trim();
  if (provider === 'cloudflare-ai-gateway')
    return !!(settings.accountId.trim() && settings.gatewayId.trim());
  return true;
}
export function keyConnection(provider: ModelProvider, key: string, settings: KeySettings) {
  return {
    provider,
    key,
    ...(provider === 'openai' && settings.region && settings.region !== 'global'
      ? {
          region: settings.region,
        }
      : {}),
    ...(provider === 'anthropic' && settings.workspaceId.trim()
      ? {
          workspaceId: settings.workspaceId.trim(),
        }
      : {}),
    ...(provider === 'amazon-bedrock'
      ? {
          region: settings.region.trim(),
        }
      : {}),
    ...(provider === 'azure'
      ? {
          url: settings.url.trim(),
          model: settings.model,
          ...(settings.deployment.trim()
            ? {
                deployment: settings.deployment.trim(),
              }
            : {}),
        }
      : {}),
    ...(provider === 'cloudflare-workers-ai' || provider === 'cloudflare-ai-gateway'
      ? {
          accountId: settings.accountId.trim(),
        }
      : {}),
    ...(provider === 'cloudflare-ai-gateway'
      ? {
          gatewayId: settings.gatewayId.trim(),
        }
      : {}),
  };
}
export function useModels() {
  const page = usePageData<ModelsResponse>('/api/models');
  const pending = shallowRef(false);
  const busy = shallowRef(false);

  const failure = shallowRef<{
    message: string;
    path?: string;
  }>({
    message: '',
  });

  const workspaces = shallowRef<ModelWorkspace[]>([]);
  const setWorkspaces = setter(workspaces);
  function setError(message: string) {
    failure.value = {
      message,
    };
  }
  async function change(path: string, method: string, body?: unknown) {
    if (pending.value) return false;
    pending.value = true;
    busy.value = true;
    setError('');
    try {
      const result = await api<ModelsResponse>(path, {
        method,
        ...(body !== undefined
          ? {
              body: JSON.stringify(body),
            }
          : {}),
      });
      page.value.update(() => result);
      if (path === '/api/models/keys') setWorkspaces([]);
      return true;
    } catch (cause) {
      failure.value = {
        message:
          cause instanceof ApiError
            ? errorMessage(cause)
            : settingsText.theChangeCouldntBeSavedCheckYourConnection,
        path,
      };
      if (path === '/api/models/keys' && cause instanceof ApiError && cause.workspaces)
        setWorkspaces(cause.workspaces);
      void page.value.refresh();
      return false;
    } finally {
      pending.value = false;
      busy.value = false;
    }
  }
  return computed(() => ({
    ...page.value,
    busy: busy.value,
    error: failure.value.message || page.value.error,
    errorPath: failure.value.message ? failure.value.path : undefined,
    workspaces: workspaces.value,
    setWorkspaces,
    setError,
    change,
  }));
}
export function modelReady(models: ModelsResponse | null | undefined) {
  return !!models?.connections.some(
    (connection) =>
      connection.id === models.selection?.connectionId &&
      connection.status === 'connected' &&
      connection.models.some(
        (model) =>
          model.id === models.selection?.modelId && model.efforts.includes(models.selection.effort),
      ),
  );
}
export function modelSelection(source: ModelConnection, modelId: string): ModelSelection {
  const model = source.models.find((item) => item.id === modelId);
  return {
    connectionId: source.id,
    modelId,
    effort: model ? defaultEffort(model) : 'off',
  };
}
export function recommendedModel(source: ModelConnection) {
  return defaultModel(source.provider, source.models, source.method);
}
export function useModelSignIn(
  source: () => { models: Models; onStart?: (provider: SignInModelProvider) => void },
) {
  const inputs = computed(source);
  const pending = shallowRef(false);

  const signIn = shallowRef<{
    url?: string;
    attempt: string;
    provider: SignInModelProvider;
  } | null>(null);

  const activeAttempt = shallowRef<string | null>(null);
  const mounted = shallowRef(true);
  const onConnected = shallowRef(inputs.value.onStart);
  watchEffect(() => {
    onConnected.value = inputs.value.onStart;
  });
  function finish() {
    activeAttempt.value = null;
    signIn.value = null;
  }
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
      if (activeAttempt.value)
        void api(`/api/models/oauth/${activeAttempt.value}`, {
          method: 'DELETE',
        }).catch(() => {});
    };
  });
  onChanges(
    () => [signIn.value, inputs.value.models.refresh],
    () => {
      if (!signIn.value) return;
      const controller = new AbortController();
      let timer: ReturnType<typeof setTimeout>;
      const expires = Date.now() + 600000;
      async function check() {
        try {
          const result = await api<{
            status: 'waiting' | 'connected' | 'failed';
            error?: string;
          }>(`/api/models/oauth/status/${signIn.value!.attempt}`, {
            signal: controller.signal,
          });
          if (controller.signal.aborted) return;
          if (result.status === 'connected') {
            await inputs.value.models.refresh();
            if (!controller.signal.aborted) {
              inputs.value.models.setError(result.error ?? '');
              finish();
              onConnected.value?.(signIn.value!.provider);
            }
            return;
          }
          if (result.status === 'failed') {
            inputs.value.models.setError(
              result.error ?? settingsText.signInFailedStartANewConnection,
            );
            void inputs.value.models.refresh();
            finish();
            return;
          }
        } catch (cause) {
          if (controller.signal.aborted) return;
          inputs.value.models.setError(errorMessage(cause));
        }
        if (Date.now() >= expires) {
          inputs.value.models.setError(settingsText.signInExpiredStartANewConnection);
          void api(`/api/models/oauth/${signIn.value!.attempt}`, {
            method: 'DELETE',
          }).catch(() => {});
          finish();
        } else timer = setTimeout(() => void check(), 2000);
      }
      void check();
      return () => {
        controller.abort();
        clearTimeout(timer);
      };
    },
  );
  async function cancel() {
    if (!signIn.value) return false;
    pending.value = true;
    try {
      await api(`/api/models/oauth/${signIn.value.attempt}`, {
        method: 'DELETE',
      });
      activeAttempt.value = null;
      if (mounted.value) signIn.value = null;
      return true;
    } catch (cause) {
      if (mounted.value) inputs.value.models.setError(errorMessage(cause));
      return false;
    } finally {
      if (mounted.value) pending.value = false;
    }
  }
  async function connect(provider: SignInModelProvider, connectionId?: string) {
    if (pending.value || signIn.value) return;
    const desktop = desktopLinksAvailable();
    const popup = desktop || provider === 'anthropic' ? null : window.open('about:blank', '_blank');
    if (popup) popup.opener = null;
    pending.value = true;
    inputs.value.models.setError('');
    try {
      const response = await post<{
        url?: string;
        attempt: string;
      }>('/api/models/oauth', {
        provider,
        connectionId,
      });
      activeAttempt.value = response.attempt;
      if (!mounted.value) {
        await api(`/api/models/oauth/${response.attempt}`, {
          method: 'DELETE',
        });
        activeAttempt.value = null;
        popup?.close();
        return;
      }
      const url = response.url ? connectionUrl(response.url, window.location.origin) : undefined;
      signIn.value = {
        ...(url
          ? {
              url,
            }
          : {}),
        attempt: response.attempt,
        provider,
      };
      if (url) {
        if (desktop) await openConnection(url);
        else if (popup) popup.location.replace(url);
      }
    } catch (cause) {
      popup?.close();
      if (activeAttempt.value) {
        await api(`/api/models/oauth/${activeAttempt.value}`, {
          method: 'DELETE',
        }).catch(() => {});
        activeAttempt.value = null;
      }
      if (mounted.value) {
        signIn.value = null;
        inputs.value.models.setError(errorMessage(cause));
      }
    } finally {
      if (mounted.value) pending.value = false;
    }
  }
  function reopen() {
    if (!signIn.value?.url) return;
    if (desktopLinksAvailable())
      void openConnection(signIn.value.url).catch((cause) =>
        inputs.value.models.setError(errorMessage(cause)),
      );
    else window.open(signIn.value.url, '_blank', 'noopener,noreferrer');
  }
  async function complete(url: string) {
    const provider = signIn.value?.provider;
    const saved = await inputs.value.models.change('/api/models/oauth/complete', 'POST', {
      url,
    });
    if (saved) {
      finish();
      if (provider) onConnected.value?.(provider);
    }
    return saved;
  }
  return computed(() => ({
    signIn: signIn.value,
    pending: pending.value,
    connect,
    cancel,
    reopen,
    complete,
  }));
}
