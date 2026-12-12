import { type VNodeChild } from 'vue';
import { Tooltip } from '../design/tooltip';
export function IntegrationCard({
  id,
  name,
  logo,
  description,
  detail,
  badge,
  actions,
  className = '',
}: {
  id: string;
  name: string;
  logo: VNodeChild;
  description?: string;
  detail?: VNodeChild;
  badge?: VNodeChild;
  actions?: VNodeChild;
  className?: string;
}) {
  return (
    <article class={`integration-card ${className}`} aria-labelledby={id}>
      <div class="integration-card-logo">{logo}</div>
      <div class="integration-card-copy">
        <div class="integration-card-heading">
          <Tooltip content={name}>
            <h3 id={id}>{name}</h3>
          </Tooltip>
          {badge}
        </div>
        {description && (
          <Tooltip content={description}>
            <p class="integration-card-description">{description}</p>
          </Tooltip>
        )}
        {detail && <div class="integration-card-detail">{detail}</div>}
      </div>
      {actions && <div class="integration-card-actions">{actions}</div>}
    </article>
  );
}
