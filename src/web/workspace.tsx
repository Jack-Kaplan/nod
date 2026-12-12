import { commonText } from './strings/common';
import { workspaceText } from './strings/workspace';
import { onChanges, setter, onMount, defineView, Suspense } from './lib/view';
import { shallowRef, computed, defineAsyncComponent, type VNodeChild } from 'vue';
import { plainText } from './lib/markdown';
import { ArrowLeft } from './design/icons';
import { Chat } from './pages/chat';
import { BotChat } from './pages/bot-chat';
import { ChatTop, BotNav, PanelProvider, NewBotDialog, Toasts, newBot } from './components/bots';
import { SettingsNav } from './components/settings-nav';
import {
  ChatBots,
  chatUnread,
  readChatCursors,
  botIdOf,
  botPath,
  writeChatCursor,
} from './lib/bots';
import { streamsForChat } from './lib/streams';
import type { useAppState } from './hooks/use-app-state';
import type { Artifact } from '../shared/contracts';
import { useChatUnread } from './hooks/use-chat-unread';
import { prefetchPageData, usePageData } from './hooks/use-page-data';
import { Button, Notice } from './design/ui';
import { ChatSkeleton } from './components/startup';
import { Sidebar } from './components/sidebar';
import { PageHeader } from './components/page-title';
import { useSleepNotice } from './components/sleep-notice';
import { navigate, sidebarItems } from './lib/navigation';
import { preparedWorkId } from '../shared/app-links';
import { parseClayAvatar } from '../shared/clay-avatar';
import { readUiPreference, writeUiPreference } from './lib/ui-preferences';
import type { AccountPreferences, SessionResponse } from '../shared/account';
import { isSettingsPage } from './lib/settings-sections';
import type { AccountControls } from './components/account-menu';

import { resolveBrowserRegion, setDateFormat } from './lib/date-format';
import { useBrowserTimeZone } from './hooks/use-browser-time-zone';
import { subscribeDesktopFocusMessage } from './lib/desktop';

import './components/message-presentation.css';
import './components/presentation-booking.css';
import './components/presentation-travel.css';
import './components/presentation-places.css';
import './components/presentation-chart.css';
import './components/presentation-cards.css';
import './components/workspace-command.css';
import './components/message-actions.css';
import './components/action-card.css';
import './components/schedule-run.css';
import './components/telegram-chat-link.css';
import './components/app-discovery-dialog.css';
import './components/composer.css';
import './pages/chat.css';
import './pages/apps.css';
import './components/integration-card.css';
import './components/app-connection-dialog.css';
import './pages/channels.css';
import './pages/tasks.css';
import './pages/usage.css';
import './pages/plan-controls.css';
import './components/emoji-picker.css';
import './components/attachment-images.css';
import './components/attachment-card.css';
import './components/artifact-drawer.css';
import './components/trace-drawer.css';
import './components/n8n-canvas.css';
import './components/vault-details.css';
import './components/app-account-manager.css';
import './components/whatsapp-setup.css';
import './components/time-picker.css';
import './components/telegram-setup.css';

const Usage = defineAsyncComponent(() => import('./pages/usage').then((m) => m.Usage));
const Vault = defineAsyncComponent(() => import('./pages/vault').then((m) => m.Vault));
const Apps = defineAsyncComponent(() => import('./pages/apps').then((m) => m.Apps));
const Channels = defineAsyncComponent(() => import('./pages/channels').then((m) => m.Channels));
const Artifacts = defineAsyncComponent(() => import('./pages/artifacts').then((m) => m.Artifacts));
const Scheduled = defineAsyncComponent(() => import('./pages/tasks').then((m) => m.Scheduled));
const PreparedWork = defineAsyncComponent(() =>
  import('./pages/prepared').then((m) => m.PreparedWork),
);
const MeetNods = defineAsyncComponent(() => import('./components/meet-nods'));

