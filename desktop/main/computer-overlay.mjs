import {
  BrowserWindow,
  clipboard,
  ClipboardItem,
  globalShortcut,
  powerMonitor,
  screen,
} from 'electron';

const mac = process.platform === 'darwin';
const stopShortcut = mac ? 'CommandOrControl+Shift+Escape' : 'Control+Alt+Shift+Escape';
const stopLabel = mac ? '⌘⇧⎋' : 'Ctrl+Alt+Shift+Esc';
const wayland = process.platform === 'linux' && process.env.XDG_SESSION_TYPE === 'wayland';
const pillSize = { width: 380, height: 48 };

const glowPage = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden}
.glow{position:fixed;inset:0;border-radius:12px;box-shadow:inset 0 0 0 2px rgba(255,145,172,.95),inset 0 0 32px 8px rgba(255,92,138,.5);animation:pulse 2s ease-in-out infinite;will-change:opacity}
@keyframes pulse{50%{opacity:.5}}
@media (prefers-reduced-motion:reduce){.glow{animation:none}}
</style></head><body><div class="glow"></div></body></html>`;

const pillPage = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:transparent;overflow:hidden;font:500 13px/1 -apple-system,BlinkMacSystemFont,system-ui,'Segoe UI',sans-serif}
.pill{box-sizing:border-box;height:40px;margin:4px auto;display:flex;align-items:center;gap:10px;padding:0 6px 0 14px;width:max-content;max-width:372px;border-radius:20px;background:#fff;color:#1a1a1a;box-shadow:0 0 0 1px rgba(255,145,172,.9),0 6px 18px rgba(135,0,60,.25)}
.dot{width:8px;height:8px;border-radius:50%;background:#ff5c8a;animation:pulse 1.2s ease-in-out infinite}
@keyframes pulse{50%{opacity:.35}}
@media (prefers-reduced-motion:reduce){.dot{animation:none}}
.quiet .dot{animation:none;opacity:.8}
.text{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
button{font:inherit;border:0;border-radius:14px;height:28px;padding:0 12px;background:#ff91ac;color:#1a1a1a;cursor:pointer;display:flex;align-items:center;gap:6px}
button:hover{background:#ffbcca}
kbd{font:inherit;opacity:.6}
@media (prefers-color-scheme:dark){.pill{background:#1f1f1f;color:#f5f5f5}}
</style></head><body><div class="pill"><span class="dot"></span><span class="text" id="text"></span><button id="stop">Stop <kbd>${stopLabel}</kbd></button></div>
<script>
document.getElementById('stop').addEventListener('click',()=>{document.title='stop-'+Date.now()});
window.render=(text,quiet,armed)=>{document.getElementById('text').textContent=text;document.body.classList.toggle('quiet',quiet);document.querySelector('kbd').hidden=!armed};
</script></body></html>`;

