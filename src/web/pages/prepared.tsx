import { commonText } from '../strings/common';
import { schedulesText } from '../strings/schedules';
import { defineView } from '../lib/view';
import type { ProactiveIssue } from '../../shared/proactivity';
import { Button, Loading, Notice } from '../design/ui';
import { usePageData } from '../hooks/use-page-data';
import { navigate } from '../lib/navigation';
import { safeMessageLink } from '../lib/message-links';
import { formatDateTime, useDateFormat } from '../lib/date-format';
import './prepared.css';
export const PreparedWork = defineView(function PreparedWork(props: { id: string }) {
  const pageData = usePageData<ProactiveIssue>(() => `/api/prepared/${props.id}`);
  const format = useDateFormat();
  return () => {
    return (
      <div class="content-page secondary-page prepared-work" data-analytics-private>
        <Button variant="ghost" onClick={() => navigate('/')}>
          {commonText.backToChat}
        </Button>
        {pageData.value.error ? (
          <>
            <Notice>
              {schedulesText.couldNotLoadThisPreparedWork}
              {pageData.value.error}
            </Notice>
            <Button variant="outline" onClick={() => void pageData.value.refresh()}>
              {commonText.tryAgain}
            </Button>
          </>
        ) : !pageData.value.data ? (
          <Loading />
        ) : (
          <>
            <header class="page-heading prepared-work-heading">
              <h1 class="page-title">{pageData.value.data.title}</h1>
              <p class="prepared-work-time">
                {schedulesText.lastUpdated}{' '}
                <time datetime={pageData.value.data.updatedAt}>
                  {formatDateTime(pageData.value.data.updatedAt, format.value)}
                </time>
              </p>
            </header>
            {(pageData.value.data.state === 'resolved' ||
              pageData.value.data.state === 'dismissed') && (
              <Notice kind="info">
                {pageData.value.data.state === 'resolved'
                  ? schedulesText.thisMatterIsResolved
                  : schedulesText.youDismissedThisMatter}
              </Notice>
            )}
            <section aria-label={schedulesText.preparedResult}>
              <div class="prepared-work-draft">{pageData.value.data.draft}</div>
            </section>
            {pageData.value.data.unknowns.length > 0 && (
              <section class="prepared-work-notes">
                <h2>{schedulesText.needsChecking}</h2>
                <ul>
                  {pageData.value.data.unknowns.map((unknown, index) => (
                    <li key={index}>{unknown}</li>
                  ))}
                </ul>
              </section>
            )}
            <section class="prepared-work-sources">
              <h2>{commonText.sources}</h2>
              <ul>
                {pageData.value.data.sources.map((source) => {
                  const link = source.url
                    ? safeMessageLink(source.url, window.location.origin)
                    : null;
                  return (
                    <li key={`${source.sourceId}:${source.id}`}>
                      {link?.kind === 'external' ? (
                        <a href={link.href} target="_blank" rel="noreferrer">
                          {source.label}
                        </a>
                      ) : (
                        source.label
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </div>
    );
  };
});
