import { commonText } from '../strings/common';
import { setter, onChanges, defineView } from '../lib/view';
import { shallowRef, computed } from 'vue';
import type { AppState, Artifact, Message, MessageHistoryPage } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { Button, Notice } from '../design/ui';
import { ChatTop } from '../components/bots';
import { ChatBot, type Bot } from '../lib/bots';
import { streamsForChat, type ActiveStream } from '../lib/streams';
import { Chat } from './chat';
const loadedPages = new Map<string, MessageHistoryPage>();
export const BotChat = defineView(function BotChat(props: {
  bot: Bot;
  ownerId: string;
  state: AppState;
  streams: Record<string, ActiveStream>;
  onMessagesLoaded?(messages: Message[], settledTurnIds: string[]): void;
  connected?: boolean;
  refresh(): Promise<void>;
  visible: boolean;
  onNavigate(path: string): void;
  onRead(chatId: string, at: string): void;
  onFeedback?(): void;
  focusMessageId?: string;
  onReturnToMemory?(): void;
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
}) {
  const page = shallowRef<MessageHistoryPage | null>(loadedPages.get(props.bot.id) ?? null);

  const failure = shallowRef('');

  const attempt = shallowRef(0);
  const setAttempt = setter(attempt);
  const tools = shallowRef<HTMLDivElement | null>(null);
  const setTools = setter(tools);
  const request = shallowRef(0);
  const chatTurns = computed(() => props.state.turns.filter((turn) => turn.botId === props.bot.id));
  const passTargets = computed(
    () =>
      new Set(
        (page.value?.messages ?? []).flatMap((message) =>
          message.presentation?.type === 'pass' && !message.passed
            ? [message.presentation.botId]
            : [],
        ),
      ),
  );
  const passedTurns = computed(() =>
    passTargets.value.size
      ? props.state.turns
          .filter((turn) => turn.botId && passTargets.value.has(turn.botId))
          .map((turn) => turn.id)
          .join()
      : '',
  );
  const version = computed(
    () =>
      `${chatTurns.value.map((turn) => `${turn.id}${turn.status}`).join()}:${passedTurns.value}:${props.bot.status}:${props.bot.latestReply?.id ?? ''}:${props.bot.lastMessage?.text ?? ''}:${props.bot.question ?? ''}`,
  );
  const onLoaded = shallowRef(props.onMessagesLoaded);
  const activeTurnIds = shallowRef(new Set<string>());
  const activeStreams = shallowRef(props.streams);
  onChanges(
    () => [props.bot.id, version.value, attempt.value],
    () => {
      const current = ++request.value;
      void api<MessageHistoryPage>(`/api/bots/${props.bot.id}/messages`)
        .then((next) => {
          if (request.value !== current) return;
          const settledTurnIds = Object.values(activeStreams.value)
            .filter(
              (stream) => stream.botId === props.bot.id && !activeTurnIds.value.has(stream.turnId),
            )
            .map((stream) => stream.turnId);
          onLoaded.value?.(next.messages, settledTurnIds);
          loadedPages.set(props.bot.id, next);
          page.value = next;
          failure.value = '';
        })
        .catch((cause) => {
          if (request.value === current) failure.value = errorMessage(cause);
        });
    },
  );
  const latest = computed(() => page.value?.messages.at(-1)?.createdAt);
  onChanges(
    () => [props.visible, latest.value, props.bot.id],
    () => {
      if (props.visible && latest.value) props.onRead(props.bot.id, latest.value);
    },
  );
  onChanges(
    () => [props.visible, props.onNavigate],
    () => {
      if (!props.visible) return;
      const leave = (event: KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        const busy = [
          ...document.querySelectorAll(
            '[role="dialog"],[role="menu"],.artifact-drawer,.bot-chat-route :is(.composer-reply,.composer.has-recording),#bot-panel:not(.bot-panel-closing)',
          ),
        ].some((element) => element.getClientRects().length);
        if (busy) return;
        const editor = document.querySelector('.bot-chat-route .composer-editor');
        if (editor?.textContent?.trim()) return;
        props.onNavigate('/');
      };
      window.addEventListener('keydown', leave, true);
      return () => window.removeEventListener('keydown', leave, true);
    },
  );
  const scoped = computed<AppState>(() => ({
    ...props.state,
    messages: page.value?.messages ?? ([] as Message[]),
    turns: props.state.turns.filter((turn) => turn.botId === props.bot.id),
    hasEarlierMessages: page.value?.hasMore ?? false,
    hiddenMessageCount: 0,
    hiddenMessageIds: [],
    chatRecovery: undefined,
    planningTasks: false,
    tasks: props.state.tasks?.filter((task) => task.botId === props.bot.id),
    verificationRequests: props.state.verificationRequests?.filter(
      (request) => request.botId === props.bot.id,
    ),
    activity: props.state.activity?.filter((item) => item.botId === props.bot.id),
  }));
  const chatStreams = computed(() => streamsForChat(props.streams, props.bot.id));
  return () => {
    onLoaded.value = props.onMessagesLoaded;
    activeTurnIds.value = new Set(
      chatTurns.value
        .filter((turn) => turn.status === 'queued' || turn.status === 'running')
        .map((turn) => turn.id),
    );
    activeStreams.value = props.streams;
    return (
      <div class="bot-chat-route chat-surface">
        <ChatTop bot={props.bot} toolsRef={setTools} />
        {!page.value && failure.value && (
          <div class="initial-loading">
            <Notice>{failure.value}</Notice>
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              {commonText.tryAgain}
            </Button>
          </div>
        )}
        {(page.value || !failure.value) && (
          <ChatBot.Provider value={props.bot.id}>
            <Chat
              key={props.bot.id}
              chat={props.bot}
              ownerId={props.ownerId}
              state={scoped.value}
              streams={chatStreams.value}
              connected={props.connected}
              refresh={props.refresh}
              visible={props.visible}
              toolbarActions={tools.value}
              readUnavailable
              initialFocusMessageId={props.focusMessageId}
              onReturnToMemory={props.onReturnToMemory}
              onFeedback={props.onFeedback}
              requestedMessage={props.requestedMessage}
              onRequestHandled={props.onRequestHandled}
              requestedAttachment={props.requestedAttachment}
              onAttachmentHandled={props.onAttachmentHandled}
            />
          </ChatBot.Provider>
        )}
      </div>
    );
  };
});
