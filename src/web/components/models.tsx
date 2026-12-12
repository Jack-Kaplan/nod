import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { lengthStyle, setter, onChanges, defineView } from '../lib/view';
import { computed, shallowRef, useId, Fragment, type CSSProperties } from 'vue';
import { Autocomplete } from '../design/controls';
import {
  Brain,
  Check,
  ChevronDown,
  CircleAlert,
  ExternalLink,
  FileAudio,
  FileImage,
  KeyRound,
  Plus,
  Server,
  SlidersHorizontal,
  UserRound,
  Trash2,
} from '../design/icons';
import type { Schedule, Task } from '../../shared/contracts';
import type {
  ModelChoice,
  ModelConnection,
  ModelLane,
  ModelProvider,
  ModelRoute,
  ModelSelection,
  ModelWorkspace,
  SignInModelProvider,
  WorkKind,
  WorkUsage,
  WorkUsageResponse,
} from '../../shared/models';
import { describeModelFailure } from '../../shared/model-quota';
import { modelKeyError } from '../../shared/model-keys';
import { ModelFailureInline } from './model-failure';
import { appPages } from '../../shared/app-links';
import {
  connectionNeedsAttention,
  modelProviderInfo,
  modelProviderNames,
  modelProviders,
  modelSource,
  openAIRegions,
  usesServerAddress,
  canReuseWorkCost,
  sumWorkUsage,
  repriceUsd,
  routeModel,
} from '../../shared/models';
import { analyticsForCurrentSession } from '../lib/analytics';
import { money } from '../lib/money';
import { schedulesPath } from '../lib/schedule-reconciliation';
import {
  backupTarget,
  estimateModelChoices,
  kept,
  laneTarget,
  modelOf,
  sameModelSelection,
  scheduleTarget,
  taskTarget,
  unavailableLabel,
  workUsagePath,
} from './model-targets';
import {
  keyConnection,
  keySettingsReady,
  localServerAddress,
  modelSelection,
  noKeySettings,
  recommendedModel,
  useModelSignIn,
  useModels,
  type KeySettings,
} from '../hooks/use-models';
import { usePageData } from '../hooks/use-page-data';
import { SearchPicker } from '../design/search-picker';
import { Tooltip } from '../design/tooltip';
import { useSettingsDraft } from './settings-drafts';
import { desktopRuntimeAvailable } from '../lib/desktop';
import {
  AlertDialog,
  Button,
  Dialog,
  DialogContent,
  DialogTitle,
  Field,
  Input,
  Loading,
  Notice,
  SearchField,
  Select,
} from '../design/ui';
const listsPrices = (provider: ModelProvider) =>
  provider === 'openrouter' || provider === 'hostinger' || provider === 'bifrost';
