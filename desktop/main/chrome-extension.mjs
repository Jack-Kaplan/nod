import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

export const CHROME_NATIVE_HOST_NAME = 'com.nod.chrome';
const DEFAULT_EXTENSION_ID = 'nodchromeextension00000000000000';
const DEFAULT_STORE_URL = 'https://chromewebstore.google.com/search/Nod%20for%20Chrome';

function detectChromeInstalled(platform = process.platform) {
  if (platform === 'darwin') {
    return (
      existsSync('/Applications/Google Chrome.app') ||
      existsSync(join(homedir(), 'Applications', 'Google Chrome.app'))
    );
  }
  if (platform === 'win32') {
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || '';
    return [
      join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      localAppData ? join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
    ].some((candidate) => candidate && existsSync(candidate));
  }
  return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium'].some(
    (candidate) => existsSync(candidate),
  );
}

export function nativeMessagingHostsDir(platform = process.platform, home = homedir()) {
  if (platform === 'darwin') {
    return join(home, 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts');
  }
  if (platform === 'linux') {
    return join(home, '.config', 'google-chrome', 'NativeMessagingHosts');
  }
  return null;
}

function tokensMatch(expected, actual) {
  if (typeof actual !== 'string' || actual.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected, 'utf8'), Buffer.from(actual, 'utf8'));
}

