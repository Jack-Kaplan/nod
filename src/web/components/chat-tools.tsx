import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import { setter, onMount, onChanges, defineView } from '../lib/view';
import { computed, shallowRef, useId } from 'vue';
import { plainText } from '../lib/markdown';
import { Autocomplete } from '../design/controls';

import type { Message, Task } from '../../shared/contracts';
import { api, errorMessage, requestAccountVersion } from '../lib/api';
import { analyticsForCurrentSession } from '../lib/analytics';
import { desktopSettingsAvailable } from '../lib/desktop';
import {
  isEditingTarget,
  isPrimaryModifier,
  navigate,
  shortcutLabel,
  sidebarItems,
} from '../lib/navigation';
import { botPath, focusMessage, type Bot } from '../lib/bots';
import { newBot } from './bots';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import { useArtifactDrawer } from './artifact-context';
import { ownedArtifactUrl, type ImagePreview } from './attachment-images';
import { reuseFile } from './file-actions';
import { Button, Dialog, DialogContent, DialogTitle, SearchField, Skeleton } from '../design/ui';
import { ArrowUpRight, Search } from '../design/icons';
function highlighted(text: string, query: string) {
  const terms = [...new Set(query.match(/[\p{L}\p{N}]+/gu) ?? [])]
    .filter((term) => term.toUpperCase() !== 'OR')
    .sort((a, b) => b.length - a.length);
  if (!terms.length) return text;
  return text
    .split(new RegExp(`(${terms.join('|')})`, 'giu'))
    .map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}
