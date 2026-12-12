import { vaultText } from '../strings/vault';
import { defineView, setter, onChanges } from '../lib/view';
import { shallowRef } from 'vue';
import { Tooltip } from '../design/tooltip';
import { CircleHelp, CreditCard, Hash, KeyRound, Pause } from '../design/icons';
import type { VaultActivity, VaultActivityEntry } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { formatDayLabel, formatTime, useDateFormat, type DateFormat } from '../lib/date-format';
import { Button, Notice } from '../design/ui';
import { becauseText } from '../../shared/trust';
import { vaultActivityTitle, vaultReasons as reasons } from '../../shared/vault-activity';
const icons = {
  sign_in: KeyRound,
  session: KeyRound,
  code: Hash,
  held: Pause,
  asked: CircleHelp,
  card: CreditCard,
  uncertain: Pause,
  permission: KeyRound,
  reveal: KeyRound,
};
function pill(entry: VaultActivityEntry): [string, string] {
  if (entry.action === 'asked') return [vaultText.notUsed, 'is-held'];
  if (entry.action === 'held') return [`Held: ${reasons[entry.reason].toLowerCase()}`, 'is-held'];
  if (['always', 'allowed', 'code_typed', 'said_yes'].includes(entry.reason))
    return [reasons[entry.reason], 'is-approved'];
  if (entry.reason === 'schedule') return [reasons.schedule, 'is-schedule'];
  return [reasons[entry.reason], ''];
}
export const VaultUse = defineView(function VaultUse(props: {
  entry: VaultActivityEntry;
  open?(): void;
  format?: DateFormat;
}) {
  const savedFormat = useDateFormat();
  return () => {
    const displayFormat = props.format ?? savedFormat.value;
    const Icon = icons[props.entry.action];
    const [text, tone] = pill(props.entry);
    const content = (
      <>
        <span class={`vault-glyph is-${props.entry.action}`} aria-hidden="true">
          <Icon size={14} />
        </span>
        <span class="vault-use-text">
          <b>{vaultActivityTitle(props.entry, displayFormat.locale)}</b>
          <span>
            {[formatTime(props.entry.at, displayFormat), props.entry.task]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {props.entry.because && props.entry.because.kind !== 'approved' && (
            <Tooltip content={becauseText(props.entry.because)}>
              <small class="usage-because">{becauseText(props.entry.because)}</small>
            </Tooltip>
          )}
        </span>
        <span class={`vault-pill ${tone}`}>{text}</span>
      </>
    );
    return props.open ? (
      <button
        type="button"
        class="vault-use"
        data-vault-activity={props.entry.id}
        onClick={props.open}
      >
        {content}
      </button>
    ) : (
      <div class="vault-use">{content}</div>
    );
  };
});
const VaultActivityList = defineView(function VaultActivityList(props: {
  entries: VaultActivityEntry[];
  opener?(entry: VaultActivityEntry): (() => void) | undefined;
}) {
  const format = useDateFormat();
  return () => {
    const days = new Map<string, VaultActivityEntry[]>();
    for (const entry of props.entries) {
      const label = formatDayLabel(entry.at, format.value);
      days.set(label, [...(days.get(label) ?? []), entry]);
    }
    return (
      <>
        {[...days].map(([label, items]) => (
          <div key={label} class="vault-day">
            <h4>{label}</h4>
            <ul>
              {items.map((entry) => (
                <li key={entry.id}>
                  <VaultUse entry={entry} open={props.opener?.(entry)} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </>
    );
  };
});
export const VaultActivityPages = defineView(function VaultActivityPages(props: {
  activity: VaultActivity;
  origin?: string;
  item?: string;
  opener?(entry: VaultActivityEntry): (() => void) | undefined;
}) {
  const more = shallowRef<VaultActivityEntry[]>([]);
  const setMore = setter(more);
  const next = shallowRef(props.activity.next);

  const loading = shallowRef(false);

  const error = shallowRef('');

  const request = shallowRef<AbortController | null>(null);
  onChanges(
    () => [props.activity],
    () => {
      request.value?.abort();
      request.value = null;
      loading.value = false;
      error.value = '';
      setMore([]);
      next.value = props.activity.next;
      return () => request.value?.abort();
    },
  );
  return () => {
    async function load() {
      if (!next.value) return;
      const controller = new AbortController();
      request.value = controller;
      loading.value = true;
      error.value = '';
      try {
        const page = await api<VaultActivity>(
          `/api/vault/activity?at=${encodeURIComponent(next.value.at)}&id=${next.value.id}${props.origin ? `&origin=${encodeURIComponent(props.origin)}` : ''}${props.item ? `&item=${encodeURIComponent(props.item)}` : ''}`,
          {
            signal: controller.signal,
          },
        );
        if (controller.signal.aborted) return;
        setMore((current) => [...current, ...page.entries]);
        next.value = page.next;
      } catch (cause) {
        if (!controller.signal.aborted) error.value = errorMessage(cause);
      } finally {
        if (!controller.signal.aborted) loading.value = false;
      }
    }
    return (
      <>
        <VaultActivityList
          entries={[...props.activity.entries, ...more.value]}
          opener={props.opener}
        />
        {error.value && <Notice>{error.value}</Notice>}
        {next.value && (
          <Button variant="ghost" size="sm" disabled={loading.value} onClick={() => void load()}>
            {vaultText.showEarlier}
          </Button>
        )}
      </>
    );
  };
});