export function createChromeExtensionBridge(options = {}) {
  const stateDir = resolve(options.stateDir || join(homedir(), '.nod', 'chrome-bridge'));
  const extensionId = options.extensionId || DEFAULT_EXTENSION_ID;
  const storeUrl = options.storeUrl || DEFAULT_STORE_URL;
  const openExternal = options.openExternal;
  const hostScript = resolve(
    options.hostScript || join(import.meta.dirname, 'chrome-native-host.mjs'),
  );
  const nodePath = options.nodePath || process.execPath;
  const platform = options.platform || process.platform;
  const registerManifest = options.registerManifest !== false;
  const manifestDir = options.manifestDir ?? nativeMessagingHostsDir(platform);

  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const token = randomBytes(32).toString('hex');
  const tokenFile = join(stateDir, 'chrome-bridge.token');
  writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });

  const socketPath =
    platform === 'win32'
      ? `\\\\.\\pipe\\nod-chrome-${randomBytes(8).toString('hex')}`
      : join(stateDir, 'chrome-bridge.sock');
  if (platform !== 'win32' && existsSync(socketPath)) {
    rmSync(socketPath, { force: true });
  }

  let nativeHostRegistered = false;
  if (registerManifest && manifestDir && platform !== 'win32') {
    try {
      mkdirSync(manifestDir, { recursive: true });
      const launcherPath = join(stateDir, 'nod-chrome-host.sh');
      writeFileSync(
        launcherPath,
        `#!/bin/sh\nexport ELECTRON_RUN_AS_NODE=1\nexport NOD_CHROME_STATE_DIR=${JSON.stringify(stateDir)}\nexport NOD_CHROME_SOCKET=${JSON.stringify(socketPath)}\nexport NOD_CHROME_TOKEN_FILE=${JSON.stringify(tokenFile)}\nexec ${JSON.stringify(nodePath)} ${JSON.stringify(hostScript)}\n`,
        { mode: 0o700 },
      );
      chmodSync(launcherPath, 0o700);
      const manifest = {
        name: CHROME_NATIVE_HOST_NAME,
        description: 'Nod Desktop Chrome browser bridge',
        path: launcherPath,
        type: 'stdio',
        allowed_origins: [`chrome-extension://${extensionId}/`],
      };
      writeFileSync(
        join(manifestDir, `${CHROME_NATIVE_HOST_NAME}.json`),
        `${JSON.stringify(manifest, null, 2)}\n`,
        { mode: 0o644 },
      );
      nativeHostRegistered = true;
    } catch {
      nativeHostRegistered = false;
    }
  }

  let activeSocket = null;
  let extensionInfo = {
    connected: false,
    extensionId: null,
    extensionVersion: null,
    profileName: null,
    activeTab: null,
  };
  const pending = new Map();

  function rejectPending(reason) {
    for (const [id, entry] of pending.entries()) {
      clearTimeout(entry.timer);
      pending.delete(id);
      entry.reject(new Error(reason));
    }
  }

  function handleExtensionMessage(message) {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'hello') {
      extensionInfo = {
        connected: true,
        extensionId: typeof message.extensionId === 'string' ? message.extensionId : extensionId,
        extensionVersion: typeof message.version === 'string' ? message.version : '0.1.0',
        profileName: typeof message.profileName === 'string' ? message.profileName : 'Chrome',
        activeTab: null,
      };
      return;
    }
    if (message.type === 'event') {
      if (message.event === 'stopped') {
        extensionInfo = { ...extensionInfo, activeTab: null };
        rejectPending('STOPPED: Stopped from Chrome.');
      }
      return;
    }
    if (message.type === 'response' && typeof message.id === 'string') {
      const entry = pending.get(message.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(message.id);
      if (message.error) entry.reject(new Error(String(message.error)));
      else
        entry.resolve(message.result && typeof message.result === 'object' ? message.result : {});
    }
  }

  const server = createServer((socket) => {
    let authenticated = false;
    let buffer = '';

    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let newline = buffer.indexOf('\n');
      while (newline !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) {
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            socket.destroy();
            return;
          }
          if (!authenticated) {
            if (parsed?.type !== 'auth' || !tokensMatch(token, parsed.token)) {
              socket.destroy();
              return;
            }
            authenticated = true;
            if (activeSocket && activeSocket !== socket) activeSocket.destroy();
            activeSocket = socket;
            extensionInfo = { ...extensionInfo, connected: true };
          } else {
            handleExtensionMessage(parsed);
          }
        }
        newline = buffer.indexOf('\n');
      }
    });

    const cleanup = () => {
      if (activeSocket === socket) {
        activeSocket = null;
        extensionInfo = {
          connected: false,
          extensionId: null,
          extensionVersion: null,
          profileName: null,
          activeTab: null,
        };
        rejectPending('EXTENSION_DISCONNECTED: Chrome disconnected before the step finished.');
      }
    };

    socket.on('close', cleanup);
    socket.on('error', cleanup);
  });

  const ready = new Promise((resolveReady, rejectReady) => {
    server.once('error', rejectReady);
    server.listen(socketPath, () => {
      server.removeListener('error', rejectReady);
      if (platform !== 'win32') {
        try {
          chmodSync(socketPath, 0o600);
        } catch {}
      }
      resolveReady();
    });
  });

  function status() {
    return {
      chromeInstalled: detectChromeInstalled(platform),
      nativeHostRegistered,
      connected: extensionInfo.connected && Boolean(activeSocket && !activeSocket.destroyed),
      extensionVersion: extensionInfo.extensionVersion,
      profileName: extensionInfo.profileName,
      activeTab: extensionInfo.activeTab,
      installUrl: storeUrl,
    };
  }

  function sendToExtension(request, timeoutMs = 40_000) {
    if (!activeSocket || activeSocket.destroyed || !extensionInfo.connected) {
      return Promise.reject(
        new Error(
          'EXTENSION_NOT_CONNECTED: Connect the Nod Chrome extension before using your Chrome browser.',
        ),
      );
    }
    const id = randomUUID();
    return new Promise((resolveRequest, rejectRequest) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        rejectRequest(new Error('Chrome extension did not respond in time.'));
      }, timeoutMs);
      pending.set(id, { resolve: resolveRequest, reject: rejectRequest, timer });
      try {
        activeSocket.write(`${JSON.stringify({ id, request })}\n`);
      } catch (error) {
        clearTimeout(timer);
        pending.delete(id);
        rejectRequest(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  async function request(input) {
    await ready;
    const op = typeof input?.op === 'string' ? input.op : '';
    if (op === 'status') return status();
    if (op === 'connect') {
      if (typeof openExternal === 'function') {
        await openExternal(storeUrl);
      }
      return { ...status(), opened: true };
    }
    if (op === 'stop' || op === 'cancel') {
      extensionInfo = { ...extensionInfo, activeTab: null };
      rejectPending('STOPPED: Stopped by owner.');
      if (activeSocket && !activeSocket.destroyed) {
        await sendToExtension({ op: 'stop' }, 5000).catch(() => {});
      }
      return { stopped: true, ...status() };
    }
    if (op === 'disconnect') {
      if (activeSocket && !activeSocket.destroyed) {
        await sendToExtension({ op: 'disconnect' }, 3000).catch(() => {});
        activeSocket.destroy();
      }
      activeSocket = null;
      extensionInfo = {
        connected: false,
        extensionId: null,
        extensionVersion: null,
        profileName: null,
        activeTab: null,
      };
      rejectPending('EXTENSION_DISCONNECTED: Chrome was disconnected.');
      return { disconnected: true, ...status() };
    }
    const result = await sendToExtension(input);
    if (result && typeof result.tabId === 'number' && typeof result.url === 'string') {
      let host = '';
      try {
        host = new URL(result.url).hostname;
      } catch {}
      extensionInfo = {
        ...extensionInfo,
        activeTab: {
          tabId: result.tabId,
          url: result.url,
          host,
          title: typeof result.title === 'string' ? result.title : '',
        },
      };
    } else if (op === 'close') {
      extensionInfo = { ...extensionInfo, activeTab: null };
    }
    return result;
  }

  async function close() {
    rejectPending('Chrome bridge shut down.');
    if (activeSocket && !activeSocket.destroyed) activeSocket.destroy();
    activeSocket = null;
    await new Promise((resolveClose) => server.close(() => resolveClose()));
    if (platform !== 'win32' && existsSync(socketPath)) {
      rmSync(socketPath, { force: true });
    }
    if (existsSync(tokenFile)) {
      rmSync(tokenFile, { force: true });
    }
  }

  return {
    ready,
    socketPath,
    tokenFile,
    status,
    request,
    close,
  };
}
