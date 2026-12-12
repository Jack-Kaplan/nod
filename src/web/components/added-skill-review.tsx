import { commonText } from '../strings/common';
import { workspaceText } from '../strings/workspace';
import { defineView } from '../lib/view';
import { shallowRef } from 'vue';
import {
  changedLines,
  skillDescriptionChars,
  skillTitle,
  type AddedSkillPreview,
} from '../../shared/memory';
import { clsx as cn } from 'clsx';
import { ChevronDown, FileCode } from '../design/icons';
import { Notice } from '../design/ui';
const skillSource = (source: string) => (/^(~\/|https?:)/.test(source) ? `From ${source}` : source);
const SkillDescription = defineView(function SkillDescription(props: { text: string }) {
  const open = shallowRef(false);

  return () => {
    const long = props.text.length > skillDescriptionChars;
    return (
      <div class="memory-skill-quote">
        <p class={cn(long && !open.value && 'memory-skill-description')}>{props.text}</p>
        {long && (
          <button
            type="button"
            class="memory-skill-more"
            aria-expanded={open.value}
            onClick={() => {
              open.value = !open.value;
            }}
          >
            {open.value ? commonText.showLess : commonText.showMore}
          </button>
        )}
      </div>
    );
  };
});
export function SkillHeader({
  name,
  description,
  source,
  leftOut = [],
}: {
  name: string;
  description: string;
  source?: string;
  leftOut?: string[];
}) {
  const meta = [
    ...(source ? [skillSource(source)] : []),
    ...(leftOut.length ? [`Left out: ${leftOut.join(', ').replaceAll('-', '\u2011')}`] : []),
  ];
  return (
    <>
      <div class="memory-skill-head">
        <h4 class="memory-text">{skillTitle(name)}</h4>
        {meta.length > 0 && <p class="memory-skill-meta">{meta.join(' · ')}</p>}
      </div>
      <SkillDescription text={description} />
    </>
  );
}
export function SkillBody({
  text,
  label = 'SKILL.md',
  open = false,
}: {
  text: string;
  label?: string;
  open?: boolean;
}) {
  return (
    <details class="memory-skill-file" open={open}>
      <summary>
        <span class="memory-skill-file-name">
          <FileCode size={14} aria-hidden="true" />
          <span translate="no">{label}</span> · {text.length.toLocaleString()}
          {'\u00a0'}
          {workspaceText.characters}
        </span>
        <span class="memory-skill-file-toggle">
          <span class="memory-skill-file-view">{commonText.view}</span>
          <span class="memory-skill-file-hide">{commonText.hide}</span>
          <ChevronDown size={14} aria-hidden="true" />
        </span>
      </summary>
      <pre class="memory-skill-code" translate="no">
        {text}
      </pre>
    </details>
  );
}
export function AddedSkillReview({
  preview,
  source = true,
}: {
  preview: AddedSkillPreview;
  source?: boolean;
}) {
  const replaces = preview.replaces;
  const diff = replaces ? changedLines(replaces.body, preview.body) : null;
  return (
    <>
      <SkillHeader
        name={preview.name}
        description={preview.description}
        source={source ? preview.source : undefined}
        leftOut={preview.leftOut}
      />
      {replaces && (
        <div class="memory-skill-changes">
          <p class="memory-meta">
            {replaces.source === preview.source
              ? workspaceText.thisReplacesTheSkillYouAddedWhat
              : workspaceText.thisReplacesTheSkillYouAddedFrom(String(replaces.source))}
          </p>
          {replaces.description !== preview.description && (
            <p class="memory-meta">
              {workspaceText.whenToUseItWas}
              {replaces.description}
            </p>
          )}
          {replaces.body !== preview.body &&
            (diff === null ? (
              <p class="memory-meta">{workspaceText.thisSkillIsTooLongToList}</p>
            ) : (
              diff.length > 0 && (
                <pre class="memory-skill-body">
                  {diff.map((line, index) => (
                    <span key={index} class={`memory-skill-${line.kind}`}>
                      {line.kind === 'added' ? '+ ' : '− '}
                      {line.text}
                      {'\n'}
                    </span>
                  ))}
                </pre>
              )
            ))}
        </div>
      )}
      {preview.warnings.map((warning) => (
        <Notice key={warning}>{warning}</Notice>
      ))}
      {preview.notes.map((note) => (
        <p key={note} class="memory-skill-meta">
          {note}
        </p>
      ))}
      <SkillBody
        text={preview.body}
        label={replaces ? workspaceText.newSkillMd : workspaceText.skillMd}
        open={preview.warnings.length > 0}
      />
      <p class="memory-skill-meta">{workspaceText.nodReadsItBeforeAMatchingTask}</p>
    </>
  );
}
