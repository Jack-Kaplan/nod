import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { nextTick, watch, shallowRef, computed, Fragment, defineAsyncComponent } from 'vue';

import {
  defineView,
  setter,
  onMount,
  onChanges,
  onEachRender,
  teleport,
  ComponentProps,
  Suspense,
} from '../lib/view';

import { Tooltip } from '../design/tooltip';
import { ResetChat } from '../components/reset-chat';
import { ArrowDown, Check, CornerUpLeft, LoaderCircle, Repeat, Route } from '../design/icons';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
const TraceDrawer = defineAsyncComponent(() =>
  import('../components/trace-drawer').then((m) => m.TraceDrawer),
);
import type {
  Activity,
  AppState,
  Artifact,
  Connection,
  Message,
  MessageHistoryPage,
  SubmitMessageResponse,
} from '../../shared/contracts';
import type { SuggestedTask, TaskSuggestions } from '../../shared/onboarding';
import type { TrustView } from '../../shared/trust';
import { describeModelFailure } from '../../shared/model-quota';
import { appPages } from '../../shared/app-links';
import { choiceAnswerText, type QuestionAnswer } from '../../shared/answer-choices';
import { AnswerChoices } from '../components/answer-choices';
import { integrationMetadata, integrationServices } from '../../shared/integrations';
import { moreIdeasLead, senderApps, senderOfferClose } from '../../shared/sender-apps';
import { reconnectable } from '../../shared/onboarding';
import { SignInActions, signInIssue } from '../components/connect-row';
import { useAppSignIn } from '../hooks/use-app-sign-in';
import { navigate } from '../lib/navigation';
import { presentationChoices, presentationText } from '../../shared/presentation';
import { classifyVerificationReply, securityCodeIn } from '../../shared/verification-code';
import { ChatTools } from '../components/chat-tools';
import { ServiceLogo } from '../components/service-logo';
import { Composer, type ComposerHandle, type ComposerSendResult } from '../components/composer';
import type { Bot } from '../lib/bots';
import { MessageBubble, WorkLabel, type MessageWork } from '../components/message';
import { conversationFiles } from '../components/attachment-card';
import { ArtifactWorkspace } from '../components/artifact-drawer';
import { PrivateEntryWorkspace } from '../components/private-entry';
import { PhoneOfferCard } from '../components/phone-offer';
import { BrandMark } from '../components/brand';
import { BotAvatar, NodAvatar } from '../components/bot-avatar';
import { FeedbackLauncher } from '../components/feedback-discovery';
import { Button, Notice } from '../design/ui';
import type { ModelSelection } from '../../shared/models';
import { desktopSettingsAvailable } from '../lib/desktop';
import { usePageData } from '../hooks/use-page-data';
import { api, apiResponse, ApiError, errorMessage, post, responseError } from '../lib/api';
import { analyticsForCurrentSession, captureAnalytics } from '../lib/analytics';
import {
  collapseScreenshotMessages,
  mergeMessages,
  messagesAreGrouped,
  suggestedTaskStatus,
} from '../lib/chat-messages';
import { formatDayLabel, isSameDay, useDateFormat } from '../lib/date-format';
import { Rise } from '../components/motion';
import { LiveLine } from '../components/live-line';
import { TaskChip } from '../components/task-stack';
import { recordingSource } from '../lib/recording';
import { money } from '../lib/money';
import type { ImagePreview } from '../components/attachment-images';
import { reuseFile } from '../components/file-actions';
import { ownedArtifactUrl } from '../lib/attachment-url';
import {
  hasUnreadHistory,
  loadUnreadChatBoundary,
  unreadChatMessageIds,
  type ChatReadCursor,
} from '../lib/chat-unread';
type ComposerReply = NonNullable<Message['replyTo']> & {
  answerQuestion?: true;
  from?: string;
};
type UnreadVisit = {
  ownerId: string;
  threadId: string;
  hiddenCount: number;
  cursor: ChatReadCursor | null;
  messages: Message[];
  hasEarlier: boolean;
  messageId?: string | null;
};
function verificationFailure(
  status: SubmitMessageResponse['verificationStatus'],
  ambiguous: boolean,
) {
  if (ambiguous) return chatText.moreThanOnePaymentNeedsASecurityCode;
  if (status === 'unavailable') return chatText.theResultCouldNotBeConfirmedCheckThe;
  return chatText.theSecurityCodeCouldNotBeConfirmedCheck;
}
function scrollBehavior(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
}
function scrollPosition(element: HTMLElement | null) {
  const viewport = element?.getBoundingClientRect();
  const anchor =
    element &&
    Array.from(element.querySelectorAll<HTMLElement>('[data-message-id]')).find(
      (message) => message.getBoundingClientRect().bottom > viewport!.top,
    );
  return {
    top: element?.scrollTop ?? 0,
    id: anchor?.dataset.messageId,
    offset: anchor && viewport ? anchor.getBoundingClientRect().top - viewport.top : 0,
  };
}
function restoreScrollPosition(element: HTMLElement, position: ReturnType<typeof scrollPosition>) {
  const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-message-id]')).find(
    (message) => message.dataset.messageId === position.id,
  );
  if (anchor)
    element.scrollTop +=
      anchor.getBoundingClientRect().top - element.getBoundingClientRect().top - position.offset;
  else element.scrollTop = position.top;
}
function positionInView(element: HTMLElement, position: ReturnType<typeof scrollPosition>) {
  const anchor = Array.from(element.querySelectorAll<HTMLElement>('[data-message-id]')).find(
    (message) => message.dataset.messageId === position.id,
  );
  if (!anchor) return Math.abs(element.scrollTop - position.top) < element.clientHeight / 2;
  const viewport = element.getBoundingClientRect();
  const rect = anchor.getBoundingClientRect();
  return rect.bottom > viewport.top && rect.top < viewport.bottom;
}
function atOrBefore(
  message: Pick<Message, 'id' | 'createdAt'>,
  boundary: Pick<Message, 'id' | 'createdAt'>,
) {
  const difference = Date.parse(message.createdAt) - Date.parse(boundary.createdAt);
  return difference < 0 || (difference === 0 && message.id <= boundary.id);
}
function Welcome() {
  return (
    <div class="welcome">
      <NodAvatar size="xl" ground pokeable paused />
      <h2>{commonText.whatsOnYourMind}</h2>
    </div>
  );
}
function WorkingAvatar({ chat }: { chat?: Bot }) {
  return chat ? (
    <BotAvatar name={chat.name} avatar={chat.avatar} size="md" state="thinking" />
  ) : (
    <NodAvatar size="md" state="thinking" />
  );
}
function Working({
  bot,
  items = [],
  label,
  sending = false,
  writing = false,
  quiet = true,
  routed,
}: {
  bot?: Bot;
  items?: Activity[];
  label?: string;
  sending?: boolean;
  writing?: boolean;
  quiet?: boolean;
  routed?: MessageWork;
}) {
  const found = items.find((item) => !item.background && !item.taskId);
  const chat = found?.doing === 'queued' ? undefined : found;
  const thinking = !writing && (Boolean(found) || sending);
  const receipt = items.some((item) => !item.background && !item.taskId && item.received)
    ? chatText.gotYourMessageIllReadItAfterThis
    : null;
  if (!thinking && !label && !receipt && routed)
    return (
      <div class="thinking">
        <WorkingAvatar chat={bot} />
        <div class="working-details">
          <WorkLabel work={routed} mark={false} />
        </div>
      </div>
    );
  if (!thinking && !label && !receipt && !found) return null;
  return (
    <div class="thinking" hidden={!thinking && !label && !receipt}>
      <WorkingAvatar chat={bot} />
      <div class="working-details">
        <div class="working-text">
          <div hidden={!thinking}>
            <LiveLine item={chat} quiet={quiet && thinking} clipped />
          </div>
          {!thinking && (
            <span class="live-line-current" role="status">
              {label ?? receipt}
            </span>
          )}
        </div>
        {thinking && receipt && (
          <span class="working-receipt" role="status">
            {receipt}
          </span>
        )}
      </div>
    </div>
  );
}
const SenderOffer = defineView(function SenderOffer(props: {
  apps: string[];
  standalone?: boolean;
}) {
  const connections = usePageData<Connection[]>('/api/apps');
  const catalog = usePageData<Connection[]>('/api/apps/catalog');
  const signIn = useAppSignIn(() => ({
    entry: 'suggestions',
    name: (slug) => senderApps[slug]?.name ?? slug,
    onSettled: () => void connections.value.refresh(),
    onSetup: (url) => navigate(url),
  }));
  return () => {
    const offered = connections.value.data
      ? props.apps
          .filter(
            (slug) =>
              Object.hasOwn(senderApps, slug) &&
              catalog.value.data?.some((entry) => entry.slug === slug) &&
              !connections.value.data!.some(
                (entry) =>
                  entry.slug === slug && entry.status === 'connected' && !entry.reconnectRequired,
              ),
          )
          .slice(0, 3)
      : [];
    if (!offered.length)
      return props.standalone ? null : <p class="task-bubble">{moreIdeasLead}</p>;
    const start = (slug: string) =>
      void signIn.value.connect({
        service: slug,
        connectionId: connections.value.data?.find(
          (item) => item.slug === slug && reconnectable(item),
        )?.connectionId,
      });
    const issue = signInIssue(signIn.value) || signIn.value.error;
    const content = (
      <>
        <p class="task-bubble">
          {!props.standalone && `${moreIdeasLead} `}
          {chatText.youAlsoGetEmailFrom}{' '}
          {offered.map((slug, index) => (
            <Fragment key={slug}>
              {index > 0 && (index === offered.length - 1 ? commonText.and : ', ')}
              <button
                type="button"
                class="sender-app"
                aria-label={commonText.connectValue(String(senderApps[slug]!.name))}
                disabled={Boolean(signIn.value.pending)}
                onClick={() => start(slug)}
              >
                <ServiceLogo
                  slug={slug}
                  logoUrl={catalog.value.data?.find((entry) => entry.slug === slug)?.logoUrl}
                  size={14}
                />
                {senderApps[slug]!.name}
              </button>
            </Fragment>
          ))}
          . {senderOfferClose(offered.length)}
        </p>
        {signIn.value.pending && signIn.value.service && (
          <SignInActions signIn={signIn.value} onRestart={() => start(signIn.value.service!)} />
        )}
        {issue && (
          <p class="sender-offer-issue" role="alert">
            {issue}
          </p>
        )}
      </>
    );
    return props.standalone ? (
      <article class="message message-assistant message-grouped" aria-label={commonText.nod}>
        <div class="task-suggestions">{content}</div>
      </article>
    ) : (
      content
    );
  };
});
const helperQuestion = chatText.whatShouldIHelpWithMost;
function HelperChoices({
  id,
  grouped,
  speakerName = 'Nod',
  suggestions,
  answered,
  disabled,
  onPick,
}: {
  id: string;
  grouped: boolean;
  speakerName?: string;
  suggestions: TaskSuggestions;
  answered: boolean;
  disabled: boolean;
  onPick(text: string, position: number): Promise<boolean>;
}) {
  const choices = {
    multiple: false,
    options: suggestions.tasks.map((task) => ({
      id: task.id,
      label: task.title,
    })),
  };
  return (
    <article
      class={`message message-assistant${grouped ? ' message-grouped' : ''}`}
      aria-label={speakerName}
      data-message-id={id}
      tabindex={-1}
    >
      <div class="task-suggestions">
        <p class="task-bubble">{suggestions.intro}</p>
        {!answered && (
          <AnswerChoices
            choices={choices}
            question={{
              id,
              text: helperQuestion,
            }}
            title={helperQuestion}
            disabled={disabled}
            track={false}
            onAnswer={(text, selection) =>
              onPick(
                text,
                'choiceIds' in selection
                  ? choices.options.findIndex((option) => option.id === selection.choiceIds[0])
                  : -1,
              )
            }
          />
        )}
      </div>
    </article>
  );
}
const TaskCards = defineView(function TaskCards(props: {
  id: string;
  grouped: boolean;
  suggestions: TaskSuggestions;
  connections: Connection[];
  status(task: SuggestedTask): 'idle' | 'working' | 'needs_you' | 'waiting' | 'sent' | 'done';
  disabled: boolean;
  onStart(task: SuggestedTask, position: number): void;
}) {
  const shown = shallowRef(false);

  onMount(() => {
    const frame = requestAnimationFrame(() => {
      shown.value = true;
    });
    return () => cancelAnimationFrame(frame);
  });
  return () => {
    const card = (task: SuggestedTask, index: number) => {
      const state = props.status(task);
      const connection = props.connections.find((entry) => entry.slug === task.source);
      const label =
        state === 'working'
          ? chatText.onIt
          : state === 'needs_you'
            ? chatText.waitingForYou
            : state === 'waiting'
              ? chatText.waiting2
              : state === 'sent'
                ? chatText.requestSent
                : task.kind === 'ongoing'
                  ? chatText.setUp
                  : commonText.done;
      return (
        <Rise key={task.id} show={shown.value} index={index} className="task-card-rise">
          <button
            type="button"
            class="task-card"
            data-state={state}
            disabled={props.disabled || state !== 'idle'}
            onClick={() => props.onStart(task, props.suggestions.tasks.indexOf(task))}
          >
            <span class="task-title">{task.title}</span>
            {(task.source !== 'web' || task.kind === 'ongoing' || state !== 'idle') && (
              <span class="task-meta">
                {task.source !== 'web' && (
                  <Tooltip
                    content={
                      task.source === 'telegram'
                        ? commonText.telegram
                        : integrationMetadata(task.source, connection).name
                    }
                  >
                    <span class="task-card-logo">
                      <ServiceLogo
                        slug={task.source}
                        logoUrl={
                          task.source === 'telegram' ? '/logos/telegram.svg' : connection?.logoUrl
                        }
                        connectionId={connection?.connectionId}
                        size={16}
                      />
                      <span class="sr-only">
                        {task.source === 'telegram'
                          ? commonText.telegram
                          : integrationMetadata(task.source, connection).name}
                      </span>
                    </span>
                  </Tooltip>
                )}
                {task.source !== 'web' && task.kind === 'ongoing' && (
                  <span class="task-dot" aria-hidden="true" />
                )}
                {task.kind === 'ongoing' && (
                  <>
                    <Repeat size={12} aria-hidden="true" />
                    {chatText.repeats}
                  </>
                )}
                {state !== 'idle' && (
                  <>
                    {(task.source !== 'web' || task.kind === 'ongoing') && (
                      <span class="task-dot" aria-hidden="true" />
                    )}
                    <span class="task-state">
                      {state === 'working' ? (
                        <LoaderCircle size={12} className="spin" aria-hidden="true" />
                      ) : state === 'done' || state === 'sent' ? (
                        <Check size={12} aria-hidden="true" />
                      ) : null}
                      {label}
                    </span>
                  </>
                )}
              </span>
            )}
          </button>
          <span class="sr-only" aria-live="polite">
            {state === 'idle' ? '' : `${task.title}: ${label}`}
          </span>
        </Rise>
      );
    };
    return (
      <article
        class={`message message-assistant${props.grouped ? ' message-grouped' : ''}`}
        aria-label={commonText.nod}
        data-message-id={props.id}
        tabindex={-1}
      >
        <div class="task-suggestions">
          <p class="task-bubble">{props.suggestions.intro}</p>
          <div class="task-cards">{props.suggestions.tasks.map(card)}</div>
          <Rise
            show={shown.value}
            index={props.suggestions.tasks.length}
            className="task-follow-up"
          >
            {props.suggestions.apps?.length ? (
              <SenderOffer apps={props.suggestions.apps} />
            ) : (
              <p class="task-bubble">{moreIdeasLead}</p>
            )}
          </Rise>
        </div>
      </article>
    );
  };
});
type MessageRowActions = {
  stopTask(taskId: string): Promise<void>;
  retry(message: Message): void;
  recover(useAlternative: boolean): void;
  choose(message: Message, value: string): Promise<boolean>;
  answer(message: Message, value: string, answer: QuestionAnswer): Promise<boolean | 'unavailable'>;
  dismiss(message: Message): Promise<boolean>;
  approve(message: Message, approved: boolean, label: string): Promise<boolean | 'unavailable'>;
  pass(message: Message): Promise<{
    botId: string;
    alreadySent: boolean;
  }>;
  reply(message: Message, quote?: string): void;
  openTask(taskId: string, messageId: string): void;
};
const MemoizedMessageRow = function MemoizedMessageRow({
  message,
  speakerName,
  replyFrom,
  workTitle,
  workStatus,
  workDone,
  workLive,
  workTaskId,
  workTaskMessageId,
  startedTask,
  startedTaskRunning,
  startedTaskAnswerId,
  approvalTaskId,
  taskStopped,
  answersDisabled,
  canRetry,
  recovery,
  chosenText,
  canChoose,
  canPass,
  canReply,
  codeRequest,
  pendingAudio,
  handoffPaused,
  connectedAppIds,
  arriving,
  grouped,
  handoff,
  actionsRef,
}: {
  message: Message;
  speakerName?: string;
  replyFrom?: string;
  workTitle?: string;
  workStatus?: MessageWork['status'];
  workDone?: boolean;
  workLive?: Activity;
  workTaskId?: string;
  workTaskMessageId?: string;
  startedTask?: NonNullable<AppState['tasks']>[number];
  startedTaskRunning: boolean;
  startedTaskAnswerId?: string;
  approvalTaskId?: string;
  taskStopped: boolean;
  answersDisabled: boolean;
  canRetry: boolean;
  recovery?: {
    tryAgain: boolean;
    alternative?: string;
    disabled: boolean;
  };
  chosenText?: string;
  canChoose: boolean;
  canPass: boolean;
  canReply: boolean;
  codeRequest: boolean;
  pendingAudio?: ImagePreview;
  handoffPaused: boolean;
  connectedAppIds?: ReadonlySet<string>;
  arriving: boolean;
  grouped: boolean;
  handoff: boolean;
  actionsRef: { value: MessageRowActions };
}) {
  const work: MessageWork | undefined =
    workTitle && workStatus
      ? {
          title: workTitle,
          status: workStatus,
          ...(workDone
            ? {
                done: true,
              }
            : {}),
          live: workLive,
          ...(workTaskId && workTaskMessageId
            ? {
                onOpen: () => actionsRef.value.openTask(workTaskId, workTaskMessageId),
              }
            : {}),
        }
      : undefined;
  return (
    <MessageBubble
      message={message}
      speakerName={speakerName}
      replyFrom={replyFrom}
      work={work}
      task={
        startedTask ? (
          <TaskChip
            task={startedTask}
            running={startedTaskRunning}
            answerId={startedTaskAnswerId}
          />
        ) : undefined
      }
      onStopTask={approvalTaskId ? () => actionsRef.value.stopTask(approvalTaskId) : undefined}
      taskStopped={taskStopped}
      answersDisabled={answersDisabled}
      onRetry={canRetry ? () => actionsRef.value.retry(message) : undefined}
      modelRecovery={
        recovery
          ? {
              ...(recovery.tryAgain
                ? {
                    tryAgain: () => actionsRef.value.recover(false),
                  }
                : {}),
              ...(recovery.alternative
                ? {
                    alternative: {
                      label: recovery.alternative,
                      use: () => actionsRef.value.recover(true),
                    },
                  }
                : {}),
              disabled: recovery.disabled,
            }
          : undefined
      }
      chosenText={chosenText}
      onChoose={canChoose ? (value) => actionsRef.value.choose(message, value) : undefined}
      onPass={canPass ? () => actionsRef.value.pass(message) : undefined}
      onAnswer={(value, answer) => actionsRef.value.answer(message, value, answer)}
      onDismiss={() => actionsRef.value.dismiss(message)}
      onApprove={
        message.approval
          ? (approved, label) => actionsRef.value.approve(message, approved, label)
          : undefined
      }
      codeRequest={codeRequest}
      pendingAudio={pendingAudio}
      handoffPaused={handoffPaused}
      connectedAppIds={connectedAppIds}
      streaming={false}
      arriving={arriving}
      grouped={grouped}
      handoff={handoff}
      onReply={canReply ? (quote) => actionsRef.value.reply(message, quote) : undefined}
    />
  );
};
const ChatComposer = defineView(function ChatComposer(
  inputProps: Omit<ComponentProps<typeof Composer>, 'text' | 'setText'> & {
    elementRef?: import('vue').Ref<ComposerHandle | null>;
    modelReady: boolean;
    onEdit?(): void;
  },
) {
  const props = computed(() => {
    const {
      elementRef: _elementRef,
      ready: _ready,
      modelReady: _modelReady,
      onEdit: _onEdit,
      ...props
    } = inputProps;
    return props;
  });
  const text = shallowRef('');

  return () => (
    <Composer
      ref={inputProps.elementRef}
      {...props.value}
      ready={
        inputProps.ready && (inputProps.modelReady || text.value.trim().toLowerCase() === '/clear')
      }
      text={text.value}
      setText={(value) => {
        text.value = typeof value === 'function' ? value(text.value) : value;
        inputProps.onEdit?.();
      }}
    />
  );
});
export const Chat = defineView(function Chat(props: {
  chat?: Bot;
  turnTraces?: boolean;
  onReset?(threadId: string): Promise<unknown>;
  ownerId: string;
  state: AppState;
  streams: Record<string, string>;
  connected?: boolean;
  refresh(): Promise<void>;
  initialFocusMessageId?: string;
  toolbarActions?: HTMLElement | null;
  visible?: boolean;
  readCursor?: ChatReadCursor | null;
  readUnavailable?: boolean;
  onReadLatest?(threadId: string): void;
  requestedMessage?: {
    id: string;
    text: string;
  };
  onRequestHandled?(id: string): void;
  requestedAttachment?: {
    id: string;
    artifact: Artifact;
  };
  onAttachmentHandled?(id: string): void;
  onFeedback?(): void;
  onDismissFeedbackDiscovery?(): void;
  onReturnToMemory?(): void;
}) {
  const connected = computed(() => props.connected ?? true);
  const visible = computed(() => props.visible ?? true);
  const readUnavailable = computed(() => props.readUnavailable ?? false);
  const turnTraces = computed(() => props.turnTraces ?? false);
  const dateFormat = useDateFormat();
  const messagesUrl = computed(() =>
    props.chat ? `/api/bots/${props.chat.id}/messages` : '/api/messages',
  );
  const aroundScope = computed(() => (props.chat ? `?botId=${props.chat.id}` : ''));
  const visibleRef = shallowRef(visible.value);
  const traceOpen = shallowRef(readUiPreference('nod.trace-open') === 'true');

  const tracing = computed(() => turnTraces.value && traceOpen.value);
  function toggleTrace(open: boolean) {
    traceOpen.value = open;
    writeUiPreference('nod.trace-open', String(open));
  }
  const pageData = usePageData<Connection[]>('/api/apps');
  const trustRequest = usePageData<TrustView>('/api/trust');
  const trustRefreshKey = computed(() =>
    props.state.turns.map((turn) => `${turn.id}:${turn.status}`).join(','),
  );
  const spendingPaused = computed(() => trustRequest.value.data?.limit?.reached === true);
  const modelSetup = computed(() => (
    <div class="welcome model-setup">
      <BrandMark />
      <h2>
        {props.state.configuration.modelReconnect
          ? chatText.reconnectYourModelToKeepChatting
          : chatText.chooseAModelToStartChatting}
      </h2>
      <Button variant="outline" render={<a href="/settings/models" />}>
        {commonText.open2}
        {appPages['/settings/models']}
      </Button>
    </div>
  ));
  onChanges(
    () => [trustRequest.value.refresh, spendingPaused.value, trustRefreshKey.value],
    () => {
      void trustRequest.value.refresh();
      if (!spendingPaused.value) return;
      const timer = window.setInterval(() => void trustRequest.value.refresh(), 60_000);
      return () => window.clearInterval(timer);
    },
  );
  const connectedAppIds = computed(
    () =>
      new Set(
        pageData.value.data
          ?.filter((connection) => connection.status === 'connected')
          .flatMap(
            (connection) => connection.accessPaths?.map((path) => path.id) ?? [connection.slug],
          ) ?? [],
      ),
  );
  const sending = shallowRef(false);

  const error = shallowRef('');
  const setError = setter(error);
  const recovering = shallowRef(false);

  const recovered = shallowRef<string>();

  const connectionNotice = shallowRef<{
    text: string;
    kind: 'success' | 'error';
  } | null>(null);

  const replyTo = shallowRef<ComposerReply | null | undefined>(null);
  const setReplyTo = setter(replyTo);
  const replyNotice = shallowRef('');

  const unavailableQuestions = shallowRef<ReadonlySet<string>>(new Set());
  const setUnavailableQuestions = setter(unavailableQuestions);
  const taskReply = shallowRef<string | null>(null);
  const focusTarget = shallowRef<{
    id: string;
    pages: number;
    taskId?: string;
  } | null>(
    props.initialFocusMessageId
      ? {
          id: props.initialFocusMessageId,
          pages: 0,
        }
      : null,
  );
  const setFocusTarget = setter(focusTarget);
  const optimistic = shallowRef<
    Array<{
      threadId: string;
      message: Message;
      audio?: ImagePreview;
    }>
  >([]);
  const setOptimistic = setter(optimistic);
  const audioPreviews = shallowRef(new Map<string, string>());
  const stopping = shallowRef(false);

  const composer = shallowRef<ComposerHandle | null>(null);
  const emptyChat = computed(() => Boolean(props.chat) && props.state.messages.length === 0);
  onChanges(
    () => [props.chat?.id, emptyChat.value],
    () => {
      if (emptyChat.value) requestAnimationFrame(() => composer.value?.focus());
    },
  );
  onMount(() => {
    const focus = (event: Event) => {
      if (!visibleRef.value || !composer.value) return;
      event.preventDefault();
      composer.value.focus();
    };
    window.addEventListener('nod:focus-composer', focus);
    return () => window.removeEventListener('nod:focus-composer', focus);
  });
  const sendQueue = shallowRef(Promise.resolve(true));
  const sendCount = shallowRef(0);
  const pendingSends = shallowRef(0);
  const outstandingSends = shallowRef(0);
  const retry = shallowRef<{
    id: string;
    threadId: string;
    signature: string;
    plainSignature: string;
    replyId?: string;
    retired?: boolean;
    warned?: boolean;
    recording?: File;
    body?: string;
  } | null>(null);
  const recordingIds = shallowRef(new WeakMap<File, string>());
  const handledRequest = shallowRef<string | null>(null);
  const requestedSends = shallowRef<
    Array<{
      text: string;
      result?: ComposerSendResult;
    }>
  >([]);
  const historyVersion = shallowRef(0);
  const threadId = computed(() => props.state.threadId);
  const hiddenCount = computed(
    () => props.state.hiddenMessageCount ?? props.state.hiddenMessageIds?.length ?? 0,
  );
  const hiddenIds = computed(() => new Set(props.state.hiddenMessageIds ?? []));
  const hiddenMessageIds = shallowRef<ReadonlySet<string>>(hiddenIds.value);
  const activeReplySends = shallowRef(
    new Map<
      string,
      Set<{
        retired: boolean;
      }>
    >(),
  );
  function retireReplyTarget(id: string) {
    for (const send of activeReplySends.value.get(id) ?? []) send.retired = true;
    if (taskReply.value === id) taskReply.value = null;
    if (retry.value?.replyId === id)
      retry.value = {
        ...retry.value,
        replyId: undefined,
        body: undefined,
        retired: true,
      };
    setReplyTo((current) => (current?.id === id ? null : current));
    setOptimistic((current) => {
      const next = current.map((item) =>
        item.threadId === threadId.value && item.message.replyTo?.id === id
          ? {
              ...item,
              message: {
                ...item.message,
                replyTo: undefined,
              },
            }
          : item,
      );
      return next.some((item, index) => item !== current[index]) ? next : current;
    });
  }
  onChanges(
    () => [replyTo.value?.id, hiddenIds.value, optimistic.value, threadId.value],
    () => {
      const hidden = hiddenMessageIds.value;
      const targets = new Set([
        replyTo.value?.id,
        taskReply.value,
        retry.value?.replyId,
        ...optimistic.value
          .filter((item) => item.threadId === threadId.value)
          .map((item) => item.message.replyTo?.id),
      ]);
      for (const id of targets) if (id && hidden.has(id)) retireReplyTarget(id);
    },
  );
  const chatVisible = shallowRef(visible.value);
  const preserveUnreadPosition = shallowRef(false);
  const foreground = shallowRef(document.visibilityState === 'visible' && document.hasFocus());

  onMount(() => {
    const update = () => {
      const active = document.visibilityState === 'visible' && document.hasFocus();
      if (!active)
        preserveUnreadPosition.value =
          chatVisible.value && (!stickToBottom.value || Boolean(composer.value?.hasDraft()));
      foreground.value = active;
    };
    window.addEventListener('focus', update);
    window.addEventListener('blur', update);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.removeEventListener('focus', update);
      window.removeEventListener('blur', update);
      document.removeEventListener('visibilitychange', update);
    };
  });
  const unreadVisit = computed<UnreadVisit | null>((previous) => {
    if (!visible.value || props.readCursor === undefined) return null;
    if (
      previous?.ownerId === props.ownerId &&
      previous.threadId === threadId.value &&
      previous.hiddenCount === hiddenCount.value
    ) {
      if (previous.messageId || !foreground.value) return previous;
    }
    const visit: UnreadVisit | null = foreground.value
      ? {
          ownerId: props.ownerId,
          threadId: threadId.value,
          hiddenCount: hiddenCount.value,
          cursor: props.readCursor,
          messages: props.state.messages,
          hasEarlier: props.state.hasEarlierMessages === true,
        }
      : null;
    return visit;
  });
  const currentUnreadVisit = shallowRef(unreadVisit.value);
  const unreadPositioned = shallowRef<typeof unreadVisit.value | 'target'>(
    props.initialFocusMessageId ? 'target' : null,
  );
  const unreadHistory = shallowRef<{
    visit: NonNullable<typeof unreadVisit.value>;
    messageId: string | null;
  } | null>(null);

  const unreadFailure = shallowRef<{
    visit: NonNullable<typeof unreadVisit.value>;
    error: string;
  } | null>(null);

  const unreadAttempt = shallowRef(0);
  const setUnreadAttempt = setter(unreadAttempt);
  const unreadBoundary = computed(() =>
    unreadHistory.value?.visit === unreadVisit.value
      ? unreadHistory.value.messageId
      : unreadVisit.value?.cursor &&
          !hasUnreadHistory(
            unreadVisit.value.messages,
            unreadVisit.value.hasEarlier,
            unreadVisit.value.cursor,
          )
        ? (unreadChatMessageIds(unreadVisit.value.messages, unreadVisit.value.cursor)
            .values()
            .next().value ?? null)
        : undefined,
  );
  const unreadPending = computed(
    () => !!unreadVisit.value && unreadBoundary.value === undefined && !readUnavailable.value,
  );
  const unreadError = computed(() =>
    unreadFailure.value?.visit === unreadVisit.value ? unreadFailure.value.error : '',
  );
  const unreadDivider = shallowRef<HTMLDivElement | null>(null);
  const initializedThread = shallowRef(threadId.value);
  const threadRef = shallowRef(threadId.value);
  const historyPage = shallowRef<{
    threadId: string;
    epoch: number;
    messages: Message[];
    hasMore?: boolean;
  }>({
    threadId: threadId.value,
    epoch: 0,
    messages: [],
  });
  const setHistoryPage = setter(historyPage);
  const loadingHistory = shallowRef(false);

  const historyError = shallowRef('');

  const historyRequest = shallowRef<{
    version: number;
    cursor: string;
    controller: AbortController;
  } | null>(null);
  const historyReload = shallowRef<{
    epoch: number;
    controller: AbortController;
  } | null>(null);
  const historyCursor = shallowRef<string | null>(null);
  const historyAnchor = shallowRef<{
    version: number;
    position: ReturnType<typeof scrollPosition>;
    height: number;
    following: boolean;
  } | null>(null);
  const focusLoading = shallowRef(false);
  const away = shallowRef<{
    since: number;
  } | null>(null);
  const setAway = setter(away);
  const returning = shallowRef(false);
  const bottom = shallowRef<HTMLDivElement | null>(null);
  const scroll = shallowRef<HTMLDivElement | null>(null);
  const returnPosition = shallowRef<ReturnType<typeof scrollPosition> | null>(null);
  const focusRequest = shallowRef(0);
  const canReturn = shallowRef(false);

  const stickToBottom = shallowRef(true);
  const scrollSize = shallowRef({
    content: 0,
    viewport: 0,
  });
  const latestScrollUpdate = shallowRef(updateAway);
  const streamTimes = shallowRef(new Map<string, string>());
  let known: { threadId: string; messages: Message[] } = { threadId: threadId.value, messages: [] };
  const hiddenHistory = shallowRef<{
    threadId: string;
    count: number;
    epoch: number;
    oldest: Pick<Message, 'id' | 'createdAt'> | null;
  }>({
    threadId: threadId.value,
    count: hiddenCount.value,
    epoch: 0,
    oldest: null,
  });
  const clearedHistory = shallowRef({
    threadId: threadId.value,
    at: props.state.chatClearedAt,
  });
  onChanges(
    () => [threadId.value, props.state.chatClearedAt],
    () => {
      if (!props.state.chatClearedAt) return;
      cancelFocusedMessage();
      setReplyTo(null);
      setOptimistic((current) => current.filter((item) => item.threadId !== threadId.value));
      const previous = retry.value;
      if (previous && !previous.replyId) {
        if (previous.recording) recordingIds.value.delete(recordingSource(previous.recording));
        retry.value = null;
      } else if (previous)
        retry.value = {
          ...previous,
          warned: true,
        };
    },
  );
  watch(
    [threadId, () => props.state.chatClearedAt, hiddenCount],
    () => {
      if (clearedHistory.value.threadId !== threadId.value)
        clearedHistory.value = {
          threadId: threadId.value,
          at: props.state.chatClearedAt,
        };
      else if (clearedHistory.value.at !== props.state.chatClearedAt) {
        clearedHistory.value = {
          threadId: threadId.value,
          at: props.state.chatClearedAt,
        };
        hiddenHistory.value = {
          threadId: threadId.value,
          count: hiddenCount.value,
          epoch: hiddenHistory.value.epoch + 1,
          oldest: null,
        };
        known = {
          threadId: threadId.value,
          messages: [],
        };
      }
      if (hiddenHistory.value.threadId !== threadId.value)
        hiddenHistory.value = {
          threadId: threadId.value,
          count: hiddenCount.value,
          epoch: 0,
          oldest: null,
        };
      else if (hiddenHistory.value.count !== hiddenCount.value) {
        const capped = hiddenCount.value > (props.state.hiddenMessageIds?.length ?? 0);
        const currentIds = new Set(props.state.messages.map((message) => message.id));
        hiddenHistory.value = {
          ...hiddenHistory.value,
          count: hiddenCount.value,
          ...(capped
            ? {
                epoch: hiddenHistory.value.epoch + 1,
                oldest:
                  known.threadId === threadId.value
                    ? (known.messages.find((message) => !currentIds.has(message.id)) ?? null)
                    : null,
              }
            : {}),
        };
        if (capped)
          known = {
            threadId: threadId.value,
            messages: [],
          };
      }
    },
    { flush: 'sync' },
  );
  const historyEpoch = computed(() => hiddenHistory.value.epoch);
  const failedReplyValidation = shallowRef<{
    threadId: string;
    epoch: number;
    id: string;
  } | null>(null);

  const replyValidationFailed = (id: string) =>
    failedReplyValidation.value?.threadId === threadId.value &&
    failedReplyValidation.value.epoch === historyEpoch.value &&
    failedReplyValidation.value.id === id;
  const confirmedReplyTargets = shallowRef<{
    threadId: string;
    epoch: number;
    ids: ReadonlySet<string>;
  }>({
    threadId: threadId.value,
    epoch: historyEpoch.value,
    ids: new Set(),
  });

  const confirmedTargetIds = computed(() =>
    confirmedReplyTargets.value.threadId === threadId.value &&
    confirmedReplyTargets.value.epoch === historyEpoch.value
      ? confirmedReplyTargets.value.ids
      : new Set<string>(),
  );
  const activeHistoryPage = computed(() =>
    historyPage.value.threadId === threadId.value && historyPage.value.epoch === historyEpoch.value
      ? historyPage.value
      : null,
  );
  const hasEarlier = computed(
    () => activeHistoryPage.value?.hasMore ?? props.state.hasEarlierMessages === true,
  );
  const persistedMessages = computed(() => {
    const merged = mergeMessages(
      known.threadId === threadId.value ? known.messages : [],
      [...(activeHistoryPage.value?.messages ?? []), ...props.state.messages],
      hiddenIds.value,
    );
    const pending = props.state.pendingAnswerChoiceMessageIds
      ? new Set(props.state.pendingAnswerChoiceMessageIds)
      : null;
    const messages = merged.map((message) =>
      message.answerChoices
        ? {
            ...message,
            answerChoicesPending:
              !unavailableQuestions.value.has(message.id) &&
              (pending ? pending.has(message.id) : message.answerChoicesPending),
          }
        : message,
    );
    known = {
      threadId: threadId.value,
      messages,
    };
    return messages;
  });
  const persistedIds = computed(
    () => new Set(persistedMessages.value.map((message) => message.id)),
  );
  const targetValidation = computed(() => ({
    capped: hiddenCount.value > (props.state.hiddenMessageIds?.length ?? 0),
    persistedIds: persistedIds.value,
    confirmedTargetIds: confirmedTargetIds.value,
  }));
  const replyNeedsValidation = (id: string) =>
    targetValidation.value.capped &&
    !targetValidation.value.persistedIds.has(id) &&
    !targetValidation.value.confirmedTargetIds.has(id) &&
    !hiddenMessageIds.value.has(id);
  function confirmReplyTarget(id: string, epoch: number) {
    if (threadRef.value !== threadId.value || hiddenHistory.value.epoch !== epoch) return;
    if (targetValidation.value.confirmedTargetIds.has(id)) return;
    const confirmedTargetIds = new Set(targetValidation.value.confirmedTargetIds);
    confirmedTargetIds.add(id);
    const active = new Set([
      replyTo.value?.id,
      taskReply.value,
      retry.value?.replyId,
      focusTarget.value?.id,
      ...optimistic.value
        .filter((item) => item.threadId === threadId.value)
        .map((item) => item.message.replyToMessageId),
      ...activeReplySends.value.keys(),
    ]);
    for (const candidate of confirmedTargetIds) {
      if (confirmedTargetIds.size <= 150) break;
      if (!active.has(candidate)) confirmedTargetIds.delete(candidate);
    }
    confirmedReplyTargets.value = {
      threadId: threadId.value,
      epoch,
      ids: confirmedTargetIds,
    };
  }
  const acknowledgedIds = shallowRef(persistedIds.value);
  const retiredHistoryEpoch = shallowRef({
    threadId: threadId.value,
    epoch: historyEpoch.value,
  });
  onChanges(
    () => [threadId.value, historyEpoch.value],
    () => {
      if (
        retiredHistoryEpoch.value.threadId === threadId.value &&
        retiredHistoryEpoch.value.epoch === historyEpoch.value
      )
        return;
      retiredHistoryEpoch.value = {
        threadId: threadId.value,
        epoch: historyEpoch.value,
      };
      if (historyEpoch.value === 0) return;
      unreadHistory.value = null;
      unreadFailure.value = null;
    },
  );
  const allMessages = computed(() => [
    ...persistedMessages.value,
    ...optimistic.value
      .filter(
        (item) => item.threadId === threadId.value && !persistedIds.value.has(item.message.id),
      )
      .map((item) =>
        item.message.replyToMessageId &&
        (hiddenMessageIds.value.has(item.message.replyToMessageId) ||
          (hiddenCount.value > (props.state.hiddenMessageIds?.length ?? 0) &&
            !persistedIds.value.has(item.message.replyToMessageId) &&
            !confirmedTargetIds.value.has(item.message.replyToMessageId)))
          ? {
              ...item.message,
              replyTo: undefined,
            }
          : item.message,
      ),
  ]);
  const live = computed(() => props.state.activity ?? []);
  const working = computed(() => live.value.some((item) => !item.background));
  const lastMessage = computed(() => allMessages.value.at(-1));
  const beforeLast = computed(() => allMessages.value.at(-2));
  const failureKind = computed(() => lastMessage.value?.streamId?.split(':')[0]);
  const modelAdvice = computed(
    () => failureKind.value !== 'offline-failure' || Boolean(props.state.configuration.modelIssue),
  );
  const modelFailed = computed(
    () =>
      lastMessage.value?.role === 'assistant' &&
      lastMessage.value.id !== recovered.value &&
      (failureKind.value === 'model-failure' || failureKind.value === 'offline-failure') &&
      beforeLast.value?.role === 'user' &&
      beforeLast.value.turnId === lastMessage.value.turnId,
  );
  const failedRequest = computed(() =>
    modelFailed.value &&
    beforeLast.value &&
    !beforeLast.value.attachments.length &&
    !beforeLast.value.replyToMessageId &&
    !beforeLast.value.choiceAnswer &&
    !beforeLast.value.cardAnswer
      ? beforeLast.value.text
      : undefined,
  );
  const cardRecovery = computed(() =>
    modelFailed.value &&
    !props.state.configuration.modelIssue &&
    lastMessage.value &&
    describeModelFailure(lastMessage.value.text)
      ? {
          tryAgain: Boolean(failedRequest.value),
          ...(modelAdvice.value && props.state.configuration.modelAlternative
            ? {
                alternative: props.state.configuration.modelAlternative.label,
              }
            : {}),
          disabled: recovering.value || working.value || sending.value,
        }
      : undefined,
  );
  const chatWork = computed(() =>
    connected.value
      ? live.value.find((item) => !item.background && !item.taskId && !item.runId)
      : undefined,
  );
  const lastOwner = computed(() =>
    allMessages.value.findLast((message) => message.role === 'user'),
  );
  const routedWork = computed(() =>
    !props.chat && !chatWork.value && lastOwner.value?.work?.kind === 'task'
      ? lastOwner.value.work
      : undefined,
  );
  const routedItem = computed(() => {
    const current = routedWork.value;
    return current
      ? live.value.find(
          (entry) =>
            entry.taskId === current.id &&
            (entry.turnId === current.turnId || entry.turnId === lastOwner.value!.turnId) &&
            !allMessages.value.some(
              (message) =>
                message.role === 'assistant' &&
                message.turnId === entry.turnId &&
                message.createdAt > lastOwner.value!.createdAt,
            ),
        )
      : undefined;
  });
  const startedTask = (message: Message) =>
    message.role === 'assistant'
      ? props.state.tasks?.find((task) => task.messageId === message.id)
      : undefined;
  const approvalTask = (message: Message) =>
    message.approval && message.work?.kind === 'task'
      ? props.state.tasks?.find((task) => task.id === message.work!.id)
      : undefined;
  const labelOf = (
    work: NonNullable<Message['work']>,
    status: MessageWork['status'],
    item: Activity | undefined,
  ): MessageWork => {
    const task =
      work.kind === 'task' ? props.state.tasks?.find((entry) => entry.id === work.id) : undefined;
    return {
      title: work.title,
      status,
      ...(task?.status === 'done'
        ? {
            done: true,
          }
        : {}),
      live: item,
      ...(task?.messageId
        ? {
            onOpen: () => {
              const opened = !window.dispatchEvent(
                new CustomEvent('nod:open-task', {
                  detail: {
                    taskId: task.id,
                  },
                  cancelable: true,
                }),
              );
              if (!opened)
                window.dispatchEvent(
                  new CustomEvent('nod:focus-message', {
                    detail: {
                      messageId: task.messageId,
                      taskId: task.id,
                      ...(props.chat
                        ? {
                            botId: props.chat.id,
                          }
                        : {}),
                    },
                  }),
                );
            },
          }
        : {}),
    };
  };
  const routed = computed(() => {
    const current = routedWork.value;
    return current && routedItem.value ? labelOf(current, 'working', routedItem.value) : undefined;
  });
  const lastChatWork = shallowRef<{
    threadId: string;
    item: Activity;
  } | null>(null);
  const finishing = computed(() =>
    lastChatWork.value?.threadId === threadId.value ? lastChatWork.value.item : null,
  );
  const finishingTurn = computed(() => {
    const current = finishing.value;
    return current && props.state.turns.find((turn) => turn.id === current.turnId);
  });
  const expiredTurn = shallowRef<string | null>(null);

  const holding = computed(() => {
    const current = finishing.value;
    return Boolean(
      connected.value &&
      !stopping.value &&
      !chatWork.value &&
      current &&
      expiredTurn.value !== current.turnId &&
      (finishingTurn.value?.status === 'queued' || finishingTurn.value?.status === 'running') &&
      !allMessages.value.some(
        (message) =>
          message.role === 'assistant' &&
          message.turnId === current.turnId &&
          Date.parse(message.createdAt) >= Date.parse(current.quietSince),
      ),
    );
  });
  onEachRender(() => {
    if (!chatWork.value && !holding.value) lastChatWork.value = null;
  });
  onChanges(
    () => [holding.value, finishing.value?.turnId],
    () => {
      if (!holding.value || !finishing.value) return;
      const turnId = finishing.value.turnId;
      const timer = window.setTimeout(() => {
        expiredTurn.value = turnId;
      }, 6000);
      return () => window.clearTimeout(timer);
    },
  );
  const welcoming = shallowRef(
    !props.chat &&
      allMessages.value.length === 0 &&
      !working.value &&
      props.state.configuration.llmReady,
  );

  onMount(() => {
    if (!welcoming.value) return;
    void post('/api/account/welcome', {})
      .then(() => props.refresh())
      .catch((cause) => setError(errorMessage(cause)))
      .finally(() => {
        welcoming.value = false;
      });
  });
  const persistedStreams = computed(
    () => new Set(allMessages.value.map((message) => message.streamId).filter(Boolean)),
  );
  const streamEntries = computed(() =>
    Object.entries(props.streams).filter(([id, value]) => value && !persistedStreams.value.has(id)),
  );
  const streamIds = computed(() => new Set(streamEntries.value.map(([id]) => id)));
  const arrivals = shallowRef({
    threadId: threadId.value,
    keys: new Set<string>(),
  });
  const arriving = (message: Message) => {
    const key = message.streamId ?? message.id;
    if (
      message.role === 'assistant' &&
      (streamIds.value.has(key) ||
        (finishing.value &&
          message.turnId === finishing.value.turnId &&
          Date.parse(message.createdAt) >= Date.parse(finishing.value.since)))
    )
      arrivals.value.keys.add(key);
    return arrivals.value.keys.has(key);
  };
  const codeRequests = computed(
    () =>
      new Set(
        (props.state.verificationRequests ?? []).flatMap((request) => {
          const target = allMessages.value.findLast(
            (message) => message.role === 'assistant' && message.turnId === request.turnId,
          );
          return target ? [target.id] : [];
        }),
      ),
  );
  const persistedDisplayMessages = computed(() =>
    allMessages.value.filter((message) => !message.cardAnswer),
  );
  const streamingMessages = computed((): Message[] =>
    streamEntries.value.map(([id, value]): Message => {
      if (!streamTimes.value.has(id)) streamTimes.value.set(id, new Date().toISOString());
      return {
        id,
        streamId: id,
        role: 'assistant',
        text: value,
        turnId: null,
        attachments: [],
        createdAt: streamTimes.value.get(id)!,
      };
    }),
  );
  const hasActiveStreams = computed(() => streamingMessages.value.length > 0);
  const visiblePersistedMessages = computed(() => {
    const persistedUnreadIndex = persistedDisplayMessages.value.findIndex(
      (message) => message.id === unreadBoundary.value,
    );
    return persistedUnreadIndex > 0
      ? [
          ...collapseScreenshotMessages(
            persistedDisplayMessages.value.slice(0, persistedUnreadIndex),
          ),
          ...collapseScreenshotMessages(persistedDisplayMessages.value.slice(persistedUnreadIndex)),
        ]
      : collapseScreenshotMessages(persistedDisplayMessages.value);
  });
  const visibleMessages = computed(() =>
    streamingMessages.value.length
      ? [...visiblePersistedMessages.value, ...streamingMessages.value]
      : visiblePersistedMessages.value,
  );
  const phoneOffer = computed(() => props.state.phoneOffer);
  const phoneOfferTurn = computed(() => phoneOffer.value?.turnId);
  const phoneOfferMessageId = computed(
    () =>
      phoneOffer.value?.messageId ??
      (phoneOfferTurn.value &&
      !props.state.turns.some(
        (turn) => turn.id === phoneOfferTurn.value && ['queued', 'running'].includes(turn.status),
      )
        ? visibleMessages.value.findLast(
            (message) => message.role === 'assistant' && message.turnId === phoneOfferTurn.value,
          )?.id
        : undefined),
  );
  const cardChoices = computed(() => {
    const optionTexts = new Map<string, Set<string>>();
    for (const message of visiblePersistedMessages.value) {
      if (message.role !== 'assistant' || !message.presentation || message.answerChoices) continue;
      const choices = presentationChoices(message.presentation);
      if (choices.length)
        optionTexts.set(
          message.id,
          new Set(
            choices.map((choice, index) =>
              choiceAnswerText([
                {
                  ...choice,
                  id: String(index),
                },
              ]),
            ),
          ),
        );
    }
    const chosen = new Map<string, string>();
    for (const message of visiblePersistedMessages.value)
      if (
        message.role === 'user' &&
        message.replyTo?.role === 'assistant' &&
        !chosen.has(message.replyTo.id) &&
        optionTexts.has(message.replyTo.id) &&
        (message.cardChoice || optionTexts.get(message.replyTo.id)!.has(message.text))
      )
        chosen.set(message.replyTo.id, message.text);
    return chosen;
  });
  const lastOwnerIndex = computed(() =>
    visiblePersistedMessages.value.findLastIndex((message) => message.role === 'user'),
  );
  const files = computed(() => conversationFiles(visiblePersistedMessages.value));
  const planning = computed(
    () =>
      props.state.planningTasks === true &&
      !allMessages.value.some((message) => message.suggestions),
  );
  const unseen = computed(() => {
    const current = away.value;
    return current
      ? persistedMessages.value.filter(
          (message) =>
            message.role === 'assistant' && Date.parse(message.createdAt) > current.since,
        ).length
      : 0;
  });
  onChanges(
    () => [visible.value],
    () => {
      const element = scroll.value;
      const page = element?.parentElement;
      if (!element || !page) return;
      const update = () =>
        page.style.setProperty(
          '--chat-scrollbar-width',
          `${Math.max(0, element.offsetWidth - element.clientWidth)}px`,
        );
      update();
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
      observer?.observe(element);
      window.addEventListener('resize', update);
      return () => {
        observer?.disconnect();
        window.removeEventListener('resize', update);
      };
    },
  );
  onChanges(
    () => [historyPage.value],
    () => {
      const anchor = historyAnchor.value;
      const element = scroll.value;
      historyAnchor.value = null;
      if (!anchor || !element || anchor.version !== historyVersion.value) return;
      if (anchor.following || returning.value) element.scrollTop = element.scrollHeight;
      else
        restoreScrollPosition(element, {
          ...anchor.position,
          top: anchor.position.top + element.scrollHeight - anchor.height,
        });
      scrollSize.value = {
        content: element.scrollHeight,
        viewport: element.clientHeight,
      };
      updateAway();
    },
  );
  onChanges(
    () => [
      unreadVisit.value,
      unreadBoundary.value,
      unreadPending.value,
      historyPage.value,
      focusTarget.value,
      readUnavailable.value,
      foreground.value,
    ],
    () => {
      if (!foreground.value) return;
      if (
        unreadVisit.value &&
        (readUnavailable.value ||
          preserveUnreadPosition.value ||
          unreadPositioned.value === 'target')
      ) {
        unreadPositioned.value = unreadVisit.value;
        return;
      }
      if (
        !unreadVisit.value ||
        unreadPending.value ||
        unreadPositioned.value === unreadVisit.value ||
        focusTarget.value ||
        focusLoading.value
      )
        return;
      unreadPositioned.value = unreadVisit.value;
      if (unreadBoundary.value && unreadDivider.value) {
        stickToBottom.value = false;
        unreadDivider.value.scrollIntoView({
          block: 'start',
          behavior: 'instant',
        });
        updateAway();
      }
    },
  );
  onChanges(
    () => [
      props.state.messages,
      props.state.activity,
      holding.value,
      props.streams,
      sending.value,
      optimistic.value,
      visible.value,
      focusTarget.value,
      unreadPending.value,
    ],
    () => {
      if (unreadPending.value && unreadPositioned.value !== unreadVisit.value) return;
      if (stickToBottom.value && !window.getSelection()?.toString())
        bottom.value?.scrollIntoView({
          behavior: 'instant',
          block: 'end',
        });
      else updateAway();
      reportRead();
    },
  );
  onChanges(
    () => [visible.value, threadId.value, props.onReadLatest, focusTarget.value],
    () => {
      let frame = 0;
      const update = () => {
        cancelAnimationFrame(frame);
        frame = requestAnimationFrame(reportRead);
      };
      update();
      window.addEventListener('focus', update);
      document.addEventListener('visibilitychange', update);
      return () => {
        cancelAnimationFrame(frame);
        window.removeEventListener('focus', update);
        document.removeEventListener('visibilitychange', update);
      };
    },
  );
  onChanges(
    () => [props.state.messages, threadId.value],
    () => {
      const ids = new Set(props.state.messages.map((message) => message.id));
      setOptimistic((current) => {
        const next = current.filter(
          (item) => item.threadId === threadId.value && !ids.has(item.message.id),
        );
        return next.length === current.length ? current : next;
      });
    },
  );
  onChanges(
    () => [optimistic.value, threadId.value],
    () => {
      const retained = new Set(
        optimistic.value.flatMap((item) =>
          item.threadId === threadId.value && item.audio ? [item.audio.url] : [],
        ),
      );
      for (const [id, url] of audioPreviews.value) {
        if (retained.has(url)) continue;
        URL.revokeObjectURL(url);
        audioPreviews.value.delete(id);
      }
    },
  );
  onMount(() => () => {
    for (const url of audioPreviews.value.values()) URL.revokeObjectURL(url);
    audioPreviews.value.clear();
  });
  onChanges(
    () => [threadId.value],
    () => {
      if (initializedThread.value === threadId.value) return;
      initializedThread.value = threadId.value;
      returnPosition.value = null;
      focusRequest.value++;
      canReturn.value = false;
      historyVersion.value++;
      cancelHistory();
      historyReload.value?.controller.abort();
      historyReload.value = null;
      historyCursor.value = null;
      focusLoading.value = false;
      historyError.value = '';
      setHistoryPage({
        threadId: threadId.value,
        epoch: historyEpoch.value,
        messages: [],
      });
      loadingHistory.value = false;
      setAway(null);
      setReplyTo(null);
      setUnavailableQuestions(new Set());
      setOptimistic([]);
      sendQueue.value = Promise.resolve(true);
      pendingSends.value = 0;
      retry.value = null;
      requestedSends.value = [];
      replyNotice.value = '';
      composer.value?.clearText();
      sending.value = false;
      setError('');
      stopping.value = false;
      stickToBottom.value = true;
    },
  );
  onMount(() => {
    const url = new URL(window.location.href);
    if (url.pathname !== '/') return;
    const outcome = url.searchParams.get('connection');
    if (!outcome) return;
    const slug = url.searchParams.get('service');
    const name =
      slug && Object.hasOwn(integrationServices, slug)
        ? integrationServices[slug as keyof typeof integrationServices].name
        : 'App';
    connectionNotice.value =
      outcome === 'continued'
        ? null
        : {
            text:
              outcome === 'connected'
                ? `${name} connected.`
                : outcome === 'cancelled'
                  ? `${name} connection cancelled. Try again in chat.`
                  : `${name} could not connect. Try again in chat.`,
            kind: outcome === 'connected' ? 'success' : 'error',
          };
    url.searchParams.delete('connection');
    url.searchParams.delete('service');
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  });
  onChanges(
    () => [connectionNotice.value],
    () => {
      if (connectionNotice.value?.kind !== 'success') return;
      const timer = setTimeout(() => {
        connectionNotice.value = null;
      }, 6000);
      return () => clearTimeout(timer);
    },
  );
  onMount(() => {
    const notice = (event: Event) => {
      if (visibleRef.value) setError((event as CustomEvent<string>).detail);
    };
    window.addEventListener('nod:file-notice', notice);
    return () => window.removeEventListener('nod:file-notice', notice);
  });
  onMount(() => {
    const focusMessage = (event: Event) => {
      const detail = (
        event as CustomEvent<{
          messageId?: unknown;
          taskId?: unknown;
          botId?: unknown;
        }>
      ).detail;
      if ((detail?.botId ?? undefined) !== props.chat?.id) return;
      if (typeof detail?.messageId === 'string') {
        unreadPositioned.value = 'target';
        const shown = Boolean(scroll.value?.getClientRects().length);
        returnPosition.value = shown ? scrollPosition(scroll.value) : null;
        cancelHistory();
        setFocusTarget(null);
        focusLoading.value = true;
        canReturn.value = shown;
        const expectedThread = threadRef.value;
        const expectedEpoch = hiddenHistory.value.epoch;
        const version = ++focusRequest.value;
        const id = detail.messageId;
        const taskId = typeof detail.taskId === 'string' ? detail.taskId : undefined;
        void api<Message[]>(`/api/messages/around/${id}${aroundScope.value}`)
          .then((messages) => {
            if (
              expectedThread !== threadRef.value ||
              expectedEpoch !== hiddenHistory.value.epoch ||
              version !== focusRequest.value
            )
              return;
            focusLoading.value = false;
            setHistoryPage((current) => ({
              threadId: expectedThread,
              epoch: expectedEpoch,
              messages: mergeMessages(
                current.threadId === expectedThread && current.epoch === expectedEpoch
                  ? current.messages
                  : [],
                messages,
                hiddenMessageIds.value,
              ),
              hasMore:
                current.threadId === expectedThread && current.epoch === expectedEpoch
                  ? current.hasMore
                  : undefined,
            }));
            setFocusTarget({
              id,
              pages: 0,
              taskId,
            });
          })
          .catch((cause) => {
            if (
              expectedThread === threadRef.value &&
              expectedEpoch === hiddenHistory.value.epoch &&
              version === focusRequest.value
            ) {
              focusLoading.value = false;
              setError(errorMessage(cause));
            }
          });
      }
    };
    window.addEventListener('nod:focus-message', focusMessage);
    return () => window.removeEventListener('nod:focus-message', focusMessage);
  });
  onChanges(
    () => [
      focusTarget.value,
      loadingHistory.value,
      historyPage.value,
      hasEarlier.value,
      historyError.value,
      visible.value,
    ],
    () => {
      if (!visible.value || !focusTarget.value || loadingHistory.value) return;
      if (hiddenIds.value.has(focusTarget.value.id)) {
        setFocusTarget(null);
        canReturn.value = false;
        returnPosition.value = null;
        return;
      }
      if (replyNeedsValidation(focusTarget.value.id)) return;
      if (focusTarget.value.pages && historyError.value) {
        setFocusTarget(null);
        return;
      }
      const target = Array.from(
        scroll.value?.querySelectorAll<HTMLElement>('[data-message-id]') ?? [],
      ).find((element) => element.dataset.messageId === focusTarget.value?.id);
      if (target) {
        stickToBottom.value = false;
        const version = focusRequest.value;
        const { taskId } = focusTarget.value;
        requestAnimationFrame(() => {
          if (version !== focusRequest.value || !target.isConnected) return;
          target.scrollIntoView({
            block: 'center',
            behavior: 'instant',
          });
          if (
            scroll.value &&
            returnPosition.value &&
            positionInView(scroll.value, returnPosition.value)
          ) {
            returnPosition.value = null;
            canReturn.value = false;
          }
          target.focus({
            preventScroll: true,
          });
          target.classList.add('message-focused');
          setTimeout(() => target.classList.remove('message-focused'), 1600);
          setFocusTarget(null);
          if (taskId)
            window.dispatchEvent(
              new CustomEvent('nod:open-task', {
                detail: {
                  taskId,
                },
                cancelable: true,
              }),
            );
        });
        return;
      }
      if (hasEarlier.value && persistedMessages.value.length && focusTarget.value.pages < 5) {
        setFocusTarget({
          ...focusTarget.value,
          pages: focusTarget.value.pages + 1,
        });
        void history();
        return;
      }
      setFocusTarget(null);
      setError(chatText.couldNotFindThatMessageInThis);
    },
  );
  async function recover(selection?: ModelSelection) {
    recovering.value = true;
    try {
      if (selection)
        await api('/api/models/selection', {
          method: 'PUT',
          body: JSON.stringify({
            connectionId: selection.connectionId,
            modelId: selection.modelId,
            effort: selection.effort,
          }),
        });
      if (failedRequest.value) await send(failedRequest.value, [], null);
      else recovered.value = lastMessage.value?.id;
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      recovering.value = false;
    }
  }
  async function send(
    value: string,
    attachments: Artifact[],
    reply: ComposerReply | null | undefined = replyTo.value,
    source:
      | 'composer'
      | 'task_card'
      | 'ask_nod'
      | 'pass'
      | 'task_reply'
      | 'answer_choice'
      | 'approval_card' = reply && reply.id === taskReply.value ? 'task_reply' : 'composer',
    recording?: File,
    questionAnswer?: QuestionAnswer,
    displayText?: string,
    approvalAnswer?: {
      approvalId: string;
      approved: boolean;
    },
    inlineError = false,
  ): Promise<
    ComposerSendResult & {
      error?: string;
      questionUnavailable?: true;
    }
  > {
    if (welcoming.value)
      return {
        sent: false,
        restoreText: true,
      };
    if (value.trim().toLowerCase() === '/clear' && (attachments.length || recording)) {
      setError(chatText.sendClearAsATextMessageWithout);
      return {
        sent: false,
        restoreText: true,
        restoreRecording: true,
      };
    }
    unreadPositioned.value = currentUnreadVisit.value;
    const replyId = reply?.id;
    questionAnswer ??=
      !approvalAnswer &&
      reply &&
      !unavailableQuestions.value.has(reply.id) &&
      (reply.answerQuestion ||
        allMessages.value.some(
          (message) => message.id === replyId && message.answerChoicesPending,
        ) ||
        props.state.pendingAnswerChoiceMessageIds?.includes(reply.id))
        ? {
            custom: true,
          }
        : undefined;
    const cardChoice =
      source === 'answer_choice' && !questionAnswer && !approvalAnswer && Boolean(replyId);
    const directAnswer = source === 'answer_choice' || source === 'approval_card';
    const silentError = directAnswer || inlineError;
    const captureAnalytics = analyticsForCurrentSession();
    const sentThread = threadId.value;
    const sentChatClearedAt = props.state.chatClearedAt ?? null;
    const activeReply = {
      retired: false,
    };
    const replyRetired = () => activeReply.retired;
    const verificationRequests = (
      (questionAnswer && !('custom' in questionAnswer)) || approvalAnswer
        ? []
        : (props.state.verificationRequests ?? [])
    ).filter(
      (request) =>
        !reply ||
        request.turnId === allMessages.value.find((message) => message.id === replyId)?.turnId,
    );
    const explicitVerification =
      classifyVerificationReply(value).kind !== 'ordinary' || Boolean(securityCodeIn(value));
    let privateVerification = Boolean(securityCodeIn(value)) && verificationRequests.length > 0;
    const verificationRequestId =
      privateVerification && verificationRequests.length === 1
        ? verificationRequests[0].id
        : undefined;
    let verificationStatus: SubmitMessageResponse['verificationStatus'];
    const masked = chatText.securityCodeSentSecurely;
    const recordingKey = recording && recordingSource(recording);
    if (recordingKey && !recordingIds.value.has(recordingKey))
      recordingIds.value.set(recordingKey, crypto.randomUUID());
    const attachmentIds = attachments.map((item) => item.id);
    const recordingId = recordingKey ? recordingIds.value.get(recordingKey) : null;
    const plainSignature = privateVerification
      ? null
      : JSON.stringify([value, attachmentIds, null, null, false, recordingId, null, displayText]);
    const signature = privateVerification
      ? null
      : JSON.stringify([
          value,
          attachmentIds,
          reply?.id ?? null,
          reply?.text ?? null,
          reply?.isQuote === true,
          recordingId,
          questionAnswer ?? null,
          displayText,
          approvalAnswer ?? null,
        ]);
    if (privateVerification) retry.value = null;
    const unresolvedReply =
      !reply && retry.value?.threadId === sentThread && (retry.value.replyId || retry.value.retired)
        ? retry.value
        : null;
    if (unresolvedReply) {
      if (acknowledgedIds.value.has(unresolvedReply.id) || unresolvedReply.warned)
        retry.value = null;
      else {
        retry.value = {
          ...unresolvedReply,
          warned: true,
        };
        setError(chatText.thePreviousReplyMayHaveBeenSent);
        return {
          sent: false,
          restoreText: true,
          restoreRecording: true,
        };
      }
    }
    const previousAttempt =
      signature !== null &&
      retry.value?.threadId === sentThread &&
      retry.value.retired !== true &&
      retry.value.signature === signature
        ? retry.value
        : null;
    const id = previousAttempt?.id ?? crypto.randomUUID();
    const submittedRecording = previousAttempt?.recording ?? recording;
    let audio: ImagePreview | undefined;
    if (submittedRecording && !privateVerification) {
      const previousUrl = audioPreviews.value.get(id);
      if (previousUrl) URL.revokeObjectURL(previousUrl);
      const url = URL.createObjectURL(submittedRecording);
      audioPreviews.value.set(id, url);
      audio = {
        id,
        name: submittedRecording.name,
        mimeType: submittedRecording.type,
        size: submittedRecording.size,
        url,
      };
    }
    const previous = sendQueue.value;
    let finished!: (sent: boolean) => void;
    sendQueue.value = new Promise<boolean>((resolve) => {
      finished = resolve;
    });
    const sequence = ++sendCount.value;
    pendingSends.value++;
    outstandingSends.value++;
    let failed = false;
    let retryableFailure = false;
    let questionUnavailable = false;
    let replyUnavailable = false;
    let responseConflict = false;
    let submittedBody = previousAttempt?.body;
    if (reply && !directAnswer) {
      taskReply.value = null;
      setReplyTo(null);
    }
    const message: Message = {
      id,
      role: 'user',
      text: privateVerification ? masked : value,
      ...(!privateVerification && displayText
        ? {
            displayText,
          }
        : {}),
      attachments,
      turnId: null,
      createdAt: new Date().toISOString(),
      ...((questionAnswer || approvalAnswer) && value.trim() && !attachments.length && !recording
        ? {
            cardAnswer: true as const,
          }
        : {}),
      ...(cardChoice
        ? {
            cardChoice: true as const,
          }
        : {}),
      ...(reply
        ? {
            replyToMessageId: reply.id,
            replyTo: {
              id: reply.id,
              role: reply.role,
              text: reply.text,
              isQuote: reply.isQuote,
            },
          }
        : {}),
    };
    setOptimistic((current) => [
      ...current.filter((item) => item.message.id !== id),
      {
        threadId: sentThread,
        message,
        audio,
      },
    ]);
    historyVersion.value++;
    loadingHistory.value = false;
    sending.value = true;
    if (!silentError) setError('');
    stickToBottom.value = true;
    const seenMessageId = persistedMessages.value.findLast((item) => item.role === 'assistant')?.id;
    if (replyId) {
      const sends =
        activeReplySends.value.get(replyId) ??
        new Set<{
          retired: boolean;
        }>();
      sends.add(activeReply);
      activeReplySends.value.set(replyId, sends);
    }
    try {
      if (!(await previous)) {
        failed = true;
        setOptimistic((current) => current.filter((item) => item.message.id !== id));
        return {
          sent: false,
          restoreText: !privateVerification || !explicitVerification,
          restoreRecording: !privateVerification,
        };
      }
      if (!replyId && (clearedHistory.value.at ?? null) !== sentChatClearedAt) {
        failed = true;
        retry.value = null;
        if (recordingKey) recordingIds.value.delete(recordingKey);
        setOptimistic((current) => current.filter((item) => item.message.id !== id));
        setError(chatText.thisMessageWasCancelledWhenTheChat);
        return {
          sent: false,
          restoreText: true,
          restoreRecording: true,
        };
      }
      if (replyId && (hiddenMessageIds.value.has(replyId) || replyRetired())) {
        failed = true;
        retry.value = previousAttempt
          ? {
              ...previousAttempt,
              replyId: undefined,
              body: undefined,
              retired: true,
            }
          : null;
        setOptimistic((current) => current.filter((item) => item.message.id !== id));
        setError(chatText.theReplyIsUnavailableInThisConversation);
        return {
          sent: false,
          restoreText: !privateVerification || !explicitVerification,
          restoreRecording: !privateVerification,
        };
      }
      if (replyId && replyNeedsValidation(replyId)) {
        const expectedEpoch = hiddenHistory.value.epoch;
        try {
          const nearby = await api<Message[]>(
            `/api/messages/around/${encodeURIComponent(replyId)}${aroundScope.value}`,
            {
              signal: AbortSignal.timeout(15_000),
            },
          );
          if (threadRef.value !== sentThread)
            return {
              sent: true,
            };
          if (hiddenHistory.value.epoch !== expectedEpoch) {
            failed = true;
            setOptimistic((current) => current.filter((item) => item.message.id !== id));
            setError(chatText.theReplyChangedWhileSendingTryAgain);
            return {
              sent: false,
              restoreText: true,
              restoreRecording: true,
            };
          }
          if (!nearby.some((message) => message.id === replyId)) {
            replyUnavailable = true;
            retireReplyTarget(replyId);
          } else confirmReplyTarget(replyId, expectedEpoch);
        } catch (cause) {
          if (threadRef.value !== sentThread)
            return {
              sent: true,
            };
          if (cause instanceof ApiError && cause.status === 404) {
            replyUnavailable = true;
            retireReplyTarget(replyId);
          } else setError(errorMessage(cause));
          failed = true;
          setOptimistic((current) => current.filter((item) => item.message.id !== id));
          if (replyUnavailable) setError(chatText.theReplyIsUnavailableInThisConversation);
          return {
            sent: false,
            restoreText: true,
            restoreRecording: true,
          };
        }
        if (replyUnavailable) {
          failed = true;
          setOptimistic((current) => current.filter((item) => item.message.id !== id));
          setError(chatText.theReplyIsUnavailableInThisConversation);
          return {
            sent: false,
            restoreText: true,
            restoreRecording: true,
          };
        }
      }
      const messageBody =
        submittedBody ??
        JSON.stringify({
          threadId: sentThread,
          ...(props.chat
            ? {
                botId: props.chat.id,
              }
            : {}),
          chatClearedAt: sentChatClearedAt,
          clientMessageId: id,
          text: value,
          ...(displayText
            ? {
                displayText,
              }
            : {}),
          attachmentIds,
          ...(replyId
            ? {
                replyToMessageId: replyId,
                ...(reply?.isQuote
                  ? {
                      replyQuote: reply.text.slice(0, 4000),
                    }
                  : {}),
              }
            : {}),
          ...(seenMessageId
            ? {
                seenMessageId,
              }
            : {}),
          ...(verificationRequestId
            ? {
                verificationRequestId,
              }
            : {}),
          ...(questionAnswer
            ? {
                questionAnswer,
              }
            : {}),
          ...(cardChoice
            ? {
                cardChoice: true,
              }
            : {}),
          ...(approvalAnswer
            ? {
                approvalAnswer,
              }
            : {}),
        });
      submittedBody = messageBody;
      let body: string | FormData = messageBody;
      if (submittedRecording) {
        body = new FormData();
        body.append('message', messageBody);
        body.append('file', submittedRecording);
      }
      const response = await apiResponse(recording ? '/api/messages/audio' : '/api/messages', {
        method: 'POST',
        credentials: 'same-origin',
        headers: recording
          ? undefined
          : {
              'Content-Type': 'application/json',
            },
        body,
      });
      const result = (await response
        .clone()
        .json()
        .catch(() => ({}))) as Partial<SubmitMessageResponse> & {
        error?: string;
        attachments?: Artifact[];
        retryable?: boolean;
        code?: string;
      };
      verificationStatus = result.verificationStatus;
      privateVerification ||= verificationStatus !== undefined;
      if (!response.ok) {
        retryableFailure = result.retryable === true;
        responseConflict = response.status === 409;
        replyUnavailable =
          Boolean(replyId) &&
          (response.status === 404 ||
            (response.status === 400 &&
              result.error === 'The reply is unavailable in this conversation.'));
        questionUnavailable =
          response.status === 409 &&
          (result.code === 'question_unavailable' || result.code === 'approval_unavailable') &&
          Boolean((questionAnswer || approvalAnswer) && replyId) &&
          !privateVerification;
        if (response.status === 409 && verificationStatus === undefined)
          void props.refresh().catch(() => {});
        throw await responseError(response);
      }
      if (threadRef.value !== sentThread)
        return {
          sent: true,
        };
      if (result.messageId !== id || typeof result.turnId !== 'string')
        throw new Error(chatText.theMessageCouldNotBeConfirmedTrySending);
      const turnId = result.turnId;
      if (!privateVerification)
        captureAnalytics('chat_message_sent', {
          has_attachments: attachments.length > 0 || Boolean(recording),
          input: recording ? 'voice' : 'text',
          is_reply: Boolean(replyId),
          source,
        });
      const messageText =
        typeof result.messageText === 'string'
          ? result.messageText
          : privateVerification
            ? masked
            : message.text;
      retry.value = null;
      setOptimistic((current) =>
        current.map((item) =>
          item.message.id === id
            ? {
                ...item,
                audio:
                  privateVerification ||
                  result.attachments?.some((attachment) => attachment.mimeType.startsWith('audio/'))
                    ? undefined
                    : item.audio,
                message: {
                  ...item.message,
                  turnId,
                  text: messageText,
                  ...(privateVerification
                    ? {
                        displayText: undefined,
                      }
                    : typeof result.displayText === 'string'
                      ? {
                          displayText: result.displayText,
                        }
                      : {}),
                  ...(typeof result.audioCaption === 'string'
                    ? {
                        audioCaption: result.audioCaption,
                      }
                    : {}),
                  ...(result.attachments
                    ? {
                        attachments: result.attachments,
                      }
                    : {}),
                },
              }
            : item,
        ),
      );
      if (verificationStatus === 'unavailable')
        setError(verificationFailure(verificationStatus, false));
      await props.refresh().catch(() => {});
      return {
        sent: true,
      };
    } catch (cause) {
      if (threadRef.value !== sentThread)
        return {
          sent: true,
        };
      const acknowledged = acknowledgedIds.value.has(id);
      if (acknowledged && !responseConflict) {
        retry.value = null;
        return {
          sent: true,
        };
      }
      failed = true;
      const retiredReply = Boolean(
        replyId && (replyUnavailable || hiddenMessageIds.value.has(replyId) || replyRetired()),
      );
      if (questionUnavailable && replyId && !retiredReply) {
        retry.value = null;
        setOptimistic((current) => current.filter((item) => item.message.id !== id));
        setUnavailableQuestions((current) => new Set([...current, replyId]));
        if (reply)
          reply = {
            ...reply,
            answerQuestion: undefined,
          };
        setReplyTo((current) =>
          current?.id === replyId
            ? {
                ...current,
                answerQuestion: undefined,
              }
            : current,
        );
        return {
          sent: false,
          restoreText: true,
          restoreRecording: true,
          questionUnavailable: true,
        };
      }
      if (retryableFailure && recordingKey && !retiredReply)
        recordingIds.value.delete(recordingKey);
      if (retiredReply && replyId) retireReplyTarget(replyId);
      retry.value =
        responseConflict && acknowledged
          ? null
          : retiredReply &&
              !replyUnavailable &&
              !questionUnavailable &&
              !privateVerification &&
              signature !== null &&
              plainSignature !== null &&
              submittedBody
            ? {
                id,
                threadId: sentThread,
                signature,
                plainSignature,
                retired: true,
                recording: submittedRecording,
              }
            : !retiredReply &&
                !privateVerification &&
                !retryableFailure &&
                signature !== null &&
                plainSignature !== null &&
                submittedBody
              ? {
                  id,
                  threadId: sentThread,
                  signature,
                  plainSignature,
                  replyId,
                  recording: submittedRecording,
                  body: submittedBody,
                }
              : null;
      setOptimistic((current) => current.filter((item) => item.message.id !== id));
      const failure = privateVerification
        ? attachments.length
          ? chatText.sendTheSecurityCodeByItselfWithoutAttachments
          : verificationFailure(verificationStatus, verificationRequests.length > 1)
        : errorMessage(cause);
      if (!silentError) setError(failure);
      captureAnalytics('ui_error', {
        area: 'chat',
        action: 'send',
      });
      return {
        sent: false,
        restoreText: !privateVerification || !explicitVerification,
        restoreRecording: !privateVerification,
        error: failure,
      };
    } finally {
      if (replyId) {
        const sends = activeReplySends.value.get(replyId);
        sends?.delete(activeReply);
        if (!sends?.size) activeReplySends.value.delete(replyId);
      }
      outstandingSends.value--;
      finished(!failed);
      if (
        failed &&
        reply &&
        !directAnswer &&
        !replyUnavailable &&
        !hiddenMessageIds.value.has(reply.id) &&
        !replyRetired() &&
        sequence === sendCount.value
      )
        setReplyTo((current) => current ?? reply);
      if (threadRef.value === sentThread && --pendingSends.value === 0) {
        sendQueue.value = Promise.resolve(true);
        sending.value = false;
      }
    }
  }
  onChanges(
    () => [props.requestedMessage, props.state.configuration.llmReady, welcoming.value],
    () => {
      if (!props.requestedMessage || !props.state.configuration.llmReady || welcoming.value) return;
      if (handledRequest.value === props.requestedMessage.id) return;
      handledRequest.value = props.requestedMessage.id;
      props.onRequestHandled?.(props.requestedMessage.id);
      setReplyTo(null);
      const requestedThread = threadId.value;
      const request: {
        text: string;
        result?: ComposerSendResult;
      } = {
        text: props.requestedMessage.text,
      };
      requestedSends.value.push(request);
      void send(props.requestedMessage.text, [], null, 'ask_nod').then((result) => {
        if (threadRef.value !== requestedThread) return;
        request.result = result;
        if (requestedSends.value.some((item) => !item.result)) return;
        const unsent = requestedSends.value
          .filter((item) => item.result && !item.result.sent && item.result.restoreText)
          .map((item) => item.text);
        requestedSends.value = [];
        if (unsent.length) composer.value?.prependText(unsent.join('\n\n'));
        composer.value?.focus();
      });
    },
  );
  function cancelHistory() {
    const request = historyRequest.value;
    if (!request) return;
    request.controller.abort();
    historyRequest.value = null;
    if (historyCursor.value === request.cursor) historyCursor.value = null;
    historyAnchor.value = null;
    loadingHistory.value = false;
  }
  onChanges(
    () => [historyEpoch.value, threadId.value],
    () => {
      if (historyEpoch.value === 0 || hiddenHistory.value.threadId !== threadId.value) return;
      historyVersion.value++;
      cancelHistory();
      historyReload.value?.controller.abort();
      historyReload.value = null;
      historyCursor.value = null;
      historyAnchor.value = null;
      focusRequest.value++;
      focusLoading.value = false;
      historyError.value = '';
      setHistoryPage({
        threadId: threadId.value,
        epoch: historyEpoch.value,
        messages: [],
      });
      const oldest = hiddenHistory.value.oldest;
      if (!oldest) return;
      const controller = new AbortController();
      const request = {
        epoch: historyEpoch.value,
        controller,
      };
      historyReload.value = request;
      loadingHistory.value = true;
      void (async () => {
        let before = props.state.messages[0];
        let messages: Message[] = [];
        let hasMore = false;
        for (let page = 0; before && page < 5; page++) {
          const query = new URLSearchParams({
            threadId: threadId.value,
            before: before.createdAt,
            beforeId: before.id,
          });
          const result = await api<MessageHistoryPage>(`${messagesUrl.value}?${query}`, {
            signal: controller.signal,
          });
          if (controller.signal.aborted || hiddenHistory.value.epoch !== historyEpoch.value) return;
          messages = mergeMessages(messages, result.messages, hiddenMessageIds.value);
          hasMore = result.hasMore;
          const first = messages[0];
          if (!first || !hasMore || atOrBefore(first, oldest) || atOrBefore(before, first)) break;
          before = first;
        }
        if (controller.signal.aborted || hiddenHistory.value.epoch !== historyEpoch.value) return;
        setHistoryPage((current) => ({
          threadId: threadId.value,
          epoch: historyEpoch.value,
          messages: mergeMessages(
            current.threadId === threadId.value && current.epoch === historyEpoch.value
              ? current.messages
              : [],
            messages,
            hiddenMessageIds.value,
          ),
          hasMore,
        }));
      })()
        .catch((cause) => {
          if (!controller.signal.aborted && hiddenHistory.value.epoch === historyEpoch.value)
            historyError.value = errorMessage(cause);
        })
        .finally(() => {
          if (historyReload.value !== request) return;
          historyReload.value = null;
          if (hiddenHistory.value.epoch === historyEpoch.value) loadingHistory.value = false;
        });
      return () => controller.abort();
    },
  );
  onChanges(
    () => [
      threadId.value,
      hiddenCount.value,
      historyEpoch.value,
      replyTo.value?.id,
      failedReplyValidation.value,
      retry.value?.replyId,
      focusTarget.value?.id,
      optimistic.value,
    ],
    () => {
      if (hiddenCount.value <= (props.state.hiddenMessageIds?.length ?? 0)) return;
      const targets = new Set([
        replyTo.value?.id,
        taskReply.value,
        retry.value?.replyId,
        focusTarget.value?.id,
        ...optimistic.value
          .filter((item) => item.threadId === threadId.value)
          .map((item) => item.message.replyTo?.id),
      ]);
      const unchecked = [...targets].filter((id): id is string =>
        Boolean(id && replyNeedsValidation(id) && !replyValidationFailed(id)),
      );
      if (!unchecked.length) return;
      const controller = new AbortController();
      const focusVersion = focusRequest.value;
      for (const id of unchecked)
        void api<Message[]>(`/api/messages/around/${encodeURIComponent(id)}${aroundScope.value}`, {
          signal: controller.signal,
        })
          .then((messages) => {
            if (
              controller.signal.aborted ||
              threadRef.value !== threadId.value ||
              hiddenHistory.value.epoch !== historyEpoch.value
            )
              return;
            if (!messages.some((message) => message.id === id)) {
              retireReplyTarget(id);
              return;
            }
            confirmReplyTarget(id, historyEpoch.value);
            if (
              (focusTarget.value?.id === id && focusRequest.value === focusVersion) ||
              replyTo.value?.id === id
            )
              setHistoryPage((current) => ({
                threadId: threadId.value,
                epoch: historyEpoch.value,
                messages: mergeMessages(
                  current.threadId === threadId.value && current.epoch === historyEpoch.value
                    ? current.messages
                    : [],
                  messages,
                  hiddenMessageIds.value,
                ),
                hasMore:
                  current.threadId === threadId.value && current.epoch === historyEpoch.value
                    ? current.hasMore
                    : undefined,
              }));
          })
          .catch((cause) => {
            if (
              controller.signal.aborted ||
              threadRef.value !== threadId.value ||
              hiddenHistory.value.epoch !== historyEpoch.value
            )
              return;
            if (cause instanceof ApiError && cause.status === 404) {
              retireReplyTarget(id);
              if (focusTarget.value?.id === id && focusRequest.value === focusVersion) {
                setFocusTarget((current) => (current?.id === id ? null : current));
                canReturn.value = false;
                returnPosition.value = null;
              }
            } else {
              if (replyTo.value?.id === id)
                failedReplyValidation.value = {
                  threadId: threadId.value,
                  epoch: historyEpoch.value,
                  id,
                };
              if (focusTarget.value?.id === id && focusRequest.value === focusVersion) {
                setFocusTarget((current) => (current?.id === id ? null : current));
                setError(errorMessage(cause));
              }
            }
          });
      return () => controller.abort();
    },
  );
  onChanges(
    () => [
      unreadVisit.value,
      unreadVisit.value?.cursor,
      unreadPending.value,
      unreadError.value,
      unreadAttempt.value,
      foreground.value,
      historyEpoch.value,
    ],
    () => {
      const activeUnreadVisit = unreadVisit.value;
      if (
        !foreground.value ||
        !activeUnreadVisit?.cursor ||
        !unreadPending.value ||
        unreadError.value
      )
        return;
      cancelHistory();
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      const epoch = historyEpoch.value;
      void loadUnreadChatBoundary(
        activeUnreadVisit.messages,
        activeUnreadVisit.hasEarlier,
        activeUnreadVisit.cursor,
        (before, signal) => {
          const query = new URLSearchParams({
            threadId: threadId.value,
            before: before.createdAt,
            beforeId: before.id,
          });
          return api<MessageHistoryPage>(`${messagesUrl.value}?${query}`, {
            signal,
          });
        },
        signal,
      )
        .then(async (result) => {
          if (
            controller.signal.aborted ||
            currentUnreadVisit.value !== activeUnreadVisit ||
            hiddenHistory.value.epoch !== epoch
          )
            return;
          const element = scroll.value;
          if (element)
            historyAnchor.value = {
              version: historyVersion.value,
              position: scrollPosition(element),
              height: element.scrollHeight,
              following: stickToBottom.value,
            };
          setHistoryPage((current) => {
            const previous =
              current.threadId === threadId.value && current.epoch === epoch
                ? current.messages
                : [];
            const messages = mergeMessages(previous, result.messages, hiddenMessageIds.value);
            return {
              threadId: threadId.value,
              epoch,
              messages,
              hasMore:
                messages[0]?.id === result.messages[0]?.id
                  ? result.hasMore
                  : current.threadId === threadId.value && current.epoch === epoch
                    ? current.hasMore
                    : undefined,
            };
          });
          unreadHistory.value = {
            visit: activeUnreadVisit,
            messageId: result.messageId,
          };
          await nextTick();
        })
        .catch((cause) => {
          if (
            !controller.signal.aborted &&
            currentUnreadVisit.value === activeUnreadVisit &&
            hiddenHistory.value.epoch === epoch
          )
            unreadFailure.value = {
              visit: activeUnreadVisit,
              error: errorMessage(cause),
            };
        });
      return () => controller.abort();
    },
  );
  onEachRender(() => {
    if (!visible.value || historyRequest.value?.version !== historyVersion.value) cancelHistory();
  });
  onMount(() => {
    const changed = () => {
      if (document.visibilityState !== 'visible') cancelHistory();
      else latestScrollUpdate.value();
    };
    document.addEventListener('visibilitychange', changed);
    return () => {
      document.removeEventListener('visibilitychange', changed);
      historyRequest.value?.controller.abort();
      historyRequest.value = null;
    };
  });
  async function history(retryHistory = false) {
    const first = persistedMessages.value[0];
    const element = scroll.value;
    if (
      !visible.value ||
      !hasEarlier.value ||
      !first ||
      !element?.clientHeight ||
      !element.getClientRects().length ||
      document.visibilityState !== 'visible' ||
      historyRequest.value ||
      historyReload.value ||
      historyPage.value.epoch !== historyEpoch.value
    )
      return;
    const cursor = `${threadId.value}:${first.createdAt}:${first.id}`;
    if (!retryHistory && (historyError.value || historyCursor.value === cursor)) return;
    const request = {
      version: ++historyVersion.value,
      cursor,
      controller: new AbortController(),
    };
    const epoch = historyEpoch.value;
    historyRequest.value = request;
    historyCursor.value = cursor;
    loadingHistory.value = true;
    historyError.value = '';
    try {
      const query = new URLSearchParams({
        threadId: threadId.value,
        before: first.createdAt,
        beforeId: first.id,
      });
      const result = await api<MessageHistoryPage>(`${messagesUrl.value}?${query}`, {
        signal: request.controller.signal,
      });
      if (
        request.controller.signal.aborted ||
        request.version !== historyVersion.value ||
        hiddenHistory.value.epoch !== epoch ||
        threadRef.value !== threadId.value
      )
        return;
      historyAnchor.value = {
        version: request.version,
        position: scrollPosition(element),
        height: element.scrollHeight,
        following: stickToBottom.value,
      };
      const progressed =
        mergeMessages(persistedMessages.value, result.messages, hiddenMessageIds.value)[0]?.id !==
        first.id;
      historyRequest.value = null;
      setHistoryPage((current) => ({
        threadId: threadId.value,
        epoch,
        messages: mergeMessages(
          current.threadId === threadId.value && current.epoch === epoch ? current.messages : [],
          result.messages,
          hiddenMessageIds.value,
        ),
        hasMore: result.hasMore && progressed,
      }));
      loadingHistory.value = false;
      await nextTick();
    } catch (cause) {
      if (
        !request.controller.signal.aborted &&
        request.version === historyVersion.value &&
        hiddenHistory.value.epoch === epoch &&
        threadRef.value === threadId.value
      )
        historyError.value = errorMessage(cause);
    } finally {
      if (historyRequest.value === request) {
        historyRequest.value = null;
        if (request.controller.signal.aborted || request.version !== historyVersion.value)
          historyCursor.value = null;
        if (hiddenHistory.value.epoch === epoch) loadingHistory.value = false;
      }
    }
  }
  function loadHistoryNearTop() {
    const element = scroll.value;
    if (
      !visible.value ||
      focusTarget.value ||
      focusLoading.value ||
      unreadPending.value ||
      returning.value ||
      historyError.value ||
      !hasEarlier.value ||
      !element ||
      element.scrollTop > 160
    )
      return;
    void history();
  }
  function cancelReturn() {
    returning.value = false;
    unreadPositioned.value = currentUnreadVisit.value;
  }
  function cancelFocusedMessage() {
    focusRequest.value++;
    focusLoading.value = false;
    setFocusTarget(null);
    cancelHistory();
    returnPosition.value = null;
    unreadPositioned.value = currentUnreadVisit.value;
    canReturn.value = false;
  }
  function reportRead() {
    const element = scroll.value;
    if (
      !visible.value ||
      focusTarget.value ||
      (props.readCursor === null && !readUnavailable.value) ||
      (unreadPending.value && unreadPositioned.value !== unreadVisit.value) ||
      !element ||
      !element.clientHeight ||
      !element.getClientRects().length ||
      document.visibilityState !== 'visible' ||
      !document.hasFocus()
    )
      return;
    if (
      Array.from(
        document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]'),
      ).some((dialog) => dialog.getClientRects().length)
    )
      return;
    if (element.scrollHeight - element.scrollTop - element.clientHeight <= 24)
      props.onReadLatest?.(threadId.value);
  }
  function updateAway() {
    const element = scroll.value;
    if (!element || !visible.value || !element.clientHeight) return;
    if (unreadPending.value && unreadPositioned.value !== unreadVisit.value) return;
    if (
      stickToBottom.value &&
      !returning.value &&
      !window.getSelection()?.toString() &&
      (scrollSize.value.content !== element.scrollHeight ||
        scrollSize.value.viewport !== element.clientHeight)
    )
      element.scrollTop = element.scrollHeight;
    scrollSize.value = {
      content: element.scrollHeight,
      viewport: element.clientHeight,
    };
    const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
    if (distance > 24 && returning.value) return;
    returning.value = false;
    stickToBottom.value = distance <= 24;
    const since = Date.parse(allMessages.value.at(-1)?.createdAt ?? '') || Date.now();
    setAway((current) =>
      distance <= 24
        ? null
        : (current ?? {
            since,
          }),
    );
    reportRead();
    loadHistoryNearTop();
  }
  onChanges(
    () => [
      props.state.messages,
      historyPage.value,
      optimistic.value,
      visible.value,
      props.onReadLatest,
      focusTarget.value,
      loadingHistory.value,
      historyError.value,
      hasEarlier.value,
      unreadPending.value,
    ],
    () => {
      const frame = requestAnimationFrame(updateAway);
      const observer =
        typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateAway);
      if (scroll.value) observer?.observe(scroll.value);
      if (scroll.value?.firstElementChild) observer?.observe(scroll.value.firstElementChild);
      window.addEventListener('resize', updateAway);
      return () => {
        cancelAnimationFrame(frame);
        observer?.disconnect();
        window.removeEventListener('resize', updateAway);
      };
    },
  );
  const updateAwayRef = shallowRef(updateAway);
  onChanges(
    () => [props.streams, visible.value],
    () => {
      if (!visible.value) return;
      const frame = requestAnimationFrame(() => updateAwayRef.value());
      return () => cancelAnimationFrame(frame);
    },
  );
  const ensureNoReplyDraft = (messageId: string) => {
    if (replyTo.value?.id === messageId && composer.value?.hasDraft()) {
      composer.value.focus();
      throw new Error(chatText.sendYourAnswerFromTheComposerToInclude);
    }
  };
  const clearUneditedReply = (messageId: string) => {
    if (replyTo.value?.id === messageId && !composer.value?.hasDraft())
      setReplyTo((current) => (current?.id === messageId ? null : current));
  };
  const messageRowActionsRef = shallowRef<MessageRowActions>(null!);
  const persistedMessageElements = computed(() =>
    visiblePersistedMessages.value.map((message, index) => {
      const started = startedTask(message);
      const work = started ? undefined : message.role === 'assistant' ? message.work : undefined;
      const workItem = work
        ? live.value.find((entry) =>
            work.kind === 'task' ? entry.taskId === work.id : entry.runId === work.id,
          )
        : undefined;
      const workMoved = work?.kind === 'task' && routedItem.value?.taskId === work.id;
      const workStatus: MessageWork['status'] | undefined = work
        ? message.approval?.state === 'pending' || message.answerChoicesPending
          ? 'needs_you'
          : workItem && !workMoved
            ? 'working'
            : 'idle'
        : undefined;
      const workTask =
        work?.kind === 'task'
          ? props.state.tasks?.find((entry) => entry.id === work.id)
          : undefined;
      const startedAnswer = started
        ? allMessages.value.findLast(
            (item) => item.role === 'assistant' && item.replyToMessageId === message.id,
          )
        : undefined;
      const approvedTask = approvalTask(message);
      return (
        <Fragment key={message.streamId ?? message.id}>
          {(!index ||
            !isSameDay(
              visiblePersistedMessages.value[index - 1].createdAt,
              message.createdAt,
              dateFormat.value,
            )) && (
            <div
              class="day-divider"
              ref={
                !index && !hasEarlier.value && message.id === unreadBoundary.value
                  ? unreadDivider
                  : undefined
              }
            >
              <span>{formatDayLabel(message.createdAt, dateFormat.value)}</span>
            </div>
          )}
          {message.id === unreadBoundary.value && (index > 0 || hasEarlier.value) && (
            <div
              class="unread-divider"
              ref={unreadDivider}
              role="separator"
              aria-label={chatText.newMessages}
            >
              <span aria-hidden="true">{chatText.newMessages}</span>
            </div>
          )}
          {message.suggestions?.tasks.length &&
          message.suggestions.tasks.every((task) => task.origin === 'helper') ? (
            <HelperChoices
              id={message.id}
              grouped={
                message.id !== unreadBoundary.value &&
                messagesAreGrouped(
                  visiblePersistedMessages.value[index - 1],
                  message,
                  dateFormat.value,
                )
              }
              speakerName={props.chat?.name}
              suggestions={message.suggestions}
              answered={allMessages.value
                .slice(allMessages.value.findIndex((item) => item.id === message.id) + 1)
                .some(
                  (item) =>
                    item.role === 'user' && (item.turnId || persistedIds.value.has(item.id)),
                )}
              disabled={
                sending.value ||
                !props.state.configuration.llmReady ||
                welcoming.value ||
                spendingPaused.value
              }
              onPick={async (text, position) => {
                const result = await send(
                  text,
                  [],
                  null,
                  position >= 0 ? 'task_card' : 'composer',
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  true,
                );
                if (!result.sent && result.error) throw new Error(result.error);
                if (result.sent && position >= 0)
                  captureAnalytics('task_card_started', {
                    origin: 'helper',
                    position,
                  });
                return result.sent;
              }}
            />
          ) : message.suggestions && !message.suggestions.offer ? (
            <TaskCards
              id={message.id}
              grouped={
                message.id !== unreadBoundary.value &&
                messagesAreGrouped(
                  visiblePersistedMessages.value[index - 1],
                  message,
                  dateFormat.value,
                )
              }
              suggestions={message.suggestions}
              connections={pageData.value.data ?? []}
              status={(task) =>
                suggestedTaskStatus(
                  {
                    messages: allMessages.value,
                    tasks: props.state.tasks,
                    turns: props.state.turns,
                  },
                  task.title,
                  allMessages.value.findIndex((item) => item.id === message.id),
                  persistedIds.value,
                )
              }
              disabled={
                !props.state.configuration.llmReady || welcoming.value || spendingPaused.value
              }
              onStart={(task, position) => {
                captureAnalytics('task_card_started', {
                  ...(task.kind
                    ? {
                        kind: task.kind === 'ongoing' ? 'ongoing' : 'immediate',
                      }
                    : {}),
                  origin: task.origin ?? 'learned',
                  position,
                });
                void send(task.title, [], null, 'task_card');
              }}
            />
          ) : (
            <MemoizedMessageRow
              actionsRef={messageRowActionsRef}
              key={message.streamId ?? message.id}
              message={message}
              speakerName={props.chat?.name}
              replyFrom={message.replyTo?.role === 'assistant' ? props.chat?.name : undefined}
              workTitle={work?.title}
              workStatus={workStatus}
              workDone={workTask?.status === 'done'}
              workLive={workMoved ? undefined : workItem}
              workTaskId={workTask?.id}
              workTaskMessageId={workTask?.messageId ?? undefined}
              startedTask={started}
              startedTaskRunning={
                started ? live.value.some((item) => item.taskId === started.id) : false
              }
              startedTaskAnswerId={startedAnswer?.id}
              approvalTaskId={approvedTask?.id}
              taskStopped={approvedTask?.status === 'cancelled'}
              answersDisabled={
                sending.value || !props.state.configuration.llmReady || welcoming.value
              }
              canRetry={
                message.role === 'assistant' &&
                Boolean(message.retryable) &&
                !hasActiveStreams.value &&
                index === visiblePersistedMessages.value.length - 1 &&
                !sending.value &&
                !props.state.turns.some(
                  (turn) => turn.status === 'running' || turn.status === 'queued',
                ) &&
                props.state.configuration.llmReady
              }
              recovery={
                cardRecovery.value && message.id === lastMessage.value?.id
                  ? cardRecovery.value
                  : undefined
              }
              chosenText={cardChoices.value.get(message.id)}
              canChoose={
                message.presentation?.type !== 'draft' ||
                index > lastOwnerIndex.value ||
                cardChoices.value.has(message.id)
              }
              canPass={
                message.presentation?.type === 'pass' &&
                !message.passed &&
                index > lastOwnerIndex.value
              }
              canReply={Boolean(message.turnId || persistedIds.value.has(message.id))}
              codeRequest={codeRequests.value.has(message.id)}
              pendingAudio={optimistic.value.find((item) => item.message.id === message.id)?.audio}
              handoffPaused={spendingPaused.value}
              connectedAppIds={connectedAppIds.value}
              arriving={arriving(message)}
              grouped={
                message.id !== unreadBoundary.value &&
                messagesAreGrouped(
                  visiblePersistedMessages.value[index - 1],
                  message,
                  dateFormat.value,
                )
              }
              handoff={
                message.role === 'assistant' &&
                !sending.value &&
                props.state.turns.some((turn) => turn.handoffMessageId === message.id)
              }
            />
          )}
          {message.suggestions?.offer && message.suggestions.apps?.length ? (
            <SenderOffer apps={message.suggestions.apps} standalone />
          ) : null}
          {message.id === phoneOfferMessageId.value && phoneOffer.value && (
            <PhoneOfferCard
              offer={phoneOffer.value}
              path="chat"
              viewKey={message.id}
              onAnswered={() => void props.refresh().catch(() => {})}
            />
          )}
        </Fragment>
      );
    }),
  );
  return () => {
    const activeOnReturnToMemory = props.onReturnToMemory;
    const activeOnReset = props.onReset;
    visibleRef.value = visible.value;
    hiddenMessageIds.value = hiddenIds.value;
    chatVisible.value = visible.value;
    if (!visible.value) preserveUnreadPosition.value = false;

    if (unreadVisit.value && !unreadVisit.value.cursor && props.readCursor)
      unreadVisit.value.cursor = props.readCursor;
    currentUnreadVisit.value = unreadVisit.value;
    if (unreadVisit.value && unreadBoundary.value !== undefined)
      unreadVisit.value.messageId = unreadBoundary.value;
    threadRef.value = threadId.value;
    latestScrollUpdate.value = updateAway;
    acknowledgedIds.value = persistedIds.value;
    if (chatWork.value && lastChatWork.value?.item !== chatWork.value)
      lastChatWork.value = {
        threadId: threadId.value,
        item: chatWork.value,
      };
    if (arrivals.value.threadId !== threadId.value)
      arrivals.value = {
        threadId: threadId.value,
        keys: new Set(),
      };
    for (const id of streamTimes.value.keys())
      if (!streamIds.value.has(id)) streamTimes.value.delete(id);
    updateAwayRef.value = updateAway;
    messageRowActionsRef.value = {
      async stopTask(taskId) {
        captureAnalytics('task_action', {
          action: 'stop',
        });
        await post(`/api/tasks/${taskId}/stop`);
      },
      recover(useAlternative) {
        void recover(useAlternative ? props.state.configuration.modelAlternative : undefined);
      },
      retry(message) {
        void send(
          commonText.continue,
          [],
          {
            id: message.id,
            role: 'assistant',
            text: message.text,
          },
          'composer',
        );
      },
      async choose(message, value) {
        ensureNoReplyDraft(message.id);
        const result = await send(
          value,
          [],
          {
            id: message.id,
            role: 'assistant',
            text: message.text,
          },
          'answer_choice',
        );
        if (!result.sent && result.error) throw new Error(result.error);
        if (result.sent) clearUneditedReply(message.id);
        return result.sent;
      },
      async answer(message, value, answer) {
        ensureNoReplyDraft(message.id);
        if (
          message.interaction?.id &&
          message.interaction.status === 'open' &&
          'choiceIds' in answer &&
          !answer.custom
        ) {
          try {
            await post(`/api/interactions/${message.interaction.id}/select`, {
              optionIds: answer.choiceIds,
            });
            clearUneditedReply(message.id);
            return true;
          } catch (caught) {
            const code = (
              caught as {
                code?: string;
              }
            )?.code;
            if (code === 'interaction_closed' || code === 'interaction_expired')
              return 'unavailable';
            throw caught;
          }
        }
        const result = await send(
          value,
          [],
          {
            id: message.id,
            role: 'assistant',
            text: message.text,
          },
          'answer_choice',
          undefined,
          answer,
        );
        if (result.questionUnavailable) return 'unavailable';
        if (!result.sent && result.error) throw new Error(result.error);
        if (result.sent) clearUneditedReply(message.id);
        return result.sent;
      },
      async dismiss(message) {
        const clearReply = () => {
          setUnavailableQuestions((current) => new Set([...current, message.id]));
          setReplyTo((current) => {
            if (current?.id !== message.id) return current;
            if (!composer.value?.hasDraft()) return null;
            if (!current?.answerQuestion) return current;
            const { answerQuestion: _, ...rest } = current;
            return rest;
          });
        };
        const interactionId = message.interaction?.id;
        const endpoint = interactionId
          ? message.interaction?.status === 'open'
            ? `/api/interactions/${interactionId}/dismiss`
            : null
          : message.answerChoicesPending
            ? `/api/messages/${message.id}/dismiss`
            : null;
        if (!endpoint) {
          clearReply();
          return true;
        }
        try {
          await post(endpoint, {});
          clearReply();
          return true;
        } catch (caught) {
          const code = (
            caught as {
              code?: string;
            }
          )?.code;
          if (
            code === 'interaction_closed' ||
            code === 'interaction_not_found' ||
            code === 'question_not_found' ||
            code === 'question_unavailable'
          ) {
            clearReply();
            return true;
          }
          throw caught;
        }
      },
      async approve(message, approved, label) {
        const result = await send(
          label,
          [],
          {
            id: message.id,
            role: 'assistant',
            text: message.text,
          },
          'approval_card',
          undefined,
          undefined,
          undefined,
          {
            approvalId: message.approval!.id,
            approved,
          },
        );
        if (result.questionUnavailable) return 'unavailable';
        if (!result.sent && result.error) throw new Error(result.error);
        return result.sent;
      },
      async pass(message) {
        const capture = analyticsForCurrentSession();
        const result = await post<{
          botId: string;
          alreadySent: boolean;
        }>(`/api/messages/${message.id}/pass`, {});
        if (!result.alreadySent) {
          capture('presentation_action', {
            kind: 'pass',
            location: 'message',
            action: 'pass',
          });
          capture('chat_message_sent', {
            has_attachments: false,
            input: 'text',
            is_reply: false,
            source: 'pass',
          });
        }
        await props.refresh().catch(() => {});
        return result;
      },
      reply(message, quote) {
        taskReply.value = null;
        const preview =
          (message.role === 'user' ? message.displayText : undefined) ??
          message.audioCaption ??
          message.text;
        const text =
          preview.trim() || !message.presentation
            ? preview
            : presentationText(message.presentation);
        setReplyTo({
          ...message,
          ...(message.answerChoicesPending
            ? {
                answerQuestion: true as const,
              }
            : {}),
          isQuote: Boolean(quote?.trim()),
          text: quote?.trim() ? quote : text,
        });
        composer.value?.focus();
      },
      openTask(taskId, messageId) {
        const opened = !window.dispatchEvent(
          new CustomEvent('nod:open-task', {
            detail: {
              taskId,
            },
            cancelable: true,
          }),
        );
        if (!opened)
          window.dispatchEvent(
            new CustomEvent('nod:focus-message', {
              detail: {
                messageId,
                taskId,
              },
            }),
          );
      },
    };
    async function stop() {
      if (stopping.value) return;
      const captureAnalytics = analyticsForCurrentSession();
      const stoppedThread = threadId.value;
      stopping.value = true;
      setError('');
      try {
        await post(
          '/api/thread/stop',
          props.chat
            ? {
                botId: props.chat.id,
              }
            : undefined,
        );
        captureAnalytics('chat_stop_requested');
        await props.refresh();
      } catch (cause) {
        if (threadRef.value === stoppedThread) setError(errorMessage(cause));
        captureAnalytics('ui_error', {
          area: 'chat',
          action: 'stop',
        });
      } finally {
        if (threadRef.value === stoppedThread) stopping.value = false;
      }
    }
    const chatActions = (
      <>
        <ChatTools
          files={files.value}
          tasks={props.state.tasks}
          bots={props.state.bots}
          enabled={visible.value}
          botId={props.chat?.id}
        />
        {turnTraces.value && (
          <Tooltip content={tracing.value ? chatText.hideTrace : chatText.showTrace}>
            <Button
              variant="ghost"
              size="icon"
              aria-label={tracing.value ? chatText.hideTrace : chatText.showTrace}
              aria-pressed={tracing.value}
              onClick={() => toggleTrace(!tracing.value)}
            >
              <Route size={16} />
            </Button>
          </Tooltip>
        )}
        {activeOnReset && <ResetChat onReset={() => activeOnReset(threadId.value)} />}
        {props.onFeedback && (
          <FeedbackLauncher
            onFeedback={props.onFeedback}
            onDismissDiscovery={visible.value ? props.onDismissFeedbackDiscovery : undefined}
          />
        )}
      </>
    );
    return (
      <PrivateEntryWorkspace key={`${props.ownerId}.${threadId.value}`} active={visible.value}>
        <ArtifactWorkspace
          className="chat-page"
          files={files.value}
          aside={
            tracing.value && (
              <Suspense fallback={null}>
                <TraceDrawer changed={props.state.turns} onClose={() => toggleTrace(false)} />
              </Suspense>
            )
          }
        >
          {props.toolbarActions || desktopSettingsAvailable() ? (
            <>
              <h1 class="sr-only">{commonText.chat}</h1>
              {props.toolbarActions && teleport(chatActions, props.toolbarActions)}
            </>
          ) : (
            <header class="chat-report-action">
              <h1 class="sr-only">{commonText.chat}</h1>
              {chatActions}
            </header>
          )}
          <div
            class="conversation-scroll"
            ref={scroll}
            onDragover={(event) => {
              if (
                event.dataTransfer!.types.includes('Files') ||
                event.dataTransfer!.types.includes('application/x-nod-artifact')
              ) {
                event.preventDefault();
                (event.currentTarget as HTMLDivElement).dataset.dropFiles = '';
              }
            }}
            onDragleave={(event) => {
              if (!(event.currentTarget as HTMLDivElement).contains(event.relatedTarget as Node))
                delete (event.currentTarget as HTMLDivElement).dataset.dropFiles;
            }}
            onDrop={(event) => {
              delete (event.currentTarget as HTMLDivElement).dataset.dropFiles;
              if ((event.target as HTMLElement).closest('.browser-handoff')) return;
              const artifact = event.dataTransfer!.getData('application/x-nod-artifact');
              if (artifact) {
                event.preventDefault();
                try {
                  const item = JSON.parse(artifact);
                  if (item && ownedArtifactUrl(item.url)) reuseFile(item, 'composer');
                } catch {}
              } else if (event.dataTransfer!.files.length) {
                event.preventDefault();
                composer.value?.upload(Array.from(event.dataTransfer!.files));
              }
            }}
            onScroll={updateAway}
            onScrollend={() => {
              returning.value = false;
              updateAway();
            }}
            onWheel={cancelReturn}
            onTouchstart={cancelReturn}
            onPointerdown={cancelReturn}
            onKeydown={cancelReturn}
          >
            <div class="conversation-column">
              {unreadError.value && (
                <div class="history-control">
                  <Tooltip content={unreadError.value}>
                    <span class="history-error" role="alert">
                      {chatText.couldNotFindTheFirstUnreadMessage}
                    </span>
                  </Tooltip>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      unreadFailure.value = null;
                      setUnreadAttempt((value) => value + 1);
                    }}
                  >
                    {commonText.retry}
                  </Button>
                </div>
              )}
              {unreadPending.value && !unreadError.value && props.readCursor && (
                <div class="history-control" role="status">
                  <LoaderCircle size={16} className="spin" aria-hidden="true" />
                  {chatText.findingNewMessages}
                </div>
              )}
              {persistedMessages.value.length > 0 &&
                (hasEarlier.value || loadingHistory.value || historyError.value) && (
                  <div class="history-control" aria-busy={loadingHistory.value || undefined}>
                    {historyError.value ? (
                      <>
                        <Tooltip content={historyError.value}>
                          <span class="history-error" role="alert">
                            {historyError.value}
                          </span>
                        </Tooltip>
                        <Button variant="ghost" size="sm" onClick={() => void history(true)}>
                          {commonText.retry}
                        </Button>
                      </>
                    ) : loadingHistory.value ? (
                      <span class="history-loading" role="status">
                        <LoaderCircle size={16} className="spin" aria-hidden="true" />
                        {chatText.loadingEarlierMessages}
                      </span>
                    ) : null}
                  </div>
                )}
              {visibleMessages.value.length === 0 &&
                !welcoming.value &&
                !working.value &&
                !sending.value &&
                (props.state.configuration.llmReady
                  ? !props.chat && <Welcome />
                  : modelSetup.value)}
              <div
                class="messages"
                role="log"
                aria-label={chatText.conversation}
                aria-live="polite"
                aria-relevant="additions"
              >
                {[
                  ...persistedMessageElements.value,
                  ...streamingMessages.value.map((message, index) => {
                    const previous =
                      index === 0
                        ? visiblePersistedMessages.value.at(-1)
                        : streamingMessages.value[index - 1];
                    return (
                      <Fragment key={message.streamId ?? message.id}>
                        {(!previous ||
                          !isSameDay(previous.createdAt, message.createdAt, dateFormat.value)) && (
                          <div class="day-divider">
                            <span>{formatDayLabel(message.createdAt, dateFormat.value)}</span>
                          </div>
                        )}
                        {false}
                        <MessageBubble
                          key={message.streamId ?? message.id}
                          message={message}
                          speakerName={props.chat?.name}
                          replyFrom={
                            message.replyTo?.role === 'assistant' ? props.chat?.name : undefined
                          }
                          answersDisabled={
                            sending.value || !props.state.configuration.llmReady || welcoming.value
                          }
                          handoffPaused={spendingPaused.value}
                          connectedAppIds={connectedAppIds.value}
                          streaming
                          arriving={arriving(message)}
                          grouped={messagesAreGrouped(previous, message, dateFormat.value)}
                          handoff={false}
                        />
                        {null}
                        {false}
                      </Fragment>
                    );
                  }),
                ]}
                {planning.value ? (
                  <Working
                    bot={props.chat}
                    label={
                      connected.value
                        ? props.state.planningStep || chatText.pullingTogetherAFewIdeasToGet
                        : undefined
                    }
                  />
                ) : (
                  <Working
                    bot={props.chat}
                    items={
                      connected.value
                        ? holding.value && finishing.value
                          ? [finishing.value, ...live.value]
                          : live.value
                        : []
                    }
                    sending={sending.value}
                    writing={
                      Boolean(streamEntries.value.length) && finishing.value?.doing !== 'tool'
                    }
                    quiet={!streamEntries.value.length}
                    routed={connected.value ? routed.value : undefined}
                  />
                )}
              </div>
              <div ref={bottom} />
            </div>
          </div>
          <div class="chat-bottom conversation-column">
            {(canReturn.value || away.value || activeOnReturnToMemory) && (
              <div class="chat-jump-actions">
                {activeOnReturnToMemory && (
                  <Button
                    className="jump-latest"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      cancelFocusedMessage();
                      activeOnReturnToMemory();
                    }}
                  >
                    <CornerUpLeft size={16} />
                    {chatText.backToMemory}
                  </Button>
                )}
                {canReturn.value && !activeOnReturnToMemory && (
                  <Button
                    className="jump-latest"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      if (scroll.value && returnPosition.value !== null) {
                        stickToBottom.value = false;
                        restoreScrollPosition(scroll.value, returnPosition.value);
                      }
                      cancelFocusedMessage();
                    }}
                  >
                    <CornerUpLeft size={16} />
                    {chatText.returnToPreviousPosition}
                  </Button>
                )}
                {away.value && (
                  <Button
                    className={`jump-latest${unseen.value ? ' has-unseen' : ''}`}
                    variant="outline"
                    size="sm"
                    aria-label={
                      unseen.value
                        ? chatText.backToLatestUnseenNewValue(
                            String(unseen.value),
                            String(unseen.value === 1 ? 'reply' : 'replies'),
                          )
                        : chatText.backToLatest
                    }
                    onClick={() => {
                      unreadPositioned.value = currentUnreadVisit.value;
                      stickToBottom.value = true;
                      returning.value = true;
                      setAway(null);
                      bottom.value?.scrollIntoView({
                        block: 'end',
                        behavior: scrollBehavior(),
                      });
                    }}
                  >
                    <ArrowDown size={16} />
                    {unseen.value
                      ? chatText.valueNewValue2(
                          String(unseen.value > 99 ? '99+' : unseen.value),
                          String(unseen.value === 1 ? 'reply' : 'replies'),
                        )
                      : chatText.backToLatest}
                  </Button>
                )}
              </div>
            )}
            <div
              class="chat-bottom-fade"
              data-away={Boolean(away.value) || undefined}
              aria-hidden="true"
            />
            {replyNotice.value && (
              <Notice
                kind="info"
                onDismiss={() => {
                  replyNotice.value = '';
                }}
              >
                {replyNotice.value}
              </Notice>
            )}
            {props.state.chatRecovery && (
              <Notice kind="info">
                <div class="chat-recovery">
                  <span>{chatText.thisChatNeedsARestartYourMessages}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={
                      !connected.value ||
                      sending.value ||
                      Boolean(chatWork.value) ||
                      recovering.value
                    }
                    onClick={async () => {
                      const expectedThread = threadId.value;
                      recovering.value = true;
                      setError('');
                      try {
                        await post('/api/conversation/restart-context', {
                          threadId: threadId.value,
                          turnId: props.state.chatRecovery!.turnId,
                        });
                        await props.refresh();
                        if (threadRef.value === expectedThread) {
                          setReplyTo(null);
                          replyNotice.value = chatText.chatRestartedSendYourRequestAgain;
                          composer.value?.focus();
                        }
                      } catch (cause) {
                        if (threadRef.value === expectedThread) setError(errorMessage(cause));
                      } finally {
                        recovering.value = false;
                      }
                    }}
                  >
                    {recovering.value ? chatText.restarting : chatText.restartChat}
                  </Button>
                </div>
              </Notice>
            )}
            {error.value && <Notice>{error.value}</Notice>}
            {connectionNotice.value && (
              <Notice
                kind={connectionNotice.value.kind}
                onDismiss={() => {
                  connectionNotice.value = null;
                }}
              >
                {connectionNotice.value.text}
              </Notice>
            )}
            {props.state.configuration.llmReady &&
              props.state.configuration.modelChecking &&
              !props.state.configuration.modelIssue && (
                <div class="chat-model-check" role="status">
                  <LoaderCircle size={14} className="spin" aria-hidden="true" />
                  {chatText.checkingYourModelConnection}
                </div>
              )}
            {props.state.configuration.llmReady &&
              !props.state.chatRecovery &&
              !cardRecovery.value &&
              (props.state.configuration.modelIssue ||
                (modelFailed.value &&
                  (failedRequest.value ||
                    (modelAdvice.value && props.state.configuration.modelAlternative)))) &&
              (() => {
                const issueSummary = props.state.configuration.modelIssue
                  ? describeModelFailure(props.state.configuration.modelIssue.reason)
                  : undefined;
                return (
                  <Notice kind="info">
                    {props.state.configuration.modelIssue
                      ? issueSummary
                        ? chatText.yourModelConnectionNeedsAttentionTitle(
                            String(issueSummary.title),
                          )
                        : chatText.yourModelConnectionNeedsAttentionValue(
                            String(
                              props.state.configuration.modelIssue.reason.replace(
                                /(?<![.!?])$/,
                                '.',
                              ),
                            ),
                          )
                      : chatText.yourModelsLastRequestFailed}
                    <span class="notice-actions">
                      {modelAdvice.value && props.state.configuration.modelAlternative && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          disabled={recovering.value || working.value || sending.value}
                          onClick={() => void recover(props.state.configuration.modelAlternative)}
                        >
                          {commonText.use}
                          {props.state.configuration.modelAlternative.label}
                        </Button>
                      )}
                      {failedRequest.value && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={recovering.value || working.value || sending.value}
                          onClick={() => void recover()}
                        >
                          {commonText.tryAgain}
                        </Button>
                      )}
                      {modelAdvice.value && (
                        <a href="/settings/models">{appPages['/settings/models']}</a>
                      )}
                    </span>
                  </Notice>
                );
              })()}
            {spendingPaused.value && trustRequest.value.data?.limit && (
              <Notice kind="info">
                {chatText.youReachedYour}
                {money(trustRequest.value.data.limit.monthlyUsd)}
                {chatText.monthlySpendingLimitRaiseOrRemoveIt}
                <a href="/usage">{commonText.usage}</a>
                {chatText.orAskNodHere}
              </Notice>
            )}
            <div
              onInputCapture={() => {
                unreadPositioned.value = currentUnreadVisit.value;
              }}
            >
              <ChatComposer
                key={`${props.ownerId}.${threadId.value}.${props.chat?.id ?? ''}`}
                active={visible.value}
                name={props.chat?.name ?? 'Nod'}
                placeholder={
                  props.chat ? chatText.messageValue(String(props.chat.name)) : undefined
                }
                elementRef={composer}
                draftKey={`nod.chat-draft.${props.ownerId}.${threadId.value}${props.chat ? `.${props.chat.id}` : ''}`}
                privateReply={Boolean(props.state.verificationRequests?.length)}
                restoreReply={(saved) => {
                  if (!saved || !hiddenMessageIds.value.has(saved.id)) setReplyTo(saved);
                }}
                ready={!welcoming.value && !recovering.value}
                modelReady={props.state.configuration.llmReady}
                busy={connected.value && working.value}
                onEdit={
                  replyNotice.value
                    ? () => {
                        replyNotice.value = '';
                      }
                    : undefined
                }
                replyTo={
                  replyTo.value?.role === 'assistant' && props.chat
                    ? {
                        ...replyTo.value,
                        from: props.chat.name,
                      }
                    : replyTo.value
                }
                replyPreviewPending={Boolean(
                  replyTo.value &&
                  replyNeedsValidation(replyTo.value.id) &&
                  !replyValidationFailed(replyTo.value.id),
                )}
                retryReplyPreview={
                  replyTo.value &&
                  replyNeedsValidation(replyTo.value.id) &&
                  replyValidationFailed(replyTo.value.id)
                    ? () => {
                        failedReplyValidation.value = null;
                      }
                    : undefined
                }
                clearReply={() => {
                  taskReply.value = null;
                  setReplyTo(null);
                }}
                onSend={(value, attachments, recording, displayText) =>
                  send(
                    value,
                    attachments,
                    replyTo.value,
                    undefined,
                    recording,
                    undefined,
                    displayText,
                  )
                }
                onStop={
                  working.value ||
                  props.state.tasks?.some((task) =>
                    ['queued', 'working', 'needs_you'].includes(task.status),
                  )
                    ? () => void stop()
                    : undefined
                }
                stopping={stopping.value}
                requestedAttachment={props.requestedAttachment}
                onAttachmentHandled={props.onAttachmentHandled}
              />
            </div>
            {!props.state.configuration.llmReady &&
              !working.value &&
              !sending.value &&
              visibleMessages.value.length > 0 &&
              modelSetup.value}
          </div>
        </ArtifactWorkspace>
      </PrivateEntryWorkspace>
    );
  };
});
