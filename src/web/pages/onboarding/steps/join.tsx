import { commonText } from '../../../strings/common';
import { onboardingText } from '../../../strings/onboarding';
import { defineView } from '../../../lib/view';
import { shallowRef } from 'vue';
import { regexes } from 'zod';
import {
  communityLinks,
  updatesEmailConsent,
  type OnboardingProfile,
} from '../../../../shared/onboarding';
import { onboardingPersonProperties } from '../../../../shared/onboarding-analytics';
import { ArrowUpRight } from '../../../design/icons';
import { ServiceLogo } from '../../../components/service-logo';
import { Checkbox, Input } from '../../../design/ui';
import { api, errorMessage } from '../../../lib/api';
import { analyticsForCurrentSession, captureAnalytics } from '../../../lib/analytics';
import type { StepProps } from '..';
import { Bubble, Footer, Messages } from '../motion';
import { readStored } from '../storage';
export const Join = defineView(function Join(props: StepProps) {
  const email = shallowRef('');

  const consent = shallowRef(false);

  const saving = shallowRef(false);

  const error = shallowRef<{
    field: 'email' | 'consent' | 'server';
    message: string;
  } | null>(null);

  const submitting = shallowRef(false);
  return () => {
    const canSubscribe = Boolean(props.updatesEmail && props.usageShared);
    async function advance(retry = false) {
      if (submitting.value) return;
      const address = email.value.trim();
      if (!canSubscribe || !address || (error.value?.field === 'server' && !retry))
        return props.onNext();
      if (address.length > 254 || !regexes.email.test(address)) {
        error.value = {
          field: 'email',
          message: onboardingText.invalidEmail,
        };
        return;
      }
      if (!consent.value) {
        error.value = {
          field: 'consent',
          message: onboardingText.requireConsent,
        };
        return;
      }
      submitting.value = true;
      saving.value = true;
      error.value = null;
      const capture = analyticsForCurrentSession();
      try {
        const about = readStored<{
          current?: string;
          profile?: OnboardingProfile;
        }>('about');
        const currentProfile =
          about?.current === 'done' &&
          Array.isArray(about.profile?.roles) &&
          Array.isArray(about.profile?.jobs)
            ? onboardingPersonProperties(about.profile)
            : undefined;
        const sharedProfile =
          readStored<ReturnType<typeof onboardingPersonProperties>>('about-shared');
        const profile =
          currentProfile &&
          sharedProfile &&
          JSON.stringify(currentProfile) === JSON.stringify(sharedProfile)
            ? currentProfile
            : undefined;
        await api('/api/onboarding/updates-email', {
          method: 'POST',
          body: JSON.stringify({
            email: address,
            consent: true,
            ...(profile
              ? {
                  profile,
                }
              : {}),
          }),
        });
        capture('onboarding_updates_email_submitted');
        props.onNext();
      } catch (cause) {
        error.value = {
          field: 'server',
          message: errorMessage(cause),
        };
      } finally {
        submitting.value = false;
        saving.value = false;
      }
    }
    return (
      <section class="ob-step ob-join">
        <Messages
          className="ob-join-intro"
          items={[
            <Bubble>
              {canSubscribe ? (
                <>
                  <strong>{onboardingText.stayUpToDate}</strong>
                  {onboardingText.leaveYourEmailForUpdatesAboutNod}
                </>
              ) : (
                <>{onboardingText.joinTheNodCommunityOnDiscordOr}</>
              )}
            </Bubble>,
            <Bubble>{onboardingText.useReportBugAtTheTopOf}</Bubble>,
          ]}
        />
        {canSubscribe && (
          <div class="ob-join-card" data-analytics-private>
            <form
              class="ob-join-form"
              novalidate
              onSubmit={(event) => {
                event.preventDefault();
                void advance();
              }}
              onKeydown={(event) => {
                if (
                  event.key !== 'Enter' ||
                  !(event.target as Element).matches('input, [role="checkbox"]')
                )
                  return;
                event.preventDefault();
                void advance();
              }}
            >
              <label class="sr-only" for="ob-join-email">
                {onboardingText.emailAddress}
              </label>
              <Input
                id="ob-join-email"
                type="email"
                autocomplete="email"
                placeholder={onboardingText.youExampleCom}
                value={email.value}
                disabled={saving.value}
                aria-invalid={error.value?.field === 'email'}
                aria-describedby={error.value?.field === 'email' ? 'ob-join-error' : undefined}
                onInput={(event) => {
                  email.value = event.target.value;
                  error.value = null;
                }}
              />
              <label class="ob-join-consent">
                <Checkbox
                  checked={consent.value}
                  disabled={saving.value}
                  aria-invalid={error.value?.field === 'consent'}
                  aria-describedby={error.value?.field === 'consent' ? 'ob-join-error' : undefined}
                  onCheckedChange={(checked) => {
                    consent.value = checked;
                    error.value = null;
                  }}
                />
                <span>
                  {updatesEmailConsent.text}{' '}
                  <a href={updatesEmailConsent.privacyUrl} target="_blank" rel="noreferrer">
                    {commonText.privacyPolicy}
                  </a>
                </span>
              </label>
              {error.value && (
                <p id="ob-join-error" class="ob-join-feedback ob-join-error" role="alert">
                  {error.value.message}
                  {error.value.field === 'server' && (
                    <button type="button" class="ob-join-retry" onClick={() => void advance(true)}>
                      {commonText.tryAgain}
                    </button>
                  )}
                </p>
              )}
            </form>
          </div>
        )}
        {canSubscribe && (
          <p class="ob-join-consent-note">{onboardingText.unsubscribeViaTheLinkInEveryEmail}</p>
        )}
        <div class="ob-join-community" data-analytics-public>
          <div class="ob-join-links">
            <a
              href={communityLinks.discord}
              target="_blank"
              rel="noreferrer"
              onClick={() =>
                captureAnalytics('onboarding_community_opened', {
                  channel: 'discord',
                })
              }
            >
              <ServiceLogo slug="discord" logoUrl="/logos/discord.svg" size={18} />
              <span>{onboardingText.chatWithTheNodTeamAndCommunity}</span>
              <ArrowUpRight size={16} aria-hidden="true" />
            </a>
            <a
              href={communityLinks.forum}
              target="_blank"
              rel="noreferrer"
              onClick={() =>
                captureAnalytics('onboarding_community_opened', {
                  channel: 'forum',
                })
              }
            >
              <ServiceLogo slug="n8n" logoUrl="/logos/n8n.svg" size={18} />
              <span>{onboardingText.shareIdeasAndHelpShapeNodOn}</span>
              <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </div>
        </div>
        <Footer
          onBack={props.onBack}
          onNext={() => void advance()}
          nextLabel={
            error.value?.field === 'server'
              ? onboardingText.continueToChat
              : (props.nextLabel ?? commonText.continue)
          }
          busy={saving.value}
        />
      </section>
    );
  };
});
