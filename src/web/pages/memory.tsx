import { commonText } from '../strings/common';
import { memoryText } from '../strings/memory';
import { setter, onChanges, defineView, injectValue, onMount, injection } from '../lib/view';
import { shallowRef, computed } from 'vue';
import { focusMessage } from '../lib/bots';
import {
  CalendarClock,
  Check,
  ChevronDown,
  ChevronLeft,
  Copy,
  Download,
  Ellipsis,
  FileArchive,
  Import,
  MessageCircle,
  PenLine,
  Plus,
  RefreshCw,
  Trash2,
  Undo2,
  X,
} from '../design/icons';
import {
  areaLabels,
  memoryAreas,
  noteChars,
  skillChars,
  skillDescriptionChars,
  type ArchivedLearnedSkill,
  type AddedSkill,
  type AddedSkillPreview,
  type LearnedSkill,
  type LocalSkill,
  type MemoryArchived,
  type MemoryArea,
  type MemoryImported,
  type MemoryNote,
  type MemorySource,
  type MemoryStatus,
  type MemoryUpdate,
  type MemoryView,
  skillTitle,
} from '../../shared/memory';
import { memoryImportPrompt, parseMemoryImport, type ImportedNote } from '../lib/memory-import';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Loading,
  Notice,
  SearchField,
  Select,
  Switch,
  Toggle,
  ToggleGroup,
} from '../design/ui';
import { usePageData } from '../hooks/use-page-data';
import { api, ApiError, errorMessage } from '../lib/api';
import { downloadExport } from '../lib/download';
import { Tooltip } from '../design/tooltip';
import { AddedSkillReview, SkillBody, SkillHeader } from '../components/added-skill-review';
import { ActionMenu, ActionMenuItem } from '../design/action-menu';
import { useSettingsDraft } from '../components/settings-drafts';
import {
  dayKey,
  formatCalendarDate,
  formatDayLabel,
  formatNumber,
  useDateFormat,
} from '../lib/date-format';
import { clsx as cn } from 'clsx';
import { isPrimaryModifier } from '../lib/navigation';
type Stage = MemoryStatus | 'archive' | 'skills';
type Selection =
  | {
      note: string;
    }
  | {
      archived: string;
    }
  | {
      skill: string;
    }
  | {
      addedSkill: string;
    }
  | {
      archivedSkill: string;
    }
  | null;
export type MemoryNavigationState = {
  stage: Stage | null;
  query: string;
  selection: Selection;
  detailsOpen: boolean;
};
type Section = 'notes' | 'skills';
const noteStages: Array<{
  id: Stage;
  label: string;
  hint: string;
}> = [
  {
    id: 'tentative',
    label: memoryText.mentionedOnce,
    hint: memoryText.heardOnceAGuessUntilYouConfirm,
  },
  {
    id: 'observed',
    label: memoryText.learned,
    hint: memoryText.heardInTwoOrMoreMessagesNod,
  },
  {
    id: 'stated',
    label: memoryText.confirmed,
    hint: memoryText.youSaidItWroteItOrConfirmed,
  },
  {
    id: 'archive',
    label: memoryText.letGo,
    hint: memoryText.notesReplacedExpiredOrNotMentionedFor,
  },
];
const skillStages: Array<{
  id: Stage;
  label: string;
  hint: string;
}> = [
  {
    id: 'skills',
    label: commonText.skills,
    hint: memoryText.howToDoATaskWrittenBy,
  },
  {
    id: 'archive',
    label: memoryText.letGo,
    hint: memoryText.skillsNodWroteThatMovedOutWhen,
  },
];
const sectionStages: Record<Section, typeof noteStages> = {
  notes: noteStages,
  skills: skillStages,
};
const stageLabel = Object.fromEntries(noteStages.map((stage) => [stage.id, stage.label])) as Record<
  Stage,
  string
