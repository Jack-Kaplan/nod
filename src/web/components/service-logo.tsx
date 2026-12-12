import { setter, defineView } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { Link2 } from '../design/icons';
import { integrationServiceIds } from '../../shared/integrations.ts';
const bundled = new Set(integrationServiceIds);
export const ServiceLogo = defineView(function ServiceLogo(props: {
  slug: string;
  logoUrl?: string;
  connectionId?: string;
  size?: number;
}) {
  const size = computed(() => props.size ?? 24);
  const failed = shallowRef<string[]>([]);
  const setFailed = setter(failed);
  return () => {
    const base = props.slug.replace(/_mcp$/, '');
    const source = [
      props.logoUrl?.startsWith('/api/apps/catalog/') ? props.logoUrl : undefined,
      bundled.has(base) ? `/logos/${base}.svg` : undefined,
      props.logoUrl,
      props.connectionId ? `/api/apps/${encodeURIComponent(props.connectionId)}/icon` : undefined,
    ].find((url) => url && !failed.value.includes(url));
    return source ? (
      <img
        class="service-logo"
        src={source}
        alt=""
        width={size.value}
        height={size.value}
        loading="lazy"
        decoding="async"
        referrerpolicy="no-referrer"
        onError={() => setFailed((current) => [...current, source])}
      />
    ) : (
      <Link2 className="service-logo" size={size.value} aria-hidden="true" />
    );
  };
});
