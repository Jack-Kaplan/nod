import ReactionPicker from './emoji-picker';
import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import {
  lengthStyle,
  setter,
  onChanges,
  defineView,
  injectValue,
  onMount,
  teleport,
  Suspense,
} from '../lib/view';
import { computed, shallowRef, defineAsyncComponent, type VNodeChild } from 'vue';
import { Menu, Popover } from '../design/controls';

import { TaskMark } from './task-mark';
import { ChatBot, botIdOf, botPath, focusMessage } from '../lib/bots';
import { navigate } from '../lib/navigation';
import { CalendarClock, Copy, Check, CornerUpLeft, Ellipsis, SmilePlus } from '../design/icons';
import Markdown from './markdown';
import remarkGfm from 'remark-gfm';
import rehypeRaw from 'rehype-raw';
import rehypeSanitize, { defaultSchema } from 'rehype-sanitize';
import { choiceAnswerText, splitQuestion } from '../../shared/answer-choices';
import type { Activity, Message, Schedule } from '../../shared/contracts';
import { usePageData } from '../hooks/use-page-data';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { describeModelFailure, modelFailureAlternative } from '../../shared/model-quota';
import { ModelFailureCard, type ModelRecovery } from './model-failure';
import { LiveLine } from './live-line';
import { reactionEmoji } from '../../shared/emoji';
import {
  presentationChoices,
  presentationImages,
  presentationSchema,
  presentationText,
  scheduleRunText,
} from '../../shared/presentation';
import { Button, Notice, PopoverPositioner, PopoverRoot } from '../design/ui';
import {
  ActionMenuItem,
  ActionMenuPopup,
  focusMenuItem,
  useActionMenu,
} from '../design/action-menu';
import { errorMessage, post } from '../lib/api';
import {
  analyticsForCurrentSession,
  captureAnalytics,
  type AnalyticsProperties,
} from '../lib/analytics';
import {
  messageLinkText,
  messageSetupLinks,
  safeMessageLink,
  setupLink,
} from '../lib/message-links';
import {
  rehypeDropBlankMessage,
  rehypeTextDirection,
  rehypeLocalLinks,
  rehypeMessageBreaks,
  remarkLinkDestinations,
} from '../lib/markdown';
import { nextReaction, reactionName } from '../lib/reactions';
import { SetupActions } from './setup-link';
import { TelegramChatLink, useTelegramChatUrl } from './telegram-chat-link';
import { MessageAttachments } from './attachment-card';
const BrowserHandoff = defineAsyncComponent(() =>
  import('./browser-handoff').then((m) => m.BrowserHandoff),
);
import { AudioPlayer } from './audio-player';
import { AnswerChoices, ChoiceAnswer, type AnswerChoicesProps } from './answer-choices';
import { ApprovalCard, ApprovalChoiceCard, ApprovalFields, CodeRequestCard } from './action-card';
import { MessageExternalLink } from './message-link-tooltip';
import { Tooltip } from '../design/tooltip';
import type { ImagePreview } from './attachment-images';
import { MessagePresentation } from './message-presentation';
import { CardPickContext, type CardPick } from './card-pick-context';
import { formatFullDateTime, formatTime, useDateFormat } from '../lib/date-format';
import { copyContent, selectedText } from '../lib/clipboard';
const BugReportCard = defineAsyncComponent(() =>
  import('./bug-report-card').then((m) => m.BugReportCard),
);
const BugReportNotice = defineAsyncComponent(() =>
  import('./bug-report-card').then((m) => m.BugReportNotice),
);
const ScheduleRunTrack = defineAsyncComponent(() =>
  import('./schedule-run').then((m) => m.ScheduleRunTrack),
);
const CopyBlock = defineView(function CopyBlock(
  props: {
    children: VNodeChild;
    table?: boolean;
  },
  renderSlotContent,
) {
  const table = computed(() => props.table ?? false);
  const content = shallowRef<HTMLDivElement | null>(null);
  const status = shallowRef('');

  onChanges(
    () => [status.value],
    () => {
      if (!status.value) return;
      const timer = setTimeout(() => {
        status.value = '';
      }, 3000);
      return () => clearTimeout(timer);
    },
  );
  return () => (
    <div class="message-copy-block" ref={content}>
      {renderSlotContent()}
      <Tooltip
        content={
          status.value === 'Copied'
            ? commonText.copied
            : table.value
              ? chatText.copyTable
              : chatText.copyCode
        }
      >
        <button
          type="button"
          class="copy-block"
          onClick={() => {
            const element = content.value?.querySelector<HTMLElement>(
              table.value ? 'table' : 'pre',
            );
            void copyContent(element?.textContent ?? '', table.value ? element : undefined)
              .then(() => {
                status.value = commonText.copied;
              })
              .catch(() => {
                status.value = chatText.couldNotCopySelectTheTextAndCopy;
              });
          }}
          aria-label={
            status.value === 'Copied'
              ? commonText.copied
              : table.value
                ? chatText.copyTable
                : chatText.copyCode
          }
        >
          {status.value === 'Copied' ? (
            <Check size={14} aria-hidden="true" />
          ) : (
            <Copy size={14} aria-hidden="true" />
          )}
          {status.value && (
            <span class={status.value === 'Copied' ? 'sr-only' : undefined} role="status">
              {status.value}
            </span>
          )}
        </button>
      </Tooltip>
    </div>
  );
});

