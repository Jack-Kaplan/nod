import { workspaceText } from '../strings/workspace';
import { sidebarItems } from '../lib/navigation';
const subtitles: Record<string, string> = {
  '/tasks': workspaceText.everyScheduleInOnePlace,
};
export function PageHeader({ path }: { path: string }) {
  const item = sidebarItems.find((entry) => entry.path === path && entry.path !== '/');
  if (!item) return null;
  return (
    <header class="chat-header page-header">
      <div class="chat-header-copy">
        <h1>{item.label}</h1>
        {subtitles[path] && <p>{subtitles[path]}</p>}
      </div>
    </header>
  );
}
