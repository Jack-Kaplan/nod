import { appsText } from '../strings/apps';
import { commonText } from '../strings/common';
import { defineView } from '../lib/view';
import { computed, type VNodeChild, type HTMLAttributes } from 'vue';
import type { useAppSignIn } from '../hooks/use-app-sign-in';
import { desktopLinksAvailable } from '../lib/desktop';
import { clsx as cn } from 'clsx';
import { Button } from '../design/ui';
type SignIn = ReturnType<typeof useAppSignIn>['value'];
export const ConnectRow = defineView(function ConnectRow(
  inputProps: Omit<HTMLAttributes, 'children'> & {
    className?: string;
    logo: VNodeChild;
    name: VNodeChild;
    details?: VNodeChild[];
    error?: string;
    actions: VNodeChild;
    children?: VNodeChild;
  },
  renderSlotContent,
) {
  const props = computed(() => {
    const {
      logo: _logo,
      name: _name,
      details: _details,
      error: _error,
      actions: _actions,
      className: _className,
      children: _children,
      ...props
    } = inputProps;
    return props;
  });
  return () => {
    return (
      <div class={cn('connect-row', inputProps.className)} {...props.value}>
        {inputProps.logo}
        <div class="connect-row-identity">
          <span class="connect-row-name">{inputProps.name}</span>
          {inputProps.details?.map((detail, index) => (
            <span key={index} class="connect-row-detail">
              {detail}
            </span>
          ))}
          {inputProps.error && (
            <p role="alert" class="connect-row-error" data-analytics-private>
              {inputProps.error}
            </p>
          )}
        </div>
        {inputProps.actions}
        {renderSlotContent()}
      </div>
    );
  };
});
export function signInIssue(signIn: SignIn) {
  return signIn.pending && signIn.pollFailing ? appsText.cantCheckSignInRightNow : '';
}
export function SignInActions({ signIn, onRestart }: { signIn: SignIn; onRestart(): void }) {
  const recovery = signIn.stale || signIn.pollFailing;
  return (
    <div class="connect-row-actions" data-recovery={recovery ? true : undefined}>
      <span class="sr-only" role="status">
        {signIn.pending === 'opening' ? appsText.openingSignIn : appsText.waitingForSignIn2}
      </span>
      <Button variant="ghost" size="sm" onClick={signIn.cancel}>
        {commonText.cancel}
      </Button>
      {recovery ? (
        <Button variant="secondary" size="sm" onClick={onRestart}>
          {commonText.startAgain}
        </Button>
      ) : signIn.pending === 'waiting' &&
        signIn.signInUrl &&
        !signIn.pairingConfirmed &&
        !signIn.signInOpened ? (
        <Button
          variant="secondary"
          size="sm"
          render={
            <a
              href={signIn.signInUrl}
              target="_blank"
              rel="noreferrer"
              onClick={(event) => {
                if (
                  event.defaultPrevented ||
                  event.button !== 0 ||
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey
                )
                  return;
                if (desktopLinksAvailable()) {
                  signIn.setSignInOpened(true);
                  return;
                }
                event.preventDefault();
                signIn.openSignIn();
              }}
            />
          }
        >
          {commonText.openSignIn}
        </Button>
      ) : (
        <Button variant="secondary" size="sm" disabled>
          {commonText.connecting}
        </Button>
      )}
    </div>
  );
}