const modelProviderLogos: Partial<Record<ModelProvider, string>> = {
  openai: 'models/openai',
  anthropic: 'models/anthropic',
  google: 'models/google',
  openrouter: 'models/openrouter',
  hostinger: 'models/hostinger',
  'amazon-bedrock': 'models/amazon-bedrock',
  'google-vertex': 'models/google-vertex',
  azure: 'models/azure',
  'ant-ling': 'models/ant-ling',
  baseten: 'models/baseten',
  cerebras: 'models/cerebras',
  'cloudflare-workers-ai': 'models/cloudflare',
  'cloudflare-ai-gateway': 'models/cloudflare',
  deepseek: 'models/deepseek',
  fireworks: 'models/fireworks',
  groq: 'models/groq',
  huggingface: 'models/huggingface',
  'kimi-coding': 'models/kimi',
  meta: 'models/meta',
  minimax: 'models/minimax',
  'minimax-cn': 'models/minimax',
  mistral: 'models/mistral',
  moonshotai: 'models/moonshot',
  'moonshotai-cn': 'models/moonshot',
  nvidia: 'models/nvidia',
  opencode: 'models/opencode',
  'opencode-go': 'models/opencode-go',
  'qwen-token-plan': 'models/qwen',
  'qwen-token-plan-cn': 'models/qwen',
  'qwen-token-plan-individual': 'models/qwen',
  radius: 'models/radius',
  together: 'models/together',
  'vercel-ai-gateway': 'models/vercel',
  xai: 'models/xai',
  xiaomi: 'models/xiaomi',
  'xiaomi-token-plan-ams': 'models/xiaomi',
  'xiaomi-token-plan-cn': 'models/xiaomi',
  'xiaomi-token-plan-sgp': 'models/xiaomi',
  zai: 'models/zai',
  'zai-coding-cn': 'models/zai',
  bifrost: 'models/bifrost',
  compatible: 'server',
};
const modelPrice = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  minimumFractionDigits: 0,
  maximumSignificantDigits: 4,
});
function serverSetting(provider: ModelProvider) {
  if (provider === 'compatible') return 'OPENAI_COMPATIBLE_BASE_URL';
  if (provider === 'bifrost') return 'BIFROST_BASE_URL';
  return modelProviderInfo[provider].env;
}
function offersSignIn(provider: ModelProvider) {
  return (
    provider === 'openai' ||
    provider === 'openrouter' ||
    (provider === 'anthropic' && desktopRuntimeAvailable())
  );
}
export function ModelProviderLogo({
  provider,
  size = 16,
}: {
  provider: ModelProvider;
  size?: number;
}) {
  return (
    <span
      class="model-provider-logo"
      style={{
        width: lengthStyle(size),
        height: lengthStyle(size),
        maskImage: `url('/logos/${modelProviderLogos[provider] ?? 'server'}.svg')`,
      }}
      aria-hidden="true"
    />
  );
}
export function ModelKeyHelp({
  provider,
  className = 'model-key-note',
}: {
  provider: ModelProvider;
  className?: string;
}) {
  const info = modelProviderInfo[provider];
  return (
    <>
      <p class={className}>
        <a href={`https://${info.keyUrl}`} target="_blank" rel="noreferrer">
          {settingsText.getApiKey}
        </a>
        {info.catalog === 'bundled' && settingsText.accessIsCheckedAfterYouSelectA}
      </p>
      {provider === 'google' && (
        <p class={className}>
          {settingsText.gemini4ArgonRequiresPaidApiAccess}{' '}
          <a href="https://ai.google.dev/gemini-api/docs/pricing" target="_blank" rel="noreferrer">
            {settingsText.limitedFreeAccess}
          </a>{' '}
          {settingsText.googleSignInAndAiAppPlans}
        </p>
      )}
      {provider === 'cloudflare-workers-ai' && (
        <p class={className}>
          {settingsText.useATokenWithWorkersAiRead}{' '}
          <a
            href="https://developers.cloudflare.com/workers-ai/get-started/rest-api/"
            target="_blank"
            rel="noreferrer"
          >
            {settingsText.tokenSetup}
          </a>
        </p>
      )}
      {provider === 'cloudflare-ai-gateway' && (
        <p class={className}>
          {settingsText.useATokenWithAiGatewayRead}{' '}
          <a
            href="https://developers.cloudflare.com/ai-gateway/configuration/authentication/"
            target="_blank"
            rel="noreferrer"
          >
            {settingsText.tokenSetup}
          </a>
        </p>
      )}
    </>
  );
}
function providerDescription(provider: ModelProvider) {
  switch (provider) {
    case 'openai':
      return settingsText.chatgptPlusOrProPlanOrAnApi;
    case 'anthropic':
      return offersSignIn('anthropic')
        ? settingsText.claudeProOrMaxPlanThroughClaudeCode
        : settingsText.claudeWithAnAnthropicApiKey;
    case 'google':
      return settingsText.geminiWithAnAiStudioKeyArgonRequires;
    case 'openrouter':
      return settingsText.manyModelsWithOneApiKey;
    case 'amazon-bedrock':
      return settingsText.modelsInYourAwsAccount;
    case 'google-vertex':
      return settingsText.geminiWithAGoogleCloudApiKey;
    case 'azure':
      return settingsText.azureDeployment;
    case 'cloudflare-workers-ai':
      return settingsText.modelsInYourCloudflareAccount;
    case 'cloudflare-ai-gateway':
      return settingsText.modelsThroughYourCloudflareGateway;
    case 'compatible':
      return settingsText.ollamaLmStudioVllmOrAnyOtherServer;
    case 'bifrost':
      return settingsText.modelsThroughYourBifrostGatewayWithPrices;
    default:
      return `Models with a ${modelProviderNames[provider]} API key`;
  }
}
function connectionName(connection: ModelConnection, short = false) {
  if (!connection.keyEnding) return connection.label;
  const key = `Key …${connection.keyEnding}`;
  return short && connection.label === modelSource(connection)
    ? key
    : `${connection.label} · ${key}`;
}
function ModelConnectionAvatar({ connection }: { connection: ModelConnection }) {
  return (
    <span class="model-connection-avatar" aria-hidden="true">
      {usesServerAddress(connection.provider) ? (
        <Server size={18} />
      ) : connection.method === 'api_key' ? (
        <KeyRound size={18} />
      ) : (
        <UserRound size={18} />
      )}
    </span>
  );
}
export const CloudKeyFields = defineView(function CloudKeyFields(props: {
  provider: ModelProvider;
  value: KeySettings;
  onChange(value: KeySettings): void;
  disabled?: boolean;
  workspaces?: ModelWorkspace[];
  showWorkspace?: boolean;
}) {
  const workspaces = computed(() => props.workspaces ?? []);
  const showWorkspace = computed(() => props.showWorkspace ?? false);
  const workspaceFallback = shallowRef(false);

  onChanges(
    () => [props.provider],
    () => {
      workspaceFallback.value = false;
    },
  );
  onChanges(
    () => [showWorkspace.value, props.provider],
    () => {
      if (showWorkspace.value) workspaceFallback.value = true;
    },
  );
  return () => {
    if (props.provider === 'openai')
      return (
        <Field label={settingsText.apiRegion} hint={settingsText.matchTheRegionOfYourOpenaiApi}>
          <Select
            className="input"
            options={Object.entries(openAIRegions).map(([region, label]) => ({
              value: region,
              label,
            }))}
            value={props.value.region || 'global'}
            disabled={props.disabled}
            onValueChange={(region) =>
              props.onChange({
                ...props.value,
                region,
              })
            }
          />
        </Field>
      );
    if (props.provider === 'anthropic')
      return showWorkspace.value || workspaceFallback.value || workspaces.value.length > 0 ? (
        <>
          {workspaces.value.length > 0 && (
            <Field
              label={settingsText.workspace}
              hint={settingsText.chooseTheWorkspaceNodShouldUse}
            >
              <Select
                className="input"
                options={workspaces.value.map((workspace) => ({
                  value: workspace.id,
                  label: workspace.name,
                }))}
                value={
                  workspaces.value.some((item) => item.id === props.value.workspaceId)
                    ? props.value.workspaceId
                    : ''
                }
                placeholder={settingsText.chooseAWorkspace}
                disabled={props.disabled}
                onValueChange={(workspaceId) =>
                  props.onChange({
                    ...props.value,
                    workspaceId,
                  })
                }
              />
            </Field>
          )}
          <details class="model-details">
            <summary>{settingsText.enterWorkspaceIdManually}</summary>
            <Field
              label={settingsText.workspaceIdOptional}
              hint={settingsText.leaveEmptyToFindTheWorkspaceAutomatically}
            >
              <Input
                value={props.value.workspaceId}
                maxlength={100}
                placeholder={settingsText.wrkspc}
                autocomplete="off"
                spellcheck={false}
                disabled={props.disabled}
                onInput={(event) =>
                  props.onChange({
                    ...props.value,
                    workspaceId: event.target.value,
                  })
                }
              />
            </Field>
          </details>
        </>
      ) : null;
    if (props.provider === 'amazon-bedrock')
      return (
        <Field label={settingsText.region}>
          <Input
            value={props.value.region}
            required
            maxlength={100}
            placeholder={settingsText.usEast1}
            autocomplete="off"
            spellcheck={false}
            autofocus
            disabled={props.disabled}
            onInput={(event) =>
              props.onChange({
                ...props.value,
                region: event.target.value,
              })
            }
          />
        </Field>
      );
    if (props.provider === 'azure')
      return (
        <AzureKeyFields
          {...{
            value: props.value,
            onChange: props.onChange,
            disabled: props.disabled,
          }}
        />
      );
    if (props.provider === 'cloudflare-workers-ai' || props.provider === 'cloudflare-ai-gateway')
      return (
        <>
          <Field label={settingsText.accountId}>
            <Input
              value={props.value.accountId}
              required
              maxlength={32}
              autocomplete="off"
              spellcheck={false}
              autofocus
              disabled={props.disabled}
              onInput={(event) =>
                props.onChange({
                  ...props.value,
                  accountId: event.target.value,
                })
              }
            />
          </Field>
          {props.provider === 'cloudflare-ai-gateway' && (
            <Field label={settingsText.gatewayId}>
              <Input
                value={props.value.gatewayId}
                required
                maxlength={64}
                autocomplete="off"
                spellcheck={false}
                disabled={props.disabled}
                onInput={(event) =>
                  props.onChange({
                    ...props.value,
                    gatewayId: event.target.value,
                  })
                }
              />
            </Field>
          )}
        </>
      );
    return null;
  };
});
const AzureKeyFields = defineView(function AzureKeyFields(props: {
  value: KeySettings;
  onChange(value: KeySettings): void;
  disabled?: boolean;
}) {
  const catalog = usePageData<{
    models: {
      id: string;
      name: string;
    }[];
  }>('/api/models/azure');
  return () => {
    const models = catalog.value.data?.models ?? [];
    return (
      <>
        <Field label={settingsText.endpoint}>
          <Input
            inputmode="url"
            value={props.value.url}
            required
            maxlength={2000}
            placeholder={settingsText.azureExample}
            autocomplete="off"
            spellcheck={false}
            autofocus
            disabled={props.disabled}
            onInput={(event) =>
              props.onChange({
                ...props.value,
                url: event.target.value,
              })
            }
          />
        </Field>
        <Field label={settingsText.deploymentName}>
          <Input
            value={props.value.deployment}
            required
            maxlength={64}
            autocomplete="off"
            spellcheck={false}
            disabled={props.disabled}
            onInput={(event) => {
              const deployment = event.target.value;
              const named = models.find((model) => model.id === deployment.trim());
              props.onChange({
                ...props.value,
                deployment,
                model: named?.id ?? props.value.model,
              });
            }}
          />
        </Field>
        <Field label={commonText.model}>
          <Select
            className="input"
            options={models.map((model) => ({
              value: model.id,
              label: model.name,
            }))}
            value={props.value.model}
            placeholder={
              catalog.value.error
                ? settingsText.modelsCouldntLoad
                : settingsText.chooseTheModelItRuns
            }
            required
            disabled={props.disabled || !models.length}
            onValueChange={(model) =>
              props.onChange({
                ...props.value,
                model,
              })
            }
          />
        </Field>
      </>
    );
  };
});
type ModelPanel =
  | {
      type: 'providers';
    }
  | {
      type: 'manage';
      provider: ModelProvider;
    }
  | {
      type: 'connect';
      provider: ModelProvider;
      connectionId?: string;
    };