>;
const reasons: Record<MemoryArchived['reason'], string> = {
  superseded: memoryText.replaced,
  merged: memoryText.merged,
  duplicate: memoryText.duplicate,
  expired: commonText.expired,
  stale: memoryText.notMentionedAgain,
  obsolete: memoryText.noLongerTrue,
  contradicted: memoryText.contradicted,
  manual: memoryText.archivedByYou,
};
const channels: Record<string, string> = {
  web: memoryText.nodWeb,
  telegram: 'Telegram',
  whatsapp: 'WhatsApp',
};
const archivedKey = (item: MemoryArchived) => `${item.path}@${item.archived}`;
const archivedSkillKey = (item: ArchivedLearnedSkill) => `${item.name}@${item.archived}`;
const noteCount = (count: number) => (count === 1 ? '1 note' : `${formatNumber(count)} notes`);
function useCompact() {
  const panel = shallowRef<HTMLDivElement | null>(null);
  const compact = shallowRef(false);

  onChanges(
    () => [panel.value],
    () => {
      if (!panel.value || typeof ResizeObserver === 'undefined') return;
      let frame = 0;
      const observer = new ResizeObserver(([entry]) => {
        const next = entry.contentRect.width <= 640;
        cancelAnimationFrame(frame);
        if (next !== compact.value) {
          frame = requestAnimationFrame(() => {
            compact.value = next;
          });
        }
      });
      observer.observe(panel.value);
      return () => {
        observer.disconnect();
        cancelAnimationFrame(frame);
      };
    },
  );
  return { compact, panel };
}
function MemoryMark({ stage }: { stage: Stage }) {
  return (
    <svg class={cn('memory-mark', stage)} viewBox="0 0 16 16" aria-hidden="true">
      <circle class="memory-mark-ring" cx="8" cy="8" r="5.5" />
      {stage === 'observed' && <path class="memory-mark-fill" d="M8 2.5a5.5 5.5 0 0 0 0 11z" />}
      {stage === 'archive' && <path class="memory-mark-cross" d="M4.1 11.9l7.8-7.8" />}
      {stage === 'skills' && <path class="memory-mark-cross" d="M5.5 6.5h5M5.5 9.5h5" />}
    </svg>
  );
}
function Stages({
  section,
  counts,
  selected,
  onSelect,
  disabled,
}: {
  section: Section;
  counts: Record<Stage, number>;
  selected: Stage | null;
  onSelect(stage: Stage | null): void;
  disabled?: boolean;
}) {
  return (
    <ToggleGroup
      className="memory-stages"
      aria-label={memoryText.filterByStatus}
      value={[selected ?? 'all']}
      disabled={disabled}
      onValueChange={([value]) => onSelect(value && value !== 'all' ? value : null)}
    >
      {section === 'notes' && (
        <Toggle value="all" className="memory-stage">
          {commonText.all}
          <span class="memory-stage-count">
            {counts.tentative + counts.observed + counts.stated}
          </span>
        </Toggle>
      )}
      {sectionStages[section].map((stage) => (
        <Tooltip key={stage.id} content={stage.hint}>
          <Toggle value={stage.id} className="memory-stage">
            <MemoryMark stage={stage.id} />
            {stage.label}
            <span class="memory-stage-count">{counts[stage.id]}</span>
          </Toggle>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}
const Sources = defineView(function Sources(props: {
  sources: MemorySource[];
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const format = useDateFormat();
  return () => {
    return props.sources
      .toSorted((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
      .map((source) => (
        <figure key={source.id} class="memory-source">
          {source.canOpenInCurrentChat ? (
            <Button
              variant="ghost"
              size="sm"
              className="memory-source-link"
              onClick={() => props.onOpenSource(source.id, source.botId)}
            >
              <MessageCircle size={14} aria-hidden="true" />
              {memoryText.viewMessage}
            </Button>
          ) : (
            <blockquote>
              {source.quote || source.text || memoryText.thisMessageIsNoLongerInYour}
            </blockquote>
          )}
          {source.at && (
            <figcaption>
              {channels[source.channel ?? 'web'] ?? source.channel} ·{' '}
              {formatDayLabel(source.at, format.value)}
            </figcaption>
          )}
        </figure>
      ));
  };
});
const MemoryDetails = defineView(function MemoryDetails(props: {
  updated: string;
  sources?: MemorySource[];
  history?: MemoryArchived[];
  origin?: string;
  task?: string | null;
  onOpenSource(messageId: string, botId?: string): void;
  initiallyOpen?: boolean;
}) {
  const sources = computed(() => props.sources ?? []);
  const history = computed(() => props.history ?? []);
  const initiallyOpen = computed(() => props.initiallyOpen ?? false);
  const format = useDateFormat();
  const open = shallowRef(initiallyOpen.value);

  return () => (
    <details
      class="memory-provenance"
      open={open.value}
      onToggle={(event) => {
        open.value = (event.currentTarget as HTMLDetailsElement).open;
      }}
    >
      <summary>
        {commonText.details}
        <ChevronDown size={14} aria-hidden="true" />
      </summary>
      <dl>
        <div>
          <dt>{memoryText.updated}</dt>
          <dd>
            <time datetime={props.updated}>{formatDayLabel(props.updated, format.value)}</time>
          </dd>
        </div>
        <div>
          <dt>{props.task !== undefined ? memoryText.originalTask : commonText.source}</dt>
          <dd>
            {props.task !== undefined ? (
              props.task || memoryText.sourceUnavailable
            ) : sources.value.length ? (
              <Sources sources={sources.value} onOpenSource={props.onOpenSource} />
            ) : (
              props.origin || memoryText.sourceUnavailable
            )}
          </dd>
        </div>
        {history.value.length > 0 && (
          <div>
            <dt>{memoryText.earlierVersions}</dt>
            <dd class="memory-history">
              {history.value.map((item) => (
                <p key={archivedKey(item)}>
                  {reasons[item.reason]} “{item.text}” ·{' '}
                  {formatDayLabel(item.archived, format.value)}
                </p>
              ))}
            </dd>
          </div>
        )}
      </dl>
    </details>
  );
});
const BackLabel = injection<string>(commonText.memory);
const Back = defineView(function Back(props: { onBack?: () => void; disabled?: boolean }) {
  const label = injectValue(BackLabel);
  return () => {
    return props.onBack ? (
      <Button
        variant="ghost"
        size="sm"
        className="memory-back"
        disabled={props.disabled}
        onClick={props.onBack}
      >
        <ChevronLeft size={16} aria-hidden="true" />
        {label.value}
      </Button>
    ) : null;
  };
});
const NoteDetail = defineView(function NoteDetail(props: {
  note: MemoryNote;
  history: MemoryArchived[];
  onChange(body: { text?: string; expires?: string | null; confirm?: true }): Promise<void>;
  onArchive(): Promise<void>;
  onForget(): Promise<void>;
  onBack?: () => void;
  onDirtyChange?(dirty: boolean): void;
  onOpenSource(messageId: string, botId?: string): void;
  detailsOpen?: boolean;
}) {
  const format = useDateFormat();
  const mode = shallowRef<'view' | 'edit' | 'forget'>('view');

  const text = shallowRef(props.note.text);

  const expires = shallowRef(props.note.expires ?? '');

  const busy = shallowRef(false);

  const error = shallowRef('');

  const busyRef = shallowRef(false);
  const form = shallowRef<HTMLFormElement | null>(null);
  const editFocus = shallowRef<'textarea' | 'input'>('textarea');
  const latest = shallowRef({
    text: text.value,
    expires: expires.value,
    note: props.note,
  });
  const changes = computed(() =>
    mode.value === 'edit'
      ? [
          ...(text.value.trim() !== props.note.text
            ? [
                {
                  label: memoryText.noteText,
                  before: props.note.text,
                  after: text.value.trim(),
                },
              ]
            : []),
          ...((expires.value || null) !== props.note.expires
            ? [
                {
                  label: memoryText.noteEndDate,
                  before: props.note.expires || memoryText.noEndDate,
                  after: expires.value || memoryText.noEndDate,
                },
              ]
            : []),
        ]
      : [],
  );
  const dirty = computed(() => changes.value.length > 0);
  onChanges(
    () => [dirty.value, busy.value, props.onDirtyChange],
    () => {
      props.onDirtyChange?.(dirty.value || busy.value);
      return () => props.onDirtyChange?.(false);
    },
  );
  onChanges(
    () => [mode.value],
    () => {
      if (mode.value === 'edit') form.value?.querySelector<HTMLElement>(editFocus.value)?.focus();
    },
  );
  function discard() {
    if (busyRef.value) return;
    text.value = latest.value.note.text;
    expires.value = latest.value.note.expires ?? '';
    error.value = '';
    mode.value = 'view';
  }
  function edit(focus: 'textarea' | 'input' = 'textarea') {
    editFocus.value = focus;
    text.value = props.note.text;
    expires.value = props.note.expires ?? '';
    error.value = '';
    mode.value = 'edit';
  }
  async function run(action: () => Promise<void>) {
    if (busyRef.value) return false;
    busyRef.value = true;
    busy.value = true;
    error.value = '';
    try {
      await action();
      return true;
    } catch (cause) {
      error.value = errorMessage(cause);
      return false;
    } finally {
      busyRef.value = false;
      busy.value = false;
    }
  }
  async function saveDraft() {
    if (busyRef.value) return false;
    if (!dirty.value) {
      discard();
      return true;
    }
    if (!text.value.trim()) {
      error.value = memoryText.writeANoteBeforeSaving;
      form.value?.querySelector('textarea')?.focus();
      return false;
    }
    if (!form.value?.reportValidity()) return false;
    const submitted = {
      text: text.value.trim(),
      expires: expires.value || null,
    };
    const body = {
      ...(submitted.text !== props.note.text
        ? {
            text: submitted.text,
          }
        : {}),
      ...(submitted.expires !== props.note.expires
        ? {
            expires: submitted.expires,
          }
        : {}),
    };
    const saved = await run(() => props.onChange(body));
    if (
      saved &&
      latest.value.text.trim() === submitted.text &&
      (latest.value.expires || null) === submitted.expires
    )
      mode.value = 'view';
    return saved;
  }
  useSettingsDraft(() => ({
    id: `memory-note:${props.note.path}`,
    draft: {
      changes: changes.value,
      busy: busy.value,
      save: saveDraft,
      discard,
    },
  }));
  return () => {
    latest.value = {
      text: text.value,
      expires: expires.value,
      note: props.note,
    };
    return (
      <article class="memory-detail">
        <Back onBack={props.onBack} disabled={dirty.value || busy.value} />
        <div class="memory-detail-header">
          <p class="memory-status">
            <MemoryMark stage={props.note.status} />
            {stageLabel[props.note.status]}
          </p>
          {mode.value === 'view' && (
            <ActionMenu
              label={memoryText.noteOptions}
              disabled={busy.value}
              contentClassName="memory-note-menu"
              trigger={
                <Button variant="ghost" size="icon" title={memoryText.noteOptions}>
                  <Ellipsis size={18} aria-hidden="true" />
                </Button>
              }
            >
              {(close) => (
                <>
                  <ActionMenuItem
                    onClick={() => {
                      close();
                      edit();
                    }}
                  >
                    <PenLine size={16} aria-hidden="true" />
                    {memoryText.editNote}
                  </ActionMenuItem>
                  <ActionMenuItem
                    onClick={() => {
                      close();
                      edit('input');
                    }}
                  >
                    <CalendarClock size={16} aria-hidden="true" />
                    {props.note.expires ? memoryText.changeEndDate : memoryText.setEndDate}
                  </ActionMenuItem>
                  {props.note.status !== 'stated' && (
                    <ActionMenuItem
                      onClick={() => {
                        close();
                        void run(() =>
                          props.onChange({
                            confirm: true,
                          }),
                        );
                      }}
                    >
                      <Check size={16} aria-hidden="true" />
                      {memoryText.confirmNote}
                    </ActionMenuItem>
                  )}
                  <div class="memory-menu-separator" role="separator" />
                  <ActionMenuItem
                    onClick={() => {
                      close();
                      void run(props.onArchive);
                    }}
                  >
                    <FileArchive size={16} aria-hidden="true" />
                    {memoryText.archiveNote}
                  </ActionMenuItem>
                  <ActionMenuItem
                    destructive
                    onClick={() => {
                      close();
                      mode.value = 'forget';
                    }}
                  >
                    <Trash2 size={16} aria-hidden="true" />
                    {memoryText.forgetNote}
                  </ActionMenuItem>
                </>
              )}
            </ActionMenu>
          )}
        </div>
        {mode.value === 'edit' ? (
          <form
            ref={form}
            class="memory-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveDraft();
            }}
            onKeydown={(event) => {
              if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
              if (event.key === 'Escape' && !busy.value) {
                event.preventDefault();
                event.stopPropagation();
                if (!dirty.value) discard();
              }
              if (
                event.key === 'Enter' &&
                isPrimaryModifier(event) &&
                !event.altKey &&
                !event.shiftKey &&
                !event.repeat
              ) {
                event.preventDefault();
                if (!busy.value) (event.currentTarget as HTMLFormElement).requestSubmit();
              }
            }}
          >
            <Field label={memoryText.note}>
              <textarea
                class="input"
                value={text.value}
                maxlength={noteChars}
                rows={4}
                required
                onInput={(event) => {
                  text.value = (event.currentTarget as HTMLTextAreaElement).value;
                }}
              />
            </Field>
            <Field label={memoryText.keepUntil}>
              <input
                class="input"
                type="date"
                value={expires.value}
                min={
                  expires.value === (props.note.expires ?? '')
                    ? undefined
                    : dayKey(Date.now(), format.value)
                }
                onInput={(event) => {
                  expires.value = (event.currentTarget as HTMLInputElement).value;
                }}
              />
            </Field>
            <div class="memory-actions">
              <Button
                type="submit"
                size="sm"
                disabled={busy.value || !text.value.trim() || !dirty.value}
              >
                {commonText.save}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy.value}
                onClick={discard}
              >
                {commonText.cancel}
              </Button>
            </div>
          </form>
        ) : (
          <h4 class="memory-text">{props.note.text}</h4>
        )}
        {mode.value !== 'edit' && props.note.expires && (
          <Button
            variant="ghost"
            size="sm"
            className="memory-end-date"
            disabled={busy.value || mode.value !== 'view'}
            onClick={() => edit('input')}
          >
            <CalendarClock size={15} aria-hidden="true" />
            {memoryText.keepUntil2}
            {formatCalendarDate(props.note.expires, format.value)}
          </Button>
        )}
        {error.value && <Notice>{error.value}</Notice>}
        {mode.value === 'forget' ? (
          <div class="memory-confirm">
            <p>{memoryText.forgetThisNoteAndItsEarlierVersions}</p>
            <div class="memory-actions">
              <Button
                variant="destructive"
                size="sm"
                disabled={busy.value}
                onClick={() => void run(props.onForget)}
              >
                {memoryText.forgetNote2}
              </Button>
              <Button variant="ghost" size="sm" disabled={busy.value} onClick={discard}>
                {memoryText.keepNote}
              </Button>
            </div>
          </div>
        ) : (
          mode.value === 'view' && (
            <div class="memory-actions">
              <Button variant="outline" size="sm" disabled={busy.value} onClick={() => edit()}>
                <PenLine size={15} aria-hidden="true" />
                {commonText.edit}
              </Button>
            </div>
          )
        )}
        {mode.value === 'view' && (
          <MemoryDetails
            initiallyOpen={props.detailsOpen}
            updated={props.note.updated}
            sources={props.note.sources}
            history={props.history}
            origin={
              props.note.learnedFrom === 'email'
                ? memoryText.learnedFromYourSentEmail
                : props.note.edited
                  ? memoryText.writtenByYou
                  : undefined
            }
            onOpenSource={props.onOpenSource}
          />
        )}
      </article>
    );
  };
});
const ArchivedDetail = defineView(function ArchivedDetail(props: {
  item: MemoryArchived | ArchivedLearnedSkill;
  onRestore(): Promise<void>;
  onForget(): Promise<void>;
  onBack?: () => void;
  onOpenSource(messageId: string, botId?: string): void;
  detailsOpen?: boolean;
}) {
  const noun = computed(() => ('name' in props.item ? 'skill' : 'note'));
  const busy = shallowRef(false);

  const forgetting = shallowRef(false);

  const error = shallowRef('');

  const busyRef = shallowRef(false);
  return () => {
    async function run(action: () => Promise<void>) {
      if (busyRef.value) return;
      busyRef.value = true;
      busy.value = true;
      error.value = '';
      try {
        await action();
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busyRef.value = false;
        busy.value = false;
      }
    }
    return (
      <article class="memory-detail">
        <Back onBack={props.onBack} disabled={busy.value} />
        <div class="memory-detail-header">
          <p class="memory-status">
            <MemoryMark stage="archive" />
            {memoryText.letGo}
          </p>
          <ActionMenu
            label={memoryText.archivedNounOptions(String(noun.value))}
            disabled={busy.value || forgetting.value}
            contentClassName="memory-note-menu"
            trigger={
              <Button
                variant="ghost"
                size="icon"
                title={memoryText.archivedNounOptions(String(noun.value))}
              >
                <Ellipsis size={18} aria-hidden="true" />
              </Button>
            }
          >
            {(close) => (
              <>
                <ActionMenuItem
                  onClick={() => {
                    close();
                    void run(props.onRestore);
                  }}
                >
                  <Undo2 size={16} aria-hidden="true" />
                  {memoryText.restore}
                  {noun.value}
                </ActionMenuItem>
                <ActionMenuItem
                  destructive
                  onClick={() => {
                    close();
                    forgetting.value = true;
                  }}
                >
                  <Trash2 size={16} aria-hidden="true" />
                  {memoryText.forget}
                  {noun.value}…
                </ActionMenuItem>
              </>
            )}
          </ActionMenu>
        </div>
        {'name' in props.item ? (
          <>
            <h4 class="memory-text is-archived">{skillTitle(props.item.name)}</h4>
            <p class="memory-meta">
              {memoryText.movedHereWhenNodHad40Skills}
              {props.item.description}
            </p>
            <SkillBody text={props.item.body} />
          </>
        ) : (
          <>
            <h4 class="memory-text is-archived">{props.item.text}</h4>
            <p class="memory-meta">{reasons[props.item.reason]}</p>
          </>
        )}
        {error.value && <Notice>{error.value}</Notice>}
        {forgetting.value ? (
          <div class="memory-confirm">
            <p>
              {memoryText.forgetThisArchived}
              {noun.value}?
            </p>
            <div class="memory-actions">
              <Button
                variant="destructive"
                size="sm"
                disabled={busy.value}
                onClick={() => void run(props.onForget)}
              >
                {memoryText.forget}
                {noun.value}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy.value}
                onClick={() => {
                  forgetting.value = false;
                }}
              >
                {memoryText.keep}
                {noun.value}
              </Button>
            </div>
          </div>
        ) : (
          <div class="memory-actions">
            <Button size="sm" disabled={busy.value} onClick={() => void run(props.onRestore)}>
              <Undo2 size={15} aria-hidden="true" />
              {memoryText.bringBack}
            </Button>
          </div>
        )}
        {'sources' in props.item && (
          <MemoryDetails
            updated={props.item.archived}
            sources={props.item.sources}
            onOpenSource={props.onOpenSource}
            initiallyOpen={props.detailsOpen}
          />
        )}
      </article>
    );
  };
});
const SkillDetail = defineView(function SkillDetail(props: {
  skill: LearnedSkill;
  onChange(body: { description: string; body: string }): Promise<void>;
  onRestore(version: number): Promise<void>;
  onForget(): Promise<void>;
  onBack?: () => void;
  onDirtyChange?(dirty: boolean): void;
  onOpenSource(messageId: string, botId?: string): void;
}) {
  const mode = shallowRef<'view' | 'edit' | 'forget'>('view');

  const description = shallowRef(props.skill.description);

  const body = shallowRef(props.skill.body);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const busyRef = shallowRef(false);
  const latest = shallowRef({
    description: description.value,
    body: body.value,
    skill: props.skill,
  });
  const changes = computed(() =>
    mode.value === 'edit'
      ? [
          ...(description.value.trim() !== props.skill.description
            ? [
                {
                  label: memoryText.skillDescription,
                  before: props.skill.description,
                  after: description.value.trim(),
                },
              ]
            : []),
          ...(body.value.trim() !== props.skill.body
            ? [
                {
                  label: memoryText.skillSteps,
                  before: props.skill.body,
                  after: body.value.trim(),
                },
              ]
            : []),
        ]
      : [],
  );
  const dirty = computed(() => changes.value.length > 0);
  onChanges(
    () => [dirty.value, busy.value, props.onDirtyChange],
    () => {
      props.onDirtyChange?.(dirty.value || busy.value);
      return () => props.onDirtyChange?.(false);
    },
  );
  function discard() {
    if (busyRef.value) return;
    description.value = latest.value.skill.description;
    body.value = latest.value.skill.body;
    error.value = '';
    mode.value = 'view';
  }
  async function run(action: () => Promise<void>) {
    if (busyRef.value) return false;
    busyRef.value = true;
    busy.value = true;
    error.value = '';
    try {
      await action();
      return true;
    } catch (cause) {
      error.value = errorMessage(cause);
      return false;
    } finally {
      busyRef.value = false;
      busy.value = false;
    }
  }
  async function saveDraft() {
    if (busyRef.value) return false;
    if (!description.value.trim() || !body.value.trim()) {
      error.value = memoryText.addADescriptionAndStepsBeforeSaving;
      return false;
    }
    if (!dirty.value) {
      discard();
      return true;
    }
    const submitted = {
      description: description.value.trim(),
      body: body.value.trim(),
    };
    const saved = await run(() => props.onChange(submitted));
    if (
      saved &&
      latest.value.description.trim() === submitted.description &&
      latest.value.body.trim() === submitted.body
    )
      mode.value = 'view';
    return saved;
  }
  useSettingsDraft(() => ({
    id: `memory-skill:${props.skill.name}`,
    draft: {
      changes: changes.value,
      busy: busy.value,
      save: saveDraft,
      discard,
    },
  }));
  return () => {
    latest.value = {
      description: description.value,
      body: body.value,
      skill: props.skill,
    };
    return (
      <article class="memory-detail">
        <Back onBack={props.onBack} disabled={dirty.value || busy.value} />
        <p class="memory-status">
          <MemoryMark stage="skills" />
          {props.skill.overlayFor
            ? memoryText.overlayForOverlayfor(String(props.skill.overlayFor))
            : memoryText.skill}
          {props.skill.version ? commonText.versionSuffix(props.skill.version) : ''}
          {props.skill.stale ? memoryText.needsReview : ''}
        </p>
        {mode.value === 'edit' ? (
          <form
            class="memory-form"
            onSubmit={(event) => {
              event.preventDefault();
              void saveDraft();
            }}
            onKeydown={(event) => {
              if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
              if (event.key === 'Escape' && !busy.value) {
                event.preventDefault();
                event.stopPropagation();
                if (!dirty.value) discard();
              }
              if (
                event.key === 'Enter' &&
                isPrimaryModifier(event) &&
                !event.altKey &&
                !event.shiftKey &&
                !event.repeat
              ) {
                event.preventDefault();
                if (!busy.value) (event.currentTarget as HTMLFormElement).requestSubmit();
              }
            }}
          >
            <Field label={memoryText.whenToUseIt}>
              <input
                class="input"
                value={description.value}
                maxlength={skillDescriptionChars}
                required
                autofocus
                onInput={(event) => {
                  description.value = (event.currentTarget as HTMLInputElement).value;
                }}
              />
            </Field>
            <Field label={memoryText.steps}>
              <textarea
                class="input memory-skill-body"
                value={body.value}
                maxlength={skillChars}
                rows={12}
                required
                onInput={(event) => {
                  body.value = (event.currentTarget as HTMLTextAreaElement).value;
                }}
              />
            </Field>
            <div class="memory-actions">
              <Button
                type="submit"
                size="sm"
                disabled={
                  busy.value || !description.value.trim() || !body.value.trim() || !dirty.value
                }
              >
                {commonText.save}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={busy.value}
                onClick={discard}
              >
                {commonText.cancel}
              </Button>
            </div>
          </form>
        ) : (
          <>
            <SkillHeader name={props.skill.name} description={props.skill.description} />
            <SkillBody text={props.skill.body} />
          </>
        )}
        {error.value && <Notice>{error.value}</Notice>}
        {mode.value === 'forget' ? (
          <div class="memory-confirm">
            <p>{memoryText.forgetThisSkill}</p>
            <div class="memory-actions">
              <Button
                variant="destructive"
                size="sm"
                disabled={busy.value}
                onClick={() => void run(props.onForget)}
              >
                {memoryText.forgetSkill}
              </Button>
              <Button variant="ghost" size="sm" disabled={busy.value} onClick={discard}>
                {memoryText.keepSkill}
              </Button>
            </div>
          </div>
        ) : (
          mode.value === 'view' && (
            <div class="memory-actions">
              <Button
                variant="outline"
                size="sm"
                disabled={busy.value}
                onClick={() => {
                  description.value = props.skill.description;
                  body.value = props.skill.body;
                  mode.value = 'edit';
                }}
              >
                <PenLine size={15} aria-hidden="true" />
                {memoryText.editSkill}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy.value}
                onClick={() => {
                  mode.value = 'forget';
                }}
              >
                {memoryText.forgetSkill}
              </Button>
              {props.skill.history && props.skill.history.length > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy.value}
                  onClick={() =>
                    void run(() => props.onRestore(props.skill.history!.at(-1)!.version))
                  }
                >
                  <Undo2 size={15} aria-hidden="true" />
                  {memoryText.restoreV}
                  {props.skill.history.at(-1)!.version}
                </Button>
              )}
            </div>
          )
        )}
        {mode.value === 'view' && (
          <MemoryDetails
            updated={props.skill.updated}
            task={props.skill.task}
            onOpenSource={props.onOpenSource}
          />
        )}
      </article>
    );
  };
});
const AddedSkillDetail = defineView(function AddedSkillDetail(props: {
  skill: AddedSkill;
  onBack?: () => void;
  onConfirm(): Promise<void>;
  onForget(): Promise<void>;
  onUpdate(hash: string): Promise<void>;
}) {
  const busy = shallowRef(false);

  const forgetting = shallowRef(false);

  const error = shallowRef('');

  const update = shallowRef<AddedSkillPreview | null>(null);

  return () => {
    const activeUpdate = update.value;
    const checkable = /^(https:|~\/)/.test(props.skill.source);
    const check = () =>
      api<AddedSkillPreview>('/api/memory/added-skills/preview', {
        method: 'POST',
        body: JSON.stringify({
          name: props.skill.name,
        }),
      });
    async function run(action: () => Promise<void>) {
      busy.value = true;
      error.value = '';
      try {
        await action();
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    return (
      <article class="memory-detail">
        <Back onBack={props.onBack} disabled={busy.value} />
        <p class="memory-status">
          <MemoryMark stage="skills" />
          {memoryText.addedSkill}
        </p>
        {!activeUpdate && (
          <>
            <SkillHeader
              name={props.skill.name}
              description={props.skill.description}
              source={props.skill.source}
            />
          </>
        )}
        {!props.skill.inUse && <Notice>{memoryText.thisSkillChangedOutsideNodNodWont}</Notice>}
        {activeUpdate ? (
          <div class="memory-form">
            <AddedSkillReview preview={activeUpdate} />
          </div>
        ) : (
          <SkillBody text={props.skill.body} />
        )}
        {error.value && <Notice>{error.value}</Notice>}
        {activeUpdate ? (
          <div class="memory-actions">
            <Button
              size="sm"
              disabled={busy.value}
              onClick={() =>
                void run(async () => {
                  try {
                    await props.onUpdate(activeUpdate.hash);
                    update.value = null;
                  } catch (cause) {
                    if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
                    update.value = await check();
                    throw new Error(memoryText.theSkillChangedSinceYouOpenedItThis);
                  }
                })
              }
            >
              {memoryText.updateSkill}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy.value}
              onClick={() => {
                update.value = null;
                error.value = '';
              }}
            >
              {commonText.cancel}
            </Button>
          </div>
        ) : forgetting.value ? (
          <div class="memory-confirm">
            <p>{memoryText.forgetThisSkill}</p>
            <div class="memory-actions">
              <Button
                variant="destructive"
                size="sm"
                disabled={busy.value}
                onClick={() => void run(props.onForget)}
              >
                {memoryText.forgetSkill}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy.value}
                onClick={() => {
                  forgetting.value = false;
                }}
              >
                {memoryText.keepSkill}
              </Button>
            </div>
          </div>
        ) : (
          <div class="memory-actions">
            {!props.skill.inUse && (
              <Button size="sm" disabled={busy.value} onClick={() => void run(props.onConfirm)}>
                <Check size={15} aria-hidden="true" />
                {memoryText.useThisSkill}
              </Button>
            )}
            {checkable && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy.value}
                onClick={() =>
                  void run(async () => {
                    update.value = await check();
                  })
                }
              >
                <RefreshCw size={15} aria-hidden="true" />
                {memoryText.checkForUpdate}
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              disabled={busy.value}
              onClick={() => {
                forgetting.value = true;
              }}
            >
              <Trash2 size={15} aria-hidden="true" />
              {memoryText.forgetSkill}
            </Button>
          </div>
        )}
      </article>
    );
  };
});
const ImportSkill = defineView(function ImportSkill(props: {
  onClose(): void;
  onAdd(
    body: (
      | {
          text: string;
        }
      | {
          path: string;
        }
    ) & {
      hash: string;
    },
  ): Promise<void>;
}) {
  const text = shallowRef('');

  const found = shallowRef<LocalSkill[]>([]);
  const setFound = setter(found);
  const input = shallowRef<
    | {
        text: string;
      }
    | {
        path: string;
      }
  >({
    text: '',
  });

  const preview = shallowRef<AddedSkillPreview | null>(null);

  const busy = shallowRef(false);

  const error = shallowRef('');

  const query = shallowRef('');

  const scrolled = shallowRef(0);
  const usable = computed(() => found.value.filter((skill) => !skill.problem));
  const broken = computed(() => found.value.filter((skill) => skill.problem));
  const words = computed(() => query.value.trim().toLowerCase());
  const shown = computed(() =>
    words.value
      ? usable.value.filter((skill) =>
          `${skill.name ?? ''} ${skill.path}`.toLowerCase().includes(words.value),
        )
      : usable.value,
  );
  onMount(() => {
    api<LocalSkill[]>('/api/memory/added-skills/local')
      .then(setFound)
      .catch(() => setFound([]));
  });
  return () => {
    const activePreview = preview.value;
    async function run(action: () => Promise<void>) {
      busy.value = true;
      error.value = '';
      try {
        await action();
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    function review(
      next:
        | {
            text: string;
          }
        | {
            path: string;
          },
    ) {
      void run(async () => {
        const result = await api<AddedSkillPreview>('/api/memory/added-skills/preview', {
          method: 'POST',
          body: JSON.stringify(next),
        });
        input.value = next;
        preview.value = result;
      });
    }
    return (
      <Dialog open onOpenChange={(open) => !open && props.onClose()}>
        <DialogContent
          className="memory-dialog"
          aria-describedby={undefined}
          data-analytics-private
        >
          <DialogTitle>
            {activePreview?.replaces
              ? memoryText.reviewUpdate
              : activePreview
                ? memoryText.reviewSkill
                : memoryText.addASkill}
          </DialogTitle>
          {activePreview ? (
            <div class="memory-form">
              <AddedSkillReview preview={activePreview} />
              {error.value && <Notice>{error.value}</Notice>}
              <div class="memory-actions">
                <Button
                  disabled={busy.value}
                  onClick={() =>
                    void run(async () => {
                      try {
                        await props.onAdd({
                          ...input.value,
                          hash: activePreview.hash,
                        });
                      } catch (cause) {
                        if (!(cause instanceof ApiError) || cause.status !== 409) throw cause;
                        preview.value = await api<AddedSkillPreview>(
                          '/api/memory/added-skills/preview',
                          {
                            method: 'POST',
                            body: JSON.stringify(input.value),
                          },
                        );
                        throw new Error(memoryText.theSkillChangedSinceYouOpenedItThis);
                      }
                      props.onClose();
                    })
                  }
                >
                  {activePreview.replaces ? memoryText.updateSkill : memoryText.addSkill}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy.value}
                  onClick={() => {
                    preview.value = null;
                    error.value = '';
                  }}
                >
                  {commonText.back}
                </Button>
              </div>
            </div>
          ) : (
            <form
              class="memory-form"
              onSubmit={(event) => {
                event.preventDefault();
                review({
                  text: text.value,
                });
              }}
            >
              {usable.value.length > 0 && (
                <Field label={memoryText.skillsOnThisComputer}>
                  {usable.value.length > 8 && (
                    <input
                      class="input"
                      type="search"
                      placeholder={commonText.search}
                      aria-label={memoryText.searchSkillsOnThisComputer}
                      value={query.value}
                      onInput={(event) => {
                        query.value = (event.currentTarget as HTMLInputElement).value;
                      }}
                    />
                  )}
                  <div
                    class="memory-local-skills"
                    ref={(elementRef) => {
                      const list = elementRef as HTMLDivElement | null;
                      if (list) list.scrollTop = scrolled.value;
                    }}
                    onScroll={(event) => {
                      scrolled.value = (event.currentTarget as HTMLDivElement).scrollTop;
                    }}
                  >
                    {shown.value.map((skill) => (
                      <Button
                        key={skill.path}
                        type="button"
                        variant="outline"
                        className="memory-local-skill"
                        disabled={busy.value || skill.added}
                        onClick={() =>
                          review({
                            path: skill.path,
                          })
                        }
                      >
                        <span>{skillTitle(skill.name!)}</span>
                        <span class="memory-row-meta">
                          {skill.added
                            ? memoryText.added
                            : skill.changed
                              ? memoryText.changedSinceYouAddedIt
                              : skill.replaces
                                ? memoryText.sameNameAsASkillYouAdded
                                : skill.path.split('/').slice(0, 3).join('/')}
                        </span>
                      </Button>
                    ))}
                    {shown.value.length === 0 && (
                      <p class="memory-meta">{memoryText.noSkillMatches}</p>
                    )}
                  </div>
                </Field>
              )}
              {broken.value.length > 0 && (
                <details class="memory-local-broken">
                  <summary class="memory-meta">
                    {broken.value.length === 1
                      ? memoryText.text1FileNodCantAdd
                      : memoryText.lengthFilesNodCantAdd(String(broken.value.length))}
                  </summary>
                  <ul>
                    {broken.value.map((skill) => (
                      <li key={skill.path} class="memory-meta">
                        <span>{skill.path}</span> {skill.problem}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <Field label={memoryText.pasteASkillMdOrAnotherAgents}>
                <textarea
                  class="input memory-skill-body"
                  value={text.value}
                  rows={usable.value.length ? 6 : 12}
                  autofocus
                  onInput={(event) => {
                    text.value = (event.currentTarget as HTMLTextAreaElement).value;
                  }}
                />
              </Field>
              {error.value && <Notice>{error.value}</Notice>}
              <Button type="submit" disabled={busy.value || !text.value.trim()}>
                {commonText.review}
              </Button>
            </form>
          )}
        </DialogContent>
      </Dialog>
    );
  };
});
const AddSkill = defineView(function AddSkill(props: {
  onClose(): void;
  onAdd(body: { title: string; description: string; body: string }): Promise<void>;
}) {
  const title = shallowRef('');

  const description = shallowRef('');

  const body = shallowRef('');

  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    async function submit(event: Event) {
      event.preventDefault();
      busy.value = true;
      error.value = '';
      try {
        await props.onAdd({
          title: title.value.trim(),
          description: description.value.trim(),
          body: body.value.trim(),
        });
        props.onClose();
      } catch (cause) {
        error.value = errorMessage(cause);
        busy.value = false;
      }
    }
    return (
      <Dialog open onOpenChange={(open) => !open && props.onClose()}>
        <DialogContent
          className="memory-dialog"
          aria-describedby={undefined}
          data-analytics-private
        >
          <DialogTitle>{memoryText.newSkill}</DialogTitle>
          <form class="memory-form" onSubmit={submit}>
            <Field label={commonText.name}>
              <input
                class="input"
                value={title.value}
                maxlength={64}
                placeholder={memoryText.supplierStatementDownload}
                required
                autofocus
                onInput={(event) => {
                  title.value = (event.currentTarget as HTMLInputElement).value;
                }}
              />
            </Field>
            <Field label={memoryText.whenToUseIt}>
              <input
                class="input"
                value={description.value}
                maxlength={skillDescriptionChars}
                placeholder={memoryText.useWhenIAskForASupplier}
                required
                onInput={(event) => {
                  description.value = (event.currentTarget as HTMLInputElement).value;
                }}
              />
            </Field>
            <Field label={memoryText.steps}>
              <textarea
                class="input memory-skill-body"
                value={body.value}
                maxlength={skillChars}
                rows={10}
                required
                onInput={(event) => {
                  body.value = (event.currentTarget as HTMLTextAreaElement).value;
                }}
              />
            </Field>
            {error.value && <Notice>{error.value}</Notice>}
            <Button
              type="submit"
              disabled={
                busy.value || !title.value.trim() || !description.value.trim() || !body.value.trim()
              }
            >
              {memoryText.saveSkill}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    );
  };
});
const AddNote = defineView(function AddNote(props: {
  onClose(): void;
  onAdd(body: { area: MemoryArea; text: string; expires?: string }): Promise<void>;
}) {
  const format = useDateFormat();
  const area = shallowRef<MemoryArea>('about');
  const setArea = setter(area);
  const text = shallowRef('');

  const expires = shallowRef('');

  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    async function submit(event: Event) {
      event.preventDefault();
      busy.value = true;
      error.value = '';
      try {
        await props.onAdd({
          area: area.value,
          text: text.value.trim(),
          ...(expires.value
            ? {
                expires: expires.value,
              }
            : {}),
        });
        props.onClose();
      } catch (cause) {
        error.value = errorMessage(cause);
        busy.value = false;
      }
    }
    return (
      <Dialog open onOpenChange={(open) => !open && props.onClose()}>
        <DialogContent
          aria-describedby={undefined}
          className="memory-dialog"
          data-analytics-private
        >
          <DialogTitle>{memoryText.addANote}</DialogTitle>
          <form class="memory-form" onSubmit={submit}>
            <textarea
              class="input"
              value={text.value}
              maxlength={noteChars}
              rows={3}
              placeholder={memoryText.iPreferAnAisleSeat}
              aria-label={memoryText.note}
              autofocus
              onInput={(event) => {
                text.value = (event.currentTarget as HTMLTextAreaElement).value;
              }}
            />
            <div class="memory-dialog-row">
              <Field label={memoryText.kind}>
                <Select
                  className="input"
                  options={memoryAreas.map((value) => ({
                    value,
                    label: areaLabels[value],
                  }))}
                  value={area.value}
                  onValueChange={setArea}
                />
              </Field>
              <Field label={memoryText.keepUntil}>
                <input
                  class="input"
                  type="date"
                  value={expires.value}
                  min={dayKey(Date.now(), format.value)}
                  onInput={(event) => {
                    expires.value = (event.currentTarget as HTMLInputElement).value;
                  }}
                />
              </Field>
            </div>
            {error.value && <Notice>{error.value}</Notice>}
            <Button type="submit" disabled={busy.value || !text.value.trim()}>
              {memoryText.addNote}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    );
  };
});
const ImportNotes = defineView(function ImportNotes(props: {
  onClose(): void;
  onFinish(): void;
  onSkills?(): void;
  onImport(notes: ImportedNote[]): Promise<MemoryImported | undefined>;
}) {
  const answer = shallowRef<HTMLTextAreaElement | null>(null);
  const prompt = shallowRef<HTMLPreElement | null>(null);
  const copyButton = shallowRef<HTMLButtonElement | null>(null);
  const text = shallowRef('');

  const reviewing = shallowRef(false);
  const setReviewing = setter(reviewing);
  const removed = shallowRef<ReadonlySet<number>>(new Set());

  const copied = shallowRef(false);

  const result = shallowRef<MemoryImported>();

  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    const notes = parseMemoryImport(text.value);
    const kept = notes.filter((_, index) => !removed.value.has(index));
    async function copy() {
      error.value = '';
      try {
        await navigator.clipboard.writeText(memoryImportPrompt);
        copied.value = true;
        answer.value?.focus();
      } catch {
        if (prompt.value) window.getSelection()?.selectAllChildren(prompt.value);
        error.value = memoryText.couldNotCopyToTheClipboardThe;
      }
    }
    function change(event: Event) {
      const value = (event.currentTarget as HTMLTextAreaElement).value;
      text.value = value;
      removed.value = new Set();
      if ((event as InputEvent).inputType === 'insertFromPaste' && parseMemoryImport(value).length)
        setReviewing(true);
    }
    function toggle(index: number) {
      const next = new Set(removed.value);
      if (!next.delete(index)) next.add(index);
      removed.value = next;
    }
    async function submit(event: Event) {
      event.preventDefault();
      if (!reviewing.value) return setReviewing(true);
      busy.value = true;
      error.value = '';
      try {
        result.value = await props.onImport(kept);
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    return (
      <Dialog open onOpenChange={(open) => !open && !busy.value && props.onClose()}>
        <DialogContent
          className="memory-dialog memory-import"
          data-analytics-private
          initialFocus={copyButton}
        >
          <DialogTitle>
            {!result.value
              ? memoryText.importMemory
              : result.value.added
                ? memoryText.memoryImported
                : memoryText.nothingNewToAdd}
          </DialogTitle>
          <DialogDescription>
            {result.value
              ? [
                  result.value.added
                    ? `Nod now knows ${formatNumber(result.value.added)} more ${result.value.added === 1 ? 'thing' : 'things'} about you.`
                    : '',
                  result.value.existing
                    ? `${formatNumber(result.value.existing)} ${result.value.existing === 1 ? 'was' : 'were'} already saved.`
                    : '',
                  result.value.skipped
                    ? `${formatNumber(result.value.skipped)} looked like a password or card number, so Nod left ${result.value.skipped === 1 ? 'it' : 'them'} out.`
                    : '',
                ]
                  .filter(Boolean)
                  .join(' ')
              : reviewing.value
                ? memoryText.removeAnythingYouDontWantNodTo
                : memoryText.copyThisPromptIntoChatgptClaudeOr}
          </DialogDescription>
          {!result.value && !reviewing.value && props.onSkills && (
            <p class="memory-meta">
              {memoryText.addingASkillFromAnotherAgent}{' '}
              <button type="button" class="memory-link" onClick={props.onSkills}>
                {memoryText.importASkill}
              </button>
            </p>
          )}
          {result.value ? (
            <div class="memory-form">
              <Button autofocus onClick={props.onFinish}>
                {memoryText.continueUsingNod}
              </Button>
            </div>
          ) : (
            <form class="memory-form" onSubmit={submit}>
              {reviewing.value ? (
                <div class="memory-import-review">
                  {memoryAreas.map((area) => {
                    const group = notes.flatMap((note, index) =>
                      note.area === area
                        ? [
                            {
                              ...note,
                              index,
                            },
                          ]
                        : [],
                    );
                    return group.length ? (
                      <section key={area} class="memory-group">
                        <h3>{areaLabels[area]}</h3>
                        <ul>
                          {group.map((note) => {
                            const gone = removed.value.has(note.index);
                            return (
                              <li
                                key={note.index}
                                class={cn('memory-import-note', gone && 'is-removed')}
                              >
                                <span>{note.text}</span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  disabled={busy.value}
                                  aria-label={`${gone ? memoryText.keep2 : commonText.remove} “${note.text}”`}
                                  title={gone ? memoryText.keep2 : commonText.remove}
                                  onClick={() => toggle(note.index)}
                                >
                                  {gone ? (
                                    <Undo2 size={14} aria-hidden="true" />
                                  ) : (
                                    <X size={14} aria-hidden="true" />
                                  )}
                                </Button>
                              </li>
                            );
                          })}
                        </ul>
                      </section>
                    ) : null;
                  })}
                </div>
              ) : (
                <>
                  <div class="memory-import-prompt">
                    <pre ref={prompt} tabindex={0} role="region" aria-label={memoryText.prompt}>
                      {memoryImportPrompt}
                    </pre>
                    <Button
                      elementRef={copyButton}
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => void copy()}
                    >
                      {copied.value ? (
                        <Check size={16} aria-hidden="true" />
                      ) : (
                        <Copy size={16} aria-hidden="true" />
                      )}
                      {copied.value ? commonText.copied : memoryText.copyPrompt}
                    </Button>
                  </div>
                  <textarea
                    ref={answer}
                    class="input"
                    value={text.value}
                    rows={4}
                    placeholder={memoryText.pasteTheAnswerHere}
                    aria-label={memoryText.answer}
                    onInput={change}
                  />
                </>
              )}
              {error.value && <Notice>{error.value}</Notice>}
              {(reviewing.value || text.value.trim()) && (
                <div class="memory-import-actions">
                  {reviewing.value && (
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={busy.value}
                      onClick={() => {
                        setReviewing(false);
                        requestAnimationFrame(() => answer.value?.focus());
                      }}
                    >
                      {commonText.back}
                    </Button>
                  )}
                  <Button type="submit" disabled={busy.value || !kept.length}>
                    {!kept.length
                      ? reviewing.value
                        ? commonText.import
                        : memoryText.reviewNotes
                      : `${reviewing.value ? commonText.import : commonText.review} ${noteCount(kept.length)}`}
                  </Button>
                </div>
              )}
            </form>
          )}
        </DialogContent>
      </Dialog>
    );
  };
});
export const Memory = defineView(function Memory(props: {
  section?: Section;
  onDone(): void;
  onDirtyChange?(dirty: boolean): void;
  onOpenSource?(messageId: string, view: MemoryNavigationState, botId?: string): void;
  onOpenSkills?(): void;
  importRequest?: number;
  initialView?: MemoryNavigationState;
}) {
  const section = computed(() => props.section ?? 'notes');
  const importRequest = computed(() => props.importRequest ?? 0);
  const skillsSection = computed(() => section.value === 'skills');
  const defaultStage = computed<Stage | null>(() => (skillsSection.value ? 'skills' : null));
  const pageData = usePageData<MemoryView>('/api/memory');
  const format = useDateFormat();
  const { compact, panel } = useCompact();
  const restoredView = shallowRef(props.initialView);
  const stage = shallowRef<Stage | null>(props.initialView?.stage ?? defaultStage.value);

  const query = shallowRef(props.initialView?.query ?? '');

  const chosen = shallowRef<Selection | undefined>(props.initialView?.selection);

  const adding = shallowRef(false);

  const creating = shallowRef(false);

  const importing = shallowRef(false);

  const importButton = shallowRef<HTMLButtonElement | null>(null);
  const settingError = shallowRef('');

  const exporting = shallowRef(false);

  const dirty = shallowRef(false);

  const saving = shallowRef(0);
  const setSaving = setter(saving);
  const requests = shallowRef(new Set<AbortController>());
  const mounted = shallowRef(true);
  onMount(() => {
    mounted.value = true;
    return () => {
      mounted.value = false;
      for (const request of requests.value) request.abort();
      requests.value.clear();
    };
  });
  onChanges(
    () => [importRequest.value],
    () => {
      if (importRequest.value) importing.value = true;
    },
  );
  useSettingsDraft(() => ({
    id: `${skillsSection.value ? 'skills' : 'memory'}-operations`,
    draft: {
      changes: [],
      busy: saving.value > 0 || exporting.value,
      save: async () => false,
      discard: () => {},
    },
  }));
  const locked = computed(() => dirty.value || saving.value > 0);
  function openSource(messageId: string, botId?: string) {
    if (props.onOpenSource)
      props.onOpenSource(
        messageId,
        {
          stage: stage.value,
          query: query.value,
          selection: selectionRef.value ?? null,
          detailsOpen:
            panel.value?.querySelector<HTMLDetailsElement>('.memory-provenance')?.open ?? false,
        },
        botId,
      );
    else focusMessage(messageId, botId);
  }
  onChanges(
    () => [dirty.value, saving.value, exporting.value, props.onDirtyChange],
    () => {
      props.onDirtyChange?.(dirty.value || saving.value > 0 || exporting.value);
      return () => props.onDirtyChange?.(false);
    },
  );
  async function send(path: string, method: string, body?: object) {
    const request = new AbortController();
    requests.value.add(request);
    setSaving((count) => count + 1);
    try {
      const next = await api<MemoryUpdate>(path, {
        method,
        signal: request.signal,
        ...(body
          ? {
              body: JSON.stringify(body),
            }
          : {}),
      });
      if (!mounted.value || request.signal.aborted)
        throw new DOMException(memoryText.requestCancelled, 'AbortError');
      pageData.value.update(() => next);
      return next;
    } finally {
      requests.value.delete(request);
      if (mounted.value) setSaving((count) => count - 1);
    }
  }
  async function setting(body: { saving?: boolean; sensitive?: boolean }) {
    settingError.value = '';
    await send('/api/memory', 'PATCH', body).catch((cause) => {
      settingError.value = errorMessage(cause);
    });
  }
  function filter(next: Stage | null) {
    stage.value = next ?? defaultStage.value;
    chosen.value = undefined;
  }
  function focusList() {
    requestAnimationFrame(() => {
      if (!mounted.value) return;
      const target =
        panel.value?.querySelector<HTMLElement>('.memory-row[aria-current="true"]') ??
        panel.value?.querySelector<HTMLElement>('.memory-search input,.memory-detail .button');
      target?.focus({
        preventScroll: true,
      });
    });
  }
  const counts = computed(() => {
    const data = pageData.value.data;
    const totals: Record<Stage, number> = {
      tentative: 0,
      observed: 0,
      stated: 0,
      archive: (skillsSection.value ? data?.skillArchive.length : data?.archive.length) ?? 0,
      skills: (data?.skills.length ?? 0) + (data?.addedSkills.length ?? 0),
    };
    for (const note of data?.notes ?? []) totals[note.status]++;
    return totals;
  });
  const search = computed(() => query.value.trim().toLocaleLowerCase());
  const matches = (text: string) =>
    !search.value || text.toLocaleLowerCase().includes(search.value);
  const notes = computed(() =>
    (pageData.value.data?.notes ?? []).filter(
      (note) => (!stage.value || stage.value === note.status) && matches(note.text),
    ),
  );
  const archive = computed(() =>
    stage.value === 'archive' && !skillsSection.value
      ? (pageData.value.data?.archive ?? []).filter((item) => matches(item.text))
      : [],
  );
  const skillArchive = computed(() =>
    stage.value === 'archive' && skillsSection.value
      ? (pageData.value.data?.skillArchive ?? []).filter((item) =>
          matches(`${item.name} ${item.description} ${item.body}`),
        )
      : [],
  );
  const skills = computed(() =>
    stage.value === 'skills'
      ? (pageData.value.data?.skills ?? []).filter((item) =>
          matches(`${item.name} ${item.description} ${item.body}`),
        )
      : [],
  );
  const added = computed(() =>
    stage.value === 'skills'
      ? (pageData.value.data?.addedSkills ?? []).filter((item) =>
          matches(`${item.name} ${item.description} ${item.body}`),
        )
      : [],
  );
  const visible = computed<NonNullable<Selection>[]>(() =>
    stage.value === 'archive'
      ? [
          ...archive.value.map((item) => ({
            archived: archivedKey(item),
          })),
          ...skillArchive.value.map((item) => ({
            archivedSkill: archivedSkillKey(item),
          })),
        ]
      : stage.value === 'skills'
        ? [
            ...skills.value.map((item) => ({
              skill: item.name,
            })),
            ...added.value.map((item) => ({
              addedSkill: item.name,
            })),
          ]
        : memoryAreas.flatMap((area) =>
            notes.value
              .filter((note) => note.area === area)
              .map((note) => ({
                note: note.path,
              })),
          ),
  );
  const listed = (value: NonNullable<Selection>) =>
    visible.value.some((item) =>
      'note' in value
        ? 'note' in item && item.note === value.note
        : 'archived' in value
          ? 'archived' in item && item.archived === value.archived
          : 'archivedSkill' in value
            ? 'archivedSkill' in item && item.archivedSkill === value.archivedSkill
            : 'addedSkill' in value
              ? 'addedSkill' in item && item.addedSkill === value.addedSkill
              : 'skill' in item && item.skill === value.skill,
    );
  const selection = computed(() =>
    chosen.value === undefined || (!locked.value && chosen.value && !listed(chosen.value))
      ? compact.value
        ? null
        : visible.value[0]
      : chosen.value,
  );
  const note = computed(() => {
    const current = selection.value;
    return current && 'note' in current
      ? pageData.value.data?.notes.find((n) => n.path === current.note)
      : undefined;
  });
  const archived = computed(() => {
    const current = selection.value;
    return current && 'archived' in current
      ? pageData.value.data?.archive.find((item) => archivedKey(item) === current.archived)
      : undefined;
  });
  const skill = computed(() => {
    const current = selection.value;
    return current && 'skill' in current
      ? pageData.value.data?.skills.find((item) => item.name === current.skill)
      : undefined;
  });
  const archivedSkill = computed(() => {
    const current = selection.value;
    return current && 'archivedSkill' in current
      ? pageData.value.data?.skillArchive.find(
          (item) => archivedSkillKey(item) === current.archivedSkill,
        )
      : undefined;
  });
  const addedSkill = computed(() => {
    const current = selection.value;
    return current && 'addedSkill' in current
      ? pageData.value.data?.addedSkills.find((item) => item.name === current.addedSkill)
      : current && 'skill' in current && !skill.value
        ? pageData.value.data?.addedSkills.find((item) => item.name === current.skill)
        : undefined;
  });
  const pageMode = computed(
    () =>
      compact.value &&
      Boolean(
        note.value || archived.value || skill.value || archivedSkill.value || addedSkill.value,
      ),
  );
  const back = computed(() =>
    compact.value
      ? () => {
          chosen.value = null;
        }
      : undefined,
  );
  const selectionRef = shallowRef(selection.value);
  const detailDirty = (next: boolean) => {
    if (next && selectionRef.value) chosen.value = selectionRef.value;
    dirty.value = next;
  };
  return () => {
    const activeOnOpenSkills = props.onOpenSkills;
    const activeArchivedSkill = archivedSkill.value;
    const activeAddedSkill = addedSkill.value;
    const activeSkill = skill.value;
    const activeArchived = archived.value;
    const activeNote = note.value;
    selectionRef.value = selection.value;
    const row = (item: MemoryNote) => (
      <button
        key={item.path}
        type="button"
        class="memory-row"
        disabled={locked.value}
        aria-current={!compact.value && activeNote?.path === item.path ? 'true' : undefined}
        onClick={() => {
          chosen.value = {
            note: item.path,
          };
        }}
      >
        <MemoryMark stage={item.status} />
        <span class={cn('memory-row-text', item.status === 'tentative' && 'is-muted')}>
          {item.text}
        </span>
        <span class="memory-row-meta">
          {stage.value
            ? item.expires &&
              memoryText.untilValue(String(formatCalendarDate(item.expires, format.value)))
            : stageLabel[item.status]}
        </span>
      </button>
    );
    const list =
      stage.value === 'skills' ? (
        skills.value.length || added.value.length ? (
          [
            ...skills.value.map((item) => (
              <button
                key={item.name}
                type="button"
                class="memory-row"
                disabled={locked.value}
                aria-current={!compact.value && activeSkill === item ? 'true' : undefined}
                onClick={() => {
                  chosen.value = {
                    skill: item.name,
                  };
                }}
              >
                <MemoryMark stage="skills" />
                <span class="memory-row-text">{skillTitle(item.name)}</span>
                <span class="memory-row-meta">{formatDayLabel(item.updated, format.value)}</span>
              </button>
            )),
            ...added.value.map((item) => (
              <button
                key={`added:${item.name}`}
                type="button"
                class="memory-row"
                disabled={locked.value}
                aria-current={!compact.value && activeAddedSkill === item ? 'true' : undefined}
                onClick={() => {
                  chosen.value = {
                    addedSkill: item.name,
                  };
                }}
              >
                <MemoryMark stage="skills" />
                <span class="memory-row-text">{skillTitle(item.name)}</span>
                <span class="memory-row-meta">
                  {item.inUse ? memoryText.added : memoryText.needsYourOk}
                </span>
              </button>
            )),
          ]
        ) : (
          <p class="memory-empty">
            {search.value ? memoryText.nothingHere : memoryText.nothingYetNodWritesOneAfterA}
          </p>
        )
      ) : stage.value === 'archive' ? (
        archive.value.length || skillArchive.value.length ? (
          [
            ...archive.value.map((item) => (
              <button
                key={archivedKey(item)}
                type="button"
                class="memory-row"
                disabled={locked.value}
                aria-current={!compact.value && activeArchived === item ? 'true' : undefined}
                onClick={() => {
                  chosen.value = {
                    archived: archivedKey(item),
                  };
                }}
              >
                <MemoryMark stage="archive" />
                <span class="memory-row-text is-muted">{item.text}</span>
                <span class="memory-row-meta">{reasons[item.reason]}</span>
              </button>
            )),
            ...skillArchive.value.map((item) => (
              <button
                key={archivedSkillKey(item)}
                type="button"
                class="memory-row"
                disabled={locked.value}
                aria-current={!compact.value && activeArchivedSkill === item ? 'true' : undefined}
                onClick={() => {
                  chosen.value = {
                    archivedSkill: archivedSkillKey(item),
                  };
                }}
              >
                <MemoryMark stage="archive" />
                <span class="memory-row-text is-muted">{skillTitle(item.name)}</span>
                <span class="memory-row-meta">{memoryText.skill}</span>
              </button>
            )),
          ]
        ) : (
          <p class="memory-empty">{memoryText.nothingHere}</p>
        )
      ) : notes.value.length ? (
        memoryAreas.map((area) => {
          const group = notes.value.filter((n) => n.area === area);
          return group.length ? (
            <div key={area} class="memory-group">
              <h4>{areaLabels[area]}</h4>
              {group.map(row)}
            </div>
          ) : null;
        })
      ) : (
        <p class="memory-empty">
          {search.value || stage.value ? (
            memoryText.nothingHere
          ) : (
            <>
              {memoryText.nothingYetTellNodSomethingToRemember}{' '}
              <button
                type="button"
                onClick={() => {
                  importing.value = true;
                }}
              >
                {memoryText.importFromAnotherAssistant}
              </button>
              .
            </>
          )}
        </p>
      );
    const detail = activeNote ? (
      <NoteDetail
        key={activeNote.path}
        note={activeNote}
        onOpenSource={openSource}
        detailsOpen={Boolean(
          restoredView.value?.detailsOpen &&
          restoredView.value.selection &&
          'note' in restoredView.value.selection &&
          restoredView.value.selection.note === activeNote.path,
        )}
        onDirtyChange={detailDirty}
        history={(pageData.value.data?.archive ?? []).filter(
          (item) => item.path === activeNote.path || item.by === activeNote.path,
        )}
        onBack={back.value}
        onChange={async (body) => {
          await send(`/api/memory/notes/${activeNote.path}`, 'PATCH', body);
        }}
        onArchive={async () => {
          await send(`/api/memory/notes/${activeNote.path}/archive`, 'POST');
          chosen.value = undefined;
          focusList();
        }}
        onForget={async () => {
          await send(`/api/memory/notes/${activeNote.path}`, 'DELETE');
          chosen.value = undefined;
          focusList();
        }}
      />
    ) : activeArchived ? (
      <ArchivedDetail
        key={archivedKey(activeArchived)}
        item={activeArchived}
        onOpenSource={openSource}
        detailsOpen={Boolean(
          restoredView.value?.detailsOpen &&
          restoredView.value.selection &&
          'archived' in restoredView.value.selection &&
          restoredView.value.selection.archived === archivedKey(activeArchived),
        )}
        onBack={back.value}
        onRestore={async () => {
          const next = await send('/api/memory/archive/restore', 'POST', {
            path: activeArchived.path,
            archived: activeArchived.archived,
          });
          stage.value = null;
          chosen.value = next.path
            ? {
                note: next.path,
              }
            : undefined;
          focusList();
        }}
        onForget={async () => {
          await send('/api/memory/archive/forget', 'POST', {
            path: activeArchived.path,
            archived: activeArchived.archived,
          });
          chosen.value = undefined;
          focusList();
        }}
      />
    ) : activeSkill ? (
      <SkillDetail
        key={activeSkill.name}
        skill={activeSkill}
        onOpenSource={openSource}
        onDirtyChange={detailDirty}
        onBack={back.value}
        onChange={async (body) => {
          await send(`/api/memory/skills/${activeSkill.name}`, 'PATCH', body);
        }}
        onRestore={async (version) => {
          await send(`/api/memory/skills/${activeSkill.name}/restore`, 'POST', {
            version,
          });
        }}
        onForget={async () => {
          await send(`/api/memory/skills/${activeSkill.name}`, 'DELETE');
          chosen.value = undefined;
          focusList();
        }}
      />
    ) : activeAddedSkill ? (
      <AddedSkillDetail
        key={activeAddedSkill.name}
        skill={activeAddedSkill}
        onBack={back.value}
        onConfirm={async () => {
          await send(`/api/memory/added-skills/${activeAddedSkill.name}/confirm`, 'POST', {
            hash: activeAddedSkill.hash,
          });
        }}
        onForget={async () => {
          await send(`/api/memory/added-skills/${activeAddedSkill.name}`, 'DELETE');
          chosen.value = undefined;
          focusList();
        }}
        onUpdate={async (hash) => {
          await send('/api/memory/added-skills', 'POST', {
            name: activeAddedSkill.name,
            hash,
          });
        }}
      />
    ) : activeArchivedSkill ? (
      <ArchivedDetail
        key={archivedSkillKey(activeArchivedSkill)}
        item={activeArchivedSkill}
        onOpenSource={openSource}
        onBack={back.value}
        onRestore={async () => {
          const next = await send('/api/memory/skill-archive/restore', 'POST', {
            name: activeArchivedSkill.name,
            archived: activeArchivedSkill.archived,
          });
          stage.value = 'skills';
          chosen.value = next.path
            ? {
                skill: next.path,
              }
            : undefined;
          focusList();
        }}
        onForget={async () => {
          await send('/api/memory/skill-archive/forget', 'POST', {
            name: activeArchivedSkill.name,
            archived: activeArchivedSkill.archived,
          });
          chosen.value = undefined;
          focusList();
        }}
      />
    ) : null;
    return (
      <BackLabel.Provider value={skillsSection.value ? commonText.skills : commonText.memory}>
        <div class="memory-panel" ref={panel} data-analytics-private>
          {pageData.value.data && !skillsSection.value && (
            <div class="memory-settings">
              <label class="memory-setting">
                <Switch
                  checked={pageData.value.data.saving}
                  disabled={saving.value > 0}
                  onCheckedChange={(saving) =>
                    void setting({
                      saving,
                    })
                  }
                />
                {memoryText.saveNewNotes}
              </label>
              <label class="memory-setting">
                <Switch
                  checked={pageData.value.data.sensitive}
                  disabled={saving.value > 0}
                  onCheckedChange={(sensitive) =>
                    void setting({
                      sensitive,
                    })
                  }
                />
                <span class="memory-setting-copy">
                  <span>{memoryText.includeSensitiveDetails}</span>
                  <span class="memory-setting-hint">
                    {memoryText.suchAsHealthReligionAndPolitics}
                  </span>
                </span>
              </label>
            </div>
          )}
          {settingError.value && <Notice>{settingError.value}</Notice>}
          {pageData.value.error && !pageData.value.data && (
            <Notice>
              {skillsSection.value
                ? memoryText.couldNotLoadYourSkills
                : memoryText.couldNotLoadYourMemory}{' '}
              {pageData.value.error}
            </Notice>
          )}
          {!pageData.value.data ? (
            pageData.value.loading && (
              <Loading
                label={skillsSection.value ? memoryText.loadingSkills : memoryText.loadingMemory}
              />
            )
          ) : pageMode.value ? (
            detail
          ) : (
            <>
              <div class="memory-bar">
                <SearchField
                  className="memory-search"
                  type="search"
                  value={query.value}
                  placeholder={commonText.search}
                  aria-label={
                    skillsSection.value ? memoryText.searchSkills : memoryText.searchMemory
                  }
                  disabled={locked.value}
                  onInput={(event) => {
                    query.value = event.target.value;
                  }}
                />
                <Button
                  elementRef={importButton}
                  variant="ghost"
                  size="sm"
                  aria-label={commonText.import}
                  title={commonText.import}
                  disabled={locked.value}
                  onClick={() => {
                    importing.value = true;
                  }}
                >
                  <Import size={16} aria-hidden="true" />
                  <span class="memory-bar-label">{commonText.import}</span>
                </Button>
                {!skillsSection.value && (
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={commonText.export}
                    title={commonText.export}
                    disabled={locked.value || exporting.value}
                    onClick={() => {
                      exporting.value = true;
                      settingError.value = '';
                      downloadExport('/api/memory/export', 'nod-memory.md')
                        .catch((cause) => {
                          settingError.value = errorMessage(cause);
                        })
                        .finally(() => {
                          exporting.value = false;
                        });
                    }}
                  >
                    <Download size={16} aria-hidden="true" />
                    <span class="memory-bar-label">{commonText.export}</span>
                  </Button>
                )}
                {skillsSection.value ? (
                  <Button
                    size="sm"
                    disabled={locked.value}
                    onClick={() => {
                      creating.value = true;
                    }}
                  >
                    <Plus size={16} aria-hidden="true" />
                    {memoryText.newSkill}
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    disabled={locked.value}
                    onClick={() => {
                      adding.value = true;
                    }}
                  >
                    <Plus size={16} aria-hidden="true" />
                    {memoryText.addNote}
                  </Button>
                )}
              </div>
              <Stages
                section={section.value}
                counts={counts.value}
                selected={stage.value}
                onSelect={filter}
                disabled={locked.value}
              />
              {stage.value && (
                <p class="memory-hint">
                  {sectionStages[section.value].find((item) => item.id === stage.value)?.hint}
                </p>
              )}
              <div class={cn('memory-layout', detail && !compact.value && 'has-detail')}>
                <div class="memory-list">{list}</div>
                {!compact.value && detail && <div class="memory-detail-column">{detail}</div>}
              </div>
            </>
          )}
          {adding.value && (
            <AddNote
              onClose={() => {
                adding.value = false;
              }}
              onAdd={async (body) => {
                const next = await send('/api/memory/notes', 'POST', body);
                stage.value = null;
                query.value = '';
                chosen.value = next.path
                  ? {
                      note: next.path,
                    }
                  : undefined;
              }}
            />
          )}
          {creating.value && (
            <AddSkill
              onClose={() => {
                creating.value = false;
              }}
              onAdd={async (body) => {
                const next = await send('/api/memory/skills', 'POST', body);
                query.value = '';
                chosen.value = next.path
                  ? {
                      skill: next.path,
                    }
                  : undefined;
              }}
            />
          )}
          {importing.value && skillsSection.value && (
            <ImportSkill
              onClose={() => {
                importing.value = false;
                requestAnimationFrame(() => importButton.value?.focus());
              }}
              onAdd={async (body) => {
                const next = await send('/api/memory/added-skills', 'POST', body);
                query.value = '';
                chosen.value = next.path
                  ? {
                      addedSkill: next.path,
                    }
                  : undefined;
              }}
            />
          )}
          {importing.value && !skillsSection.value && (
            <ImportNotes
              onClose={() => {
                importing.value = false;
                requestAnimationFrame(() => importButton.value?.focus());
              }}
              onFinish={() => {
                importing.value = false;
                props.onDone();
              }}
              onSkills={
                activeOnOpenSkills &&
                (() => {
                  importing.value = false;
                  activeOnOpenSkills();
                })
              }
              onImport={async (notes) => {
                const next = await send('/api/memory/import', 'POST', {
                  notes,
                });
                stage.value = null;
                query.value = '';
                chosen.value = undefined;
                return next.imported;
              }}
            />
          )}
        </div>
      </BackLabel.Provider>
    );
  };
});
