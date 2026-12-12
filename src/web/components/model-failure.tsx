import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { defineView } from '../lib/view';
import { appPages } from '../../shared/app-links';
import type { ModelFailureSummary } from '../../shared/model-quota';
import { CircleAlert, ExternalLink } from '../design/icons';
import { Button } from '../design/ui';
export function modelFailureBlocksRetry(failure: ModelFailureSummary | undefined) {
  return ['credits_depleted', 'sign_in', 'zero_quota'].includes(failure?.kind ?? '');
}
export function ModelFailureFix({
  failure,
  onFollow,
}: {
  failure: ModelFailureSummary;
  onFollow?: () => void;
}) {
  if (failure.kind === 'credits_depleted')
    return (
      <a
        class="button button-sm button-primary"
        href={failure.billingUrl ?? '/settings/models'}
        {...(failure.billingUrl
          ? {
              target: '_blank',
              rel: 'noreferrer',
            }
          : {})}
        onClick={onFollow}
      >
        {settingsText.addCredits}
        {failure.billingUrl && <ExternalLink size={14} aria-hidden="true" />}
      </a>
    );
  const label =
    failure.kind === 'sign_in'
      ? commonText.reconnect
      : failure.kind === 'zero_quota'
        ? settingsText.chooseAnotherModel
        : undefined;
  if (!label) return null;
  return (
    <a class="button button-sm button-primary" href="/settings/models" onClick={onFollow}>
      {label}
    </a>
  );
}
export const NoticeDetails = defineView(function NoticeDetails(
  props: {
    children: string;
  },
  renderSlotContent,
) {
  return () => {
    return (
      <details class="model-failure-details" data-analytics-private>
        <summary>{commonText.details}</summary>
        <pre>{renderSlotContent()}</pre>
      </details>
    );
  };
});
export type ModelRecovery = {
  tryAgain?: () => void;
  alternative?: {
    label: string;
    use: () => void;
  };
  disabled: boolean;
};
export function ModelFailureCard({
  failure,
  alternative,
  onRetry,
  useAlternative,
  retryDisabled,
}: {
  failure: ModelFailureSummary;
  alternative?: string;
  onRetry?: () => void;
  useAlternative?: ModelRecovery['alternative'];
  retryDisabled?: boolean;
}) {
  const blocked = modelFailureBlocksRetry(failure);
  return (
    <section class="chat-notice model-failure-card" aria-label={failure.sentence}>
      <header class="chat-notice-header">
        <CircleAlert size={16} className="chat-notice-icon" aria-hidden="true" />
        <span class="chat-notice-title">{failure.sentence}</span>
      </header>
      <p class="chat-notice-text">
        {failure.guidance}
        {alternative ? ` ${alternative}` : ''}
      </p>
      <div class="chat-notice-actions">
        <ModelFailureFix failure={failure} />
        {useAlternative && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={retryDisabled}
            onClick={useAlternative.use}
          >
            {commonText.use}
            {useAlternative.label}
          </Button>
        )}
        {onRetry && !blocked && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={retryDisabled}
            onClick={onRetry}
          >
            {commonText.tryAgain}
          </Button>
        )}
        {!blocked && (
          <a class="chat-notice-link" href="/settings/models">
            {appPages['/settings/models']}
          </a>
        )}
      </div>
      <NoticeDetails>{failure.details}</NoticeDetails>
    </section>
  );
}
export function ModelFailureInline({
  failure,
  prefix,
  code,
  showDetails = true,
}: {
  failure: ModelFailureSummary;
  prefix?: string;
  code?: string;
  showDetails?: boolean;
}) {
  return (
    <div class="model-failure-inline">
      <p class="model-failure-inline-lead">
        {prefix}
        <strong>{failure.title}.</strong> {failure.guidance}
        {failure.status && <code class="model-failure-badge">{failure.status}</code>}
        {code && <code class="model-failure-badge">{code}</code>}
      </p>
      {showDetails && (
        <details class="model-failure-details" data-analytics-private>
          <summary>{commonText.providerDetails}</summary>
          <pre>{failure.details}</pre>
        </details>
      )}
    </div>
  );
}
