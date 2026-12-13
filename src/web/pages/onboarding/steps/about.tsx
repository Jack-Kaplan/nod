import { commonText } from '../../../strings/common';
import { onboardingText } from '../../../strings/onboarding';
import { defineView, setter, onMount, onChanges } from '../../../lib/view';
import { computed, shallowRef, type VNodeChild } from 'vue';
import {
  profileAsksWhoFor,
  profileCompanySizes,
  profileJobs,
  profileRoles,
  profileScopes,
  profileTextChars,
  profileWhoFor,
  type OnboardingProfile,
  type ProfileJob,
  type ProfileRole,
} from '../../../../shared/onboarding';
import {
  onboardingPersonProperties,
  onboardingProfileAnswers,
} from '../../../../shared/onboarding-analytics';
import { Check, Pencil, X } from '../../../design/icons';
import { prefersReducedMotion, Rise } from '../../../components/motion';
import { Notice } from '../../../design/ui';
import { api, ApiError, errorMessage } from '../../../lib/api';
import { analyticsForCurrentSession } from '../../../lib/analytics';
import type { StepProps } from '..';
import { Bubble, Footer, Messages, useReveal } from '../motion';
import { readStored, writeStored } from '../storage';
type Question = 'scope' | 'roles' | 'whoFor' | 'size' | 'jobs';
type State = {
  current: Question | 'done';
  seen: Question[];
  profile: OnboardingProfile;
  editing: 'roles' | 'jobs' | null;
  canContinue: boolean;
};
const prompts: Record<Question, string> = {
  scope: onboardingText.whereWouldYouLikeMyHelp,
  roles: onboardingText.whatDoYouDo,
  whoFor: onboardingText.whoIsItFor,
  size: onboardingText.howBigIsYourCompany,
  jobs: onboardingText.whatWouldYouLikeToTakeOffYour,
};
const fresh: State = {
  current: 'scope',
  seen: [],
  profile: {
    roles: [],
    jobs: [],
  },
  editing: null,
  canContinue: false,
};
function questions(profile: OnboardingProfile): Question[] {
  const items: Question[] = ['scope', 'roles'];
  if (profileAsksWhoFor(profile.scope, profile.roles)) items.push('whoFor');
  if (profile.scope !== 'personal') items.push('size');
  items.push('jobs');
  return items;
}
function applicable(profile: OnboardingProfile): OnboardingProfile {
  const roles =
    profile.scope === 'personal'
      ? profile.roles
      : profile.roles.filter((role) => role !== 'student' && role !== 'not_working');
  return {
    ...profile,
    roles,
    whoFor: profileAsksWhoFor(profile.scope, roles) ? profile.whoFor : undefined,
    companySize: profile.scope === 'personal' ? undefined : profile.companySize,
  };
}
function trimmed(profile: OnboardingProfile): OnboardingProfile {
  return applicable({
    ...profile,
    roleText: profile.roleText?.trim() || undefined,
    jobsText: profile.jobsText?.trim() || undefined,
  });
}
function label(
  list: readonly {
    id: string;
    label: string;
  }[],
  id?: string,
) {
  return list.find((item) => item.id === id)?.label;
}
function answer(question: Question, profile: OnboardingProfile) {
  if (question === 'scope') return label(profileScopes, profile.scope);
  if (question === 'roles')
    return (
      [...profile.roles.map((role) => label(profileRoles, role)), profile.roleText]
        .filter(Boolean)
        .join(', ') || undefined
    );
  if (question === 'whoFor') return label(profileWhoFor, profile.whoFor);
  if (question === 'size') return label(profileCompanySizes, profile.companySize);
  return (
    [...profile.jobs.map((job) => label(profileJobs, job)), profile.jobsText]
      .filter(Boolean)
      .join(', ') || undefined
  );
}
function restore(): State | undefined {
  const stored = readStored<State>('about');
  if (
    !stored?.profile ||
    !Array.isArray(stored.seen) ||
    !Array.isArray(stored.profile.roles) ||
    !Array.isArray(stored.profile.jobs)
  )
    return;
  const profile = trimmed(stored.profile);
  const list = questions(profile);
  const seen = stored.seen.filter((question) => list.includes(question));
  const current =
    stored.current === 'done' && list.every((question) => seen.includes(question))
      ? 'done'
      : list.includes(stored.current as Question)
        ? (stored.current as Question)
        : (list.find((question) => !seen.includes(question)) ?? 'scope');
  return {
    current,
    seen,
    profile,
    editing: null,
    canContinue: current === 'done' && stored.canContinue === true,
  };
}
const Chip = defineView(function Chip(
  props: {
    on: boolean;
    check?: boolean;
    onClick(): void;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const check = computed(() => props.check ?? false);
  return () => (
    <button type="button" class="ob-chip" aria-pressed={props.on} onClick={props.onClick}>
      {check.value && (
        <span class="ob-chip-mark" aria-hidden="true">
          {props.on && <Check size={12} stroke-width={3} />}
        </span>
      )}
      {renderSlotContent()}
    </button>
  );
});
function Other({
  open,
  value,
  onOpen,
  onValueChange,
  onEnter,
  onAction,
}: {
  open: boolean;
  value: string;
  onOpen(): void;
  onValueChange(value: string): void;
  onEnter(): void;
  onAction(): void;
}) {
  if (!open)
    return (
      <button type="button" class="ob-chip" onClick={onOpen}>
        <Pencil size={16} aria-hidden="true" />
        {onboardingText.somethingElse}
      </button>
    );
  return (
    <span class="ob-chip-input">
      <Pencil size={16} aria-hidden="true" />
      <input
        type="text"
        aria-label={onboardingText.somethingElse}
        placeholder={onboardingText.somethingElse}
        value={value}
        maxlength={profileTextChars}
        autofocus
        data-analytics-private
        onInput={(event) => onValueChange((event.currentTarget as HTMLInputElement).value)}
        onKeydown={(event: KeyboardEvent) => {
          if (event.key === 'Enter') {
            if (event.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            onEnter();
          }
        }}
      />
      <button
        type="button"
        class="ob-chip-action"
        aria-label={onboardingText.clearSomethingElse}
        onClick={onAction}
      >
        <X size={16} aria-hidden="true" />
      </button>
    </span>
  );
}
function Reply({ text, onEdit, disabled }: { text: string; onEdit(): void; disabled?: boolean }) {
  return (
    <div class="ob-reply">
      <button
        type="button"
        class="ob-reply-edit"
        aria-label={onboardingText.editAnswer}
        onClick={onEdit}
        disabled={disabled}
      >
        <Pencil size={16} aria-hidden="true" />
      </button>
      <div class="ob-bubble ob-user-bubble" data-analytics-private>
        {text}
      </div>
    </div>
  );
}
export const About = defineView(function About(props: StepProps) {
  const restored = shallowRef(restore());
  const state = shallowRef<State>(restored.value ?? fresh);
  const setState = setter(state);
  const typing = shallowRef(false);

  const saving = shallowRef(false);

  const error = shallowRef('');

  const timer = shallowRef<number | undefined>(undefined);
  const end = shallowRef<HTMLDivElement | null>(null);
  const moved = shallowRef(false);
  const intro = useReveal(() => ({
    steps: [
      {
        typing: 450,
      },
      {
        wait: 200,
      },
      {
        wait: 200,
      },
    ],
    options: {
      enabled: props.arrived === 'forward' && !props.quiet && !restored.value,
    },
  }));
  const group = computed(() => state.value);
  const list = computed(() => questions(group.value.profile));
  const has = (job: ProfileJob) => group.value.profile.jobs.includes(job);
  onMount(() => () => window.clearTimeout(timer.value));
  onChanges(
    () => [state.value],
    () => writeStored('about', state.value),
  );
  onChanges(
    () => [group.value.current, typing.value, error.value],
    () => {
      if (!moved.value) return void (moved.value = true);
      end.value?.scrollIntoView({
        block: 'end',
        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      });
    },
  );
  return () => {
    const activeGroup = group.value;
    function settle(question: Question, next: OnboardingProfile) {
      const profile = trimmed(next);
      const list = questions(profile);
      let seen = (
        state.value.seen.includes(question) ? state.value.seen : [...state.value.seen, question]
      ).filter((item) => list.includes(item));
      if (
        question === 'scope' &&
        state.value.profile.roles.some((role) => !profile.roles.includes(role)) &&
        !profile.roles.length &&
        !profile.roleText
      )
        seen = seen.filter((item) => item !== 'roles');
      const upcoming = list.find((item) => !seen.includes(item)) ?? 'done';
      error.value = '';
      const nextState: State = {
        current: upcoming,
        seen,
        profile,
        editing: null,
        canContinue: false,
      };
      setState(nextState);
      if (upcoming === 'done') {
        writeStored('about', nextState);
        return void finish(profile);
      }
      if (prefersReducedMotion()) return;
      window.clearTimeout(timer.value);
      typing.value = true;
      timer.value = window.setTimeout(() => {
        typing.value = false;
      }, 900);
    }
    function edit(question: Question) {
      window.clearTimeout(timer.value);
      typing.value = false;
      error.value = '';
      setState((value) => ({
        ...value,
        current: question,
        editing: null,
        canContinue: false,
      }));
    }
    function skip(question: Question) {
      if (question === 'scope')
        return settle(question, {
          ...activeGroup.profile,
          scope: undefined,
        });
      if (question === 'roles')
        return settle(question, {
          ...activeGroup.profile,
          roles: [],
          roleText: undefined,
          whoFor: undefined,
        });
      if (question === 'whoFor')
        return settle(question, {
          ...activeGroup.profile,
          whoFor: undefined,
        });
      if (question === 'size')
        return settle(question, {
          ...activeGroup.profile,
          companySize: undefined,
        });
      return settle(question, {
        ...activeGroup.profile,
        jobs: [],
        jobsText: undefined,
      });
    }
    function sendRoles() {
      if (activeGroup.profile.roles.length || activeGroup.profile.roleText?.trim())
        settle('roles', activeGroup.profile);
    }
    function sendJobs() {
      if (activeGroup.profile.jobs.length || activeGroup.profile.jobsText?.trim())
        settle('jobs', activeGroup.profile);
    }
    function toggleRole(role: ProfileRole) {
      error.value = '';
      setState((value) => {
        const profile = applicable({
          ...value.profile,
          roles: value.profile.roles.includes(role)
            ? value.profile.roles.filter((item) => item !== role)
            : [...value.profile.roles, role],
        });
        return {
          ...value,
          seen: profileAsksWhoFor(profile.scope, profile.roles)
            ? value.seen
            : value.seen.filter((item) => item !== 'whoFor'),
          profile,
        };
      });
    }
    function toggleJob(job: ProfileJob) {
      error.value = '';
      setState((value) => ({
        ...value,
        profile: {
          ...value.profile,
          jobs: value.profile.jobs.includes(job)
            ? value.profile.jobs.filter((item) => item !== job)
            : [...value.profile.jobs, job],
        },
      }));
    }
    async function finish(final: OnboardingProfile) {
      if (saving.value) return;
      saving.value = true;
      error.value = '';
      if (activeGroup.canContinue)
        writeStored('about', {
          ...state.value,
          canContinue: false,
        });
      setState((value) => ({
        ...value,
        canContinue: false,
      }));
      const capture = analyticsForCurrentSession();
      const saved = trimmed(final);
      writeStored('about-shared', null);
      try {
        const result = await api<{
          shared?: boolean;
        }>('/api/onboarding/profile', {
          method: 'POST',
          body: JSON.stringify(saved),
        });
        if (result?.shared === true) writeStored('about-shared', onboardingPersonProperties(saved));
        capture('onboarding_profile_answered', onboardingProfileAnswers(saved));
        props.onNext();
      } catch (cause) {
        capture('ui_error', {
          area: 'onboarding',
          action: 'save',
        });
        error.value = errorMessage(cause);
        setState((value) => ({
          ...value,
          canContinue: cause instanceof ApiError && cause.status === 502,
        }));
      } finally {
        saving.value = false;
      }
    }
    function choices(question: Question) {
      if (question === 'scope')
        return profileScopes.map((option) => (
          <Chip
            key={option.id}
            on={activeGroup.profile.scope === option.id}
            onClick={() =>
              settle('scope', {
                ...activeGroup.profile,
                scope: option.id,
              })
            }
          >
            {option.label}
          </Chip>
        ));
      if (question === 'size')
        return profileCompanySizes.map((option) => (
          <Chip
            key={option.id}
            on={activeGroup.profile.companySize === option.id}
            onClick={() =>
              settle('size', {
                ...activeGroup.profile,
                companySize: option.id,
              })
            }
          >
            {option.label}
          </Chip>
        ));
      if (question === 'whoFor')
        return profileWhoFor.map((option) => (
          <Chip
            key={option.id}
            on={activeGroup.profile.whoFor === option.id}
            onClick={() =>
              settle('whoFor', {
                ...activeGroup.profile,
                whoFor: option.id,
              })
            }
          >
            {option.label}
          </Chip>
        ));
      if (question === 'roles')
        return [
          ...profileRoles
            .filter((option) => !('personal' in option) || activeGroup.profile.scope === 'personal')
            .map((option) => (
              <Chip
                key={option.id}
                check
                on={activeGroup.profile.roles.includes(option.id)}
                onClick={() => toggleRole(option.id)}
              >
                {option.label}
              </Chip>
            )),
          <Other
            key="other"
            open={activeGroup.editing === 'roles' || Boolean(activeGroup.profile.roleText)}
            value={activeGroup.profile.roleText ?? ''}
            onOpen={() =>
              setState((value) => ({
                ...value,
                editing: 'roles',
              }))
            }
            onValueChange={(roleText) =>
              setState((value) => ({
                ...value,
                profile: {
                  ...value.profile,
                  roleText,
                },
              }))
            }
            onEnter={sendRoles}
            onAction={() =>
              setState((value) => ({
                ...value,
                editing: null,
                profile: {
                  ...value.profile,
                  roleText: undefined,
                },
              }))
            }
          />,
        ];
      return [
        ...profileJobs.map((option) => (
          <Chip key={option.id} check on={has(option.id)} onClick={() => toggleJob(option.id)}>
            {option.label}
          </Chip>
        )),
        <Other
          key="other"
          open={activeGroup.editing === 'jobs' || Boolean(activeGroup.profile.jobsText)}
          value={activeGroup.profile.jobsText ?? ''}
          onOpen={() =>
            setState((value) => ({
              ...value,
              editing: 'jobs',
            }))
          }
          onValueChange={(jobsText) =>
            setState((value) => ({
              ...value,
              profile: {
                ...value.profile,
                jobsText,
              },
            }))
          }
          onEnter={sendJobs}
          onAction={() =>
            setState((value) => ({
              ...value,
              editing: null,
              profile: {
                ...value.profile,
                jobsText: undefined,
              },
            }))
          }
        />,
      ];
    }
    const turns: VNodeChild[] = [];
    for (const [index, question] of list.value.entries()) {
      const live = question === activeGroup.current;
      if (!live && !state.value.seen.includes(question)) break;
      if (live && typing.value) break;
      const first = index === 0;
      turns.push(
        <Messages
          key={`${question}-asked`}
          revealed={first ? intro.value.revealed : undefined}
          typing={first ? intro.value.typing : false}
          items={[
            ...(first
              ? [
                  <Bubble>
                    <strong>{onboardingText.tellMeABitAboutYourselfSo}</strong>
                    {props.usageShared && onboardingText.iAlsoShareYourAnswersWithThe}
                  </Bubble>,
                ]
              : []),
            <Bubble>
              <strong>{prompts[question]}</strong>
              {(question === 'roles' || question === 'jobs') && onboardingText.pickAsManyAsYouLike}
            </Bubble>,
          ]}
        />,
      );
      if (live) {
        turns.push(
          <Rise key="choices" show={!first || intro.value.done} className="ob-chips">
            {choices(question)}
          </Rise>,
        );
        break;
      }
      turns.push(
        <Reply
          key={`${question}-answered`}
          text={answer(question, activeGroup.profile) ?? onboardingText.skipped}
          onEdit={() => edit(question)}
          disabled={saving.value}
        />,
      );
    }
    if (typing.value) turns.push(<Messages key="typing" items={[]} typing />);
    const ready =
      activeGroup.current === 'done'
        ? activeGroup.canContinue
          ? props.onNext
          : () => void finish(activeGroup.profile)
        : activeGroup.current === 'jobs' &&
            (activeGroup.profile.jobs.length || activeGroup.profile.jobsText?.trim())
          ? sendJobs
          : activeGroup.current === 'roles' &&
              (activeGroup.profile.roles.length || activeGroup.profile.roleText?.trim())
            ? sendRoles
            : undefined;
    return (
      <section
        class="ob-step ob-about"
        data-analytics-public
        onClick={intro.value.done ? undefined : intro.value.skip}
      >
        {turns}
        {error.value && (
          <div class="ob-about-error">
            <Notice>{error.value}</Notice>
          </div>
        )}
        <div ref={end} />
        <Footer
          onBack={props.onBack}
          onSkip={
            activeGroup.current === 'done'
              ? activeGroup.canContinue
                ? () => void finish(activeGroup.profile)
                : undefined
              : () => {
                  if (activeGroup.current !== 'done') skip(activeGroup.current);
                }
          }
          skipLabel={
            activeGroup.current === 'done' ? onboardingText.retrySharing : commonText.notNow
          }
          onNext={ready}
          nextLabel={
            activeGroup.canContinue ? onboardingText.continueWithoutRetrying : commonText.continue
          }
          busy={saving.value}
        />
      </section>
    );
  };
});
