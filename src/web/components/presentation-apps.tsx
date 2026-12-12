import { commonText } from '../strings/common';
import { presentationText } from '../strings/presentation';
import { defineView } from '../lib/view';
import { type Ref } from 'vue';
import type { Connection } from '../../shared/contracts';
import { integrationMetadata } from '../../shared/integrations';
import { reconnectable } from '../../shared/onboarding';
import type { Presentation } from '../../shared/presentation';
import { useAppSignIn } from '../hooks/use-app-sign-in';
import { usePageData } from '../hooks/use-page-data';
import { navigate } from '../lib/navigation';
import { ConnectRow, SignInActions, signInIssue } from './connect-row';
import { ServiceLogo } from './service-logo';
import { Button, Notice } from '../design/ui';
export const ConnectApps = defineView(function ConnectApps(props: {
  visual: Extract<
    Presentation,
    {
      type: 'apps';
    }
  >;
  analyticsRef?: Ref<HTMLElement | null>;
}) {
  const apps = usePageData<Connection[]>('/api/apps');
  const catalog = usePageData<Connection[]>('/api/apps/catalog');
  const entry = (slug: string) =>
    apps.value.data?.find((item) => item.slug === slug) ??
    catalog.value.data?.find((item) => item.slug === slug);
  const name = (slug: string) => integrationMetadata(slug, entry(slug)).name;
  const linked = (slug: string) =>
    Boolean(apps.value.data?.some((item) => item.slug === slug && item.status === 'connected'));
  const signIn = useAppSignIn(() => ({
    entry: 'chat',
    name,
    onSettled: () => void apps.value.refresh(),
    onSetup: (url) => navigate(url),
  }));
  return () => {
    const reconnect = (slug: string) =>
      apps.value.data?.find((item) => item.slug === slug && reconnectable(item))?.connectionId;
    const start = (slug: string) =>
      void signIn.value.connect({
        service: slug,
        connectionId: reconnect(slug),
      });
    const shown = props.visual.services.filter((slug) => entry(slug));
    const error = apps.value.error || (catalog.value.status === 403 ? '' : catalog.value.error);
    const unavailable = catalog.value.status === 403 && shown.length < props.visual.services.length;
    if (!shown.length && !error && !unavailable) return null;
    return (
      <section
        ref={props.analyticsRef}
        class="message-presentation presentation-apps"
        aria-label={props.visual.title}
        data-analytics-private
      >
        <div class="connect-rows">
          {shown.map((slug) => {
            const connection = entry(slug);
            const mine = signIn.value.service === slug;
            return (
              <ConnectRow
                key={slug}
                logo={<ServiceLogo slug={slug} logoUrl={connection?.logoUrl} size={28} />}
                name={name(slug)}
                details={[integrationMetadata(slug, connection).description]}
                error={mine ? signInIssue(signIn.value) || signIn.value.error : ''}
                actions={
                  linked(slug) ? (
                    <span class="connect-row-done">{commonText.connected}</span>
                  ) : mine && signIn.value.pending ? (
                    <SignInActions signIn={signIn.value} onRestart={() => start(slug)} />
                  ) : (
                    <Button
                      variant="secondary"
                      size="sm"
                      aria-label={`${mine && signIn.value.error ? commonText.tryAgain : commonText.connect} ${name(slug)}`}
                      disabled={Boolean(signIn.value.pending)}
                      onClick={() => start(slug)}
                    >
                      {mine && signIn.value.error ? commonText.tryAgain : commonText.connect}
                    </Button>
                  )
                }
              />
            );
          })}
        </div>
        {error && (
          <Notice>
            {error}{' '}
            <Button
              variant="ghost"
              disabled={apps.value.refreshing || catalog.value.refreshing}
              onClick={() => {
                void apps.value.refresh();
                void catalog.value.refresh();
              }}
            >
              {commonText.tryAgain}
            </Button>
          </Notice>
        )}
        {unavailable && (
          <Notice kind="info">
            {presentationText.openAppsToSeeTheAvailableConnections}{' '}
            <Button variant="ghost" onClick={() => navigate('/apps')}>
              {presentationText.openApps}
            </Button>
          </Notice>
        )}
      </section>
    );
  };
});
