import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { lengthStyle, onChanges, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { ArrowUp, Mic, Paperclip } from '../design/icons';
import { BrandMark } from './brand';
import { Skeleton } from '../design/ui';
import { readUiPreference } from '../lib/ui-preferences';
function useElapsed(source: () => number) {
  const startedAt = computed(source);
  const passed = shallowRef(false);

  onChanges(
    () => [startedAt.value],
    () => {
      const timer = setTimeout(() => {
        passed.value = true;
      }, startedAt.value);
      return () => clearTimeout(timer);
    },
  );
  return computed(() => passed.value);
}
const ghostTurns = [
  {
    user: '46%',
    lines: ['94%', '88%', '61%'],
  },
  {
    user: '28%',
    lines: ['72%'],
  },
  {
    user: '36%',
    lines: ['90%', '83%', '86%', '42%'],
  },
];
export const ChatSkeleton = defineView(function ChatSkeleton(props: {
  slowAfterMs?: number;
  longAfterMs?: number;
}) {
  const slowAfterMs = computed(() => props.slowAfterMs ?? 3000);
  const longAfterMs = computed(() => props.longAfterMs ?? 12_000);
  const slow = useElapsed(() => slowAfterMs.value);
  const long = useElapsed(() => longAfterMs.value);
  return () => {
    const conversation = readUiPreference('nod.chat-layout') === 'conversation';
    return (
      <div class="chat-page chat-skeleton" aria-busy="true">
        <div class="conversation-scroll">
          <div class="conversation-column" aria-hidden="true">
            {conversation ? (
              <div class="messages">
                {ghostTurns.flatMap((turn, index) => [
                  <div key={`user-${index}`} class="message message-user">
                    <div class="message-content">
                      <div class="message-row">
                        <div
                          class="message-bubble"
                          style={{
                            width: lengthStyle(turn.user),
                          }}
                        >
                          <div class="message-body ghost-user-bubble">
                            <Skeleton
                              style={{
                                width: '68%',
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>,
                  <div key={`assistant-${index}`} class="message message-assistant">
                    <div class="message-content">
                      <div class="message-row">
                        <div
                          class="message-bubble"
                          style={{
                            width: '78%',
                          }}
                        >
                          <div class="message-body skeleton-lines">
                            {turn.lines.map((width, line) => (
                              <Skeleton
                                key={line}
                                style={{
                                  width: lengthStyle(width),
                                }}
                              />
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>,
                ])}
              </div>
            ) : (
              <div class="welcome ghost-welcome">
                <BrandMark />
                <h2>{commonText.whatsOnYourMind}</h2>
              </div>
            )}
          </div>
        </div>
        <div class="chat-bottom conversation-column">
          <div class="chat-bottom-fade" aria-hidden="true" />
          <p class="skeleton-note" role="status">
            {long.value ? (
              <span key="long">{workspaceText.stillWorkingOnIt}</span>
            ) : slow.value ? (
              <span key="slow">{workspaceText.gettingThingsReady}</span>
            ) : (
              <span class="sr-only">{workspaceText.openingNod}</span>
            )}
          </p>
          <div class="composer ghost-composer" aria-hidden="true">
            <p>{workspaceText.messageNod}</p>
            <div class="composer-tools">
              <div class="composer-left" />
              <div class="composer-right">
                <span class="button button-ghost button-icon">
                  <Paperclip size={16} />
                </span>
                <span class="button button-ghost button-icon">
                  <Mic size={16} />
                </span>
                <span class="button button-icon send-button ghost-send">
                  <ArrowUp size={18} />
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  };
});