export const ChatTools = defineView(function ChatTools(props: {
  files: ImagePreview[];
  tasks?: Task[];
  bots?: Bot[];
  enabled?: boolean;
  botId?: string;
}) {
  const tasks = computed(() => props.tasks ?? []);
  const bots = computed(() => props.bots ?? []);
  const enabled = computed(() => props.enabled ?? true);
  const enabledRef = shallowRef(enabled.value);
  const drawer = useArtifactDrawer();
  const desktop = computed(() => desktopSettingsAvailable());
  const mac = computed(() => /Mac|iPhone|iPad/.test(navigator.platform));
  const dateFormat = useDateFormat();
  const input = shallowRef<HTMLInputElement | null>(null);
  const mode = shallowRef<'find' | 'commands'>('find');
  const setMode = setter(mode);
  const opened = shallowRef(false);
  const setOpened = setter(opened);
  const query = shallowRef('');
  const setQuery = setter(query);
  const search = shallowRef<{
    query: string;
    items: Array<
      Message & {
        snippet?: string;
      }
    >;
    error: string;
    loading: boolean;
  }>({
    query: '',
    items: [],
    error: '',
    loading: false,
  });

  const attempt = shallowRef(0);
  const setAttempt = setter(attempt);
  const id = useId();
  const trimmedQuery = computed(() => query.value.trim());
  const currentSearch = computed(() => search.value.query === trimmedQuery.value);
  const results = computed(() => (currentSearch.value ? search.value.items : []));
  const error = computed(() => (currentSearch.value ? search.value.error : ''));
  const loading = computed(
    () =>
      opened.value &&
      mode.value === 'find' &&
      Boolean(trimmedQuery.value) &&
      (!currentSearch.value || search.value.loading),
  );
  const active = shallowRef(0);
  const previousFocus = shallowRef<HTMLElement | null>(null);
  const pendingAction = shallowRef<(() => void) | null>(null);
  function open(mode: 'find' | 'commands') {
    previousFocus.value = document.activeElement as HTMLElement | null;
    pendingAction.value = null;
    setQuery('');
    setMode(mode);
    setOpened(true);
  }
  onMount(() => {
    const key = (event: KeyboardEvent) => {
      if (
        !isPrimaryModifier(event) ||
        event.altKey ||
        event.shiftKey ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.repeat ||
        event.defaultPrevented ||
        isEditingTarget(event.target)
      )
        return;
      if (
        !enabledRef.value ||
        document.querySelector('[role="dialog"],[role="alertdialog"],dialog[open]')
      )
        return;
      if (
        event.key.toLowerCase() === 'k' ||
        (desktopSettingsAvailable() && event.key.toLowerCase() === 'f')
      ) {
        event.preventDefault();
        open(event.key.toLowerCase() === 'f' ? 'find' : 'commands');
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
  onChanges(
    () => [opened.value, mode.value, trimmedQuery.value, attempt.value],
    () => {
      const version = ++active.value;
      if (!opened.value || mode.value !== 'find') return;
      if (!trimmedQuery.value) {
        search.value = {
          query: '',
          items: [],
          error: '',
          loading: false,
        };
        return;
      }
      const controller = new AbortController();
      search.value = {
        query: trimmedQuery.value,
        items: [],
        error: '',
        loading: true,
      };
      const timer = setTimeout(() => {
        void api<
          Array<
            Message & {
              snippet?: string;
            }
          >
        >(
          `/api/messages/search?q=${encodeURIComponent(trimmedQuery.value)}${props.botId ? `&botId=${props.botId}` : ''}`,
          {
            signal: controller.signal,
          },
        )
          .then((items) => {
            if (!controller.signal.aborted && active.value === version)
              search.value = {
                query: trimmedQuery.value,
                items,
                error: '',
                loading: false,
              };
          })
          .catch((cause) => {
            if (!controller.signal.aborted && active.value === version)
              search.value = {
                query: trimmedQuery.value,
                items: [],
                error: errorMessage(cause),
                loading: false,
              };
          });
      }, 200);
      return () => {
        clearTimeout(timer);
        controller.abort();
      };
    },
  );
  return () => {
    enabledRef.value = enabled.value;
    const selectedFile = props.files.find(
      (file) =>
        file.id === drawer.value.selectedId && !file.presentation && ownedArtifactUrl(file.url),
    );
    const commands = [
      ...(selectedFile
        ? [
            {
              id: 'reuse',
              label: chatText.useSelectedFileInMessage,
              action: (capture: ReturnType<typeof analyticsForCurrentSession>) =>
                reuseFile(selectedFile, 'commands', capture),
            },
          ]
        : []),
      {
        id: 'new-bot',
        label: chatText.newNod,
        action: newBot,
      },
      ...bots.value
        .filter((bot) => bot.id !== props.botId)
        .map((bot) => ({
          id: `bot:${bot.id}`,
          label: `Open ${bot.name}`,
          action: () => navigate(botPath(bot.id)),
        })),
      ...sidebarItems.map((item) => ({
        id: item.path,
        label: `Open ${item.label}`,
        action: () => navigate(item.path),
      })),
      ...props.files.map((file) => ({
        id: file.id,
        label: `Preview ${file.name}`,
        action: () => drawer.value.open(file.id),
      })),
      ...tasks.value
        .filter((task) => task.messageId)
        .map((task) => ({
          id: task.id,
          label: `Go to ${task.title}`,
          action: () => focusMessage(task.messageId!, props.botId),
        })),
    ]
      .filter((item) => item.label.toLocaleLowerCase().includes(query.value.toLocaleLowerCase()))
      .slice(0, 30);
    const entries =
      mode.value === 'find'
        ? results.value.map((message) => ({
            id: message.id,
            message,
            action: () =>
              window.dispatchEvent(
                new CustomEvent('nod:focus-message', {
                  detail: {
                    messageId: message.id,
                    ...(props.botId
                      ? {
                          botId: props.botId,
                        }
                      : {}),
                  },
                }),
              ),
          }))
        : commands;
    function choose(index: number) {
      const entry = entries[index];
      if (!entry) return;
      const account = requestAccountVersion();
      const capture = analyticsForCurrentSession();
      pendingAction.value = () => {
        if (account === requestAccountVersion()) entry.action(capture);
      };
      setOpened(false);
    }
    return (
      <>
        <span class="chat-tools">
          <Button
            variant="ghost"
            size="icon"
            aria-label={chatText.searchChat}
            title={chatText.searchChat}
            shortcut={desktop.value ? shortcutLabel('f', mac.value) : undefined}
            aria-keyshortcuts={desktop.value ? `${mac.value ? 'Meta' : 'Control'}+F` : undefined}
            onClick={() => open('find')}
          >
            <Search size={16} />
          </Button>
        </span>
        <Dialog
          open={opened.value}
          onOpenChange={setOpened}
          onOpenChangeComplete={(next) => {
            if (next) return;
            const action = pendingAction.value;
            pendingAction.value = null;
            if (action) action();
            else if (previousFocus.value?.isConnected)
              previousFocus.value.focus({
                preventScroll: true,
              });
          }}
        >
          <DialogContent
            aria-describedby={undefined}
            className="chat-search-dialog"
            data-analytics-private
            initialFocus={input}
            finalFocus={false}
          >
            <DialogTitle>
              {mode.value === 'find' ? chatText.searchChat : chatText.commands}
            </DialogTitle>
            <Autocomplete.Root value={query.value} onValueChange={setQuery}>
              <Autocomplete.Input
                elementRef={input}
                render={
                  <SearchField
                    onClear={() => {
                      setQuery('');
                      input.value?.focus();
                    }}
                  />
                }
                aria-label={
                  mode.value === 'find' ? chatText.searchMessages : chatText.searchCommands
                }
                aria-describedby={`${id}-keys`}
                autocomplete="off"
                spellcheck={false}
                placeholder={
                  mode.value === 'find' ? chatText.searchMessages : chatText.goToAPageFileOrTask
                }
                maxlength={200}
                onKeydown={(event) => {
                  if (
                    event.key !== 'Enter' ||
                    event.isComposing ||
                    event.altKey ||
                    event.ctrlKey ||
                    event.metaKey ||
                    event.currentTarget.hasAttribute('aria-activedescendant')
                  )
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  choose(0);
                }}
              />
              <div class="chat-tool-results" aria-busy={loading.value}>
                <Autocomplete.List
                  role="listbox"
                  aria-label={mode.value === 'find' ? chatText.searchResults : chatText.commands}
                >
                  {entries.map((entry, index) => {
                    const message = 'message' in entry ? entry.message : undefined;
                    let snippet = '';
                    if (message) {
                      const text = plainText(message.audioCaption ?? message.text);
                      const match = text
                        .toLocaleLowerCase()
                        .indexOf(trimmedQuery.value.toLocaleLowerCase());
                      const start = Math.max(0, match - 60);
                      snippet =
                        match < 0 && message.snippet
                          ? plainText(message.snippet)
                          : text
                            ? `${start > 0 ? '…' : ''}${text.slice(start, start + 220)}${text.length > start + 220 ? '…' : ''}`
                            : message.attachments.map((item) => item.name).join(', ') ||
                              chatText.audioMessage;
                    }
                    return (
                      <Autocomplete.Item
                        key={entry.id}
                        value={entry.id}
                        index={index}
                        onClick={() => choose(index)}
                      >
                        {message ? (
                          <>
                            <span class="chat-search-meta">
                              <strong>
                                {message.role === 'user' ? commonText.you : commonText.nod}
                              </strong>
                              <time datetime={message.createdAt}>
                                {formatDateTime(message.createdAt, dateFormat.value)}
                              </time>
                              <ArrowUpRight size={14} aria-hidden="true" />
                            </span>
                            <span class="chat-search-excerpt">
                              {highlighted(snippet, trimmedQuery.value)}
                            </span>
                          </>
                        ) : 'label' in entry ? (
                          entry.label
                        ) : null}
                      </Autocomplete.Item>
                    );
                  })}
                </Autocomplete.List>
                {loading.value ? (
                  <div
                    class="chat-search-loading"
                    role="status"
                    aria-label={chatText.searchingMessages}
                  >
                    {[0, 1, 2].map((item) => (
                      <div class="chat-search-skeleton" key={item} aria-hidden="true">
                        <Skeleton
                          style={{
                            width: '28%',
                          }}
                        />
                        <Skeleton
                          style={{
                            width: '92%',
                          }}
                        />
                        <Skeleton
                          style={{
                            width: '68%',
                          }}
                        />
                      </div>
                    ))}
                  </div>
                ) : error.value ? (
                  <div class="chat-search-state">
                    <p role="alert">{error.value}</p>
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setAttempt((value) => value + 1)}
                    >
                      {commonText.tryAgain}
                    </Button>
                  </div>
                ) : !entries.length ? (
                  <div class="chat-search-state" role={trimmedQuery.value ? 'status' : undefined}>
                    {mode.value === 'commands' ? (
                      <p>{chatText.noCommandsFound}</p>
                    ) : trimmedQuery.value ? (
                      <>
                        <strong>{chatText.noMatchingMessages}</strong>
                        <p>{chatText.tryAnotherWordOrPhrase}</p>
                      </>
                    ) : (
                      <p>{chatText.searchByWordNameOrPhrase}</p>
                    )}
                  </div>
                ) : null}
              </div>
            </Autocomplete.Root>
            <footer class="chat-search-help">
              <span class="chat-search-count" role="status">
                {loading.value
                  ? chatText.searching
                  : error.value
                    ? ''
                    : entries.length
                      ? `${entries.length} ${mode.value === 'find' ? (entries.length === 1 ? 'message' : 'messages') : 'commands'}`
                      : ''}
              </span>
              <span class="chat-search-keys" aria-hidden="true">
                <span>{chatText.navigate}</span>
                <span>{chatText.open}</span>
              </span>
            </footer>
            <span id={`${id}-keys`} class="sr-only">
              {chatText.useUpAndDownArrowsToChoose}
            </span>
          </DialogContent>
        </Dialog>
      </>
    );
  };
});
