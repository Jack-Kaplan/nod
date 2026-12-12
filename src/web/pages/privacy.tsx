import { commonText } from '../strings/common';
import { settingsText } from '../strings/settings';
import { setter, onMount, onChanges, defineView } from '../lib/view';
import { shallowRef } from 'vue';
import Markdown from '../components/markdown';
import type { PrivacyNoticeResponse } from '../../shared/privacy';
import { BrandMark } from '../components/brand';
import { Button, Loading, Notice } from '../design/ui';
export const Privacy = defineView(function Privacy() {
  const content = shallowRef<string | null>(null);

  const loading = shallowRef(true);

  const failed = shallowRef(false);

  const attempt = shallowRef(0);
  const setAttempt = setter(attempt);
  onMount(() => {
    const previousTitle = document.title;
    document.title = settingsText.privacyNod;
    return () => {
      document.title = previousTitle;
    };
  });
  onChanges(
    () => [attempt.value],
    () => {
      const controller = new AbortController();
      loading.value = true;
      failed.value = false;
      void fetch('/api/privacy', {
        signal: controller.signal,
        credentials: 'omit',
        cache: 'no-store',
      })
        .then(async (response) => {
          if (!response.ok) throw new Error();
          const result = (await response.json()) as PrivacyNoticeResponse;
          if (!result || (result.content !== null && typeof result.content !== 'string'))
            throw new Error();
          if (!controller.signal.aborted) content.value = result.content;
        })
        .catch(() => {
          if (!controller.signal.aborted) failed.value = true;
        })
        .finally(() => {
          if (!controller.signal.aborted) loading.value = false;
        });
      return () => controller.abort();
    },
  );
  return () => (
    <main class="privacy-page">
      <header class="privacy-header">
        <a class="privacy-brand" href="/" aria-label={commonText.nodHome}>
          <BrandMark />
          <span>{commonText.nod}</span>
        </a>
        <a class="privacy-back" href="/">
          {commonText.backToNod}
        </a>
      </header>
      <article class="privacy-document">
        <h1>{settingsText.privacy}</h1>
        {loading.value ? (
          <Loading label={settingsText.loadingPrivacyNotice} />
        ) : failed.value ? (
          <div class="privacy-unavailable">
            <Notice>{settingsText.thePrivacyNoticeCouldNotBeLoaded}</Notice>
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>
              {commonText.tryAgain}
            </Button>
          </div>
        ) : content.value ? (
          <div class="privacy-content">
            <Markdown
              skipHtml
              allowedElements={[
                'h2',
                'h3',
                'h4',
                'p',
                'a',
                'strong',
                'em',
                'ul',
                'ol',
                'li',
                'blockquote',
                'br',
                'code',
              ]}
              unwrapDisallowed
              components={{
                a: ({ href, children }) => (
                  <a href={href} rel="noopener noreferrer">
                    {children}
                  </a>
                ),
              }}
            >
              {content.value}
            </Markdown>
          </div>
        ) : (
          <p class="privacy-empty">{settingsText.aPrivacyNoticeHasNotBeenPublished}</p>
        )}
      </article>
    </main>
  );
});
