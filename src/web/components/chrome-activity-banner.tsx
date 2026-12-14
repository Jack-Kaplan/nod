import { useEffect, useState } from 'react';
import { Button } from './ui';
import { api, post } from '../lib/api';
import type { ChromeBrowserStatus } from './chrome-browser-settings';

export function ChromeActivityBanner() {
  const [status, setStatus] = useState<ChromeBrowserStatus | null>(null);
  const [stopping, setStopping] = useState(false);

  useEffect(() => {
    let active = true;
    const poll = () => {
      void api<ChromeBrowserStatus>('/api/chrome-browser')
        .then((next) => {
          if (active) setStatus(next);
        })
        .catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  if (!status?.available || !status.connected || !status.activeTab) return null;

  const stop = () => {
    setStopping(true);
    void post<ChromeBrowserStatus>('/api/chrome-browser/stop', {})
      .then((next) => setStatus(next))
      .catch(() => {})
      .finally(() => setStopping(false));
  };

  return (
    <aside className="desktop-update-toast" role="status" aria-label="Chrome browser activity">
      <div className="desktop-update-toast-content">
        <strong>Using Chrome</strong>
        <p>{status.activeTab.host || status.activeTab.url}</p>
        <div className="desktop-update-toast-actions">
          <Button type="button" size="sm" variant="secondary" disabled={stopping} onClick={stop}>
            {stopping ? 'Stopping...' : 'Stop'}
          </Button>
        </div>
      </div>
    </aside>
  );
}