const analyticsReactions: Record<string, ReactionAnalytics['reaction']> = {
  '👍': 'thumbs_up',
  '❤️': 'heart',
  '😂': 'joy',
  '🎉': 'party',
  '😮': 'wow',
  '🙏': 'pray',
  '👎': 'thumbs_down',
};
type ReactionAnalytics = AnalyticsProperties<'message_reaction_changed'>;
const messageSchema = {
  ...defaultSchema,
  tagNames: [...(defaultSchema.tagNames ?? []), 'u'],
};
function QuoteBlock({ children }: { children?: VNodeChild }) {
  return <span> {children} </span>;
}
const quoteRemarkPlugins = [remarkGfm];
const quoteRehypePlugins: NonNullable<Parameters<typeof Markdown>[0]['rehypePlugins']> = [
  rehypeRaw,
  rehypeMessageBreaks,
  [rehypeSanitize, messageSchema],
];
const quoteAllowedElements = [
  'p',
  'div',
  'blockquote',
  'pre',
  'li',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'strong',
  'em',
  'del',
  'code',
  'u',
  'br',
  'img',
];
const QuoteImage = ({ alt }: { alt?: string }) => <span>{alt || commonText.image}</span>;
const quoteComponents = {
  p: QuoteBlock,
  div: QuoteBlock,
  blockquote: QuoteBlock,
  pre: QuoteBlock,
  li: QuoteBlock,
  td: QuoteBlock,
  th: QuoteBlock,
  h1: QuoteBlock,
  h2: QuoteBlock,
  h3: QuoteBlock,
  h4: QuoteBlock,
  h5: QuoteBlock,
  h6: QuoteBlock,
  img: QuoteImage,
};
export const MessageQuote = defineView(function MessageQuote(props: {
  message: NonNullable<Message['replyTo']> & {
    from?: string;
  };
  composing?: boolean;
}) {
  const composing = computed(() => props.composing ?? false);
  const botId = injectValue(ChatBot);
  return () => (
    <Tooltip content={chatText.goToOriginalMessage}>
      <button
        type="button"
        class="message-reply-quote"
        onClick={() => focusMessage(props.message.id, botId.value)}
      >
        {!composing.value && <CornerUpLeft className="message-reply-icon" size={14} />}
        <strong>
          {composing.value ? chatText.replyingTo : ''}
          {props.message.role === 'assistant'
            ? (props.message.from ?? commonText.nod)
            : composing.value
              ? chatText.yourself
              : commonText.you}
        </strong>
        <span
          class="message-excerpt"
          style={{
            whiteSpace: props.message.isQuote ? 'pre-wrap' : 'normal',
          }}
        >
          {props.message.isQuote ? (
            props.message.text
          ) : (
            <Markdown
              remarkPlugins={quoteRemarkPlugins}
              rehypePlugins={quoteRehypePlugins}
              allowedElements={quoteAllowedElements}
              unwrapDisallowed
              components={quoteComponents}
            >
              {props.message.text || chatText.attachment}
            </Markdown>
          )}
        </span>
      </button>
    </Tooltip>
  );
});
function mentionsSchedules(text: string, origin: string) {
  return /\]\(\s*\/tasks\s*\)/.test(text) || text.includes(`${origin}/tasks)`);
}
function openSchedule(schedule?: Schedule) {
  const open = () =>
    !window.dispatchEvent(
      new CustomEvent('nod:open-schedule', {
        cancelable: true,
        detail: {
          scheduleId: schedule?.id,
        },
      }),
    );
  const home = schedule?.botId ? botPath(schedule.botId) : '/';
  if (!schedule || botIdOf(window.location.pathname) === (schedule.botId ?? undefined)) {
    open();
    return;
  }
  navigate(home);
  let frames = 60;
  const retry = () => {
    if (window.location.pathname === home && open()) return;
    if (--frames > 0) requestAnimationFrame(retry);
  };
  requestAnimationFrame(retry);
}
const ScheduleActions = defineView(function ScheduleActions(props: { scheduleId?: string }) {
  const schedules = usePageData<Schedule[]>(schedulesPath);
  return () => {
    const schedule = props.scheduleId
      ? schedules.value.data?.find((item) => item.id === props.scheduleId)
      : undefined;
    return (
      <div class="message-schedule">
        <button
          type="button"
          class="message-schedule-button"
          onClick={() => openSchedule(schedule)}
        >
          <CalendarClock size={16} aria-hidden="true" />
          {schedule ? chatText.seeSchedule : chatText.seeSchedules}
        </button>
      </div>
    );
  };
});
export const MessageText = defineView(function MessageText(props: {
  text: string;
  connectedAppIds?: ReadonlySet<string>;
  handoff?: boolean;
  handoffPaused?: boolean;
  handoffTurnId?: string;
  scheduleId?: string;
}) {
  const kept = shallowRef(false);
  const setKept = setter(kept);
  const telegramUrl = useTelegramChatUrl(() => props.text);
  return () => {
    const origin = typeof window === 'undefined' ? 'http://localhost:4310' : window.location.origin;
    const actions = messageSetupLinks(props.text, origin);
    const connected = (href: string) =>
      href.startsWith('/apps?connect=') &&
      Boolean(props.connectedAppIds?.has(href.slice('/apps?connect='.length)));
    return (
      <>
        <div class="message-text">
          <Markdown
            remarkPlugins={[remarkGfm, remarkLinkDestinations]}
            rehypePlugins={[
              rehypeRaw,
              rehypeMessageBreaks,
              rehypeLocalLinks,
              [rehypeSanitize, messageSchema],
              rehypeTextDirection,
              rehypeDropBlankMessage,
            ]}
            components={{
              table: ({ node, ...props }) => (
                <CopyBlock table>
                  <table {...props} tabindex={0} />
                </CopyBlock>
              ),
              pre: ({ node, ...props }) => (
                <CopyBlock>
                  <pre {...props} />
                </CopyBlock>
              ),
              a: ({ href, children, node }) => {
                const link = safeMessageLink(href ?? '', origin);
                if (!link) return <span>{children}</span>;
                if (href === telegramUrl.value)
                  return <TelegramChatLink href={telegramUrl.value} />;
                const linkText = messageLinkText(node?.children ?? []);
                const setup = setupLink(link, linkText);
                if (setup && actions.some((action) => action.href === setup.href)) {
                  const phrase = linkText.trim().replace(/\s+/g, ' ');
                  const bare = !phrase || phrase.includes(setup.href);
                  if (!connected(setup.href) && (bare || phrase === setup.label)) return null;
                  return <strong class="setup-phrase">{bare ? setup.label : children}</strong>;
                }
                if (link.kind === 'navigation' && link.href === '/tasks')
                  return props.scheduleId ? null : <span>{children}</span>;
                const anchor = {
                  target:
                    link.kind === 'navigation' ||
                    setup?.href.startsWith('/apps?connect=') ||
                    link.href.startsWith('/e2e/connect/')
                      ? undefined
                      : '_blank',
                  rel:
                    setup?.setup === 'vault' && link.href.startsWith('/payments/')
                      ? 'opener'
                      : 'noopener noreferrer',
                  referrerPolicy: 'no-referrer',
                } as const;
                const label = setup ? setup.label : children;
                return link.kind === 'external' && href ? (
                  <MessageExternalLink href={href} {...anchor}>
                    {label}
                  </MessageExternalLink>
                ) : (
                  <a href={link.href} {...anchor}>
                    {label}
                  </a>
                );
              },
              img: ({ src, alt }) =>
                typeof src === 'string' && /^\/api\/artifacts\/[a-f0-9-]+$/.test(src) ? (
                  <img src={src} alt={alt ?? ''} loading="lazy" />
                ) : (
                  <span>{alt || commonText.image}</span>
                ),
              input: ({ checked }) => (
                <input
                  type="checkbox"
                  class="message-task-checkbox"
                  checked={checked ?? false}
                  readonly
                  disabled
                />
              ),
            }}
          >
            {props.text}
          </Markdown>
          <SetupActions actions={actions.filter((action) => !connected(action.href))} />
          {(props.scheduleId || mentionsSchedules(props.text, origin)) && (
            <ScheduleActions scheduleId={props.scheduleId} />
          )}
          {(props.handoff || kept.value) && props.handoffTurnId && (
            <Suspense fallback={null}>
              <BrowserHandoff
                key={props.handoffTurnId}
                turnId={props.handoffTurnId}
                paused={props.handoffPaused}
                onKeep={setKept}
              />
            </Suspense>
          )}
        </div>
      </>
    );
  };
});
type MessagePanel =
  | {
      kind: 'menu';
      anchor?: PointAnchor;
      compact: boolean;
    }
  | {
      kind: 'reactions';
      expanded: boolean;
      keyboard: boolean;
      fromMenu?: boolean;
      anchor?: PointAnchor;
    };
