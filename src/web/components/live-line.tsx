import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { setter, onChanges, defineView } from '../lib/view';
import { computed, shallowRef, useId } from 'vue';
import type { Activity } from '../../shared/contracts';
import { Check, ChevronDown } from '../design/icons';
const htmlEntities = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
]);
function decodeCodePoint(code: number, fallback: string) {
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)
    ? String.fromCodePoint(code)
    : fallback;
}
function decodeEntity(match: string, body: string) {
  if (body.startsWith('#x') || body.startsWith('#X')) {
    return decodeCodePoint(Number.parseInt(body.slice(2), 16), match);
  }
  if (body.startsWith('#')) {
    return decodeCodePoint(Number(body.slice(1)), match);
  }
  return htmlEntities.get(body.toLowerCase()) ?? match;
}
function plainText(value: string) {
  const codeSpans: string[] = [];
  const protectedCode = value.replace(/`([^`]+)`/g, (_match, inner: string) => {
    const index = codeSpans.push(inner) - 1;
    return `\u0000CODE${index}\u0000`;
  });
  return protectedCode
    .replace(/!?\[([^\]]*)\]\((?:[^()\s]|\([^()\s]*\))*\)/g, '$1')
    .replace(/^\s{0,3}(?:>\s?)+/gm, '')
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, '')
    .replace(/\*\*([^*]+?)\*\*/g, '$1')
    .replace(/__([^_]+?)__/g, '$1')
    .replace(/~~([^~]+?)~~/g, '$1')
    .replace(/(^|[\s(])\*([^\s*](?:[^*]*?[^\s*])?)\*(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/(^|[\s(])_([^\s_](?:[^_]*?[^\s_])?)_(?=[\s).,!?:;]|$)/g, '$1$2')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/\\([\\`*_{}[\]()#+\-.!~|&<>])/g, '$1')
    .replace(/&([a-zA-Z]+|#\d+|#x[0-9a-fA-F]+);/g, decodeEntity)
    .replace(/\u0000CODE(\d+)\u0000/g, (_match, index: string) => codeSpans[Number(index)] ?? '')
    .trim();
}
const quietMinutes = (since: string) => Math.floor((Date.now() - Date.parse(since)) / 60_000);
const idleWords = workspaceText.idleWords;
function useQuietMinutes(source: () => { since: string; active: boolean }) {
  const inputs = computed(source);
  const minutes = shallowRef(quietMinutes(inputs.value.since));

  onChanges(
    () => [inputs.value.since, inputs.value.active],
    () => {
      minutes.value = quietMinutes(inputs.value.since);
      if (!inputs.value.active) return;
      const timer = setInterval(() => {
        minutes.value = quietMinutes(inputs.value.since);
      }, 15_000);
      return () => clearInterval(timer);
    },
  );
  return computed(() => (inputs.value.active && minutes.value > 0 ? minutes.value : 0));
}
function useIdleWord(source: () => boolean) {
  const active = computed(source);
  const order = shallowRef(
    (() => {
      const words = [...idleWords];
      for (let index = words.length - 1; index > 0; index--) {
        const pick = Math.floor(Math.random() * (index + 1));
        [words[index], words[pick]] = [words[pick]!, words[index]!];
      }
      return words;
    })(),
  );
  const index = shallowRef(0);
  const setIndex = setter(index);
  onChanges(
    () => [active.value, order.value],
    () => {
      if (!active.value) return;
      const timer = setInterval(
        () => setIndex((current) => (current + 1) % order.value.length),
        2500,
      );
      return () => clearInterval(timer);
    },
  );
  return computed(() => order.value[index.value]!);
}
export const LiveLine = defineView(function LiveLine(props: {
  item?: Activity;
  quiet?: boolean;
  history?: boolean;
  clipped?: boolean;
}) {
  const quiet = computed(() => props.quiet ?? true);
  const history = computed(() => props.history ?? true);
  const clipped = computed(() => props.clipped ?? false);
  const labelId = useId();
  const label = shallowRef<HTMLSpanElement | null>(null);
  const step = computed(() => props.item?.step?.trim());
  const site = computed(() => (props.item?.doing === 'tool' ? props.item.site : null));
  const minutes = useQuietMinutes(() => ({
    since: props.item?.quietSince ?? '',
    active: quiet.value && Boolean(props.item),
  }));
  const work = computed(() =>
    props.item?.doing === 'tool'
      ? props.item.tool
      : props.item?.doing === 'model' && minutes.value && props.item.model
        ? `Waiting for ${props.item.model}`
        : undefined,
  );
  const described = computed(
    () => step.value || (site.value && `Using ${site.value}`) || work.value,
  );
  const queued = computed(() => props.item?.doing === 'queued');
  const word = useIdleWord(() => !described.value && !queued.value);
  const meta = computed(() =>
    [step.value ? site.value || work.value : null, minutes.value ? `${minutes.value} min` : null]
      .filter(Boolean)
      .join(' · '),
  );
  onChanges(
    () => [described.value, meta.value],
    () => {
      if (label.value) label.value.title = described.value ? (label.value.textContent ?? '') : '';
    },
  );
  return () => {
    const current = (
      <span class="live-line-current" id={labelId} role="status" ref={label}>
        {described.value ? (
          plainText(described.value)
        ) : queued.value ? (
          commonText.working
        ) : (
          <>
            <span class="sr-only">{commonText.working}</span>
            <span aria-hidden="true">{word.value}</span>
          </>
        )}
        {meta.value && ` · ${meta.value}`}
      </span>
    );
    const recent = props.item?.recent ?? [];
    if (!history.value || !props.item || !(recent.length || (clipped.value && described.value)))
      return current;
    return (
      <details class="live-line" key={props.item.turnId}>
        <summary aria-labelledby={labelId}>
          {current}
          <ChevronDown size={14} aria-hidden="true" />
        </summary>
        {recent.length > 0 && (
          <ol aria-label={workspaceText.recentCompletedActivity}>
            {recent.map((entry) => (
              <li key={entry.id}>
                <Check size={12} aria-hidden="true" />
                <span>
                  {plainText(entry.summary)}
                  {entry.site && <span class="live-line-site"> · {entry.site}</span>}
                </span>
              </li>
            ))}
          </ol>
        )}
      </details>
    );
  };
});
