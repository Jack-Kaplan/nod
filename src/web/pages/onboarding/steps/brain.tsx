import { settingsText } from '../../../strings/settings';
import { commonText } from '../../../strings/common';
import { onboardingText } from '../../../strings/onboarding';
import { lengthStyle, setter, onChanges, defineView, onMount } from '../../../lib/view';
import { shallowRef, computed, type VNodeChild } from 'vue';
import { Check, ChevronDown, ChevronLeft, ChevronRight, LoaderCircle } from '../../../design/icons';
import type { ModelConnection, ModelProvider, ModelsResponse } from '../../../../shared/models';
import { describeModelFailure } from '../../../../shared/model-quota';
import { modelKeyError } from '../../../../shared/model-keys';
import {
  modelProviderInfo,
  modelProviderNames,
  modelProviders,
  modelSource,
  usesServerAddress,
} from '../../../../shared/models';
import { Button, Input, Notice, SearchField } from '../../../design/ui';
import {
  CloudKeyFields,
  ModelKeyHelp,
  ModelPicker,
  ModelProviderLogo,
} from '../../../components/models';
import {
  keyConnection,
  keySettingsReady,
  localServerAddress,
  modelReady,
  modelSelection,
  noKeySettings,
  recommendedModel,
  useModelSignIn,
  useModels,
  type KeySettings,
} from '../../../hooks/use-models';
import { analyticsForCurrentSession } from '../../../lib/analytics';
import { ApiError, api, errorMessage } from '../../../lib/api';
import { pageDataCache } from '../../../lib/page-data-cache';
import type { StepProps } from '..';
import { Rise } from '../../../components/motion';
import { Bubble, Footer, Messages, useReveal, type RevealStep } from '../motion';
import { desktopRuntimeAvailable } from '../../../lib/desktop';
const sequence: RevealStep[] = [
  {
    typing: 450,
  },
  {
    wait: 200,
  },
  {
    wait: 300,
  },
];
type SignInProvider = 'openai' | 'anthropic' | 'openrouter';
const providers = modelProviders.map((provider) => ({
  provider,
  name: provider === 'compatible' ? onboardingText.yourOwnServer : modelProviderNames[provider],
  common: modelProviderInfo[provider].common,
}));
const common = providers.filter((item) => item.common);
function providerHint(provider: ModelProvider) {
  if (provider === 'openai') return onboardingText.signInWithYourChatgptPlusOrPro;
  if (provider === 'anthropic' && signsIn('anthropic'))
    return onboardingText.useYourClaudeProOrMaxPlanThrough;
  return undefined;
}
const placeholders: Partial<Record<ModelProvider, string>> = {
  openai: 'sk-…',
  anthropic: 'sk-ant-…',
  openrouter: 'sk-or-…',
};
const depth = {
  list: 0,
  setup: 1,
  done: 2,
} as const;
const checkWaitMs = 20_000;
type View = keyof typeof depth;
function signsIn(provider: ModelProvider): provider is SignInProvider {
  return (
    provider === 'openai' ||
    (provider === 'anthropic' && desktopRuntimeAvailable()) ||
    provider === 'openrouter'
  );
}
function ownerChooses(source: ModelConnection) {
  return (
    ['amazon-bedrock', 'compatible', 'bifrost'].includes(source.provider) &&
    source.models.length > 1
  );
}
function recommended(source: ModelConnection) {
  return ownerChooses(source) ? undefined : recommendedModel(source);
}
function useConnect() {
  const models = useModels();
  const fresh = shallowRef<string>();

  const another = shallowRef(false);

  const flow = useModelSignIn(() => ({
    models: models.value,
    onStart: (provider) => {
      const latest = pageDataCache
        .getSnapshot<ModelsResponse>('/api/models')
        .data?.connections.filter((item) => item.provider === provider)
        .at(-1);
      another.value = false;
      fresh.value = latest?.id;
    },
  }));
  const checking = shallowRef(false);

  const keyError = shallowRef('');
  const setKeyError = setter(keyError);
  const submitting = shallowRef(false);
  const data = computed(() => models.value.data);
  const connections = computed(() => data.value?.connections ?? []);
  const selected = computed(() =>
    connections.value.find((item) => item.id === data.value?.selection?.connectionId),
  );
  const usable = computed(() => connections.value.filter((item) => item.status !== 'reconnect'));
  const shown = computed(() =>
    another.value
      ? undefined
      : (usable.value.find((item) => item.id === fresh.value) ??
        usable.value.find((item) => item.id === selected.value?.id) ??
        usable.value[0]),
  );
  const ready = computed(() => modelReady(data.value) && selected.value?.id === shown.value?.id);
  const recommendation = computed(() =>
    shown.value?.status === 'connected' ? recommended(shown.value) : undefined,
  );
  const signingIn = computed(() => !!flow.value.signIn || flow.value.pending);
  const current = computed(() => selected.value && selected.value.id === shown.value?.id);
  const issue = computed(() => (current.value ? data.value?.selectionIssue : undefined));
  const alternative = computed(() => (issue.value ? data.value?.selectionAlternative : undefined));
  const choice = computed(() =>
    data.value?.selection
      ? `${data.value.selection.connectionId}:${data.value.selection.modelId}`
      : '',
  );
  const verifying = computed(() =>
    Boolean(current.value && data.value?.selectionChecking && !issue.value),
  );
  const waited = shallowRef('');

  onChanges(
    () => [verifying.value, choice.value],
    () => {
      if (!verifying.value) return;
      const timer = setTimeout(() => {
        waited.value = choice.value;
      }, checkWaitMs);
      return () => clearTimeout(timer);
    },
  );
  onChanges(
    () => [
      shown.value,
      recommendation.value,
      ready.value,
      models.value.busy,
      models.value.error,
      signingIn.value,
      checking.value,
    ],
    () => {
      if (
        !shown.value ||
        !recommendation.value ||
        ready.value ||
        models.value.busy ||
        models.value.error ||
        signingIn.value ||
        checking.value
      )
        return;
      void models.value.change(
        '/api/models/selection',
        'PUT',
        modelSelection(shown.value, recommendation.value.id),
      );
    },
  );
  function clearError() {
    setKeyError('');
    models.value.setError('');
  }
  async function save(provider: ModelProvider, key: string, settings = noKeySettings, url = '') {
    if (submitting.value) return false;
    const value = key.trim();
    const endpoint = usesServerAddress(provider);
    if (endpoint && !url.trim())
      return (setKeyError(onboardingText.enterTheServerAddressFirst), false);
    if (!keySettingsReady(provider, settings))
      return (setKeyError(onboardingText.fillInEveryFieldFirst), false);
    if (!endpoint && !value) return (setKeyError(onboardingText.pasteYourApiKeyFirst), false);
    const formatError = modelKeyError(provider, value);
    if (formatError) return (setKeyError(formatError), false);
    clearError();
    submitting.value = true;
    checking.value = true;
    try {
      const result = await api<ModelsResponse>(
        endpoint ? '/api/models/endpoints' : '/api/models/keys',
        {
          method: 'POST',
          body: JSON.stringify(
            endpoint
              ? {
                  url: url.trim(),
                  key: value,
                  provider,
                }
              : keyConnection(provider, value, settings),
          ),
        },
      );
      models.value.update(() => result);
      models.value.setWorkspaces([]);
      another.value = false;
      fresh.value = result.connections.at(-1)?.id;
      return true;
    } catch (cause) {
      setKeyError(
        cause instanceof ApiError
          ? errorMessage(cause)
          : onboardingText.theConnectionCouldntBeCompletedTryAgain,
      );
      if (cause instanceof ApiError && cause.workspaces)
        models.value.setWorkspaces(cause.workspaces);
      return false;
    } finally {
      submitting.value = false;
      checking.value = false;
    }
  }
  function signIn(provider: SignInProvider) {
    setKeyError('');
    void flow.value.connect(provider);
  }
  return computed(() => ({
    models: models.value,
    flow: flow.value,
    data: data.value,
    shown: shown.value,
    ready: ready.value,
    recommendation: recommendation.value,
    signingIn: signingIn.value,
    issue: issue.value,
    alternative: alternative.value,
    verifying: verifying.value && waited.value !== choice.value,
    locked: models.value.busy || checking.value || flow.value.pending,
    checking: checking.value,
    keyError: keyError.value,
    expired: connections.value.find((item) => item.status === 'reconnect'),
    clearError,
    save,
    signIn,
    addAnother: () => {
      models.value.setError('');
      another.value = true;
    },
    existing: (provider: ModelProvider) => usable.value.find((item) => item.provider === provider),
    open: (id: string) => {
      models.value.setError('');
      another.value = false;
      fresh.value = id;
    },
    keepCurrent:
      another.value && usable.value.length > 0
        ? () => {
            another.value = false;
          }
        : undefined,
  }));
}
type Connect = ReturnType<typeof useConnect>['value'];
function Logo({ provider, size = 20 }: { provider: ModelProvider; size?: number }) {
  return <ModelProviderLogo provider={provider} size={size} />;
}
const Problem = defineView(function Problem(
  props: {
    children?: string;
  },
  renderSlotContent,
) {
  return () => {
    return renderSlotContent() ? (
      <p class="ob-brain-error" role="alert" data-analytics-private>
        {renderSlotContent()}
      </p>
    ) : null;
  };
});
function Spinner() {
  return (
    <span class="ob-brain-icon">
      <LoaderCircle size={18} className="spin" aria-hidden="true" />
    </span>
  );
}
function ConnectButton({
  checking,
  saved = false,
  disabled = false,
}: {
  checking: boolean;
  saved?: boolean;
  disabled?: boolean;
}) {
  return (
    <Button type="submit" variant="outline" disabled={checking || disabled}>
      {checking && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
      {checking
        ? saved
          ? commonText.saving2
          : onboardingText.connecting
        : saved
          ? commonText.saveKey
          : commonText.connect}
    </Button>
  );
}
const Waiting = defineView(function Waiting(props: { c: Connect }) {
  const callback = shallowRef('');
  const setCallback = setter(callback);
  return () => (
    <div class="ob-brain-status">
      <Spinner />
      <p class="ob-brain-wait">
        {props.c.flow.signIn && !props.c.flow.signIn.url
          ? onboardingText.connectingThroughClaudeCodeIfItOpens
          : onboardingText.finishSigningInThenComeBackHere}
      </p>
      <Button
        variant="ghost"
        size="sm"
        disabled={props.c.locked}
        onClick={() => void props.c.flow.cancel().then((done) => done && setCallback(''))}
      >
        {commonText.cancel}
      </Button>
      {props.c.flow.signIn?.url && props.c.flow.signIn.provider !== 'anthropic' && (
        <details class="ob-brain-fallback">
          <summary>{onboardingText.signInPageDidntOpen}</summary>
          <p>
            <button type="button" class="ob-link" onClick={props.c.flow.reopen}>
              {onboardingText.openItAgain}
            </button>{' '}
            {onboardingText.orPasteTheAddressYourBrowserEnded}
          </p>
          <form
            class="ob-brain-row"
            onSubmit={(event) => {
              event.preventDefault();
              const url = callback.value;
              setCallback('');
              void props.c.flow.complete(url);
            }}
          >
            <Input
              type="url"
              required
              autocomplete="off"
              placeholder={onboardingText.pasteTheAddressHere}
              aria-label={onboardingText.signInAddress}
              value={callback.value}
              disabled={props.c.locked}
              data-analytics-private
              onInput={(event) => setCallback(event.target.value)}
            />
            <Button type="submit" variant="outline" disabled={props.c.locked}>
              {onboardingText.finish}
            </Button>
          </form>
        </details>
      )}
      <Problem>{props.c.models.error}</Problem>
    </div>
  );
});
const KeyForm = defineView(function KeyForm(props: {
  c: Connect;
  provider: ModelProvider;
  autoFocus?: boolean;
}) {
  const key = shallowRef('');

  const keyTouched = shallowRef(false);

  const settings = shallowRef<KeySettings>(noKeySettings);
  const setSettings = setter(settings);
  const group = computed(() => props.c.models);
  onChanges(
    () => [props.provider, group.value.setWorkspaces],
    () => {
      key.value = '';
      keyTouched.value = false;
      setSettings(noKeySettings);
      group.value.setWorkspaces([]);
    },
  );
  return () => {
    const id = `ob-brain-key-${props.provider}`;
    const formatError = key.value ? modelKeyError(props.provider, key.value) : undefined;
    const error = props.c.keyError || (keyTouched.value ? formatError : undefined);
    async function submit(event: Event) {
      event.preventDefault();
      if (await props.c.save(props.provider, key.value, settings.value)) {
        key.value = '';
        setSettings(noKeySettings);
      }
    }
    return (
      <form class="ob-brain-form" onSubmit={(event) => void submit(event)} novalidate>
        <CloudKeyFields
          provider={props.provider}
          value={settings.value}
          workspaces={props.c.models.workspaces}
          showWorkspace={Boolean(props.c.keyError && !formatError)}
          onChange={(next) => {
            setSettings(next);
            props.c.clearError();
          }}
          disabled={props.c.checking}
        />
        <label class="ob-brain-label" for={id}>
          {commonText.apiKey}
        </label>
        <div class="ob-brain-row">
          <Input
            id={id}
            type="password"
            autocomplete="off"
            spellcheck={false}
            maxlength={32000}
            placeholder={placeholders[props.provider]}
            autofocus={
              props.autoFocus &&
              ![
                'amazon-bedrock',
                'azure',
                'cloudflare-workers-ai',
                'cloudflare-ai-gateway',
              ].includes(props.provider)
            }
            value={key.value}
            disabled={props.c.checking}
            aria-invalid={!!error}
            aria-describedby={error ? `${id}-error` : undefined}
            data-analytics-private
            onBlur={() => {
              keyTouched.value = true;
            }}
            onPaste={() => {
              keyTouched.value = true;
            }}
            onInput={(event) => {
              key.value = event.target.value;
              setSettings((current) => ({
                ...current,
                workspaceId: '',
              }));
              group.value.setWorkspaces([]);
              props.c.clearError();
            }}
          />
          <ConnectButton
            checking={props.c.checking}
            saved={modelProviderInfo[props.provider].catalog === 'bundled'}
            disabled={
              !!formatError ||
              (props.c.models.workspaces.length > 0 && !settings.value.workspaceId.trim())
            }
          />
        </div>
        {error && (
          <div id={`${id}-error`}>
            <Problem>{error}</Problem>
          </div>
        )}
        <ModelKeyHelp provider={props.provider} className="ob-brain-note" />
      </form>
    );
  };
});
const ServerForm = defineView(function ServerForm(props: {
  c: Connect;
  provider: 'compatible' | 'bifrost';
}) {
  const url = shallowRef(props.provider === 'compatible' ? localServerAddress : '');

  const key = shallowRef('');
  const setKey = setter(key);
  return () => (
    <form
      class="ob-brain-form"
      novalidate
      onSubmit={(event) => {
        event.preventDefault();
        void props.c
          .save(props.provider, key.value, noKeySettings, url.value)
          .then((saved) => saved && setKey(''));
      }}
    >
      <label class="ob-brain-label" for="ob-brain-url">
        {commonText.serverAddress}
      </label>
      <Input
        id="ob-brain-url"
        type="url"
        autocomplete="off"
        spellcheck={false}
        maxlength={2000}
        placeholder={
          props.provider === 'compatible' ? localServerAddress : settingsText.gatewayExample
        }
        autofocus
        value={url.value}
        disabled={props.c.checking}
        aria-invalid={!!props.c.keyError}
        aria-describedby="ob-brain-url-hint"
        data-analytics-private
        onInput={(event) => {
          url.value = event.target.value;
          props.c.clearError();
        }}
      />
      <p class="ob-brain-note ob-brain-server-hint" id="ob-brain-url-hint">
        {props.provider === 'compatible'
          ? onboardingText.ollamaLmStudioVllmOrAnyOpenai
          : onboardingText.theAddressOfYourBifrostGatewayI}
      </p>
      <label class="ob-brain-label" for="ob-brain-server-key">
        {onboardingText.apiKey}
        <span class="ob-brain-optional">{onboardingText.optional}</span>
      </label>
      <div class="ob-brain-row">
        <Input
          id="ob-brain-server-key"
          type="password"
          autocomplete="off"
          spellcheck={false}
          maxlength={32000}
          value={key.value}
          disabled={props.c.checking}
          data-analytics-private
          onInput={(event) => {
            setKey(event.target.value);
            props.c.clearError();
          }}
        />
        <ConnectButton checking={props.c.checking} />
      </div>
      <Problem>{props.c.keyError}</Problem>
      <p class="ob-brain-note">{onboardingText.thisModelAlsoDecidesWhenIAsk}</p>
    </form>
  );
});
const SignInFirst = defineView(function SignInFirst(props: {
  c: Connect;
  provider: SignInProvider;
}) {
  const key = shallowRef(false);

  return () => (
    <div class="ob-brain-signin">
      <div class="ob-brain-oauth">
        <Button disabled={props.c.locked} autofocus onClick={() => props.c.signIn(props.provider)}>
          <Logo provider={props.provider} size={18} />
          {props.provider === 'openai'
            ? commonText.signInWithChatgpt
            : props.provider === 'anthropic'
              ? commonText.signInWithClaude
              : onboardingText.signInToOpenrouter}
        </Button>
        <p class="ob-brain-note">
          {props.provider === 'openai'
            ? onboardingText.usesYourChatgptPlusOrProPlan
            : props.provider === 'anthropic'
              ? onboardingText.usesYourClaudeProOrMaxPlan
              : onboardingText.createsAKeyForMeAndUses}
        </p>
      </div>
      <Problem>{props.c.models.error}</Problem>
      {key.value ? (
        <div class="ob-brain-reveal">
          <KeyForm c={props.c} provider={props.provider} autoFocus />
        </div>
      ) : (
        <button
          type="button"
          class="ob-link ob-brain-quiet"
          onClick={() => {
            props.c.clearError();
            key.value = true;
          }}
        >
          {onboardingText.useAnApiKeyInstead}
        </button>
      )}
    </div>
  );
});
function Setup({ c, provider }: { c: Connect; provider: ModelProvider }) {
  if (c.signingIn) return <Waiting c={c} />;
  if (provider === 'compatible' || provider === 'bifrost')
    return <ServerForm c={c} provider={provider} />;
  if (signsIn(provider)) return <SignInFirst c={c} provider={provider} />;
  return <KeyForm c={c} provider={provider} autoFocus />;
}
function Alternative({ c, source }: { c: Connect; source: ModelConnection }) {
  const model = source.models.find((item) => item.id === c.alternative?.modelId);
  if (!c.alternative || !model) return null;
  const alternative = c.alternative;
  return (
    <div class="ob-brain-alternative" data-analytics-private>
      <p class="ob-brain-note">
        {model.name}
        {onboardingText.answeredWithThis}
        {source.method === 'api_key' ? onboardingText.key : onboardingText.connection}.
        {source.provider === 'google' && (
          <>
            {' '}
            {onboardingText.ifYourProjectUsesGooglesFreeTier}{' '}
            <a href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">
              {onboardingText.differentDataUseTerms}
            </a>{' '}
            {onboardingText.apply}
          </>
        )}
      </p>
      <Button
        disabled={c.locked}
        onClick={() => {
          const capture = analyticsForCurrentSession();
          void c.models.change('/api/models/selection', 'PUT', alternative).then((saved) => {
            if (saved)
              capture('model_selected', {
                provider: source.provider in modelProviderNames ? source.provider : 'other',
                entry: 'onboarding',
                recommended: model.id === recommended(source)?.id,
                source: 'alternative',
              });
            else
              capture('ui_error', {
                area: 'models',
                action: 'save',
              });
          });
        }}
      >
        {commonText.use}
        {model.name}
      </Button>
    </div>
  );
}
function Connected({ c, onReconnect }: { c: Connect; onReconnect: () => void }) {
  const source = c.shown!;
  const issue = c.issue;
  const saved = modelProviderInfo[source.provider]?.catalog === 'bundled';
  const choosing =
    source.status === 'connected' &&
    !c.ready &&
    (ownerChooses(source) || (!c.recommendation && source.models.length > 0));
  const missing = source.status === 'connected' && !c.ready && !c.recommendation && !choosing;
  return (
    <div class="ob-brain-connected">
      <div class="ob-brain-status">
        <span class="ob-brain-icon ob-brain-done" aria-hidden="true">
          <Check size={18} stroke-width={2.5} />
        </span>
        <div class="ob-brain-status-text">
          <p class="ob-brain-title">
            {saved ? onboardingText.keySavedFor : onboardingText.connectedTo}
            <span data-analytics-private>
              {usesServerAddress(source.provider) ? source.label : modelSource(source)}
            </span>
          </p>
          <p class="ob-brain-note">
            {source.status === 'loading'
              ? onboardingText.loadTheModelsForThisAccountTo
              : choosing
                ? onboardingText.chooseTheModelIShouldUse
                : missing
                  ? onboardingText.noSupportedModelsAreAvailableForThis
                  : c.verifying
                    ? onboardingText.checkingThatThisModelAnswers
                    : issue
                      ? onboardingText.chooseAnotherModelOrContinueWithThis
                      : c.data?.selectionChecking
                        ? onboardingText.illFinishCheckingInTheBackgroundYou
                        : onboardingText.illUseThisModelForEveryReply}
          </p>
        </div>
      </div>
      {source.status === 'connected' && (c.ready || choosing) && (
        <div class="ob-brain-model" data-analytics-private>
          <span class="ob-brain-model-label">
            {choosing ? commonText.model : onboardingText.using}
          </span>
          <ModelPicker manageConnections={false} surface="onboarding" />
          {c.data?.selection?.connectionId === source.id &&
            c.data.selection.modelId === c.recommendation?.id && (
              <span class="model-option-recommended">{commonText.recommended}</span>
            )}
        </div>
      )}
      {(source.status === 'loading' || missing || c.models.error) && (
        <Button
          variant="outline"
          disabled={c.models.busy}
          onClick={() =>
            void c.models.change(`/api/models/connections/${source.id}/refresh`, 'POST')
          }
        >
          {c.models.busy && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
          {commonText.loadModels}
        </Button>
      )}
      {(source.status === 'loading' || missing) && (
        <Button variant="ghost" disabled={c.locked} onClick={onReconnect}>
          {usesServerAddress(source.provider)
            ? commonText.changeServer
            : source.method === 'api_key'
              ? onboardingText.useAnotherApiKey
              : onboardingText.useAnotherAccount}
        </Button>
      )}
      {(() => {
        const failure = issue ? describeModelFailure(issue.reason) : undefined;
        return (
          <>
            <Problem>
              {c.models.error ||
                (failure
                  ? `${failure.title}. ${failure.guidance}`
                  : issue && onboardingText.thisModelCouldNotCompleteItsLast)}
            </Problem>
            {issue && !c.models.error && (
              <details class="setup-progress-details" data-analytics-private>
                <summary>{commonText.providerDetails}</summary>
                <pre>{failure ? failure.details : issue.reason}</pre>
              </details>
            )}
          </>
        );
      })()}
      <Alternative c={c} source={source} />
      <button type="button" class="ob-link ob-brain-another" onClick={c.addAnother}>
        {onboardingText.useADifferentProvider}
      </button>
    </div>
  );
}
const Card = defineView(function Card(
  props: {
    page: string;
    direction: 'forward' | 'back';
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const inner = shallowRef<HTMLDivElement | null>(null);
  const height = shallowRef<number>();

  onMount(() => {
    const node = inner.value!;
    const observer = new ResizeObserver(() => {
      height.value = node.offsetHeight;
    });
    observer.observe(node);
    height.value = node.offsetHeight;
    return () => observer.disconnect();
  });
  return () => (
    <div
      class="ob-brain-card"
      style={
        height.value
          ? {
              height: lengthStyle(height.value),
            }
          : undefined
      }
    >
      <div ref={inner}>
        <div key={props.page} class="ob-brain-page" data-direction={props.direction}>
          {renderSlotContent()}
        </div>
      </div>
    </div>
  );
});
export const Brain = defineView(function Brain(props: StepProps) {
  const reveal = useReveal(() => ({
    steps: sequence,
    options: {
      enabled: props.arrived === 'forward',
    },
  }));
  const c = useConnect();
  const picked = shallowRef<ModelProvider>();

  const expanded = shallowRef(false);

  const search = shallowRef('');

  const restore = shallowRef<ModelProvider>();

  const rows = shallowRef(new Map<ModelProvider, HTMLButtonElement>());
  const searchInput = shallowRef<HTMLInputElement | null>(null);
  const entry = computed(() => providers.find((item) => item.provider === picked.value));
  const view = computed<View>(() => (c.value.shown ? 'done' : entry.value ? 'setup' : 'list'));
  const page = computed(() =>
    view.value === 'setup' ? `setup:${entry.value!.provider}` : view.value,
  );
  const motion = shallowRef({
    page: page.value,
    view: view.value,
    direction: 'forward' as 'forward' | 'back',
  });

  onChanges(
    () => [expanded.value],
    () => {
      if (expanded.value) searchInput.value?.focus();
    },
  );
  onChanges(
    () => [view.value, restore.value],
    () => {
      if (view.value !== 'list' || !restore.value) return;
      rows.value.get(restore.value)?.focus();
      restore.value = undefined;
    },
  );
  return () => {
    if (motion.value.page !== page.value) {
      motion.value = {
        page: page.value,
        view: view.value,
        direction: depth[view.value] >= depth[motion.value.view] ? 'forward' : 'back',
      };
      if (view.value === 'done' && picked.value) picked.value = undefined;
    }
    async function back() {
      c.value.clearError();
      if (c.value.flow.signIn && !(await c.value.flow.cancel())) return;
      restore.value = picked.value;
      picked.value = undefined;
    }
    const keepCurrent = view.value === 'list' ? c.value.keepCurrent : undefined;
    const visible = (expanded.value ? providers : common).filter((item) =>
      `${item.name} ${item.provider === 'compatible' ? onboardingText.ollamaLmStudioVllmLocalServer : item.provider}`
        .toLowerCase()
        .includes(search.value.trim().toLowerCase()),
    );
    const list = (
      <>
        {expanded.value && (
          <SearchField
            inputRef={searchInput}
            placeholder={commonText.searchProviders}
            aria-label={commonText.searchProviders}
            value={search.value}
            onInput={(event) => {
              search.value = event.target.value;
            }}
            onClear={() => {
              search.value = '';
            }}
          />
        )}
        <ul class="ob-brain-providers" aria-label={onboardingText.aiProviders}>
          {visible.map((item) => {
            const existing = c.value.existing(item.provider);
            return (
              <li key={item.provider}>
                <button
                  ref={(elementRef) => {
                    const node = elementRef as HTMLButtonElement | null;
                    if (node) rows.value.set(item.provider, node);
                    else rows.value.delete(item.provider);
                  }}
                  type="button"
                  class="ob-brain-provider"
                  disabled={c.value.locked}
                  onClick={() => {
                    c.value.clearError();
                    if (existing) c.value.open(existing.id);
                    else picked.value = item.provider;
                  }}
                >
                  <Logo provider={item.provider} />
                  <span class="ob-brain-provider-name">
                    {item.name}
                    {!existing && providerHint(item.provider) && (
                      <span class="ob-brain-provider-hint">{providerHint(item.provider)}</span>
                    )}
                  </span>
                  {existing && (
                    <span
                      class="ob-brain-check"
                      role="img"
                      aria-label={
                        modelProviderInfo[item.provider].catalog === 'bundled'
                          ? onboardingText.keySaved
                          : commonText.connected
                      }
                    >
                      <Check size={12} aria-hidden="true" />
                    </span>
                  )}
                  <ChevronRight size={12} aria-hidden="true" />
                </button>
              </li>
            );
          })}
          {!visible.length && (
            <li class="ob-brain-empty">{onboardingText.noProvidersMatchThisSearch}</li>
          )}
          {!expanded.value && (
            <li>
              <button
                type="button"
                class="ob-brain-provider ob-brain-more"
                disabled={c.value.locked}
                onClick={() => {
                  expanded.value = true;
                }}
              >
                <span class="ob-brain-lead" aria-hidden="true">
                  <ChevronDown size={12} />
                </span>
                <span class="ob-brain-provider-name">{onboardingText.moreProviders}</span>
                <span class="ob-brain-more-logos" aria-hidden="true">
                  <Logo provider="deepseek" size={16} />
                  <Logo provider="mistral" size={16} />
                  <Logo provider="groq" size={16} />
                  <Logo provider="huggingface" size={16} />
                  <Logo provider="cloudflare-workers-ai" size={16} />
                  <Logo provider="qwen-token-plan" size={16} />
                  <Logo provider="xai" size={16} />
                  <Logo provider="kimi-coding" size={16} />
                </span>
              </button>
            </li>
          )}
        </ul>
      </>
    );
    return (
      <section class="ob-step ob-brain" onClick={reveal.value.done ? undefined : reveal.value.skip}>
        <Messages
          revealed={reveal.value.revealed}
          typing={reveal.value.typing}
          className="ob-brain-messages"
          items={[<Bubble>{onboardingText.iWorkWithMostAiProvidersWhich}</Bubble>]}
        />
        <Rise show={reveal.value.revealed >= 2} className="ob-brain-content">
          {!c.value.data && c.value.models.error ? (
            <Notice>
              <span data-analytics-private>{c.value.models.error}</span>{' '}
              <Button
                variant="ghost"
                size="sm"
                disabled={c.value.models.refreshing}
                onClick={() => {
                  c.value.models.setError('');
                  void c.value.models.refresh();
                }}
              >
                {c.value.models.refreshing ? commonText.tryingAgain : commonText.tryAgain}
              </Button>
            </Notice>
          ) : !c.value.data ? (
            <div class="ob-brain-status">
              <Spinner />
              <p class="ob-brain-wait">{commonText.loading}</p>
            </div>
          ) : (
            <>
              {c.value.expired && (
                <p class="ob-brain-expired">
                  {onboardingText.your}
                  {modelSource(c.value.expired)}
                  {onboardingText.connectionFor}{' '}
                  <span data-analytics-private>{c.value.expired.label}</span>
                  {onboardingText.needsAttention}{' '}
                  {c.value.expired.issue?.reason ? (
                    <>
                      <span data-analytics-private>{c.value.expired.issue.reason}</span>{' '}
                    </>
                  ) : null}
                  {c.value.expired.managed
                    ? onboardingText.updateTheServerSettingOrAddAnother
                    : c.value.expired.method === 'api_key'
                      ? onboardingText.addTheConnectionAgainToKeepUsing
                      : onboardingText.signInAgainToKeepUsingIt}
                </p>
              )}
              {view.value === 'list' && expanded.value ? (
                <div class="ob-brain-catalog">{list}</div>
              ) : (
                <Card page={page.value} direction={motion.value.direction}>
                  {view.value === 'done' ? (
                    <Connected
                      c={c.value}
                      onReconnect={() => {
                        picked.value = c.value.shown!.provider;
                        c.value.addAnother();
                      }}
                    />
                  ) : view.value === 'setup' ? (
                    <>
                      <header class="ob-brain-header">
                        <button
                          type="button"
                          class="ob-brain-back"
                          aria-label={commonText.allProviders}
                          disabled={c.value.locked}
                          onClick={back}
                        >
                          <ChevronLeft size={16} aria-hidden="true" />
                        </button>
                        <h3>
                          <Logo provider={entry.value!.provider} />
                          {entry.value!.name}
                        </h3>
                      </header>
                      <div class="ob-brain-body">
                        <Setup c={c.value} provider={entry.value!.provider} />
                      </div>
                    </>
                  ) : (
                    list
                  )}
                </Card>
              )}
            </>
          )}
        </Rise>
        <Footer
          show={reveal.value.revealed >= 3}
          onBack={view.value === 'setup' ? back : (keepCurrent ?? props.onBack)}
          backLabel={keepCurrent ? onboardingText.keepCurrent : commonText.back}
          busy={c.value.locked}
          onNext={props.onNext}
          nextLabel={
            view.value === 'done' && c.value.issue ? onboardingText.continueAnyway : undefined
          }
          nextDisabled={
            !c.value.ready ||
            c.value.models.busy ||
            c.value.checking ||
            c.value.signingIn ||
            c.value.verifying
          }
        />
      </section>
    );
  };
});
