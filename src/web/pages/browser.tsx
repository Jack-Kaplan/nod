import { browserText } from '../strings/browser';
import { defineView } from '../lib/view';
import { Monitor } from '../design/icons';
import { BrowserScreen } from '../components/browser-screen';
import { Loading, Notice } from '../design/ui';
import { useBrowserState } from '../hooks/use-browser-state';
export const BrowserWindow = defineView(function BrowserWindow() {
  const browserState = useBrowserState();
  return () => {
    return (
      <main class="browser-window">
        <header class="browser-window-heading">
          <div>
            <Monitor size={24} />
            <h1>{browserText.workspaceBrowser}</h1>
          </div>
        </header>
        {browserState.value.error && <Notice>{browserState.value.error}</Notice>}
        {!browserState.value.data && !browserState.value.error && (
          <Loading label={browserText.openingTheBrowserView} />
        )}
        <BrowserScreen
          data={browserState.value.data}
          onStopped={browserState.value.browserStopped}
        />
      </main>
    );
  };
});