type PointAnchor = ReturnType<typeof pointAnchor>;
function pointAnchor(
  element: HTMLElement,
  point: {
    x: number;
    y: number;
  },
) {
  const start = element.getBoundingClientRect();
  const offset = {
    x: point.x - start.left,
    y: point.y - start.top,
  };
  return {
    contextElement: element,
    getBoundingClientRect() {
      const box = element.getBoundingClientRect();
      const x = box.left + offset.x;
      const y = box.top + offset.y;
      return new DOMRect(x, y, 0, 0);
    },
  };
}
export interface MessageWork {
  title: string;
  status: 'needs_you' | 'working' | 'idle';
  done?: boolean;
  live?: Activity;
  onOpen?(): void;
}
export function WorkLabel({ work, mark = true }: { work: MessageWork; mark?: boolean }) {
  const content = (
    <>
      {mark &&
        (work.status !== 'idle' ? (
          <TaskMark status={work.status} size={22} />
        ) : (
          work.done && <TaskMark status="done" size={22} />
        ))}
      <span class="message-work-title">{work.title}</span>
      {work.status === 'working' && (
        <span class="message-work-step">
          <LiveLine item={work.live} history={false} />
        </span>
      )}
    </>
  );
  return work.onOpen ? (
    <Tooltip content={chatText.goToTask}>
      <button type="button" class="message-work" data-status={work.status} onClick={work.onOpen}>
        {content}
      </button>
    </Tooltip>
  ) : (
    <div class="message-work" data-status={work.status}>
      {content}
    </div>
  );
}
export const MessageBubble = defineView(function MessageBubble(props: {
  message: Message;
  onChoose?(text: string): Promise<boolean>;
  chosenText?: string;
  onPass?(): Promise<{
    botId: string;
    alreadySent: boolean;
  }>;
  work?: MessageWork;
  task?: VNodeChild;
  replyFrom?: string;
  speakerName?: string;
  pendingAudio?: ImagePreview;
  connectedAppIds?: ReadonlySet<string>;
  grouped?: boolean;
  streaming?: boolean;
  arriving?: boolean;
  onReply?(quote?: string): void;
  onRetry?(): void;
  modelRecovery?: ModelRecovery;
  onAnswer?: AnswerChoicesProps['onAnswer'];
  onDismiss?(): Promise<boolean>;
  answersDisabled?: boolean;
  onApprove?(approved: boolean, label: string): Promise<boolean | 'unavailable'>;
  onStopTask?(): Promise<void>;
  taskStopped?: boolean;
  codeRequest?: boolean;
  handoff?: boolean;
  handoffPaused?: boolean;
}) {
  const grouped = computed(() => props.grouped ?? false);
  const streaming = computed(() => props.streaming ?? false);
  const arriving = computed(() => props.arriving ?? false);
  const speakerName = computed(() => props.speakerName ?? 'Nod');
  const dateFormat = useDateFormat();
  const run = computed(() =>
    props.message.role === 'assistant' && props.message.presentation?.type === 'schedule-run'
      ? props.message.presentation
      : null,
  );
  const visibleText = computed(
    () =>
      (props.message.role === 'user' ? props.message.displayText : undefined) ??
      props.message.audioCaption ??
      props.message.text,
  );
  const hasCardChoices = computed(() =>
    Boolean(
      props.message.role === 'assistant' &&
      !streaming.value &&
      props.message.answerChoices &&
      (props.message.presentation?.type === 'items' ||
        props.message.presentation?.type === 'compare'),
    ),
  );
  const card = computed(() =>
    props.message.role !== 'assistant' || streaming.value
      ? null
      : props.message.approval && !props.message.approval.fields
        ? 'approval'
        : !props.message.answerChoices
          ? null
          : hasCardChoices.value
            ? null
            : props.message.answerChoicesPending
              ? props.onAnswer
                ? 'choices'
                : null
              : props.message.choiceAnswer
                ? 'answered'
                : null,
  );
  const outsideCard = computed(
    () =>
      props.message.role === 'assistant' &&
      !streaming.value &&
      (props.message.presentation?.type === 'items' ||
        props.message.presentation?.type === 'schedule' ||
        props.message.presentation?.type === 'facts' ||
        props.message.presentation?.type === 'compare' ||
        props.message.presentation?.type === 'draft' ||
        props.message.presentation?.type === 'pass'),
  );
  const cardText = computed(() => (card.value ? splitQuestion(visibleText.value) : null));
  const shownText = computed(() =>
    props.message.role === 'assistant' &&
    props.message.approval?.fields &&
    props.message.approval.cardQuestion
      ? props.message.approval.cardQuestion
      : visibleText.value,
  );
  const cardTitle = computed(
    () =>
      cardText.value && (
        <MessageText text={cardText.value.question} connectedAppIds={props.connectedAppIds} />
      ),
  );
  const canCopy = computed(() =>
    Boolean(
      visibleText.value.trim() || presentationSchema.safeParse(props.message.presentation).success,
    ),
  );
  const visibleReply = computed(() =>
    props.message.replyTo &&
    !(props.message.role === 'assistant' && props.message.replyTo.role === 'assistant')
      ? props.message.replyTo
      : null,
  );
  const hasBubbleText = computed(() =>
    Boolean(
      visibleReply.value ||
      cardText.value?.lead ||
      props.pendingAudio ||
      (props.message.role === 'user' && props.message.attachments.length > 0) ||
      card.value ||
      shownText.value ||
      (props.message.role === 'assistant' &&
        !streaming.value &&
        props.message.presentation &&
        !outsideCard.value &&
        props.message.presentation.type !== 'apps' &&
        props.message.presentation.type !== 'schedule-run') ||
      (props.message.role === 'assistant' &&
        props.message.attachments.some(
          (attachment) =>
            !props.message.presentation ||
            !presentationImages(props.message.presentation).some(
              (image) => image.artifactId === attachment.id,
            ),
        )),
    ),
  );
  const cardInRow = computed(() => outsideCard.value && !hasBubbleText.value);
  const hasBubbleContent = computed(() => hasBubbleText.value || cardInRow.value);
  const error = shallowRef('');

  const picked = shallowRef<number[]>([]);
  const setPicked = setter(picked);
  const written = shallowRef('');

  const sending = shallowRef(false);

  const gone = shallowRef(false);

  const pickOptions = computed(() =>
    hasCardChoices.value ? props.message.answerChoices?.options : undefined,
  );
  const multiple = computed(
    () => hasCardChoices.value && props.message.answerChoices?.multiple === true,
  );
  const answeredIds = computed(() =>
    hasCardChoices.value ? props.message.choiceAnswer?.choiceIds : undefined,
  );
  const openChoices = computed(() =>
    !pickOptions.value &&
    props.onChoose &&
    props.message.role === 'assistant' &&
    !streaming.value &&
    props.message.presentation
      ? presentationChoices(props.message.presentation).map((choice, index) => ({
          ...choice,
          id: String(index),
        }))
      : [],
  );
  const openChosen = computed(() =>
    openChoices.value.findIndex(
      (choice) => props.chosenText !== undefined && choiceAnswerText([choice]) === props.chosenText,
    ),
  );
  const openAnswered = computed(() => props.chosenText !== undefined);
  const interactionClosed = computed(() =>
    Boolean(
      hasCardChoices.value &&
      props.message.interaction &&
      (props.message.interaction.status === 'expired' ||
        props.message.interaction.status === 'superseded' ||
        props.message.interaction.status === 'cancelled'),
    ),
  );
  const interactionSelected = computed(() =>
    hasCardChoices.value ? props.message.interaction?.selectedOptionIds : undefined,
  );
  const effectiveAnsweredIds = computed(() => answeredIds.value ?? interactionSelected.value);
  const pickChoices = computed(() =>
    openChoices.value.length ? openChoices.value : (pickOptions.value ?? []),
  );
  const answered = computed(() =>
    openChoices.value.length
      ? openChosen.value >= 0
        ? [openChosen.value]
        : []
      : pickOptions.value && effectiveAnsweredIds.value
        ? pickOptions.value.flatMap((option, index) =>
            effectiveAnsweredIds.value?.includes(option.id) ? [index] : [],
          )
        : [],
  );
  const pickedChoices = computed(() => picked.value.map((index) => pickChoices.value[index]!));
  const cardPickClosed = computed(
    () =>
      gone.value ||
      interactionClosed.value ||
      (!openChoices.value.length &&
        hasCardChoices.value &&
        !props.message.answerChoicesPending &&
        !props.message.choiceAnswer &&
        !sending.value),
  );
  const cardPickSent = computed(
    () =>
      answered.value.length > 0 ||
      openAnswered.value ||
      (hasCardChoices.value &&
        (Boolean(props.message.choiceAnswer) ||
          props.message.interaction?.status === 'selected' ||
          props.message.interaction?.status === 'fulfilled')),
  );
  const cardPick = computed<CardPick | null>(() =>
    pickChoices.value.length && (!cardPickClosed.value || cardPickSent.value)
      ? {
          chosen: answered.value.length ? answered.value : picked.value,
          written: written.value,
          multiple: multiple.value,
          sent: cardPickSent.value,
          disabled: openChoices.value.length
            ? props.answersDisabled === true || sending.value || openAnswered.value
            : gone.value ||
              interactionClosed.value ||
              !props.message.answerChoicesPending ||
              !props.onAnswer ||
              props.answersDisabled === true ||
              sending.value,
          choose(index) {
            if (sending.value || openAnswered.value) return;
            setPicked((current) =>
              !multiple.value
                ? [index]
                : current.includes(index)
                  ? current.filter((value) => value !== index)
                  : [...current, index].sort((a, b) => a - b),
            );
            if (!multiple.value) written.value = '';
            error.value = '';
          },
          write(next) {
            if (sending.value || openAnswered.value) return;
            written.value = next;
            if (!multiple.value && next.trim()) setPicked([]);
            error.value = '';
          },
          send(fallback) {
            if (sending.value || openAnswered.value || gone.value) return;
            const note = (written.value.trim() || fallback?.trim() || '').trim();
            const chosen = multiple.value || !note ? pickedChoices.value : [];
            if (!note && !chosen.length) return;
            const text = [choiceAnswerText(chosen), note].filter(Boolean).join('\n');
            const choiceIds = chosen.map((choice) => choice.id);
            const outcome = openChoices.value.length
              ? props.onChoose?.(text)
              : props.onAnswer?.(
                  text,
                  !choiceIds.length
                    ? {
                        custom: true,
                      }
                    : note
                      ? {
                          choiceIds,
                          custom: true,
                        }
                      : {
                          choiceIds,
                        },
                );
            if (!outcome) return;
            sending.value = true;
            error.value = '';
            void outcome.then(
              (result) => {
                sending.value = false;
                if (result === true) {
                  written.value = '';
                  if (!chosen.length) setPicked([]);
                } else if (result === 'unavailable') {
                  gone.value = true;
                  error.value = chatText.thisChoiceIsNoLongerAvailable;
                } else if (result === false) {
                  error.value = chatText.yourChoiceCouldNotBeSentTry;
                }
              },
              (cause) => {
                sending.value = false;
                error.value = errorMessage(cause);
              },
            );
          },
          skip() {
            if (sending.value || openAnswered.value || gone.value) return;
            if (!props.onDismiss) {
              gone.value = true;
              written.value = '';
              setPicked([]);
              return;
            }
            sending.value = true;
            error.value = '';
            void props.onDismiss().then(
              (ok) => {
                sending.value = false;
                if (ok) {
                  gone.value = true;
                  written.value = '';
                  setPicked([]);
                } else {
                  error.value = chatText.couldNotDismissThisPromptTryAgain;
                }
              },
              (cause) => {
                sending.value = false;
                error.value = errorMessage(cause);
              },
            );
          },
        }
      : null,
  );
  const copied = shallowRef(false);

  const quote = shallowRef('');

  const quotePoint = shallowRef({
    left: 0,
    top: 0,
  });

  const quoteButton = shallowRef<HTMLButtonElement | null>(null);
  function selectQuote() {
    const value = selectedText(articleElement.value).trim().slice(0, 4000);
    const range = window.getSelection()?.rangeCount ? window.getSelection()!.getRangeAt(0) : null;
    if (value && range && typeof range.getBoundingClientRect === 'function') {
      const box = range.getBoundingClientRect();
      quotePoint.value = {
        left: Math.max(8, Math.min(box.left, window.innerWidth - 190)),
        top: Math.max(8, box.top - 40),
      };
    }
    quote.value = value;
  }
  onChanges(
    () => [quote.value],
    () => {
      const selection = window.getSelection();
      if (!quote.value || !quoteButton.value || !selection?.rangeCount) return;
      const box = selection.getRangeAt(0).getBoundingClientRect();
      const button = quoteButton.value.getBoundingClientRect();
      const top = box.top - button.height - 8;
      quotePoint.value = {
        left: Math.max(8, Math.min(box.left, window.innerWidth - button.width - 8)),
        top: Math.max(
          8,
          Math.min(top >= 8 ? top : box.bottom + 8, window.innerHeight - button.height - 8),
        ),
      };
    },
  );
  onChanges(
    () => [quote.value],
    () => {
      if (!quote.value) return;
      const clear = () => {
        quote.value = '';
      };
      const selectionChanged = () => {
        if (selectedText(articleElement.value).trim().slice(0, 4000) !== quote.value) clear();
      };
      window.addEventListener('scroll', clear, true);
      window.addEventListener('resize', clear);
      document.addEventListener('selectionchange', selectionChanged);
      return () => {
        window.removeEventListener('scroll', clear, true);
        window.removeEventListener('resize', clear);
        document.removeEventListener('selectionchange', selectionChanged);
      };
    },
  );
  const reaction = shallowRef(props.message.reaction ?? null);

  const reacting = shallowRef(false);

  const selectedName = shallowRef('');

  const panel = shallowRef<MessagePanel | null>(null);
  const setPanel = setter(panel);
  const articleElement = shallowRef<HTMLElement | null>(null);
  const messageBody = shallowRef<HTMLDivElement | null>(null);
  const menuMounted = shallowRef(false);
  const menuTrigger = shallowRef<HTMLButtonElement | null>(null);
  const pickerTrigger = shallowRef<HTMLButtonElement | null>(null);
  const switchingPanel = shallowRef(false);
  const reactionFocus = shallowRef<HTMLElement | null>(null);
  const copyTimeout = shallowRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hold = shallowRef<{
    timer: ReturnType<typeof setTimeout>;
    pointerId: number;
    x: number;
    y: number;
  } | null>(null);
  const canOpenMenu = computed(
    () =>
      !streaming.value &&
      Boolean(props.onReply || canCopy.value || props.message.role === 'assistant'),
  );
  const holdListeners = shallowRef(false);
  const cancelHold = () => {
    if (hold.value) clearTimeout(hold.value.timer);
    hold.value = null;
    if (!holdListeners.value) return;
    holdListeners.value = false;
    document.removeEventListener('scroll', cancelHold, true);
    document.removeEventListener('pointerup', cancelHold);
    document.removeEventListener('pointercancel', cancelHold);
    window.removeEventListener('blur', cancelHold);
  };
  const attachHoldListeners = () => {
    if (holdListeners.value) return;
    holdListeners.value = true;
    document.addEventListener('scroll', cancelHold, true);
    document.addEventListener('pointerup', cancelHold);
    document.addEventListener('pointercancel', cancelHold);
    window.addEventListener('blur', cancelHold);
  };
  function openMenu(point?: { x: number; y: number }) {
    cancelHold();
    const body = messageBody.value;
    switchingPanel.value = false;
    menuMounted.value = true;
    setPanel({
      kind: 'menu',
      anchor: body && point ? pointAnchor(body, point) : undefined,
      compact:
        Boolean(body) &&
        getComputedStyle(body!).getPropertyValue('--compact-message-actions').trim() === '1',
    });
  }
  function openReactions(fromMenu: boolean, keyboard: boolean) {
    const body = messageBody.value;
    const menuBox = menu.value.popup.elementRef.value?.getBoundingClientRect();
    switchingPanel.value = fromMenu;
    reactionFocus.value = fromMenu ? menuTrigger.value : pickerTrigger.value;
    setPanel({
      kind: 'reactions',
      expanded: false,
      keyboard,
      fromMenu,
      anchor:
        fromMenu && body && menuBox
          ? pointAnchor(body, {
              x: menuBox.left,
              y: menuBox.top,
            })
          : undefined,
    });
  }
  const menu = useActionMenu(() => ({
    open: panel.value?.kind === 'menu',
    onOpenChange(next) {
      if (!next) setPanel((current) => (current?.kind === 'menu' ? null : current));
    },
    control: () => menuTrigger.value,
    restoreFocus: () => !switchingPanel.value,
    onOpened: (popup) =>
      focusMenuItem(popup.querySelector<HTMLElement>('[role^="menuitem"]:not([data-disabled])')),
  }));
  const agentReaction = computed(() =>
    props.message.role === 'user'
      ? reactionEmoji(
          props.message.reactions?.find((item) => item.actor === 'assistant')?.reaction ?? '',
        )
      : '',
  );
  const shownReaction = computed(() => reaction.value || agentReaction.value);
  const mountedReaction = shallowRef(shownReaction.value);
  const leaving = shallowRef(false);

  const reactionClass = computed(
    () =>
      `reaction-pin${shownReaction.value && shownReaction.value !== mountedReaction.value ? ' is-new' : ''}${leaving.value ? ' is-leaving' : ''}`,
  );
  onChanges(
    () => [props.message.reaction, props.message.reactions],
    () => {
      selectedName.value = '';
      reaction.value =
        props.message.reaction ??
        props.message.reactions?.find((item) => item.actor === 'user')?.reaction ??
        null;
    },
  );
  onMount(() => () => {
    clearTimeout(copyTimeout.value);
  });
  onChanges(
    () => [cancelHold],
    () => () => cancelHold(),
  );
  return () => {
    const activeReaction = reaction.value;
    async function leave(value: string, method: ReactionAnalytics['method']) {
      if (reacting.value || leaving.value) return;
      leaving.value = true;
      await react(
        value,
        method,
        reactionName(value),
        window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180,
      );
      leaving.value = false;
    }
    async function react(
      value: string,
      method: ReactionAnalytics['method'],
      name = reactionName(value),
      delay = 0,
    ) {
      if (reacting.value || props.message.role !== 'assistant' || streaming.value) return;
      const capture = analyticsForCurrentSession();
      const next = nextReaction(activeReaction, value);
      reacting.value = true;
      setPanel(null);
      if (panel.value?.kind === 'reactions')
        reactionFocus.value?.focus({
          preventScroll: true,
        });
      error.value = '';
      try {
        if (delay) await new Promise((done) => setTimeout(done, delay));
        await post(`/api/messages/${props.message.id}/reaction`, {
          reaction: next,
        });
        reaction.value = next;
        selectedName.value = next ? name : '';
        capture('message_reaction_changed', {
          operation: !next ? 'remove' : activeReaction ? 'change' : 'add',
          reaction: analyticsReactions[reactionEmoji(next ?? value)] ?? 'other',
          method,
          role: props.message.role,
        });
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        reacting.value = false;
      }
    }
    async function copy(method: 'button' | 'context_menu', markdown = false) {
      if (!canCopy.value) return;
      const capture = analyticsForCurrentSession();
      setPanel(null);
      try {
        const visual = presentationSchema.safeParse(props.message.presentation);
        const content = props.message.audioCaption ?? props.message.text;
        const text = visual.success ? `${content}\n\n${presentationText(visual.data)}` : content;
        if (markdown) await navigator.clipboard.writeText(text);
        else
          await copyContent(
            text,
            visual.success
              ? undefined
              : articleElement.value?.querySelector<HTMLElement>('.message-text'),
          );
        capture('message_action', {
          action: 'copy',
          role: props.message.role,
          method,
        });
        copied.value = true;
        clearTimeout(copyTimeout.value);
        copyTimeout.value = setTimeout(() => {
          copied.value = false;
        }, 2000);
      } catch {
        error.value = chatText.theMessageCouldNotBeCopied;
      }
    }
    function reply(method: 'button' | 'context_menu') {
      captureAnalytics('message_action', {
        action: 'reply',
        role: props.message.role,
        method,
      });
      setPanel(null);
      props.onReply?.(quote.value || undefined);
      quote.value = '';
    }
    const modelFailure =
      !run.value &&
      props.message.role === 'assistant' &&
      props.message.streamId?.startsWith('model-failure:')
        ? describeModelFailure(props.message.text)
        : undefined;
    const unexpectedError =
      !run.value &&
      props.message.role === 'assistant' &&
      props.message.streamId?.startsWith('failure:') &&
      props.message.presentation?.type === 'bug-report'
        ? props.message.presentation
        : undefined;
    return (
      <article
        ref={articleElement}
        class={`message message-${props.message.role}${grouped.value ? ' message-grouped' : ''}${arriving.value ? ' message-arriving' : ''}${panel.value ? ' message-panel-open' : ''}`}
        aria-label={
          streaming.value
            ? chatText.speakernameIsResponding(String(speakerName.value))
            : props.message.role === 'user'
              ? commonText.you
              : speakerName.value
        }
        data-message-id={streaming.value ? undefined : props.message.id}
        onMouseup={selectQuote}
        onKeyup={selectQuote}
        tabindex={-1}
      >
        <div class="message-content">
          {props.work && <WorkLabel work={props.work} />}
          {run.value && (
            <Suspense fallback={null}>
              <ScheduleRunTrack run={run.value} />
            </Suspense>
          )}
          {modelFailure && (
            <ModelFailureCard
              failure={modelFailure}
              alternative={
                props.modelRecovery?.alternative
                  ? undefined
                  : modelFailureAlternative(props.message.text)
              }
              onRetry={
                props.modelRecovery?.tryAgain ??
                (props.onRetry && !streaming.value ? props.onRetry : undefined)
              }
              useAlternative={props.modelRecovery?.alternative}
              retryDisabled={props.answersDisabled || props.modelRecovery?.disabled}
            />
          )}
          {unexpectedError && (
            <Suspense fallback={null}>
              <BugReportNotice
                draftId={unexpectedError.draftId}
                title={unexpectedError.title}
                summary={unexpectedError.summary}
                details={props.message.text}
              />
            </Suspense>
          )}
          <div
            class="message-row"
            hidden={
              run.value?.outcome === 'failed' ||
              (run.value && props.message.text === scheduleRunText(run.value)) ||
              Boolean(modelFailure) ||
              Boolean(unexpectedError) ||
              !hasBubbleContent.value
            }
          >
            <div
              class={`message-bubble${!streaming.value && shownReaction.value ? ' has-reaction' : ''}`}
            >
              <div
                class="message-body"
                ref={messageBody}
                onPointerdown={(event) => {
                  cancelHold();
                  if (
                    !canOpenMenu.value ||
                    panel.value ||
                    !event.isPrimary ||
                    event.button !== 0 ||
                    !['touch', 'pen'].includes(event.pointerType) ||
                    selectedText(articleElement.value) ||
                    (event.target as HTMLElement).closest(
                      'a,button,audio,video,input,textarea,select,[contenteditable="true"],[role="button"],.message-presentation,.message-attachments',
                    )
                  )
                    return;
                  const point = {
                    x: event.clientX,
                    y: event.clientY,
                  };
                  attachHoldListeners();
                  hold.value = {
                    ...point,
                    pointerId: event.pointerId,
                    timer: setTimeout(() => {
                      if (!selectedText(articleElement.value)) openMenu(point);
                      cancelHold();
                    }, 450),
                  };
                }}
                onPointermove={(event) => {
                  const current = hold.value;
                  if (
                    current &&
                    (current.pointerId !== event.pointerId ||
                      Math.hypot(event.clientX - current.x, event.clientY - current.y) > 10)
                  )
                    cancelHold();
                }}
                onPointerleave={cancelHold}
                onContextmenu={(event) => {
                  if (
                    !canOpenMenu.value ||
                    selectedText(articleElement.value) ||
                    (event.target as HTMLElement).closest(
                      'a,button,audio,video,input,textarea,select,[contenteditable="true"],[role="button"],.message-presentation,.message-attachments',
                    )
                  )
                    return;
                  event.preventDefault();
                  openMenu(
                    event.clientX || event.clientY
                      ? {
                          x: event.clientX,
                          y: event.clientY,
                        }
                      : undefined,
                  );
                }}
              >
                {visibleReply.value && (
                  <MessageQuote
                    message={{
                      ...visibleReply.value,
                      from: props.replyFrom,
                    }}
                  />
                )}
                {cardText.value?.lead && (
                  <MessageText text={cardText.value.lead} connectedAppIds={props.connectedAppIds} />
                )}
                {props.pendingAudio && (
                  <div class="message-attachments">
                    <AudioPlayer item={props.pendingAudio} />
                  </div>
                )}
                {props.message.role === 'user' && props.message.attachments.length > 0 && (
                  <MessageAttachments attachments={props.message.attachments} />
                )}
                {card.value === 'approval' ? (
                  <ApprovalChoiceCard
                    approval={props.message.approval!}
                    disabled={props.answersDisabled}
                    onAnswer={props.onApprove}
                    onStopTask={props.onStopTask}
                    taskStopped={props.taskStopped}
                  >
                    {cardTitle.value}
                  </ApprovalChoiceCard>
                ) : card.value === 'choices' ? (
                  <AnswerChoices
                    key={props.message.id}
                    choices={props.message.answerChoices!}
                    question={props.message}
                    title={cardTitle.value}
                    disabled={props.answersDisabled}
                    onAnswer={props.onAnswer!}
                    onDismiss={props.onDismiss}
                  />
                ) : card.value === 'answered' ? (
                  <ChoiceAnswer
                    choices={props.message.answerChoices!}
                    answer={props.message.choiceAnswer!}
                    title={cardTitle.value}
                  />
                ) : (
                  shownText.value && (
                    <MessageText
                      text={shownText.value}
                      connectedAppIds={props.connectedAppIds}
                      handoff={!streaming.value && props.handoff}
                      handoffPaused={props.handoffPaused}
                      handoffTurnId={props.message.turnId ?? undefined}
                      scheduleId={streaming.value ? undefined : props.message.scheduleId}
                    />
                  )
                )}
                {props.message.role === 'assistant' &&
                  !streaming.value &&
                  props.message.presentation &&
                  (!outsideCard.value || cardInRow.value) &&
                  props.message.presentation.type !== 'apps' &&
                  props.message.presentation.type !== 'schedule-run' &&
                  !unexpectedError &&
                  (props.message.presentation.type === 'bug-report' ? (
                    <Suspense fallback={null}>
                      <BugReportCard
                        key={props.message.presentation.draftId}
                        draftId={props.message.presentation.draftId}
                        title={props.message.presentation.title}
                        summary={props.message.presentation.summary}
                      />
                    </Suspense>
                  ) : (
                    <CardPickContext.Provider value={cardPick.value}>
                      <MessagePresentation
                        value={props.message.presentation}
                        messageId={props.message.id}
                        preferList={hasCardChoices.value}
                        passed={props.message.passed}
                        passDisabled={props.answersDisabled}
                        onPass={props.onPass}
                      />
                    </CardPickContext.Provider>
                  ))}
                {props.message.role === 'assistant' && props.message.attachments.length > 0 && (
                  <MessageAttachments
                    attachments={props.message.attachments.filter(
                      (attachment) =>
                        !props.message.presentation ||
                        !presentationImages(props.message.presentation).some(
                          (image) => image.artifactId === attachment.id,
                        ),
                    )}
                  />
                )}
              </div>
              {!streaming.value && (
                <>
                  {canOpenMenu.value && (
                    <Tooltip content={chatText.moreMessageActions}>
                      <button
                        ref={menuTrigger}
                        type="button"
                        class="message-trigger message-menu-trigger"
                        aria-label={chatText.moreMessageActions}
                        aria-haspopup="menu"
                        aria-expanded={
                          panel.value?.kind === 'menu' ||
                          (panel.value?.kind === 'reactions' && panel.value.fromMenu === true)
                        }
                        onClick={() => openMenu()}
                        onKeydown={(event) => {
                          if (
                            event.key === 'ContextMenu' ||
                            (event.shiftKey && event.key === 'F10')
                          ) {
                            event.preventDefault();
                            openMenu();
                          }
                        }}
                      >
                        <Ellipsis size={17} aria-hidden="true" />
                      </button>
                    </Tooltip>
                  )}
                  <Tooltip content={formatFullDateTime(props.message.createdAt, dateFormat.value)}>
                    <time class="message-time" datetime={props.message.createdAt}>
                      {formatTime(props.message.createdAt, dateFormat.value)}
                    </time>
                  </Tooltip>
                  <div class="message-actions" role="group" aria-label={chatText.messageActions}>
                    {props.onReply && (
                      <Tooltip content={chatText.reply}>
                        <button
                          type="button"
                          class="message-trigger message-reply-trigger"
                          aria-label={chatText.replyToMessage}
                          onClick={() => reply('button')}
                        >
                          <CornerUpLeft size={17} aria-hidden="true" />
                        </button>
                      </Tooltip>
                    )}
                    {props.message.role === 'assistant' && (
                      <PopoverRoot
                        open={panel.value?.kind === 'reactions'}
                        onOpenChange={(next, details) => {
                          if (next)
                            openReactions(
                              false,
                              !(details.event instanceof MouseEvent) || details.event.detail === 0,
                            );
                          else {
                            if (
                              details.reason === 'outside-press' ||
                              details.reason === 'focus-out'
                            )
                              reactionFocus.value = null;
                            setPanel(null);
                          }
                        }}
                      >
                        <Tooltip content={chatText.react}>
                          <Popover.Trigger
                            render={
                              <button
                                type="button"
                                class="message-trigger message-react-trigger"
                                ref={pickerTrigger}
                                aria-label={chatText.reactToMessage}
                                disabled={reacting.value}
                              />
                            }
                          >
                            <SmilePlus size={17} aria-hidden="true" />
                          </Popover.Trigger>
                        </Tooltip>
                        {panel.value?.kind === 'reactions' && (
                          <Popover.Portal>
                            <PopoverPositioner
                              className="chat-emoji-positioner"
                              anchor={
                                panel.value?.kind === 'reactions' ? panel.value.anchor : undefined
                              }
                              align={
                                panel.value?.kind === 'reactions' && panel.value.fromMenu
                                  ? 'start'
                                  : 'end'
                              }
                              sideOffset={4}
                              collisionPadding={8}
                            >
                              <Popover.Popup
                                class={`chat-emoji-popover${panel.value?.kind === 'reactions' && panel.value.expanded ? '' : ' is-compact'}`}
                                aria-label={chatText.chooseAReaction}
                                finalFocus={() => reactionFocus.value ?? false}
                              >
                                <ReactionPicker
                                  expanded={
                                    panel.value?.kind === 'reactions' && panel.value.expanded
                                  }
                                  keyboard={
                                    panel.value?.kind === 'reactions' && panel.value.keyboard
                                  }
                                  selected={activeReaction}
                                  onExpand={() =>
                                    setPanel((current) =>
                                      current?.kind === 'reactions'
                                        ? {
                                            ...current,
                                            expanded: true,
                                          }
                                        : current,
                                    )
                                  }
                                  onSelect={(emoji, name) =>
                                    void react(
                                      emoji,
                                      panel.value?.kind === 'reactions' && panel.value.expanded
                                        ? 'picker'
                                        : 'quick',
                                      name,
                                    )
                                  }
                                />
                              </Popover.Popup>
                            </PopoverPositioner>
                          </Popover.Portal>
                        )}
                      </PopoverRoot>
                    )}
                    {canCopy.value && (
                      <Tooltip content={copied.value ? commonText.copied : chatText.copyMessage}>
                        <button
                          type="button"
                          class="message-trigger message-copy-trigger"
                          aria-label={copied.value ? chatText.messageCopied : chatText.copyMessage}
                          onClick={() => void copy('button')}
                        >
                          {copied.value ? (
                            <Check size={17} aria-hidden="true" />
                          ) : (
                            <Copy size={17} aria-hidden="true" />
                          )}
                        </button>
                      </Tooltip>
                    )}
                  </div>
                  {activeReaction && props.message.role === 'assistant' ? (
                    <Tooltip
                      content={chatText.removeReaction(
                        selectedName.value || reactionName(activeReaction),
                      )}
                      key={activeReaction}
                    >
                      <button
                        type="button"
                        class={reactionClass.value}
                        disabled={reacting.value}
                        onClick={() => void leave(activeReaction, 'pin')}
                        aria-label={chatText.removeYourValueReaction(
                          String(selectedName.value || reactionName(activeReaction)),
                        )}
                      >
                        <span aria-hidden="true">{reactionEmoji(activeReaction)}</span>
                      </button>
                    </Tooltip>
                  ) : (
                    agentReaction.value && (
                      <Tooltip
                        content={chatText.nodReactedValue(reactionName(agentReaction.value))}
                        key={agentReaction.value}
                      >
                        <span
                          class={reactionClass.value}
                          role="img"
                          aria-label={chatText.nodReactedValue(
                            String(reactionName(agentReaction.value)),
                          )}
                        >
                          {agentReaction.value}
                        </span>
                      </Tooltip>
                    )
                  )}
                </>
              )}
            </div>
          </div>
          {props.onRetry && !streaming.value && !modelFailure && (
            <div class="message-retry">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={props.answersDisabled}
                onClick={props.onRetry}
              >
                {commonText.retry}
              </Button>
            </div>
          )}
          {props.task && <div class="message-task">{props.task}</div>}
          {props.message.role === 'assistant' &&
            !streaming.value &&
            props.message.presentation &&
            ((outsideCard.value && !cardInRow.value) ||
              props.message.presentation.type === 'apps') && (
              <CardPickContext.Provider value={cardPick.value}>
                <MessagePresentation
                  value={props.message.presentation}
                  messageId={props.message.id}
                  preferList={hasCardChoices.value}
                  passed={props.message.passed}
                  passDisabled={props.answersDisabled}
                  onPass={props.onPass}
                />
              </CardPickContext.Provider>
            )}
          {props.message.role === 'assistant' &&
            !streaming.value &&
            props.message.approval?.fields && (
              <ApprovalCard
                approval={props.message.approval}
                disabled={props.answersDisabled}
                onAnswer={props.onApprove}
              >
                <ApprovalFields
                  fields={props.message.approval.fields}
                  body={props.message.approval.body}
                  bodyCut={props.message.approval.bodyCut}
                />
              </ApprovalCard>
            )}
          {props.message.role === 'assistant' && !streaming.value && props.codeRequest && (
            <CodeRequestCard />
          )}
          {quote.value &&
            props.onReply &&
            teleport(
              <Button
                elementRef={quoteButton}
                type="button"
                variant="outline"
                size="sm"
                className="selection-reply"
                style={{
                  position: 'fixed',
                  left: lengthStyle(quotePoint.value.left),
                  top: lengthStyle(quotePoint.value.top),
                  zIndex: 60,
                }}
                onMousedown={(event) => event.preventDefault()}
                onClick={() => reply('button')}
              >
                <CornerUpLeft size={14} aria-hidden="true" />
                {chatText.replyToSelection}
              </Button>,
              document.body,
            )}
          {error.value && <Notice>{error.value}</Notice>}
          {copied.value && (
            <span class="sr-only" role="status">
              {commonText.copied}
            </span>
          )}
        </div>
        {menuMounted.value && canOpenMenu.value && (
          <Menu.Root {...menu.value.root}>
            <ActionMenuPopup
              menu={menu.value}
              label={chatText.messageActions}
              className="chat-message-menu"
              anchor={(panel.value?.kind === 'menu' && panel.value.anchor) || menuTrigger}
              align="start"
              sideOffset={0}
            >
              {props.onReply && (
                <ActionMenuItem onClick={() => reply('context_menu')}>
                  <CornerUpLeft size={16} aria-hidden="true" />
                  {chatText.reply}
                </ActionMenuItem>
              )}
              {props.message.role === 'assistant' && (
                <ActionMenuItem
                  disabled={reacting.value}
                  onClick={(event) => openReactions(true, event.detail === 0)}
                >
                  <SmilePlus size={16} aria-hidden="true" />
                  {chatText.react}
                </ActionMenuItem>
              )}
              {canCopy.value && (
                <>
                  <ActionMenuItem onClick={() => void copy('context_menu')}>
                    {copied.value ? (
                      <Check size={16} aria-hidden="true" />
                    ) : (
                      <Copy size={16} aria-hidden="true" />
                    )}
                    {commonText.copy}
                  </ActionMenuItem>
                  {!(panel.value?.kind === 'menu' && panel.value.compact) && (
                    <ActionMenuItem onClick={() => void copy('context_menu', true)}>
                      <Copy size={16} aria-hidden="true" />
                      {chatText.copyMarkdown}
                    </ActionMenuItem>
                  )}
                </>
              )}
            </ActionMenuPopup>
          </Menu.Root>
        )}
      </article>
    );
  };
});
