import { workspaceText } from '../strings/workspace';
import { setter, dispatchTo, onChanges } from '../lib/view';
import { computed, shallowRef } from 'vue';
import type { Activity, AppState } from '../../shared/contracts';
import { api, errorMessage, post } from '../lib/api';
import { initialStreamState, streamReducer, type StreamDelta } from '../lib/streams';
import { pageDataCache } from '../lib/page-data-cache';
import { subscribeAppEvents } from '../lib/app-events';
import { feedbackClient } from '../lib/feedback-client';
import { recordFeedbackError } from '../lib/feedback-errors';
export function useAppState(source: () => string | undefined = () => undefined) {
  const ownerId = computed(source);
  const state = shallowRef<AppState | null>(null);
  const setState = setter(state);
  const streamState = shallowRef(initialStreamState);
  const dispatchStream = dispatchTo(streamState, streamReducer);
  const error = shallowRef('');

  const connected = shallowRef(false);

  const requestVersion = shallowRef(0);
  const threadId = shallowRef('');
  const retiredThreads = shallowRef(new Set<string>());
  const resetRequest = shallowRef<Promise<string> | null>(null);
  const active = shallowRef(false);
  const stateRequest = shallowRef<AbortController | null>(null);
  const activitySeen = shallowRef(0);
  const stateRequestDone = shallowRef<Promise<void> | null>(null);
  const nextRefresh = shallowRef<Promise<void> | null>(null);
  const pendingDeltas = shallowRef(new Map<string, StreamDelta>());
  const flushFrame = shallowRef<number | null>(null);
  const flushDeltas = () => {
    if (flushFrame.value !== null) {
      cancelAnimationFrame(flushFrame.value);
      flushFrame.value = null;
    }
    if (!pendingDeltas.value.size) return;
    const items = [...pendingDeltas.value.values()];
    pendingDeltas.value.clear();
    dispatchStream({
      type: 'deltas',
      items,
    });
  };
  const cancelStateRead = () => {
    stateRequest.value?.abort();
    stateRequest.value = null;
    stateRequestDone.value = null;
    nextRefresh.value = null;
  };
  const advanceThread = (next: string) => {
    if (next === threadId.value) return;
    if (threadId.value) {
      retiredThreads.value.add(threadId.value);
      const [oldest] = retiredThreads.value;
      if (retiredThreads.value.size > 20 && oldest) retiredThreads.value.delete(oldest);
      requestVersion.value++;
    }
    threadId.value = next;
    flushDeltas();
    dispatchStream({
      type: 'thread',
      threadId: next,
    });
    setState((current) =>
      current && current.threadId !== next
        ? {
            ...current,
            threadId: next,
            messages: [],
            hiddenMessageCount: 0,
            hiddenMessageIds: [],
            turns: [],
            activity: [],
            chatRecovery: undefined,
          }
        : current,
    );
  };
  const refresh = (): Promise<void> => {
    if (!active.value) return Promise.resolve();
    if (stateRequest.value) {
      if (!nextRefresh.value) {
        const queued = stateRequestDone.value!.then(() => {
          if (nextRefresh.value !== queued) return;
          nextRefresh.value = null;
          return refresh();
        });
        nextRefresh.value = queued;
      }
      return nextRefresh.value;
    }
    const version = ++requestVersion.value;
    const seen = activitySeen.value;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15_000)]);
    stateRequest.value = controller;
    const request = (async () => {
      try {
        const next = await api<AppState>('/api/state', {
          signal,
        });
        if (!active.value || controller.signal.aborted || version !== requestVersion.value) return;
        if (retiredThreads.value.has(next.threadId)) return;
        advanceThread(next.threadId);
        flushDeltas();
        dispatchStream({
          type: 'persisted',
          threadId: next.threadId,
          streamIds: next.messages.flatMap((message) =>
            message.streamId ? [message.streamId] : [],
          ),
          discardedTurnIds: next.turns
            .filter((turn) => turn.status === 'failed' || turn.status === 'cancelled')
            .map((turn) => turn.id),
          activeBotIds: (next.bots ?? []).map((bot) => bot.id),
        });
        setState((current) =>
          current && activitySeen.value !== seen
            ? {
                ...next,
                activity: current.activity,
              }
            : next,
        );
        error.value = '';
      } catch (cause) {
        if (active.value && !controller.signal.aborted && version === requestVersion.value)
          error.value =
            signal.aborted && signal.reason?.name === 'TimeoutError'
              ? workspaceText.theChatUpdateDidNotFinishWithin
              : errorMessage(cause);
      } finally {
        if (stateRequest.value === controller) stateRequest.value = null;
      }
    })();
    stateRequestDone.value = request;
    return request;
  };
  const resetConversation = (expectedThreadId: string, forget = false) => {
    if (resetRequest.value) return resetRequest.value;
    const request = (async () => {
      requestVersion.value++;
      cancelStateRead();
      const result = await post<{
        ok: true;
        threadId: string;
      }>('/api/conversation/reset', {
        threadId: expectedThreadId,
        ...(forget
          ? {
              forget,
            }
          : {}),
      });
      if (typeof result.threadId !== 'string' || !result.threadId)
        throw new Error(workspaceText.theConversationCouldNotBeRestartedTryAgain);
      if (!active.value) return result.threadId;
      advanceThread(result.threadId);
      error.value = '';
      return result.threadId;
    })();
    resetRequest.value = request;
    void request
      .finally(() => {
        if (resetRequest.value === request) resetRequest.value = null;
      })
      .catch(() => {});
    return request;
  };
  onChanges(
    () => [refresh, advanceThread, cancelStateRead, flushDeltas, ownerId.value],
    () => {
      active.value = true;
      let subscribed = true;
      let activityWithoutScheduleRuns = '[]';
      const queueDelta = (delta: StreamDelta) => {
        const key = `${delta.threadId ?? ''}\0${delta.turnId}\0${delta.streamId ?? ''}`;
        const existing = pendingDeltas.value.get(key);
        if (existing) {
          existing.text += delta.text;
          if (delta.done) existing.done = true;
        } else {
          pendingDeltas.value.set(key, {
            ...delta,
          });
        }
        if (delta.done) {
          flushDeltas();
          return;
        }
        if (flushFrame.value === null) flushFrame.value = requestAnimationFrame(flushDeltas);
      };
      void refresh();
      const closeEvents = subscribeAppEvents(ownerId.value, {
        open() {
          if (!subscribed) return;
          connected.value = true;
          void refresh();
        },
        error() {
          if (!subscribed || !active.value) return;
          connected.value = false;
        },
        message(event) {
          if (!subscribed || !active.value) return;
          try {
            const data = JSON.parse(event.data) as {
              type: string;
              threadId?: string;
              turnId?: string;
              botId?: string | null;
              text?: string;
              streamId?: string;
              done?: boolean;
              items?: Activity[];
            };
            if (data.type === 'activity' && Array.isArray(data.items)) {
              const activity = data.items;
              setState((current) =>
                current
                  ? {
                      ...current,
                      activity,
                    }
                  : current,
              );
              activitySeen.value++;
              const taskRelatedActivity = JSON.stringify(
                activity.filter((item) => Boolean(item.taskId)),
              );
              if (taskRelatedActivity !== activityWithoutScheduleRuns) {
                activityWithoutScheduleRuns = taskRelatedActivity;
                pageDataCache.revalidateActive('/api/tasks');
              }
            }
            if (data.type === 'trace' && typeof data.turnId === 'string')
              window.dispatchEvent(
                new CustomEvent('nod:trace', {
                  detail: {
                    turnId: data.turnId,
                  },
                }),
              );
            if (data.type === 'refresh') {
              pageDataCache.revalidateActive();
              void refresh();
            }
            if (
              data.type === 'delta' &&
              typeof data.threadId === 'string' &&
              typeof data.turnId === 'string' &&
              (typeof data.text === 'string' || data.done === true)
            ) {
              if (threadId.value && data.threadId !== threadId.value) {
                if (!retiredThreads.value.has(data.threadId)) void refresh();
                return;
              }
              queueDelta({
                threadId: data.threadId,
                turnId: data.turnId,
                botId: typeof data.botId === 'string' ? data.botId : null,
                text: typeof data.text === 'string' ? data.text : '',
                ...(typeof data.streamId === 'string'
                  ? {
                      streamId: data.streamId,
                    }
                  : {}),
                done: data.done === true,
              });
            }
          } catch {
            recordFeedbackError('error', 'stream message could not be read');
            error.value = workspaceText.anUpdateCouldNotBeReadRefresh;
          }
        },
      });
      return () => {
        active.value = false;
        subscribed = false;
        if (flushFrame.value !== null) {
          cancelAnimationFrame(flushFrame.value);
          flushFrame.value = null;
        }
        pendingDeltas.value.clear();
        requestVersion.value++;
        cancelStateRead();
        closeEvents();
      };
    },
  );
  onChanges(
    () => [state.value],
    () => {
      feedbackClient.savedMessages = state.value ? state.value.messages.length : null;
      feedbackClient.pendingTurn = state.value
        ? state.value.turns.some((turn) => turn.status === 'queued' || turn.status === 'running')
        : null;
      return () => {
        feedbackClient.savedMessages = null;
        feedbackClient.pendingTurn = null;
      };
    },
  );
  const persistBotStreams = (
    botId: string,
    messages: AppState['messages'],
    settledTurnIds: string[],
  ) => {
    flushDeltas();
    dispatchStream({
      type: 'persisted',
      botId,
      streamIds: messages.flatMap((message) => (message.streamId ? [message.streamId] : [])),
      discardedTurnIds: settledTurnIds,
    });
  };
  const streams = computed(() => streamState.value.active);
  return computed(() => ({
    state: state.value,
    streams: streams.value,
    error: error.value,
    connected: connected.value,
    refresh,
    resetConversation,
    persistBotStreams,
  }));
}
