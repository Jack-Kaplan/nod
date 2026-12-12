import { setter, onChanges, onMount } from '../lib/view';
import { computed, shallowRef, watchEffect } from 'vue';
import type { AppState, MessageHistoryPage } from '../../shared/contracts';
import { api } from '../lib/api';
import {
  hasUnreadHistory,
  latestChatReadCursor,
  mergeChatReadCursor,
  readChatReadCursor,
  reconcileUnreadChat,
  unreadChatMessageIds,
  writeChatReadCursor,
  type ChatReadCursor,
} from '../lib/chat-unread';
export function useChatUnread(source: () => { ownerId: string; state: AppState | null }) {
  const inputs = computed(source);
  type Scope = {
    ownerId: string;
    threadId: string;
    initial: ChatReadCursor;
    pending: ChatReadCursor | null;
    cursor: ChatReadCursor | null;
    writing: boolean;
  };
  const scope = computed<Scope | null>((previous) =>
    previous &&
    previous.ownerId === inputs.value.ownerId &&
    previous.threadId === inputs.value.state?.threadId
      ? previous
      : inputs.value.state
        ? {
            ownerId: inputs.value.ownerId,
            threadId: inputs.value.state.threadId,
            initial: latestChatReadCursor(inputs.value.state.messages),
            pending: null as ChatReadCursor | null,
            cursor: null as ChatReadCursor | null,
            writing: false,
          }
        : null,
  );
  const current = shallowRef(scope.value);
  watchEffect(() => {
    current.value = scope.value;
  });
  const read = shallowRef<{
    scope: typeof scope.value;
    cursor: ChatReadCursor;
  } | null>(null);

  const attempt = shallowRef(0);
  const setAttempt = setter(attempt);
  const unavailable = shallowRef<typeof scope.value>(null);

  const history = shallowRef<{
    scope: typeof scope.value;
    messages: AppState['messages'];
    cursor: ChatReadCursor;
    count: number;
    pending: boolean;
  } | null>(null);

  const persist = async () => {
    const writingScope = scope.value;
    if (
      !writingScope ||
      current.value !== writingScope ||
      writingScope.writing ||
      !writingScope.cursor
    )
      return;
    writingScope.writing = true;
    try {
      while (writingScope.pending && current.value === writingScope) {
        const next = writingScope.pending;
        await writeChatReadCursor(writingScope.ownerId, writingScope.threadId, next);
        if (current.value !== writingScope) return;
        writingScope.cursor = mergeChatReadCursor(writingScope.cursor, next);
        if (writingScope.pending === next) writingScope.pending = null;
        read.value = {
          scope: writingScope,
          cursor: writingScope.cursor,
        };
        unavailable.value = null;
      }
    } catch {
      if (current.value === writingScope) unavailable.value = writingScope;
    } finally {
      writingScope.writing = false;
    }
  };
  onChanges(
    () => [scope.value, attempt.value, persist],
    () => {
      const activeScope = scope.value;
      if (!activeScope) return;
      let active = true;
      void readChatReadCursor(activeScope.ownerId, activeScope.threadId)
        .then((saved) => {
          if (!active || current.value !== activeScope) return;
          const stored = saved ?? activeScope.initial;
          const baseline = activeScope.cursor
            ? mergeChatReadCursor(stored, activeScope.cursor)
            : stored;
          activeScope.cursor = baseline;
          if (activeScope.pending || !saved)
            activeScope.pending = mergeChatReadCursor(baseline, activeScope.pending ?? baseline);
          unavailable.value = null;
          read.value = {
            scope: activeScope,
            cursor: baseline,
          };
          void persist();
        })
        .catch(() => {
          if (active && current.value === activeScope) unavailable.value = activeScope;
        });
      return () => {
        active = false;
      };
    },
  );
  onMount(() => {
    const retry = () => setAttempt((value) => value + 1);
    window.addEventListener('focus', retry);
    window.addEventListener('online', retry);
    return () => {
      window.removeEventListener('focus', retry);
      window.removeEventListener('online', retry);
    };
  });
  const cursor = computed(() => (read.value?.scope === scope.value ? read.value.cursor : null));
  const messages = computed(() => inputs.value.state?.messages);
  const earlier = computed(() => inputs.value.state?.hasEarlierMessages === true);
  const count = computed(() =>
    cursor.value && messages.value
      ? Math.min(unreadChatMessageIds(messages.value, cursor.value).size, 100)
      : 0,
  );
  const missing = computed(
    () =>
      !!cursor.value &&
      !!messages.value &&
      count.value < 100 &&
      hasUnreadHistory(messages.value, earlier.value, cursor.value),
  );
  onChanges(
    () => [scope.value, cursor.value, messages.value, earlier.value, missing.value, attempt.value],
    () => {
      const target = scope.value,
        baseline = cursor.value,
        list = messages.value;
      if (!target || !baseline || !list || !missing.value) return;
      const controller = new AbortController();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
      const update = (count: number, pending: boolean) => {
        if (!controller.signal.aborted && current.value === target)
          history.value = {
            scope: target,
            cursor: baseline,
            messages: list,
            count,
            pending,
          };
      };
      void reconcileUnreadChat(
        list,
        earlier.value,
        baseline,
        (before, signal) => {
          const query = new URLSearchParams({
            threadId: target.threadId,
            before: before.createdAt,
            beforeId: before.id,
          });
          return api<MessageHistoryPage>(`/api/messages?${query}`, {
            signal,
          });
        },
        signal,
        (count) => update(count, count < 100),
      )
        .then((count) => update(count, false))
        .catch(() => {});
      return () => controller.abort();
    },
  );
  const markRead = (threadId: string) => {
    if (
      !scope.value ||
      current.value !== scope.value ||
      threadId !== scope.value.threadId ||
      !messages.value
    )
      return;
    const next = latestChatReadCursor(messages.value);
    if (!scope.value.cursor) {
      scope.value.pending = scope.value.pending
        ? mergeChatReadCursor(scope.value.pending, next)
        : next;
      return;
    }
    const merged = mergeChatReadCursor(scope.value.cursor, next);
    if (JSON.stringify(merged) === JSON.stringify(scope.value.cursor)) return;
    scope.value.pending = mergeChatReadCursor(scope.value.pending ?? scope.value.cursor, merged);
    void persist();
  };
  const reconciled = computed(
    () =>
      history.value?.scope === scope.value &&
      history.value.cursor === cursor.value &&
      history.value.messages === messages.value,
  );
  return computed(() => ({
    cursor: cursor.value,
    unavailable: unavailable.value === scope.value && !cursor.value,
    count: reconciled.value && history.value ? history.value.count : count.value,
    pending:
      (!!scope.value && unavailable.value === scope.value) ||
      (reconciled.value && history.value ? history.value.pending : missing.value),
    markRead,
  }));
}
