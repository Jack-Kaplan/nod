import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { onChanges, defineView, ComponentProps } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { ExternalLink } from '../design/icons';
import { NodGlyph } from './motion';
import { ServiceLogo } from './service-logo';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '../design/ui';
export type AppSignIn = {
  service: string;
  name: string;
  logoUrl?: string;
  accountLabel?: string;
  url?: string;
  opened: boolean;
  reopened?: boolean;
  pairingConfirmed?: boolean;
  broker?: boolean;
  outcome?: 'connected' | 'cancelled' | 'failed' | 'unavailable';
};
export const AppConnectionDialog = defineView(function AppConnectionDialog(props: {
  signIn?: AppSignIn;
  opening: boolean;
  error?: string;
  onClose(): void;
  onOpened(): void;
  onRetry?(): void;
  finalFocus?: ComponentProps<typeof DialogContent>['finalFocus'];
  onClosed?(): void;
  fallbackOnly?: boolean;
}) {
  const fallbackOnly = computed(() => props.fallbackOnly ?? false);
  const title = shallowRef<HTMLHeadingElement | null>(null);
  const outcome = computed(() => props.signIn?.outcome ?? (props.error ? 'failed' : undefined));
  const connected = computed(() => outcome.value === 'connected');
  const recovery = computed(() => Boolean(outcome.value && !connected.value));
  const canOpen = computed(
    () =>
      !outcome.value &&
      props.signIn?.url &&
      !props.signIn.opened &&
      !props.signIn.pairingConfirmed &&
      !props.opening,
  );
  onChanges(
    () => [connected.value, props.onClose],
    () => {
      if (connected.value) props.onClose();
    },
  );
  return () => {
    const heading =
      outcome.value === 'unavailable'
        ? appsText.useANewSignInLink
        : outcome.value === 'cancelled'
          ? appsText.signInCancelled
          : outcome.value === 'failed'
            ? appsText.signInDidntFinish
            : `Connect ${props.signIn?.name}`;
    const description =
      props.error ||
      (outcome.value === 'unavailable'
        ? props.onRetry
          ? appsText.thisSignInIsNoLongerActiveTry
          : appsText.thisLinkIsNoLongerAvailableAskNod
        : outcome.value === 'cancelled'
          ? appsText.youCanTryAgainWhenYoureReadyTo
          : outcome.value === 'failed'
            ? props.onRetry
              ? appsText.signInCouldntBeConfirmedTryAgainWith
              : appsText.askNodForANewSignInLink
            : props.signIn?.reopened && !props.onRetry
              ? appsText.signInIsAlreadyOpenInYourBrowser
              : props.signIn?.broker
                ? appsText.finishConnectingInTheSignInWindow
                : props.opening || !props.signIn?.url
                  ? appsText.yourBrowserWillOpenWhenSignInIs
                  : appsText.reviewWhatNodCanAccessInYourBrowser);
    return (
      <Dialog
        open={Boolean(
          props.signIn &&
          !connected.value &&
          (!fallbackOnly.value || (props.signIn.url && !props.signIn.opened && !props.opening)),
        )}
        onOpenChange={(open) => !open && props.onClose()}
        onOpenChangeComplete={(open) => !open && props.onClosed?.()}
        disablePointerDismissal
      >
        <DialogContent
          className="app-connect-dialog"
          initialFocus={title}
          finalFocus={props.finalFocus}
        >
          {props.signIn && (
            <>
              <div class="app-connect-heading" role={recovery.value ? 'alert' : undefined}>
                <div class="app-connect-flow" aria-hidden="true">
                  <span class="app-connect-logo">
                    <NodGlyph
                      size={40}
                      mode={!outcome.value && props.opening ? 'bounce' : 'still'}
                    />
                  </span>
                  <span class="app-connect-route" data-pending={!outcome.value || undefined}>
                    <span />
                    <span />
                    <span />
                  </span>
                  <span class="app-connect-logo">
                    <ServiceLogo
                      slug={props.signIn.service}
                      logoUrl={props.signIn.logoUrl}
                      size={36}
                    />
                  </span>
                </div>
                <DialogTitle elementRef={title} tabindex={-1}>
                  {heading}
                </DialogTitle>
                {(props.signIn.accountLabel || recovery.value) && (
                  <p class="app-connect-account" data-analytics-private>
                    {recovery.value
                      ? `${props.signIn.name}${props.signIn.accountLabel ? ' · ' : ''}`
                      : ''}
                    {props.signIn.accountLabel}
                  </p>
                )}
                <DialogDescription>{description}</DialogDescription>
              </div>
              {!outcome.value && (
                <p class="app-connect-waiting" role="status">
                  {props.opening || !props.signIn.url
                    ? appsText.preparingSignIn
                    : props.signIn.opened || props.signIn.pairingConfirmed
                      ? appsText.waitingForSignIn
                      : appsText.readyToOpenSignIn}
                </p>
              )}
              <div class="app-connect-actions">
                <Button variant="ghost" onClick={props.onClose}>
                  {recovery.value ? commonText.notNow : commonText.close}
                </Button>
                {recovery.value && props.onRetry ? (
                  <Button onClick={props.onRetry}>{commonText.tryAgain}</Button>
                ) : canOpen.value ? (
                  <Button
                    render={
                      <a
                        href={props.signIn.url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={props.onOpened}
                      />
                    }
                  >
                    {appsText.openSignInWindow}
                    <ExternalLink size={16} aria-hidden="true" />
                  </Button>
                ) : !outcome.value && props.onRetry && !props.opening ? (
                  <Button variant="outline" onClick={props.onRetry}>
                    {commonText.startAgain}
                  </Button>
                ) : null}
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    );
  };
});
