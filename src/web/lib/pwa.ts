import { desktopSettingsAvailable } from './desktop';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

type BadgingNavigator = Navigator & {
  setAppBadge?(contents?: number): Promise<void>;
  clearAppBadge?(): Promise<void>;
};

let deferredInstallPrompt: BeforeInstallPromptEvent | null = null;
let installPromptInitialized = false;
const installPromptListeners = new Set<() => void>();
let serviceWorkerPromise: Promise<ServiceWorkerRegistration | null> | null = null;

function notifyInstallPromptListeners() {
  for (const listener of installPromptListeners) listener();
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) return true;
  return navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
}

export function isPushSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    !desktopSettingsAvailable() &&
    window.isSecureContext &&
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    typeof window.Notification === 'function'
  );
}

export function initPwaInstallPrompt(): void {
  if (installPromptInitialized || typeof window === 'undefined') return;
  installPromptInitialized = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event as BeforeInstallPromptEvent;
    notifyInstallPromptListeners();
  });
  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    notifyInstallPromptListeners();
  });
}

export function canPromptInstall(): boolean {
  return deferredInstallPrompt !== null;
}

export function subscribeInstallPrompt(listener: () => void): () => void {
  initPwaInstallPrompt();
  installPromptListeners.add(listener);
  return () => {
    installPromptListeners.delete(listener);
  };
}

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const promptEvent = deferredInstallPrompt;
  if (!promptEvent) return 'unavailable';
  deferredInstallPrompt = null;
  notifyInstallPromptListeners();
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    return choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    return 'unavailable';
  }
}

export function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (
    typeof window === 'undefined' ||
    typeof navigator === 'undefined' ||
    desktopSettingsAvailable() ||
    !window.isSecureContext ||
    !('serviceWorker' in navigator)
  ) {
    return Promise.resolve(null);
  }
  if (!serviceWorkerPromise) {
    serviceWorkerPromise = navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => {
      serviceWorkerPromise = null;
      return null;
    });
  }
  return serviceWorkerPromise;
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replaceAll('-', '+').replaceAll('_', '/');
  const rawData = globalThis.atob(base64);
  const output = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i++) {
    output[i] = rawData.charCodeAt(i);
  }
  return output;
}

export async function getExistingPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const registration =
    (serviceWorkerPromise ? await serviceWorkerPromise : null) ??
    (await navigator.serviceWorker.getRegistration('/'));
  if (!registration) return null;
  return registration.pushManager.getSubscription();
}

export async function subscribePushManager(vapidPublicKey: string): Promise<PushSubscription> {
  if (!isPushSupported()) {
    throw new Error('Push notifications are not supported on this device.');
  }
  const registered = await registerServiceWorker();
  if (!registered) {
    throw new Error('Could not register the service worker for push notifications.');
  }
  const registration = await navigator.serviceWorker.ready;
  const applicationServerKey = urlBase64ToUint8Array(vapidPublicKey);
  const existing = await registration.pushManager.getSubscription();
  if (existing) {
    const existingKey = existing.options.applicationServerKey;
    const matches =
      existingKey !== null && bytesEqual(new Uint8Array(existingKey), applicationServerKey);
    if (matches) return existing;
    await existing.unsubscribe();
  }
  return registration.pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey,
  });
}

export async function unsubscribePushManager(): Promise<boolean> {
  const existing = await getExistingPushSubscription();
  if (!existing) return false;
  return existing.unsubscribe();
}

export function serializePushSubscription(sub: PushSubscription): {
  endpoint: string;
  keys: { p256dh: string; auth: string };
} {
  const json = sub.toJSON();
  const endpoint = json.endpoint ?? sub.endpoint;
  const p256dh = json.keys?.p256dh;
  const auth = json.keys?.auth;
  if (!endpoint || !p256dh || !auth) {
    throw new Error('The browser returned an incomplete push subscription.');
  }
  return {
    endpoint,
    keys: { p256dh, auth },
  };
}

export function syncAppBadge(count: number): void {
  if (typeof navigator === 'undefined') return;
  const badging = navigator as BadgingNavigator;
  try {
    if (count > 0 && typeof badging.setAppBadge === 'function') {
      void badging.setAppBadge(count).catch(() => {});
    } else if (count <= 0 && typeof badging.clearAppBadge === 'function') {
      void badging.clearAppBadge().catch(() => {});
    }
  } catch {}
}

export function subscribeServiceWorkerNavigation(listener: (route: string) => void): () => void {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return () => {};
  const handleMessage = (event: MessageEvent) => {
    const data = event.data as { type?: unknown; route?: unknown } | null;
    if (
      data?.type === 'nod:open-route' &&
      typeof data.route === 'string' &&
      data.route.startsWith('/') &&
      !data.route.startsWith('//')
    ) {
      listener(data.route);
    }
  };
  navigator.serviceWorker.addEventListener('message', handleMessage);
  return () => {
    navigator.serviceWorker.removeEventListener('message', handleMessage);
  };
}
