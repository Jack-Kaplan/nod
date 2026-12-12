import {
  HoverCardRoot,
  HoverCardContent,
  HoverCardPortal,
  HoverCardTrigger,
} from '../design/controls';
import { post } from '../lib/api';
import { defineView, type ComponentProps } from '../lib/view';
import { ArrowUpRight } from '../design/icons';

function opened(url: string, source: 'text' | 'tooltip') {
  void post('/api/link-preview/opened', { url, source }).catch(() => undefined);
}
export const MessageExternalLink = defineView(function MessageExternalLink(
  props: ComponentProps<'a'> & { href: string },
  content,
) {
  return () => (
    <HoverCardRoot openDelay={100} closeDelay={250}>
      <HoverCardTrigger asChild>
        <a {...props} onClick={() => opened(props.href, 'text')}>
          {content()}
        </a>
      </HoverCardTrigger>
      <HoverCardPortal>
        <HoverCardContent side="top" align="start" sideOffset={6} collisionPadding={8} asChild>
          <a
            class="message-link-positioner tooltip-surface message-link-tooltip"
            data-analytics-private
            href={props.href}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
            tabindex={-1}
            onClick={() => opened(props.href, 'tooltip')}
          >
            <span>{props.href}</span>
            <ArrowUpRight size={14} />
          </a>
        </HoverCardContent>
      </HoverCardPortal>
    </HoverCardRoot>
  );
});