function useSavedDateFormat() {
  const pageData = usePageData<AccountPreferences>('/api/preferences');
  onChanges(
    () => [pageData.value.data],
    () => {
      const preferences = pageData.value.data;
      if (!preferences) return;
      let cancel = () => {};
      const update = () => {
        cancel();
        setDateFormat(preferences);
        const resolve = () => {
          resolveBrowserRegion();
          setDateFormat(preferences);
        };
        if (typeof window.requestIdleCallback === 'function') {
          const handle = window.requestIdleCallback(resolve, {
            timeout: 1000,
          });
          cancel = () => window.cancelIdleCallback(handle);
        } else {
          const handle = window.setTimeout(resolve, 0);
          cancel = () => window.clearTimeout(handle);
        }
      };
      update();
      window.addEventListener('focus', update);
      window.addEventListener('languagechange', update);
      return () => {
        cancel();
        window.removeEventListener('focus', update);
        window.removeEventListener('languagechange', update);
      };
    },
  );
}

export type WorkspaceProps = {
  path: string;
  session: SessionResponse;
  account: AccountControls;
  onFeedback(): void;
  onDismissFeedbackDiscovery?(): void;
  initialFocusMessageId?: string;
  onFocusMessageHandled(): void;
  settings: VNodeChild;
  onReturnToMemory?(): void;
};
export default defineView(function Workspace(
  props: WorkspaceProps & { appState: ReturnType<typeof useAppState> },
) {
  const { appState } = props;
  const unread = useChatUnread(() => ({
    ownerId: props.session.user!.id,
    state: appState.value.state,
  }));
  useSleepNotice(() => Boolean(appState.value.state?.sleepNotice));
  useSavedDateFormat();
  useBrowserTimeZone();
  const panelHidden = shallowRef(readUiPreference('nod.side-panel') === 'hidden');
  const setPanelHidden = setter(panelHidden);
  const mainTools = shallowRef<HTMLDivElement | null>(null);
  const setMainTools = setter(mainTools);
  const pendingMessageFocus = shallowRef(props.initialFocusMessageId);

  const botFocus = shallowRef<{
    botId: string;
    messageId: string;
  }>();

  onChanges(
    () => [props.path],
    () => {
      if (botFocus.value && props.path !== botPath(botFocus.value.botId))
        botFocus.value = undefined;
    },
  );
  onChanges(
    () => [props.initialFocusMessageId],
    () => {
      if (props.initialFocusMessageId) props.onFocusMessageHandled();
    },
  );
  const notificationTarget = shallowRef<{
    threadId: string;
    messageId: string;
    botId?: string;
  } | null>();
  const setNotificationTarget = setter(notificationTarget);
  const chatRequests = shallowRef<
    Array<{
      id: string;
      text: string;
      botId?: string;
    }>
  >([]);
  const setChatRequests = setter(chatRequests);
  const ownerId = computed(() => props.session.user!.id);
  const openBotId = computed(() => botIdOf(props.path));
  const chatCursors = shallowRef<Record<string, string>>(readChatCursors(ownerId.value));

  const bots = computed(() => appState.value.state?.bots ?? []);
  const openBot = computed(() => bots.value.find((bot) => bot.id === openBotId.value));
  const inSettings = computed(
    () => props.path.startsWith('/settings') || props.path === '/usage' || props.path === '/vault',
  );
  const chatTone = computed(() =>
    openBot.value ? parseClayAvatar(openBot.value.avatar)?.color : undefined,
  );
  onChanges(
    () => [appState.value.refresh],
    () => {
      const changed = () => void appState.value.refresh();
      window.addEventListener('nod:bots-changed', changed);
      return () => window.removeEventListener('nod:bots-changed', changed);
    },
  );
  const lastSettings = shallowRef('/settings');
  const mainStreams = computed(() => streamsForChat(appState.value.streams, null));
  const mainState = computed(
    () =>
      appState.value.state && {
        ...appState.value.state,
        turns: appState.value.state.turns.filter((turn) => !turn.botId),
        tasks: appState.value.state.tasks?.filter((task) => !task.botId),
        verificationRequests: appState.value.state.verificationRequests?.filter(
          (request) => !request.botId,
        ),
        activity: appState.value.state.activity?.filter((item) => !item.botId),
      },
  );
  const lastMain = computed(() =>
    appState.value.state?.messages.findLast((message) => message.text.trim()),
  );
  const nodLine = computed(() =>
    lastMain.value
      ? `${lastMain.value.role === 'user' ? workspaceText.you : ''}${plainText(lastMain.value.text)}`
      : '',
  );
  const nodWorking = computed(() =>
    Boolean(
      appState.value.connected &&
      appState.value.state?.activity?.some((item) => !item.background && !item.botId),
    ),
  );
  const introClosed = shallowRef(false);

  const attachmentRequests = shallowRef<
    Array<{
      id: string;
      artifact: Artifact;
      botId?: string;
    }>
  >([]);
  const setAttachmentRequests = setter(attachmentRequests);
  const attachInChat = (artifact: Artifact, botId?: string) => {
    setAttachmentRequests((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        artifact,
        botId,
      },
    ]);
    navigate(botId ? botPath(botId) : '/');
  };
  const handleAttachmentRequest = (id: string) =>
    setAttachmentRequests((current) => current.filter((request) => request.id !== id));
  const askInChat = (text: string, botId?: string) => {
    setChatRequests((current) => [
      ...current,
      {
        id: crypto.randomUUID(),
        text,
        botId,
      },
    ]);
    navigate(botId ? botPath(botId) : '/');
  };
  const handleRequest = (id: string) =>
    setChatRequests((current) => current.filter((request) => request.id !== id));
  onMount(() => subscribeDesktopFocusMessage(setNotificationTarget));
  onChanges(
    () => [notificationTarget.value, appState.value.state],
    () => {
      const activeNotificationTarget = notificationTarget.value;
      if (
        activeNotificationTarget === undefined ||
        (activeNotificationTarget && !appState.value.state)
      )
        return;
      setNotificationTarget(undefined);
      if (
        activeNotificationTarget &&
        activeNotificationTarget.threadId !== appState.value.state?.threadId
      )
        return;
      const botId = activeNotificationTarget?.botId;
      if (botId) {
        botFocus.value = {
          botId,
          messageId: activeNotificationTarget.messageId,
        };
        return navigate(botPath(botId));
      }
      navigate('/');
      if (activeNotificationTarget)
        window.setTimeout(() =>
          window.dispatchEvent(
            new CustomEvent('nod:focus-message', {
              detail: {
                messageId: activeNotificationTarget.messageId,
              },
            }),
          ),
        );
    },
  );
  onChanges(
    () => [appState.value.state],
    () => {
      const focusMessage = (event: Event) => {
        const detail = (
          event as CustomEvent<{
            messageId?: unknown;
            botId?: unknown;
          }>
        ).detail;
        if (typeof detail?.messageId !== 'string') return;
        if (typeof detail.botId === 'string') {
          botFocus.value = {
            botId: detail.botId,
            messageId: detail.messageId,
          };
          return navigate(botPath(detail.botId));
        }
        if (!appState.value.state) pendingMessageFocus.value = detail.messageId;
        navigate('/');
      };
      window.addEventListener('nod:focus-message', focusMessage);
      return () => window.removeEventListener('nod:focus-message', focusMessage);
    },
  );
  const hasMessages = computed(() =>
    appState.value.state ? appState.value.state.messages.length > 0 : null,
  );
  onChanges(
    () => [hasMessages.value],
    () => {
      if (hasMessages.value !== null)
        writeUiPreference('nod.chat-layout', hasMessages.value ? 'conversation' : 'welcome');
    },
  );
  const entering = shallowRef(true);

  onMount(() => {
    const timer = setTimeout(() => {
      entering.value = false;
    }, 600);
    return () => clearTimeout(timer);
  });
  onMount(() => {
    prefetchPageData([
      '/api/vault',
      '/api/vault/activity',
      '/api/trust',
      '/api/tasks',
      '/api/schedules',
      '/api/apps',
      '/api/apps/catalog',
      '/api/memory',
    ]);
  });
  onChanges(
    () => [panelHidden.value],
    () => {
      writeUiPreference('nod.side-panel', panelHidden.value ? 'hidden' : 'shown');
    },
  );
  const shell = shallowRef<HTMLDivElement | null>(null);
  return () => {
    const activeOpenBot = openBot.value;
    if (inSettings.value) lastSettings.value = props.path;
    function toggleSidebar() {
      setPanelHidden((value) => !value);
    }
    return (
      <div
        ref={shell}
        data-tone={chatTone.value}
        class={`app-shell${entering.value ? ' shell-entering' : ''}${inSettings.value ? ' settings-open' : ''}`}
      >
        <PanelProvider
          path={props.path}
          bot={props.path === '/' ? undefined : activeOpenBot}
          available={props.path === '/' || Boolean(activeOpenBot)}
          ready={Boolean(appState.value.state)}
          threadId={appState.value.state?.threadId}
          tasks={appState.value.state?.tasks ?? []}
          activity={appState.value.connected ? (appState.value.state?.activity ?? []) : []}
          onAsk={(text) => askInChat(text, props.path === '/' ? undefined : activeOpenBot?.id)}
        >
          <a href="#workspace" class="skip-link">
            {workspaceText.skipToContent}
          </a>
          <Sidebar
            nav={
              <BotNav
                bots={bots.value}
                activity={appState.value.state?.activity}
                activeId={openBotId.value}
                mainActive={props.path === '/'}
                nodLine={nodLine.value}
                nodWorking={nodWorking.value}
                nodUnread={props.path !== '/' && (unread.value.count > 0 || unread.value.pending)}
                path={props.path}
                settingsActive={inSettings.value}
                unread={(bot) => chatUnread(bot, chatCursors.value)}
                onNavigate={navigate}
                onSettings={() => navigate(lastSettings.value)}
                rail={panelHidden.value}
              />
            }
            panelHidden={panelHidden.value}
            onToggle={toggleSidebar}
            onNavigate={navigate}
          />
          <ChatBots.Provider value={bots.value}>
            <div class="workspace-frame">
              <div class="workspace-body">
                <main
                  id="workspace"
                  class={`main-workspace${inSettings.value ? ' main-settings' : ''}`}
                  tabindex={-1}
                >
                  {inSettings.value && (
                    <SettingsNav path={props.path} account={props.account} onNavigate={navigate} />
                  )}
                  {!inSettings.value && <PageHeader path={props.path} />}
                  <div class="chat-route chat-surface" hidden={props.path !== '/'}>
                    {appState.value.state && <ChatTop toolsRef={setMainTools} />}
                    {appState.value.state ? (
                      <Chat
                        turnTraces={props.session.capabilities.turnTraces === true}
                        onReset={
                          props.session.capabilities.turnTraces === true
                            ? (threadId) => appState.value.resetConversation(threadId, true)
                            : undefined
                        }
                        ownerId={ownerId.value}
                        state={mainState.value!}
                        streams={mainStreams.value}
                        connected={appState.value.connected}
                        refresh={appState.value.refresh}
                        initialFocusMessageId={pendingMessageFocus.value}
                        onReturnToMemory={props.onReturnToMemory}
                        toolbarActions={props.path === '/' ? mainTools.value : null}
                        visible={props.path === '/'}
                        readCursor={unread.value.cursor}
                        readUnavailable={unread.value.unavailable}
                        onReadLatest={unread.value.markRead}
                        onFeedback={props.onFeedback}
                        onDismissFeedbackDiscovery={props.onDismissFeedbackDiscovery}
                        requestedMessage={chatRequests.value.find((request) => !request.botId)}
                        onRequestHandled={handleRequest}
                        requestedAttachment={attachmentRequests.value.find(
                          (request) => !request.botId,
                        )}
                        onAttachmentHandled={handleAttachmentRequest}
                      />
                    ) : appState.value.error ? (
                      <div class="initial-loading">
                        <Notice>{appState.value.error}</Notice>
                        <Button variant="outline" onClick={() => void appState.value.refresh()}>
                          {commonText.tryAgain}
                        </Button>
                      </div>
                    ) : (
                      <ChatSkeleton />
                    )}
                  </div>
                  {activeOpenBot && appState.value.state && (
                    <BotChat
                      key={activeOpenBot.id}
                      bot={activeOpenBot}
                      focusMessageId={
                        botFocus.value?.botId === activeOpenBot.id
                          ? botFocus.value.messageId
                          : undefined
                      }
                      onReturnToMemory={props.onReturnToMemory}
                      ownerId={ownerId.value}
                      state={appState.value.state}
                      streams={appState.value.streams}
                      onMessagesLoaded={(messages, settledTurnIds) =>
                        appState.value.persistBotStreams(activeOpenBot.id, messages, settledTurnIds)
                      }
                      connected={appState.value.connected}
                      refresh={appState.value.refresh}
                      visible
                      onNavigate={navigate}
                      onRead={(chatId, at) => {
                        chatCursors.value = writeChatCursor(ownerId.value, chatId, at);
                      }}
                      onFeedback={props.onFeedback}
                      requestedMessage={chatRequests.value.find(
                        (request) => request.botId === activeOpenBot.id,
                      )}
                      onRequestHandled={handleRequest}
                      requestedAttachment={attachmentRequests.value.find(
                        (request) => request.botId === activeOpenBot.id,
                      )}
                      onAttachmentHandled={handleAttachmentRequest}
                    />
                  )}
                  <Suspense fallback={null}>
                    {(props.path === '/usage' || props.path === '/vault') && (
                      <>
                        <Usage hidden={props.path !== '/usage'} />
                        <Vault hidden={props.path !== '/vault'} />
                      </>
                    )}
                    {props.path === '/apps' && (
                      <Apps
                        key={ownerId.value}
                        configuration={appState.value.state?.configuration}
                        onAsk={askInChat}
                      />
                    )}
                    {props.path === '/channels' && <Channels />}
                    {props.path === '/artifacts' && (
                      <Artifacts bots={bots.value} onAttach={attachInChat} />
                    )}
                    {props.path === '/tasks' && (
                      <Scheduled
                        onAsk={askInChat}
                        activity={
                          appState.value.connected ? appState.value.state?.activity : undefined
                        }
                      />
                    )}
                    {preparedWorkId(props.path) && (
                      <PreparedWork key={props.path} id={preparedWorkId(props.path)!} />
                    )}
                    {props.settings}
                  </Suspense>
                  {!isSettingsPage(props.path) &&
                    !preparedWorkId(props.path) &&
                    !(openBotId.value && (activeOpenBot || !appState.value.state)) &&
                    !sidebarItems.some((item) => item.path === props.path) && (
                      <div class="empty-state">
                        <h1>{workspaceText.thisPageIsntHere}</h1>
                        <Button variant="outline" onClick={() => navigate('/')}>
                          <ArrowLeft size={16} />
                          {commonText.backToChat}
                        </Button>
                      </div>
                    )}
                  {appState.value.state && (appState.value.error || !appState.value.connected) && (
                    <div class="connection-notice">
                      <Notice kind={appState.value.error ? 'error' : 'info'}>
                        {appState.value.error || workspaceText.reconnecting}
                      </Notice>
                    </div>
                  )}
                </main>
              </div>
            </div>
          </ChatBots.Provider>
        </PanelProvider>
        <NewBotDialog bots={bots.value} onCreated={(bot) => navigate(botPath(bot.id))} />
        {appState.value.state && !props.account.botsIntroSeen && !introClosed.value && (
          <Suspense fallback={null}>
            <MeetNods
              onDone={() => {
                introClosed.value = true;
                void props.account.onBotsIntroSeen();
              }}
              onCreate={newBot}
            />
          </Suspense>
        )}
        <Toasts />
      </div>
    );
  };
});
