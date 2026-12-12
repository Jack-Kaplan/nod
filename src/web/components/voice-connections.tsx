import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import type { SpeechVoice } from '../../shared/speech';
import { useModelSignIn, useModels } from '../hooks/use-models';
import { Check, ExternalLink, LoaderCircle, RefreshCw } from '../design/icons';
import { modelProviderNames } from '../../shared/models';
import { ModelKeyHelp } from './models';
import { useSettingsDraft } from './settings-drafts';
import { navigate } from '../lib/navigation';
import type { ModelConnection } from '../../shared/models';
import {
  AlertDialog,
  Button,
  DialogContent,
  DialogTitle,
  DialogDescription,
  Field,
  Input,
  Notice,
} from '../design/ui';
export const VoiceConnections = defineView(function VoiceConnections(props: {
  voices: readonly SpeechVoice[];
  provider: 'elevenlabs' | 'openrouter' | 'openai';
  onRefresh(): Promise<void>;
  onConnected(): void;
  onBusyChange(busy: boolean): void;
  onDirtyChange(dirty: boolean): void;
  disabled?: boolean;
}) {
  const disabled = computed(() => props.disabled ?? false);
  const models = useModels();
  const keyProvider = shallowRef<'elevenlabs' | 'openrouter' | 'openai' | null>(null);

  const key = shallowRef('');

  const refreshing = shallowRef(false);

  const callback = shallowRef('');

  const disconnecting = shallowRef<ModelConnection | null>(null);

  const flow = useModelSignIn(() => ({
    models: models.value,
    onStart: () => {
      key.value = '';
      callback.value = '';
      keyProvider.value = null;
      props.onConnected();
    },
  }));
  const busy = computed(
    () => models.value.busy || flow.value.pending || !!flow.value.signIn || refreshing.value,
  );
  const dirty = computed(() => Boolean(key.value.trim() || callback.value.trim()));
  onChanges(
    () => [busy.value, props.onBusyChange],
    () => {
      props.onBusyChange(busy.value);
      return () => props.onBusyChange(false);
    },
  );
  onChanges(
    () => [dirty.value, props.onDirtyChange],
    () => {
      props.onDirtyChange(dirty.value);
      return () => props.onDirtyChange(false);
    },
  );
  async function saveKey() {
    if (disabled.value || busy.value || !key.value.trim()) return false;
    const saved = await models.value.change('/api/models/keys', 'POST', {
      provider: props.provider,
      key: key.value.trim(),
    });
    if (saved) {
      key.value = '';
      keyProvider.value = null;
      props.onConnected();
    }
    return saved;
  }
  async function completeCallback() {
    if (disabled.value || flow.value.pending || models.value.busy || !callback.value.trim())
      return false;
    const saved = await flow.value.complete(callback.value.trim());
    if (saved) callback.value = '';
    return saved;
  }
  useSettingsDraft(() => ({
    id: 'voice-connection',
    draft: {
      changes: dirty.value
        ? [
            {
              label: `${modelProviderNames[props.provider]} voice connection`,
              before: appsText.notSaved,
              after: appsText.connectionDetailsEntered,
            },
          ]
        : [],
      busy: busy.value,
      save: () => (keyProvider.value ? saveKey() : completeCallback()),
      discard: () => {
        key.value = '';
        callback.value = '';
        keyProvider.value = null;
        models.value.setError('');
      },
    },
  }));
  return () => {
    function addKey(provider: 'elevenlabs' | 'openrouter' | 'openai') {
      key.value = '';
      callback.value = '';
      models.value.setError('');
      keyProvider.value = provider;
    }
    const directConnections =
      models.value.data?.connections.filter(
        (connection) =>
          connection.provider === props.provider && connection.method !== 'subscription',
      ) ?? [];
    const eligibleConnections = directConnections.filter(
      (connection) => connection.status === 'connected',
    );
    const selectedConnection = eligibleConnections.find(
      (connection) => connection.id === models.value.data?.selection?.connectionId,
    );
    const ambiguous = eligibleConnections.length > 1 && !selectedConnection;
    const available = props.voices.some(
      (voice) =>
        voice.source === props.provider ||
        (!voice.source &&
          (props.provider === 'openrouter'
            ? /^(elevenlabs|kokoro):/.test(voice.id)
            : voice.id.startsWith(
                props.provider === 'elevenlabs' ? 'elevenlabs-direct:' : 'openai:',
              ))),
    );
    const connected =
      available ||
      models.value.data?.connections.some(
        (connection) =>
          connection.provider === props.provider &&
          connection.status === 'connected' &&
          connection.method !== 'subscription',
      );
    return (
      <div class="voice-connections">
        {!models.value.data && models.value.loading && !available ? (
          <p class="field-hint" role="status">
            {appsText.loadingConnection}
          </p>
        ) : (
          (models.value.data || available) && (
            <section class="voice-connect-option" key={props.provider}>
              {!connected && (
                <p class="field-hint">
                  {props.provider === 'elevenlabs'
                    ? appsText.connectYourElevenlabsAccountToUseIts
                    : props.provider === 'openrouter'
                      ? appsText.elevenlabsAndMoreUsingYourOpenrouterCredits
                      : appsText.connectWithAnOpenaiApiKeySeparate}
                </p>
              )}
              {connected && keyProvider.value !== props.provider && (
                <>
                  <p class="voice-connection-status">
                    {available && <Check size={14} aria-hidden="true" />}
                    {available
                      ? appsText.usesYourValueConnection(String(modelProviderNames[props.provider]))
                      : appsText.noVoicesAreAvailableFromYourValue(
                          String(modelProviderNames[props.provider]),
                        )}
                  </p>
                  {props.provider === 'elevenlabs' && (
                    <div class="voice-connect-actions">
                      <a
                        class="voice-library-link"
                        href="https://elevenlabs.io/app/voice-library"
                        target="_blank"
                        rel="noreferrer"
                      >
                        {appsText.browseVoices}
                        <ExternalLink size={13} />
                      </a>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={
                          disabled.value ||
                          (busy.value && !refreshing.value) ||
                          Boolean(key.value.trim())
                        }
                        aria-disabled={refreshing.value || undefined}
                        onClick={() => {
                          if (refreshing.value) return;
                          refreshing.value = true;
                          void props.onRefresh().finally(() => {
                            refreshing.value = false;
                          });
                        }}
                      >
                        <RefreshCw
                          size={14}
                          className={refreshing.value ? 'voice-preview-loading' : undefined}
                        />
                        {commonText.refreshVoices}
                      </Button>
                    </div>
                  )}
                </>
              )}
              {keyProvider.value !== props.provider &&
                flow.value.signIn?.provider !== props.provider && (
                  <div class="voice-connect-actions">
                    {props.provider === 'openrouter' && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={disabled.value || busy.value || Boolean(key.value.trim())}
                        onClick={() => {
                          key.value = '';
                          keyProvider.value = null;
                          callback.value = '';
                          void flow.value.connect('openrouter');
                        }}
                      >
                        {flow.value.pending && !flow.value.signIn ? (
                          <>
                            <LoaderCircle size={14} className="voice-preview-loading" />
                            {appsText.openingSignIn}
                          </>
                        ) : connected ? (
                          appsText.connectAnotherAccount
                        ) : (
                          commonText.signInWithOpenrouter
                        )}
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant={props.provider === 'openrouter' ? 'ghost' : 'outline'}
                      size="sm"
                      disabled={disabled.value || busy.value || Boolean(key.value.trim())}
                      onClick={() => addKey(props.provider)}
                    >
                      {props.provider === 'openrouter'
                        ? appsText.useApiKey
                        : connected
                          ? appsText.addApiKey
                          : commonText.connect}
                    </Button>
                  </div>
                )}
              {directConnections.length > 0 && (
                <div class="voice-connect-manage">
                  {directConnections.map((connection) => (
                    <div class="voice-connection-entry" key={connection.id}>
                      <span class="voice-connection-identity" data-analytics-private>
                        <span>
                          {connection.managed
                            ? appsText.setUpOnThisDevice
                            : connection.method === 'oauth'
                              ? connection.label
                              : connection.keyEnding
                                ? appsText.keyKeyending(String(connection.keyEnding))
                                : appsText.savedKey}
                        </span>
                        <small>
                          {connection.status === 'reconnect'
                            ? appsText.reconnectToContinue
                            : connection.status === 'loading'
                              ? appsText.loadingConnection
                              : connection.id === selectedConnection?.id
                                ? appsText.selectedModelConnection
                                : commonText.connected}
                        </small>
                      </span>
                      {!connection.managed && (
                        <div class="voice-connect-actions">
                          {props.provider === 'openrouter' &&
                            connection.method === 'oauth' &&
                            connection.status === 'reconnect' && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={disabled.value || busy.value || Boolean(key.value.trim())}
                                onClick={() => void flow.value.connect('openrouter', connection.id)}
                              >
                                {commonText.reconnect}
                              </Button>
                            )}
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={disabled.value || busy.value || Boolean(key.value.trim())}
                            onClick={() => {
                              disconnecting.value = connection;
                            }}
                          >
                            {commonText.disconnect}
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                  {ambiguous && (
                    <p class="field-hint">
                      {props.provider === 'elevenlabs' ? (
                        appsText.keepOneElevenlabsConnectionToUseIts
                      ) : (
                        <>
                          {appsText.chooseA}
                          {modelProviderNames[props.provider]}
                          {appsText.modelConnectionIn}{' '}
                          <a
                            href="/settings/models"
                            onClick={(event) => {
                              if (
                                event.button ||
                                event.metaKey ||
                                event.ctrlKey ||
                                event.shiftKey ||
                                event.altKey
                              )
                                return;
                              event.preventDefault();
                              navigate('/settings/models');
                            }}
                          >
                            {commonText.models}
                          </a>
                          {appsText.orDisconnectExtraAccounts}
                        </>
                      )}
                    </p>
                  )}
                </div>
              )}
              {keyProvider.value === props.provider && (
                <form
                  class="voice-connect-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void saveKey();
                  }}
                >
                  <Field label={appsText.valueApiKey(String(modelProviderNames[props.provider]))}>
                    <Input
                      type="password"
                      data-analytics-private
                      value={key.value}
                      required
                      minlength={8}
                      maxlength={32000}
                      autocomplete="off"
                      spellcheck={false}
                      autofocus
                      disabled={disabled.value || busy.value}
                      onInput={(event) => {
                        key.value = event.target.value;
                      }}
                    />
                  </Field>
                  <ModelKeyHelp provider={props.provider} />
                  {props.provider === 'elevenlabs' && (
                    <p class="field-hint">{appsText.allowTextToSpeechSpeechToText}</p>
                  )}
                  <div class="voice-connect-actions">
                    <Button
                      type="submit"
                      size="sm"
                      disabled={disabled.value || busy.value || !key.value.trim()}
                    >
                      {models.value.busy ? commonText.connecting : commonText.connect}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled.value || busy.value}
                      onClick={() => {
                        key.value = '';
                        keyProvider.value = null;
                        models.value.setError('');
                      }}
                    >
                      {commonText.cancel}
                    </Button>
                  </div>
                </form>
              )}
              {flow.value.signIn?.provider === props.provider && (
                <div class="voice-connect-form">
                  <p role="status">{appsText.finishSigningInWithOpenrouterThenReturn}</p>
                  <div class="voice-connect-actions">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={disabled.value || flow.value.pending || models.value.busy}
                      onClick={flow.value.reopen}
                    >
                      {appsText.openSignIn}
                      <ExternalLink size={14} />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled.value || flow.value.pending || models.value.busy}
                      onClick={() => {
                        callback.value = '';
                        void flow.value.cancel();
                      }}
                    >
                      {commonText.cancelSignIn}
                    </Button>
                  </div>
                  <details>
                    <summary>{appsText.havingTrouble}</summary>
                    <p class="field-hint">{appsText.ifTheBrowserFinishesOnAPage}</p>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void completeCallback();
                      }}
                    >
                      <Field label={commonText.callbackUrl}>
                        <Input
                          type="url"
                          data-analytics-private
                          value={callback.value}
                          required
                          autocomplete="off"
                          spellcheck={false}
                          disabled={disabled.value || flow.value.pending || models.value.busy}
                          onInput={(event) => {
                            callback.value = event.target.value;
                          }}
                        />
                      </Field>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          disabled.value ||
                          flow.value.pending ||
                          models.value.busy ||
                          !callback.value.trim()
                        }
                      >
                        {models.value.busy ? commonText.connecting : commonText.completeSignIn}
                      </Button>
                    </form>
                  </details>
                </div>
              )}
            </section>
          )
        )}
        {models.value.error && (
          <Notice>
            {models.value.error}
            {!models.value.data && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={models.value.refreshing}
                onClick={() => {
                  models.value.setError('');
                  void models.value.refresh();
                }}
              >
                {commonText.tryAgain}
              </Button>
            )}
          </Notice>
        )}
        <AlertDialog
          open={disconnecting.value !== null}
          onOpenChange={(open) => {
            if (!open && !models.value.busy) disconnecting.value = null;
          }}
        >
          <DialogContent>
            <DialogTitle>
              {commonText.disconnect2}
              {modelProviderNames[props.provider]}?
            </DialogTitle>
            <DialogDescription className="field-hint">
              {appsText.voicesAndModelsUsingThisConnectionWill}
            </DialogDescription>
            {models.value.error && <Notice>{models.value.error}</Notice>}
            <div class="dialog-actions">
              <Button
                type="button"
                variant="ghost"
                disabled={models.value.busy}
                onClick={() => {
                  disconnecting.value = null;
                }}
              >
                {commonText.cancel}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={models.value.busy}
                onClick={() => {
                  if (!disconnecting.value) return;
                  void models.value
                    .change(`/api/models/connections/${disconnecting.value.id}`, 'DELETE')
                    .then((removed) => {
                      if (removed) {
                        disconnecting.value = null;
                        void props.onRefresh();
                      }
                    });
                }}
              >
                {commonText.disconnect}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog>
      </div>
    );
  };
});