const ModelSentences = defineView(function ModelSentences() {
  const models = useModels();
  const usage = usePageData<WorkUsageResponse>(workUsagePath);
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const tasks = usePageData<Task[]>('/api/tasks');
  return () => {
    const data = models.value.data;
    if (!data) return null;
    const chat = modelOf(data, data.selection);
    const backups = data.backups ?? [];
    const lane = (kind: ModelLane) => {
      const value = data.routes?.[kind];
      const light = value === 'light' && data.light && modelOf(data, data.light);
      const own = value === 'light' ? null : kept(data, value);
      return (
        <>
          <ModelPicker
            appearance="statement"
            manageConnections={false}
            target={laneTarget(
              data,
              kind,
              usage.value.data
                ? sumWorkUsage(usage.value.data.lanes.schedule, usage.value.data.lanes.background)
                : undefined,
            )}
            label={
              light
                ? settingsText.theLightModel2
                : own
                  ? (modelOf(data, own)?.name ?? unavailableLabel)
                  : settingsText.theSameModel2
            }
          />
          {light ? `, ${light.name}` : ''}
        </>
      );
    };
    const ownSchedules = (schedules.value.data ?? []).filter(
      (schedule) =>
        kept(data, schedule.model) &&
        !sameModelSelection(
          routeModel(data, 'schedule', {
            schedule: schedule.model,
          })?.selection,
          routeModel(data, 'schedule')?.selection,
        ),
    );
    const ownTasks = (tasks.value.data ?? []).filter(
      (
        task,
      ): task is Task & {
        work: WorkKind;
      } =>
        Boolean(task.work && kept(data, task.model)) &&
        !task.closedAt &&
        !sameModelSelection(
          task.model,
          routeModel(data, task.work!, {
            schedule: task.scheduleModel,
          })?.selection,
        ),
    );
    const work = usage.value.data;
    const price =
      work &&
      estimateModelChoices(data, [
        {
          usage: work.lanes.chat,
          model: data.selection,
        },
        {
          usage: work.lanes.schedule,
          model: routeModel(data, 'schedule')?.selection,
        },
        {
          usage: work.lanes.background,
          model: routeModel(data, 'background')?.selection,
        },
        ...(work.own ?? []).map(({ kind, task, schedule, ...ownUsage }) => ({
          usage: ownUsage,
          model: routeModel(data, kind, {
            task,
            schedule,
          })?.selection,
        })),
      ]);
    return (
      <section class="model-current-section" aria-label={settingsText.yourModels}>
        <div class="statement-summary model-sentences">
          <p>
            {settingsText.whenYouTalkToNodItUses}{' '}
            <ModelPicker
              appearance="statement"
              manageConnections={false}
              usage={work?.lanes.chat}
              label={chat?.name ?? settingsText.noModelYet}
            />
            .
          </p>
          {chat && (
            <p>
              {settingsText.ifItsBusyOrUnavailableNodTries}{' '}
              {backups.length
                ? backups.map((choice, index) => (
                    <Fragment key={index}>
                      {index ? settingsText.then : ''}
                      <ModelPicker
                        appearance="statement"
                        manageConnections={false}
                        target={backupTarget(data, index)}
                        label={`${modelOf(data, choice)?.name ?? unavailableLabel}${choice.connectionId === data.selection?.connectionId && choice.modelId === data.selection?.modelId ? ' (already your chat model)' : ''}`}
                      />
                    </Fragment>
                  ))
                : settingsText.noOtherModel}
              .
            </p>
          )}
          <p>
            {settingsText.schedulesAndWorkNodStartsOnIts}
            {lane('schedule')}.
          </p>
          {ownSchedules.map((schedule) => (
            <p key={schedule.id}>
              {schedule.title}
              {settingsText.uses}{' '}
              <ModelPicker
                appearance="statement"
                manageConnections={false}
                target={scheduleTarget(data, schedule, work?.schedules[schedule.id])}
                label={modelOf(data, schedule.model)?.name ?? unavailableLabel}
              />
              .
            </p>
          ))}
          {ownTasks.map((task) => (
            <p key={task.id}>
              {task.title}
              {settingsText.uses}{' '}
              <ModelPicker
                appearance="statement"
                manageConnections={false}
                target={taskTarget(data, task, work?.tasks[task.id])}
                label={modelOf(data, task.model)?.name ?? unavailableLabel}
              />
              .
            </p>
          ))}
        </div>
        {chat && backups.length < 3 && (
          <p class="model-sentences-note">
            <ModelPicker
              appearance="statement"
              manageConnections={false}
              target={backupTarget(data, backups.length)}
              label={settingsText.addABackupModel}
            />
          </p>
        )}
        {chat?.audio && (
          <p class="model-sentences-note">
            {chat.textModelName
              ? settingsText.textSupportTextmodelname(String(chat.textModelName))
              : settingsText.textModelUnavailable}
          </p>
        )}
        {price && price.recorded > 0 && (
          <p class="model-sentences-note" role="status">
            {price.unpriced.length
              ? settingsText.workOnValueHasNoPriceIn(String(price.unpriced.join(' and ')))
              : Math.abs(price.projected - price.recorded) >= 0.01
                ? settingsText.withTheseChoicesTheLast30Days(
                    String(money(price.projected)),
                    String(money(price.recorded)),
                  )
                : settingsText.last30DaysValue(String(money(price.recorded)))}
          </p>
        )}
      </section>
    );
  };
});
export const ModelSettings = defineView(function ModelSettings({
  onDirtyChange,
}: {
  onDirtyChange?(dirty: boolean): void;
} = {}) {
  const models = useModels();
  const keyErrorId = useId();
  const panel = shallowRef<ModelPanel | null>(null);

  const key = shallowRef('');

  const url = shallowRef('');

  const settings = shallowRef<KeySettings>(noKeySettings);
  const setSettings = setter(settings);
  const providerSearch = shallowRef('');

  const keyForm = shallowRef(false);

  const discard = shallowRef(false);
  const setDiscard = setter(discard);
  const callback = shallowRef('');

  const trigger = shallowRef<HTMLButtonElement | null>(null);
  const manageAdd = shallowRef<HTMLButtonElement | null>(null);
  const flow = useModelSignIn(() => ({
    models: models.value,
    onStart: () => {
      resetForm(false);
      panel.value = null;
    },
  }));
  const keyProvider = computed(() =>
    panel.value?.type === 'connect' ? panel.value.provider : null,
  );
  const busy = computed(() => models.value.busy || flow.value.pending || !!flow.value.signIn);
  const formDirty = computed(() =>
    Boolean(
      key.value.trim() ||
      (url.value.trim() && url.value.trim() !== localServerAddress) ||
      Object.values(settings.value).some((value) => value.trim()),
    ),
  );
  const dirty = computed(() => busy.value || formDirty.value);
  const keyFormatError = computed(() =>
    keyProvider.value && key.value ? modelKeyError(keyProvider.value, key.value) : undefined,
  );
  const keySubmissionError = computed(() =>
    ['/api/models/keys', '/api/models/endpoints'].includes(models.value.errorPath ?? '')
      ? models.value.error
      : '',
  );
  const keyError = computed(() => keySubmissionError.value || keyFormatError.value);
  const canSaveKey = computed(() =>
    Boolean(
      keyProvider.value &&
      !keyFormatError.value &&
      (!models.value.workspaces.length || settings.value.workspaceId.trim()) &&
      (usesServerAddress(keyProvider.value)
        ? url.value.trim()
        : key.value.trim() && keySettingsReady(keyProvider.value, settings.value)),
    ),
  );
  function resetForm(clearError = true) {
    key.value = '';
    url.value = '';
    setSettings(noKeySettings);
    callback.value = '';
    models.value.setWorkspaces([]);
    if (clearError) models.value.setError('');
  }
  function closePanel() {
    if (busy.value) return;
    resetForm();
    panel.value = null;
    setDiscard(false);
  }
  async function saveKey() {
    if (!keyProvider.value || busy.value) return false;
    if (!canSaveKey.value) {
      models.value.setError(
        keyFormatError.value || settingsText.completeTheConnectionDetailsBeforeSaving,
      );
      return false;
    }
    const saved = await models.value.change(
      usesServerAddress(keyProvider.value) ? '/api/models/endpoints' : '/api/models/keys',
      'POST',
      usesServerAddress(keyProvider.value)
        ? {
            url: url.value.trim(),
            key: key.value,
            provider: keyProvider.value,
          }
        : keyConnection(keyProvider.value, key.value, settings.value),
    );
    if (saved) {
      resetForm();
      panel.value = null;
    }
    return saved;
  }
  useSettingsDraft(() => ({
    id: 'models-connection',
    draft: {
      changes:
        formDirty.value && keyProvider.value
          ? [
              {
                label: `${modelProviderNames[keyProvider.value]} connection`,
                before: settingsText.notSaved,
                after: settingsText.connectionDetailsEntered,
              },
            ]
          : [],
      busy: busy.value,
      save: saveKey,
      discard: closePanel,
    },
  }));
  onChanges(
    () => [dirty.value, onDirtyChange],
    () => {
      onDirtyChange?.(dirty.value);
      return () => onDirtyChange?.(false);
    },
  );
  onChanges(
    () => [
      panel.value?.type,
      panel.value && 'provider' in panel.value ? panel.value.provider : null,
      keyForm.value,
      !!flow.value.signIn,
    ],
    () => {
      if (!panel.value) return;
      const frame = requestAnimationFrame(() => {
        const dialog = document.getElementById(`${keyErrorId}-dialog`);
        const target =
          dialog?.querySelector<HTMLElement>('input:not([disabled])') ??
          dialog?.querySelector<HTMLElement>('h2');
        target?.focus({
          preventScroll: true,
        });
      });
      return () => cancelAnimationFrame(frame);
    },
  );
  return () => {
    const activePanel = panel.value;
    if (!models.value.data)
      return models.value.loading ? <Loading /> : <Notice>{models.value.error}</Notice>;
    const data = models.value.data;
    const connections = data.connections.filter(
      (connection) => !modelProviderInfo[connection.provider].speechOnly,
    );
    const providers = modelProviders.filter((provider) =>
      connections.some((connection) => connection.provider === provider),
    );
    const available = connections.some(
      (connection) => connection.status === 'connected' && connection.models.length > 0,
    );
    const listedProviders = modelProviders.filter((provider) =>
      `${modelProviderNames[provider]} ${providerDescription(provider)} ${provider}`
        .toLowerCase()
        .includes(providerSearch.value.trim().toLowerCase()),
    );
    function startConnection(provider: ModelProvider, connectionId?: string) {
      resetForm();
      url.value = provider === 'compatible' ? localServerAddress : '';
      keyForm.value = !offersSignIn(provider);
      panel.value = {
        type: 'connect',
        provider,
        connectionId,
      };
    }
    const manageRefreshShown =
      activePanel?.type === 'manage' &&
      Boolean(models.value.error) &&
      connections.some(
        (connection) =>
          connection.provider === activePanel.provider &&
          models.value.errorPath === `/api/models/connections/${connection.id}/refresh` &&
          connection.issue?.reason === models.value.error,
      );
    const panelProvider = activePanel && 'provider' in activePanel ? activePanel.provider : null;
    return (
      <div class="model-settings">
        {available && <ModelSentences />}
        <div class="model-section-heading">
          <h3>{connections.length ? commonText.connections : settingsText.connectAModel}</h3>
          {!!connections.length && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={(event) => {
                trigger.value = event.currentTarget as HTMLButtonElement;
                providerSearch.value = '';
                panel.value = {
                  type: 'providers',
                };
                models.value.setError('');
              }}
            >
              <Plus size={16} />
              {commonText.add}
            </Button>
          )}
        </div>
        <div class="model-services">
          {providers.map((provider) => {
            const accounts = connections.filter((connection) => connection.provider === provider);
            const attention = accounts.some(connectionNeedsAttention);
            return (
              <div class="model-service" key={provider}>
                <ModelProviderLogo provider={provider} size={24} />
                <div class="model-service-identity">
                  <strong>{modelProviderNames[provider]}</strong>
                  <span>
                    {accounts.length === 1
                      ? connectionName(accounts[0]!, true)
                      : settingsText.lengthConnections(String(accounts.length))}
                  </span>
                  {attention && (
                    <span class="model-service-attention">
                      <CircleAlert size={12} aria-hidden="true" />
                      {settingsText.needsAttention}
                    </span>
                  )}
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={commonText.manageValue(String(modelProviderNames[provider]))}
                  onClick={(event) => {
                    trigger.value = event.currentTarget as HTMLButtonElement;
                    models.value.setError('');
                    panel.value = {
                      type: 'manage',
                      provider,
                    };
                  }}
                >
                  {commonText.manage}
                </Button>
              </div>
            );
          })}
        </div>
        {!connections.length && (
          <div class="model-empty-state">
            <p>{settingsText.useYourPlanAnApiKeyOr}</p>
            <Button
              type="button"
              variant="secondary"
              onClick={(event) => {
                trigger.value = event.currentTarget as HTMLButtonElement;
                providerSearch.value = '';
                panel.value = {
                  type: 'providers',
                };
              }}
            >
              <Plus size={16} />
              {settingsText.addConnection}
            </Button>
          </div>
        )}
        {!activePanel && models.value.error && <Notice>{models.value.error}</Notice>}
        <Dialog
          open={!!activePanel}
          onOpenChange={(open) => {
            if (open || busy.value) return;
            if (formDirty.value) setDiscard(true);
            else closePanel();
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            id={`${keyErrorId}-dialog`}
            className={`model-connection-dialog${activePanel?.type === 'providers' ? ' model-provider-dialog' : ''}`}
            finalFocus={() => (trigger.value?.isConnected ? trigger.value : false)}
          >
            <DialogTitle tabindex={-1} className="model-dialog-title">
              {panelProvider && <ModelProviderLogo provider={panelProvider} size={24} />}
              {activePanel?.type === 'providers'
                ? settingsText.addConnection
                : activePanel?.type === 'connect'
                  ? commonText.connectValue(String(modelProviderNames[activePanel.provider]))
                  : panelProvider
                    ? modelProviderNames[panelProvider]
                    : commonText.connections}
            </DialogTitle>
            {activePanel?.type === 'providers' && (
              <>
                <SearchField
                  placeholder={commonText.searchProviders}
                  aria-label={commonText.searchProviders}
                  value={providerSearch.value}
                  onInput={(event) => {
                    providerSearch.value = event.target.value;
                  }}
                  onClear={() => {
                    providerSearch.value = '';
                  }}
                />
                <div class="model-provider-options" aria-label={settingsText.modelProviders}>
                  {listedProviders.map((provider) => (
                    <button
                      type="button"
                      class="model-provider-option"
                      key={provider}
                      onClick={() => startConnection(provider)}
                    >
                      <ModelProviderLogo provider={provider} size={22} />
                      <span>
                        <strong>{modelProviderNames[provider]}</strong>
                        <span>{providerDescription(provider)}</span>
                      </span>
                      <Plus size={16} />
                    </button>
                  ))}
                  {!listedProviders.length && (
                    <p class="model-empty" role="status">
                      {settingsText.noMatchingProviders}
                    </p>
                  )}
                </div>
              </>
            )}
            {activePanel?.type === 'manage' && (
              <>
                <div class="model-accounts">
                  {connections
                    .filter((connection) => connection.provider === activePanel.provider)
                    .map((connection) => (
                      <div class="model-connection" key={connection.id}>
                        <div class="model-connection-label">
                          <ModelConnectionAvatar connection={connection} />
                          <div class="model-connection-identity">
                            <strong>{connectionName(connection, true)}</strong>
                            <span
                              class={`model-connection-meta ${connection.issue ? 'reconnect' : connection.status}`}
                            >
                              {connection.managed
                                ? settingsText.serverSettings
                                : connection.method === 'subscription'
                                  ? modelSource(connection)
                                  : connection.method === 'oauth'
                                    ? settingsText.connectedWithSignIn
                                    : usesServerAddress(connection.provider)
                                      ? settingsText.modelServer
                                      : commonText.apiKey}
                              {connection.status === 'reconnect'
                                ? settingsText.needsAttention2
                                : connection.issue
                                  ? settingsText.lastRequestFailed
                                  : connection.status === 'loading'
                                    ? settingsText.modelsNotLoaded
                                    : ''}
                            </span>
                            {connection.issue?.reason &&
                              (() => {
                                const failure = describeModelFailure(connection.issue.reason);
                                return failure ? (
                                  <div class="model-connection-meta reconnect">
                                    <ModelFailureInline failure={failure} />
                                  </div>
                                ) : (
                                  <span class="model-connection-meta reconnect">
                                    {connection.issue.reason}
                                  </span>
                                );
                              })()}
                            {connection.managed && (
                              <span class="model-connection-meta">
                                {settingsText.toRemoveItDelete}
                                <code>{serverSetting(connection.provider)}</code>{' '}
                                {settingsText.fromTheServerSettingsThenApplyThe}
                              </span>
                            )}
                            {data.selection?.connectionId === connection.id && (
                              <span class="model-connection-meta model-connection-selected">
                                {settingsText.currentModel}{' '}
                                {connection.models.find(
                                  (model) => model.id === data.selection?.modelId,
                                )?.name ?? data.selection.modelId}
                              </span>
                            )}
                          </div>
                        </div>
                        <div class="model-service-actions">
                          {data.selection?.connectionId === connection.id && available && (
                            <ModelPicker
                              appearance="quiet"
                              label={settingsText.changeModel}
                              manageConnections={false}
                            />
                          )}
                          {connection.status === 'reconnect' && !connection.managed && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={busy.value}
                              onClick={() =>
                                startConnection(
                                  connection.provider,
                                  connection.method !== 'api_key' ? connection.id : undefined,
                                )
                              }
                            >
                              {connection.method !== 'api_key'
                                ? commonText.reconnect
                                : usesServerAddress(connection.provider)
                                  ? settingsText.addServer
                                  : settingsText.addKey}
                            </Button>
                          )}
                          {(connection.status === 'connected' ||
                            connection.status === 'loading' ||
                            (connection.managed && connection.status === 'reconnect')) && (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              disabled={busy.value}
                              onClick={() =>
                                void models.value.change(
                                  `/api/models/connections/${connection.id}/refresh`,
                                  'POST',
                                )
                              }
                            >
                              {connection.status === 'connected'
                                ? settingsText.reloadModels
                                : connection.status === 'loading'
                                  ? commonText.loadModels
                                  : commonText.tryAgain}
                            </Button>
                          )}
                          {!connection.managed && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon"
                              title={settingsText.removeConnection}
                              aria-label={commonText.removeValue(
                                String(connectionName(connection)),
                              )}
                              disabled={busy.value}
                              onClick={() =>
                                void models.value
                                  .change(`/api/models/connections/${connection.id}`, 'DELETE')
                                  .then((saved) => {
                                    if (saved) manageAdd.value?.focus();
                                  })
                              }
                            >
                              <Trash2 size={16} />
                            </Button>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
                <div class="model-dialog-actions">
                  <Button
                    elementRef={manageAdd}
                    type="button"
                    variant="secondary"
                    size="sm"
                    disabled={busy.value}
                    onClick={() => startConnection(activePanel.provider)}
                  >
                    <Plus size={16} />
                    {settingsText.addConnection}
                  </Button>
                </div>
              </>
            )}
            {activePanel?.type === 'connect' && !flow.value.signIn && (
              <>
                {!keyForm.value && offersSignIn(activePanel.provider) ? (
                  <div class="model-connect-methods">
                    <p>{providerDescription(activePanel.provider)}</p>
                    <Button
                      type="button"
                      disabled={busy.value}
                      onClick={() =>
                        void flow.value.connect(
                          activePanel.provider as SignInModelProvider,
                          activePanel.connectionId,
                        )
                      }
                    >
                      {activePanel.connectionId
                        ? commonText.reconnect
                        : activePanel.provider === 'openai'
                          ? commonText.signInWithChatgpt
                          : activePanel.provider === 'anthropic'
                            ? commonText.signInWithClaude
                            : commonText.signInWithOpenrouter}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy.value}
                      onClick={() => {
                        keyForm.value = true;
                      }}
                    >
                      <KeyRound size={16} />
                      {settingsText.useAnApiKey}
                    </Button>
                  </div>
                ) : (
                  <form
                    class="model-key-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void saveKey();
                    }}
                  >
                    {usesServerAddress(activePanel.provider) && (
                      <Field label={commonText.serverAddress}>
                        <Input
                          inputmode="url"
                          value={url.value}
                          required
                          maxlength={2000}
                          placeholder={
                            activePanel.provider === 'bifrost'
                              ? settingsText.gatewayExample
                              : localServerAddress
                          }
                          autocomplete="off"
                          spellcheck={false}
                          autofocus
                          disabled={busy.value}
                          onInput={(event) => {
                            url.value = event.target.value;
                          }}
                        />
                      </Field>
                    )}
                    <CloudKeyFields
                      provider={activePanel.provider}
                      value={settings.value}
                      workspaces={models.value.workspaces}
                      showWorkspace={Boolean(keySubmissionError.value)}
                      onChange={(next) => {
                        setSettings(next);
                        models.value.setError('');
                      }}
                      disabled={busy.value}
                    />
                    <Field
                      label={
                        usesServerAddress(activePanel.provider)
                          ? settingsText.apiKeyOptional
                          : commonText.apiKey
                      }
                    >
                      <Input
                        type="password"
                        value={key.value}
                        required={!usesServerAddress(activePanel.provider)}
                        minlength={usesServerAddress(activePanel.provider) ? undefined : 8}
                        maxlength={32000}
                        autocomplete="off"
                        spellcheck={false}
                        disabled={busy.value}
                        aria-invalid={!!keyError.value}
                        aria-describedby={keyError.value ? keyErrorId : undefined}
                        onInput={(event) => {
                          key.value = event.target.value;
                          setSettings((current) => ({
                            ...current,
                            workspaceId: '',
                          }));
                          models.value.setWorkspaces([]);
                          models.value.setError('');
                        }}
                      />
                    </Field>
                    {keyError.value && (
                      <div id={keyErrorId}>
                        <Notice>{keyError.value}</Notice>
                      </div>
                    )}
                    {!usesServerAddress(activePanel.provider) && (
                      <ModelKeyHelp provider={activePanel.provider} />
                    )}
                    {usesServerAddress(activePanel.provider) && (
                      <p class="model-key-note">{settingsText.nodAlsoUsesThisModelToCheck}</p>
                    )}
                    <div class="model-dialog-actions">
                      <Button
                        type="button"
                        variant="ghost"
                        disabled={busy.value}
                        onClick={closePanel}
                      >
                        {commonText.cancel}
                      </Button>
                      <Button type="submit" disabled={busy.value || !canSaveKey.value}>
                        {models.value.busy
                          ? commonText.saving
                          : modelProviderInfo[activePanel.provider].catalog === 'bundled'
                            ? commonText.saveKey
                            : commonText.connect}
                      </Button>
                    </div>
                  </form>
                )}
              </>
            )}
            {flow.value.signIn && (
              <div class="model-sign-in">
                <p>
                  {flow.value.signIn.url
                    ? settingsText.finishSignInInYourBrowser
                    : settingsText.connectingThroughClaudeCodeIfItOpens}
                </p>
                <div class="model-service-actions">
                  {flow.value.signIn.url && (
                    <Button type="button" variant="secondary" size="sm" onClick={flow.value.reopen}>
                      {commonText.openSignIn}
                      <ExternalLink size={16} />
                    </Button>
                  )}
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={flow.value.pending || models.value.busy}
                    onClick={() =>
                      void flow.value.cancel().then((done) => {
                        if (done) callback.value = '';
                      })
                    }
                  >
                    {commonText.cancelSignIn}
                  </Button>
                </div>
                {flow.value.signIn.url && flow.value.signIn.provider !== 'anthropic' && (
                  <details class="model-details">
                    <summary>{settingsText.browserDidntReturnToNod}</summary>
                    <form
                      onSubmit={(event) => {
                        event.preventDefault();
                        void flow.value.complete(callback.value);
                      }}
                    >
                      <Field label={commonText.callbackUrl}>
                        <Input
                          value={callback.value}
                          autocomplete="off"
                          disabled={models.value.busy}
                          onInput={(event) => {
                            callback.value = event.target.value;
                          }}
                          required
                          type="url"
                        />
                      </Field>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={models.value.busy || !callback.value.trim()}
                      >
                        {commonText.completeSignIn}
                      </Button>
                    </form>
                  </details>
                )}
              </div>
            )}
            {models.value.error &&
              !(
                activePanel?.type === 'connect' &&
                keyForm.value &&
                !flow.value.signIn &&
                keyError.value
              ) &&
              !manageRefreshShown && <Notice>{models.value.error}</Notice>}
          </DialogContent>
        </Dialog>
        <AlertDialog open={discard.value} onOpenChange={setDiscard}>
          <DialogContent
            aria-describedby={`${keyErrorId}-discard`}
            className="model-discard-dialog"
          >
            <DialogTitle>{settingsText.discardConnectionDetails}</DialogTitle>
            <p id={`${keyErrorId}-discard`} class="model-intro">
              {settingsText.theseDetailsHaventBeenSaved}
            </p>
            <div class="model-dialog-actions">
              <Button type="button" variant="secondary" onClick={() => setDiscard(false)}>
                {commonText.keepEditing}
              </Button>
              <Button type="button" onClick={closePanel}>
                {settingsText.discard}
              </Button>
            </div>
          </DialogContent>
        </AlertDialog>
      </div>
    );
  };
});
export interface ModelTarget {
  title: string;
  value: ModelRoute | null;
  defaults: Array<{
    value: 'light' | null;
    label: string;
    model: ModelSelection | null;
  }>;
  usage?: WorkUsage;
  save(value: ModelRoute | null): Promise<true | string>;
}
function tokenPrice(pricing: ModelChoice['pricing']) {
  return pricing === 'variable'
    ? settingsText.priceVaries
    : !pricing
      ? settingsText.priceUnavailable
      : pricing.input === 0 && pricing.output === 0
        ? settingsText.freeTokens
        : `${modelPrice.format(pricing.input)} in · ${modelPrice.format(pricing.output)} out / 1M`;
}
export function workPrice(usage: WorkUsage | undefined, model: ModelChoice | undefined) {
  const spent = usage ? usage.agentUsd + usage.otherUsd : 0;
  if (!usage || spent <= 0 || !model) return null;
  if (canReuseWorkCost(usage, model.id, model.pricing)) return money(spent);
  const value = repriceUsd(usage, model.pricing, model.audio);
  return value === null ? settingsText.noPrice : `≈ ${money(value)}`;
}
export const ModelPicker = defineView(function ModelPicker(props: {
  manageConnections?: boolean;
  surface?: 'settings' | 'onboarding';
  label?: string;
  target?: ModelTarget;
  usage?: WorkUsage;
  appearance?: 'button' | 'statement' | 'quiet';
}) {
  const manageConnections = computed(() => props.manageConnections ?? true);
  const surface = computed(() => props.surface ?? 'settings');
  const appearance = computed(() => props.appearance ?? 'button');
  const models = useModels();
  const saving = shallowRef(false);

  const targetError = shallowRef('');

  const busy = computed(() => models.value.busy || saving.value);
  const usage = computed(() => (props.target ? props.target.usage : props.usage));
  const pricedUsage = computed(() =>
    Boolean(usage.value && usage.value.agentUsd + usage.value.otherUsd > 0),
  );
  const open = shallowRef(false);
  const setOpen = setter(open);
  const manage = shallowRef(false);
  const setManage = setter(manage);
  const search = shallowRef('');
  const setSearch = setter(search);
  const provider = shallowRef('all');
  const setProvider = setter(provider);
  const height = shallowRef(300);

  const trigger = shallowRef<HTMLButtonElement | null>(null);
  const searchInput = shallowRef<HTMLInputElement | null>(null);
  const results = shallowRef<HTMLDivElement | null>(null);
  const selected = computed(() =>
    props.target
      ? props.target.value && props.target.value !== 'light'
        ? props.target.value
        : (props.target.defaults.find((item) => item.value === props.target?.value)?.model ??
          undefined)
      : models.value.data?.selection,
  );
  const connection = computed(() =>
    models.value.data?.connections.find((item) => item.id === selected.value?.connectionId),
  );
  const model = computed(() =>
    connection.value?.models.find((item) => item.id === selected.value?.modelId),
  );
  const sourceDescription = computed(() =>
    connection.value
      ? [
          ...new Set([
            modelProviderNames[connection.value.provider],
            connectionName(connection.value),
          ]),
        ].join(' · ')
      : '',
  );
  const connections = computed(() =>
    (models.value.data?.connections ?? []).filter((source) => source.status === 'connected'),
  );
  const available = computed(() =>
    connections.value.flatMap((source) =>
      source.models
        .filter((item) => !props.target || !item.audio)
        .map((item) => ({
          source,
          item,
          recommended: item.id === recommendedModel(source)?.id,
          key: `${source.id}:${item.id}`,
        })),
    ),
  );
  const current = shallowRef(available.value);
  const canChoose = computed(() => available.value.length > 0);
  const words = computed(() => search.value.trim().toLowerCase().split(/\s+/).filter(Boolean));
  const choices = computed(() =>
    available.value
      .filter(
        ({ source, item }) =>
          (provider.value === 'all' || source.provider === provider.value) &&
          words.value.every((word) =>
            `${item.name} ${item.id} ${source.label} ${source.keyEnding ?? ''} ${modelProviderNames[source.provider]} ${modelSource(source)}`
              .toLowerCase()
              .includes(word),
          ),
      )
      .sort(
        (a, b) =>
          Number(b.recommended) - Number(a.recommended) || a.item.name.localeCompare(b.item.name),
      ),
  );
  const groups = computed(() =>
    connections.value
      .map((source) => ({
        source,
        choices: choices.value.filter((choice) => choice.source.id === source.id),
      }))
      .filter((group) => group.choices.length),
  );
  const enabled = computed(() =>
    groups.value
      .flatMap((group) => group.choices)
      .filter(({ item }) => !item.audio || item.textModelName),
  );
  const leading = computed(() =>
    props.target && !words.value.length && provider.value === 'all'
      ? props.target.defaults.map((item) => ({
          ...item,
          key: item.value ?? 'same',
        }))
      : [],
  );
  const enabledKeys = computed(() => [
    ...leading.value.map(({ key }) => key),
    ...enabled.value.map(({ key }) => key),
  ]);
  const selectedKey = computed(() =>
    props.target
      ? props.target.value === 'light'
        ? 'light'
        : props.target.value
          ? `${props.target.value.connectionId}:${props.target.value.modelId}`
          : 'same'
      : selected.value
        ? `${selected.value.connectionId}:${selected.value.modelId}`
        : '',
  );
  const describe = (choice: ModelSelection | null) => {
    const source = models.value.data?.connections.find((item) => item.id === choice?.connectionId);
    return {
      source,
      model: source?.models.find((item) => item.id === choice?.modelId),
    };
  };
  onChanges(
    () => [search.value, provider.value, open.value],
    () => {
      if (results.value) results.value.scrollTop = 0;
    },
  );
  return () => {
    current.value = available.value;
    async function choose(key: string) {
      if (busy.value) return;
      if (props.target) {
        const fixed = props.target.defaults.find((item) => (item.value ?? 'same') === key);
        const choice = current.value.find((value) => value.key === key);
        if (!fixed && !choice) return;
        saving.value = true;
        targetError.value = '';
        const saved = await props.target
          .save(fixed ? fixed.value : modelSelection(choice!.source, choice!.item.id))
          .finally(() => {
            saving.value = false;
          });
        if (saved === true) setOpen(false);
        else targetError.value = saved;
        return;
      }
      const choice = current.value.find((value) => value.key === key);
      if (!choice || (choice.item.audio && !choice.item.textModelName)) return;
      const capture = analyticsForCurrentSession();
      if (
        await models.value.change(
          '/api/models/selection',
          'PUT',
          modelSelection(choice.source, choice.item.id),
        )
      ) {
        capture('model_selected', {
          provider: choice.source.provider in modelProviderNames ? choice.source.provider : 'other',
          entry: surface.value,
          recommended: choice.recommended,
          source: 'picker',
        });
        setOpen(false);
      } else
        capture('ui_error', {
          area: 'models',
          action: 'save',
        });
    }
    let optionIndex = 0;
    const openPicker = () => {
      targetError.value = '';
      setSearch('');
      setProvider('all');
      models.value.setError('');
      height.value = Math.min(
        420,
        Math.max(
          156,
          (available.value.length + (props.target?.defaults.length ?? 0)) * 38 +
            connections.value.length * 38 +
            12,
        ),
      );
      canChoose.value ? setOpen(true) : setManage(true);
    };
    const modelLabel = model.value
      ? [model.value.name, sourceDescription.value].join(', ')
      : settingsText.notAvailable;
    const triggerLabel = [
      props.label && props.label !== model.value?.name ? props.label : undefined,
      props.target || model.value
        ? `${props.target?.title ?? settingsText.chooseModel}: ${modelLabel}`
        : canChoose.value
          ? settingsText.chooseAModel
          : settingsText.connectAModel,
    ]
      .filter(Boolean)
      .join(', ');
    const triggerTitle = model.value
      ? `${model.value.name} · ${sourceDescription.value}${model.value.audio ? ` · ${model.value.textModelName ? `Text support: ${model.value.textModelName}` : settingsText.textModelUnavailable}` : ''}`
      : undefined;
    const Wrapper = appearance.value === 'statement' ? 'span' : 'div';
    return (
      <Wrapper
        class={
          appearance.value === 'statement' ? 'model-picker model-picker-inline' : 'model-picker'
        }
      >
        {appearance.value === 'statement' ? (
          <button
            ref={trigger}
            type="button"
            class="statement-value"
            disabled={models.value.loading}
            onClick={openPicker}
            aria-label={triggerLabel}
            title={triggerTitle}
          >
            {props.label ?? model.value?.name ?? settingsText.chooseAModel}
          </button>
        ) : (
          <Button
            elementRef={trigger}
            type="button"
            variant={props.label && appearance.value !== 'quiet' ? 'secondary' : 'ghost'}
            size="sm"
            className="model-picker-trigger"
            disabled={models.value.loading}
            onClick={openPicker}
            aria-label={triggerLabel}
            title={triggerTitle}
          >
            {props.label ?? (
              <>
                <span class="model-picker-name">
                  {model.value?.name ??
                    (canChoose.value ? settingsText.chooseAModel : settingsText.connectAModel)}
                </span>
                {model.value ? <ChevronDown size={12} /> : <Plus size={16} />}
              </>
            )}
          </Button>
        )}
        {(!props.target || appearance.value !== 'statement') &&
          surface.value === 'settings' &&
          model.value &&
          connection.value?.status === 'reconnect' && (
            <a class="model-needs-reconnect" href="/settings/models">
              {settingsText.reconnectIn}
              {appPages['/settings/models']}
            </a>
          )}
        <Dialog
          open={open.value}
          onOpenChange={(value) => {
            if (!busy.value) setOpen(value);
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            className="model-picker-dialog"
            initialFocus={searchInput}
            finalFocus={() => (manage.value ? false : (trigger.value ?? false))}
          >
            <DialogTitle>{props.target?.title ?? settingsText.chooseAModel}</DialogTitle>
            <p class="field-hint">
              {props.target
                ? settingsText.appliesFromTheNextRun
                : settingsText.appliesToYourNextMessage}
            </p>
            <Autocomplete.Root value={search.value} onValueChange={setSearch}>
              <div class="model-picker-toolbar">
                <Autocomplete.Input
                  elementRef={searchInput}
                  render={
                    <SearchField
                      onClear={() => {
                        setSearch('');
                        searchInput.value?.focus();
                      }}
                    />
                  }
                  placeholder={settingsText.searchModelsOrAccounts}
                  aria-label={settingsText.searchModelsOrAccounts}
                  onKeydown={(event) => {
                    if (
                      event.key !== 'Enter' ||
                      event.isComposing ||
                      (event.currentTarget as HTMLElement).hasAttribute('aria-activedescendant')
                    )
                      return;
                    event.preventDefault();
                    event.stopPropagation();
                    const key = enabledKeys.value.includes(selectedKey.value)
                      ? selectedKey.value
                      : enabledKeys.value[0];
                    if (key) void choose(key);
                  }}
                />
                <SearchPicker
                  className="model-provider-filter"
                  value={provider.value}
                  onChange={setProvider}
                  disabled={busy.value}
                  options={[
                    {
                      value: 'all',
                      label: commonText.allProviders,
                    },
                    ...Array.from(new Set(connections.value.map((source) => source.provider))).map(
                      (value) => ({
                        value,
                        label: modelProviderNames[value],
                      }),
                    ),
                  ]}
                  labels={{
                    choose: settingsText.filterModelProviders,
                    search: settingsText.searchModelProviders,
                    placeholder: commonText.searchProviders,
                    clear: settingsText.clearProviderSearch,
                    list: settingsText.modelProviders,
                    empty: settingsText.noMatchingProviders2,
                  }}
                />
              </div>
              <div
                ref={results}
                class="model-options"
                aria-busy={busy.value}
                style={
                  {
                    '--model-results-height': `${height.value}px`,
                  } as CSSProperties
                }
              >
                {(!!leading.value.length || !!groups.value.length) && (
                  <Autocomplete.List role="listbox" aria-label={settingsText.availableModels}>
                    {!!leading.value.length && (
                      <Autocomplete.Group
                        class="model-option-group"
                        aria-label={settingsText.defaults}
                      >
                        {leading.value.map((item) => {
                          const { source, model: chosen } = describe(item.model);
                          const price = workPrice(usage.value, chosen);
                          return (
                            <Autocomplete.Item
                              key={item.key}
                              value={item.key}
                              index={optionIndex++}
                              aria-selected={selectedKey.value === item.key}
                              class="model-option model-option-default"
                              disabled={busy.value}
                              onClick={() => void choose(item.key)}
                            >
                              <span class="model-option-copy">
                                <span class="model-option-heading">
                                  <strong>{item.label}</strong>
                                </span>
                                <span class="model-option-detail">
                                  {chosen && source
                                    ? `${chosen.name} · ${modelProviderNames[source.provider]}`
                                    : settingsText.noModelAvailable}
                                </span>
                              </span>
                              <span class="model-option-capabilities" />
                              {price && (
                                <span
                                  class="model-option-price"
                                  aria-label={settingsText.priceOver30Days(String(price))}
                                >
                                  {price}
                                </span>
                              )}
                              <span class="model-option-status" aria-hidden="true">
                                {selectedKey.value === item.key && <Check size={15} />}
                              </span>
                            </Autocomplete.Item>
                          );
                        })}
                      </Autocomplete.Group>
                    )}
                    {groups.value.map(({ source, choices: group }) => (
                      <Autocomplete.Group key={source.id} class="model-option-group">
                        <Autocomplete.GroupLabel class="model-option-group-heading">
                          <ModelProviderLogo provider={source.provider} />
                          <strong>{modelProviderNames[source.provider]}</strong>
                          <span>{connectionName(source, true)}</span>
                        </Autocomplete.GroupLabel>
                        {group.map(({ item, key, recommended }) => {
                          const price = pricedUsage.value
                            ? workPrice(usage.value, item)
                            : props.target || listsPrices(source.provider)
                              ? tokenPrice(item.pricing)
                              : null;
                          return (
                            <Autocomplete.Item
                              key={key}
                              value={key}
                              index={optionIndex++}
                              aria-selected={selectedKey.value === key}
                              class="model-option"
                              disabled={busy.value || (item.audio && !item.textModelName)}
                              onClick={() => void choose(key)}
                            >
                              <span class="model-option-copy">
                                <span class="model-option-heading">
                                  <strong>{item.name}</strong>
                                  {recommended && (
                                    <span class="model-option-recommended">
                                      {commonText.recommended}
                                    </span>
                                  )}
                                </span>
                                {source.provider === 'google' && item.id === 'gemini-4-argon' && (
                                  <span class="model-option-detail">
                                    {settingsText.requiresPaidApiAccess}
                                  </span>
                                )}
                                {source.provider === 'google' && item.id === 'gemini-3.8-flash' && (
                                  <span class="model-option-detail">
                                    {settingsText.lowerCostLimitedFreeAccess}
                                  </span>
                                )}
                                {item.audio && (
                                  <span class="model-option-detail">
                                    {item.textModelName
                                      ? settingsText.textSupportTextmodelname(
                                          String(item.textModelName),
                                        )
                                      : settingsText.textModelUnavailable}
                                  </span>
                                )}
                              </span>
                              <span class="model-option-capabilities">
                                {item.images && (
                                  <Tooltip content={settingsText.readsImages}>
                                    <span role="img" aria-label={settingsText.readsImages}>
                                      <FileImage size={14} />
                                    </span>
                                  </Tooltip>
                                )}
                                {item.audio && (
                                  <Tooltip content={settingsText.audioInput}>
                                    <span role="img" aria-label={settingsText.audioInput}>
                                      <FileAudio size={14} />
                                    </span>
                                  </Tooltip>
                                )}
                                {item.efforts.some((effort) => effort !== 'off') && (
                                  <Tooltip content={settingsText.extraThinking}>
                                    <span role="img" aria-label={settingsText.extraThinking}>
                                      <Brain size={14} />
                                    </span>
                                  </Tooltip>
                                )}
                              </span>
                              {price && (
                                <span
                                  class="model-option-price"
                                  aria-label={
                                    pricedUsage.value
                                      ? settingsText.priceOver30Days(String(price))
                                      : settingsText.priceTokensInUsDollars(String(price))
                                  }
                                >
                                  {price}
                                </span>
                              )}
                              <span class="model-option-status" aria-hidden="true">
                                {selectedKey.value === key && <Check size={15} />}
                              </span>
                            </Autocomplete.Item>
                          );
                        })}
                      </Autocomplete.Group>
                    ))}
                  </Autocomplete.List>
                )}
                {!choices.value.length && (
                  <div class="model-picker-empty" role="status">
                    <span>{settingsText.noMatchingModels}</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setSearch('');
                        setProvider('all');
                        searchInput.value?.focus();
                      }}
                    >
                      {commonText.clearFilters}
                    </Button>
                  </div>
                )}
              </div>
            </Autocomplete.Root>
            <div class="model-picker-footer">
              <span role="status">
                {choices.value.length}{' '}
                {choices.value.length === 1 ? settingsText.model : settingsText.models}
                {pricedUsage.value
                  ? settingsText.pricesShowTheLast30DaysOf
                  : props.target
                    ? settingsText.pricesInUsdPerMillionTokens
                    : connections.value.some((source) => listsPrices(source.provider))
                      ? settingsText.routerPricesInUsdRatesCanVary
                      : ''}
              </span>
              {manageConnections.value && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    setManage(true);
                  }}
                >
                  <SlidersHorizontal size={15} />
                  {settingsText.manageConnections}
                </Button>
              )}
            </div>
            {(targetError.value || models.value.error) && (
              <Notice>{targetError.value || models.value.error}</Notice>
            )}
          </DialogContent>
        </Dialog>
        <Dialog open={manage.value} onOpenChange={setManage}>
          <DialogContent
            aria-describedby={undefined}
            className="model-settings-dialog"
            finalFocus={() => trigger.value ?? false}
          >
            <DialogTitle>{commonText.models}</DialogTitle>
            <ModelSettings />
          </DialogContent>
        </Dialog>
      </Wrapper>
    );
  };
});