function page(html) {
  return `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
}

function overlayWindow(options) {
  const window = new BrowserWindow({
    ...options,
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    type: 'panel',
    webPreferences: {
      partition: 'nod-computer-overlay',
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });
  window.setAlwaysOnTop(true, 'floating');
  window.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true,
  });
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  return window;
}

const markerPage = `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;width:100%;height:100%;background:transparent;overflow:hidden;font:600 12px/1.2 -apple-system,BlinkMacSystemFont,system-ui,'Segoe UI',sans-serif}
.ring{position:fixed;box-sizing:border-box;border:3px solid #ec266a;border-radius:12px;box-shadow:0 0 0 2px rgba(255,255,255,.95),inset 0 0 0 1px rgba(255,255,255,.85),0 0 14px rgba(218,39,95,.55);background:rgba(255,69,129,.09);animation:nod-pulse 1.5s ease-in-out infinite}
.ring:after{content:"";position:absolute;right:-5px;top:-5px;width:9px;height:9px;border-radius:50%;background:#ec266a;border:2px solid #fff}
.badge{position:fixed;max-width:260px;padding:5px 10px;border-radius:999px;background:#1a1a1a;color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 4px 14px rgba(0,0,0,.28),0 0 0 1px rgba(255,145,172,.85)}
.badge[hidden]{display:none}
@keyframes nod-pulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.72;transform:scale(1.015)}}
@media (prefers-reduced-motion:reduce){.ring{animation:none}}
@media (prefers-color-scheme:light){.badge{background:#18181b;color:#fff}}
</style></head><body><div class="ring" id="ring"></div><div class="badge" id="badge" hidden></div>
<script>
window.renderPoint=(box,badge,label)=>{
  const r=document.getElementById('ring');
  r.style.left=box.x+'px';r.style.top=box.y+'px';r.style.width=box.width+'px';r.style.height=box.height+'px';
  const b=document.getElementById('badge');
  if(label){b.textContent=label;b.hidden=false;b.style.left=badge.x+'px';b.style.top=badge.y+'px';}
  else{b.textContent='';b.hidden=true;}
};
</script></body></html>`;

export function createComputerOverlay({ onStop, focusSelf }) {
  let marker;
  let markerReady;
  let markerTimer;
  let markerVersion = 0;
  function clearPoint() {
    markerVersion++;
    clearTimeout(markerTimer);
    if (marker && !marker.isDestroyed()) marker.hide();
  }
  async function point(rect, duration, label) {
    if (wayland)
      throw new Error('ACTION_NOT_SUPPORTED: This Wayland desktop cannot place a highlight.');
    clearPoint();
    const version = markerVersion;
    if (!marker || marker.isDestroyed()) {
      marker = overlayWindow({ width: 100, height: 100 });
      marker.setIgnoreMouseEvents(true);
      markerReady = marker.loadURL(page(markerPage)).catch((error) => {
        marker?.destroy();
        marker = undefined;
        markerReady = undefined;
        throw error;
      });
    }
    await markerReady;
    if (version !== markerVersion || !marker || marker.isDestroyed()) return;
    const rounded = {
      x: Math.round(rect.x),
      y: Math.round(rect.y),
      width: Math.max(1, Math.ceil(rect.width)),
      height: Math.max(1, Math.ceil(rect.height)),
    };
    const target = process.platform === 'win32' ? screen.screenToDipRect(null, rounded) : rounded;
    const display = screen.getDisplayMatching(target).bounds;
    const text = typeof label === 'string' ? label.trim().slice(0, 80) : '';
    const pad = 10;
    const badgeHeight = text ? 32 : 0;
    const badgeWidth = text ? Math.min(264, Math.max(88, text.length * 7 + 26)) : 0;
    const above = text ? target.y - pad - badgeHeight >= display.y : false;
    const left = Math.max(display.x, target.x - pad);
    const right = Math.min(
      display.x + display.width,
      Math.max(target.x + target.width + pad, left + badgeWidth + 8),
    );
    const top = Math.max(display.y, target.y - pad - (above ? badgeHeight : 0));
    const bottom = Math.min(
      display.y + display.height,
      target.y + target.height + pad + (text && !above ? badgeHeight : 0),
    );
    const win = {
      x: Math.round(left),
      y: Math.round(top),
      width: Math.max(24, Math.round(right - left)),
      height: Math.max(24, Math.round(bottom - top)),
    };
    const box = {
      x: Math.max(4, target.x - win.x - 5),
      y: Math.max(4, target.y - win.y - 5),
      width: Math.max(12, target.width + 10),
      height: Math.max(12, target.height + 10),
    };
    const badge = {
      x: Math.max(4, Math.min(box.x, win.width - badgeWidth - 4)),
      y: above
        ? Math.max(2, box.y - badgeHeight + 2)
        : Math.min(win.height - 28, box.y + box.height + 6),
    };
    marker.setBounds(win);
    await marker.webContents
      .executeJavaScript(
        `renderPoint(${JSON.stringify(box)},${JSON.stringify(badge)},${JSON.stringify(text)})`,
      )
      .catch(() => {});
    if (version !== markerVersion || !marker || marker.isDestroyed()) return;
    marker.showInactive();
    markerTimer = setTimeout(clearPoint, duration);
  }
  let glow;
  let pill;
  let ready;
  let shown = false;
  let latest = 0;

  function windows() {
    ready ??= (async () => {
      glow = overlayWindow({ width: 100, height: 100 });
      glow.setIgnoreMouseEvents(true);
      pill = overlayWindow({ ...pillSize, acceptFirstMouse: true });
      pill.on('page-title-updated', (event, title) => {
        event.preventDefault();
        if (title.startsWith('stop-')) stop();
      });
      await Promise.all([glow.loadURL(page(glowPage)), pill.loadURL(page(pillPage))]);
    })();
    return ready;
  }

  function stop() {
    hide();
    onStop();
  }

  function place(window) {
    const area = screen.getDisplayMatching(window).workArea;
    const left = Math.max(window.x, area.x);
    const top = Math.max(window.y, area.y);
    const bounds = {
      x: left,
      y: top,
      width: Math.max(1, Math.min(window.x + window.width, area.x + area.width) - left),
      height: Math.max(1, Math.min(window.y + window.height, area.y + area.height) - top),
    };
    const x = Math.round(
      Math.min(
        Math.max(bounds.x + (bounds.width - pillSize.width) / 2, area.x + 8),
        area.x + area.width - pillSize.width - 8,
      ),
    );
    const below = bounds.y + bounds.height + 8;
    const y =
      below + pillSize.height <= area.y + area.height
        ? below
        : bounds.y + bounds.height - pillSize.height - 8;
    glow.setBounds(bounds);
    pill.setBounds({ x, y: Math.round(y), ...pillSize });
  }

  function placeAtTop() {
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    pill.setBounds({
      x: Math.round(area.x + (area.width - pillSize.width) / 2),
      y: area.y + 8,
      ...pillSize,
    });
  }

  async function show({ app, bounds, waiting = false, background = false }) {
    const call = ++latest;
    await windows();
    if (call !== latest) return;
    const framed = !background && !wayland;
    if (!framed) placeAtTop();
    else {
      const rounded = {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height),
      };
      place(process.platform === 'win32' ? screen.screenToDipRect(null, rounded) : rounded);
    }
    const text = background
      ? `Nod is working in ${app}`
      : waiting
        ? `Nod will use ${app} when you pause`
        : `Nod is using ${app}`;
    const armed =
      globalShortcut.isRegistered(stopShortcut) || globalShortcut.register(stopShortcut, stop);
    await pill.webContents
      .executeJavaScript(`render(${JSON.stringify(text)},${background},${armed})`)
      .catch(() => {});
    if (call !== latest) return;
    if (framed) glow.showInactive();
    else glow.hide();
    pill.showInactive();
    shown = true;
  }

  function hide() {
    latest++;
    if (globalShortcut.isRegistered(stopShortcut)) globalShortcut.unregister(stopShortcut);
    if (!shown) return;
    shown = false;
    glow?.hide();
    pill?.hide();
  }

  return {
    ownPid: process.pid,
    point,
    clearPoint,
    show: (state) => void show(state),
    hide,
    focusSelf,
    idleSeconds: () => powerMonitor.getSystemIdleTime(),
    clipboard: {
      save: async () =>
        Promise.all(
          (await clipboard.read()).map(async (item) =>
            Object.fromEntries(
              await Promise.all(item.types.map(async (type) => [type, await item.getType(type)])),
            ),
          ),
        ),
      write: (text) => clipboard.writeText(text),
      restore: (saved) =>
        saved.length
          ? clipboard.write(saved.map((item) => new ClipboardItem(item)))
          : clipboard.clear(),
    },
    destroy() {
      hide();
      clearPoint();
      marker?.destroy();
      glow?.destroy();
      pill?.destroy();
    },
  };
}
