import { commonText } from '../../../strings/common';
import { onboardingText } from '../../../strings/onboarding';
import { onChanges, defineView } from '../../../lib/view';
import { computed, type CSSProperties } from 'vue';
import { DataSharing } from '../../../components/data-sharing';
import { LockKeyhole, MousePointerClick, ShieldCheck, Sparkles } from '../../../design/icons';
import { NodGlyph } from '../../../components/motion';
import { Button } from '../../../design/ui';
import { appPages } from '../../../../shared/app-links';
import { desktopRuntimeAvailable } from '../../../lib/desktop';
import { legalLinks } from '../../../../shared/onboarding';
import type { StepProps } from '..';
function differentiators(local: boolean) {
  return [
    {
      icon: MousePointerClick,
      title: onboardingText.getsTasksDone,
      text: onboardingText.nodUsesYourAppsAndItsOwnBrowser,
    },
    {
      icon: Sparkles,
      title: onboardingText.worksProactively,
      text: `Turn on automatic preparation in ${appPages['/settings/notifications']} to get useful work from app changes, within a monthly allowance.`,
    },
    {
      icon: LockKeyhole,
      title: `Runs on your ${local ? 'computer' : 'server'}`,
      text: onboardingText.nodWorksInAPrivateWorkspaceSignIn,
    },
    {
      icon: ShieldCheck,
      title: onboardingText.keepsYouInControl,
      text: onboardingText.nodAsksYouBeforeTakingPotentiallyDangerousActions,
    },
  ];
}
export const Welcome = defineView(function Welcome(
  props: Omit<StepProps, 'ownerId'> & {
    actionLabel?: string;
    local?: boolean;
    note?: boolean;
  },
) {
  const actionLabel = computed(() => props.actionLabel ?? onboardingText.getStarted);
  const local = computed(
    () =>
      props.local ??
      (desktopRuntimeAvailable() ||
        ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)),
  );
  const note = computed(() => props.note ?? true);
  onChanges(
    () => [props.onNext],
    () => {
      const press = (event: KeyboardEvent) => {
        const surface =
          event.target === document.body || event.target === document.querySelector('.ob-main');
        if (event.key !== 'Enter' || !surface || event.repeat) return;
        props.onNext();
      };
      window.addEventListener('keydown', press);
      return () => window.removeEventListener('keydown', press);
    },
  );
  return () => {
    return (
      <section class="ob-step ob-welcome">
        <div class="ob-welcome-content">
          <h1 class="ob-welcome-wordmark" aria-label={commonText.nod}>
            <NodGlyph size={48} mode="bounce" className="ob-welcome-mark" />
            <span aria-hidden="true">{commonText.nod}</span>
          </h1>
          <p class="ob-welcome-copy">{onboardingText.anAssistantThatTakesWorkOffYour}</p>
          <ul class="ob-welcome-points">
            {differentiators(local.value).map(({ icon: Icon, title, text }, index) => (
              <li
                key={title}
                class="ob-welcome-point"
                style={
                  {
                    '--point-delay': `${200 + index * 90}ms`,
                  } as CSSProperties
                }
              >
                <span class="ob-welcome-point-icon" aria-hidden="true">
                  <Icon size={18} />
                </span>
                <span>
                  <strong>{title}</strong>
                  <span>{text}</span>
                </span>
              </li>
            ))}
          </ul>
          {props.usageShared && (
            <p class="ob-welcome-usage">
              {onboardingText.pleaseKeepUsageDataOnSoThe}
              <br />
              <DataSharing className="ob-link" usage traces={props.traces?.enabled} />
            </p>
          )}
          <Button onClick={props.onNext}>{actionLabel.value}</Button>
        </div>
        {note.value && <WelcomeNote />}
      </section>
    );
  };
});
export function WelcomeNote() {
  return (
    <p class="ob-welcome-note">
      {onboardingText.thisIsAPreviewVersionOfNod}
      <br />
      <a class="ob-link" href={legalLinks.terms} target="_blank" rel="noreferrer">
        {commonText.termsOfUse}
      </a>
      {' · '}
      <a class="ob-link" href={legalLinks.privacy} target="_blank" rel="noreferrer">
        {commonText.privacyPolicy}
      </a>
    </p>
  );
}
