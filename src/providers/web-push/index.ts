import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  hkdfSync,
  randomBytes,
  sign,
} from 'node:crypto';
import { STATUS_CODES, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import type { WebPushMessage, WebPushResult, WebPushSender } from '../../ports/web-push.ts';
import { publicUrl, type AddressResolver } from '../agent-browser/network.ts';

const recordSize = 4096;
const authTagLength = 16;
const maxResponseBytes = 4096;
const maxReasonLength = 200;
const defaultTimeoutMs = 10_000;
const vapidTtlSeconds = 12 * 60 * 60;
const validTopic = /^[A-Za-z0-9_-]{1,32}$/;
const validBase64 = /^(?:[A-Za-z0-9+/]+={0,2}|[A-Za-z0-9_-]+={0,2})$/;
const validPublicKey = /^[A-Za-z0-9+/_=-]+$/;

function decodeBase64(value: string, label: string): Buffer {
  if (typeof value !== 'string' || !value) {
    throw new Error(`Invalid Web Push ${label}: expected a non-empty base64url string.`);
  }
  if (!validBase64.test(value)) {
    throw new Error(`Invalid Web Push ${label}: malformed base64url encoding.`);
  }
  const hasPadding = value.includes('=');
  if (hasPadding && value.length % 4 !== 0) {
    throw new Error(`Invalid Web Push ${label}: invalid base64 padding.`);
  }
  const unpadded = value.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) {
    throw new Error(`Invalid Web Push ${label}: malformed base64url length.`);
  }
  if (hasPadding && (4 - (unpadded.length % 4)) % 4 !== value.length - unpadded.length) {
    throw new Error(`Invalid Web Push ${label}: invalid base64 padding.`);
  }
  const normalized = unpadded.replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(normalized, 'base64');
}

export async function validatePushEndpoint(
  endpoint: string,
  resolver?: AddressResolver,
): Promise<{ url: URL; address: string }> {
  const parsed = URL.parse(endpoint);
  if (parsed?.protocol === 'http:') {
    throw new Error('Push notification endpoints must use HTTPS.');
  }
  const { url, address } = await publicUrl(endpoint, resolver);
  if (url.protocol !== 'https:') {
    throw new Error('Push notification endpoints must use HTTPS.');
  }
  return { url, address };
}

export function validateSubscriptionKeys(
  p256dh: string,
  auth: string,
): { publicKey: Buffer; authSecret: Buffer } {
  const publicKey = decodeBase64(p256dh, 'p256dh key');
  if (publicKey.length !== 65 || publicKey[0] !== 0x04) {
    throw new Error(
      'Invalid Web Push p256dh key: expected a 65-byte uncompressed P-256 public key.',
    );
  }
  const authSecret = decodeBase64(auth, 'auth secret');
  if (authSecret.length !== 16) {
    throw new Error('Invalid Web Push auth secret: expected a 16-byte secret.');
  }
  return { publicKey, authSecret };
}

export function encryptWebPushPayload(
  payload: string | Buffer,
  p256dh: string,
  auth: string,
): Buffer {
  const { publicKey: uaPublic, authSecret } = validateSubscriptionKeys(p256dh, auth);
  const data = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
  const plaintext = Buffer.concat([data, Buffer.from([0x02])]);
  if (plaintext.length > recordSize - authTagLength) {
    throw new Error(
      `Web Push payload exceeds the ${recordSize - authTagLength - 1}-byte single-record limit.`,
    );
  }
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const sharedSecret = ecdh.computeSecret(uaPublic);
  const salt = randomBytes(16);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16),
  );
  const nonce = Buffer.from(
    hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12),
  );
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const header = Buffer.alloc(16 + 4 + 1 + asPublic.length);
  salt.copy(header, 0);
  header.writeUInt32BE(recordSize, 16);
  header.writeUInt8(asPublic.length, 20);
  asPublic.copy(header, 21);
  return Buffer.concat([header, encrypted, tag]);
}

function loadVapidPrivateKey(raw: string) {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('VAPID private key is required.');
  }
  const privateKey = trimmed.startsWith('-----')
    ? createPrivateKey({ key: trimmed, format: 'pem' })
    : createPrivateKey({
        key: Buffer.from(trimmed.replace(/-/g, '+').replace(/_/g, '/'), 'base64'),
        format: 'der',
        type: 'pkcs8',
      });
  if (
    privateKey.asymmetricKeyType !== 'ec' ||
    (privateKey.asymmetricKeyDetails?.namedCurve &&
      privateKey.asymmetricKeyDetails.namedCurve !== 'prime256v1')
  ) {
    throw new Error('VAPID private key must be an EC P-256 key.');
  }
  return privateKey;
}

export function createVapidAuthorization(input: {
  endpoint: string | URL;
  subject: string;
  publicKey: string;
  privateKey: string;
  nowSeconds?: number;
}): string {
  const url = input.endpoint instanceof URL ? input.endpoint : new URL(input.endpoint);
  const aud = url.origin;
  if (!aud || aud === 'null') {
    throw new Error('Invalid VAPID audience endpoint.');
  }
  if (!input.subject || !input.subject.trim()) {
    throw new Error('VAPID subject is required.');
  }
  if (!input.publicKey || !validPublicKey.test(input.publicKey)) {
    throw new Error('Invalid VAPID public key.');
  }
  const now = Math.floor(input.nowSeconds ?? Date.now() / 1000);
  const exp = now + vapidTtlSeconds;
  const header = Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ aud, exp, sub: input.subject })).toString(
    'base64url',
  );
  const signingInput = `${header}.${payload}`;
  const privateKey = loadVapidPrivateKey(input.privateKey);
  const signature = sign('sha256', Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363',
  }).toString('base64url');
  return `vapid t=${signingInput}.${signature}, k=${input.publicKey}`;
}

function redactSecrets(text: string, secrets: string[]): string {
  let safe = text
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-]*PRIVATE KEY-----|$)/g,
      '[redacted]',
    )
    .replace(/\bvapid\s+t=[^\s,]+(?:\s*,\s*k=[^\s,]+)?/gi, '[redacted]')
    .replace(/\bBearer\s+[A-Za-z0-9+/_.=:~-]+/gi, '[redacted]')
    .replace(/\bBasic\s+[A-Za-z0-9+/_.=:-]+/gi, '[redacted]')
    .replace(
      /\b(?:authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-auth-token)\s*:\s*[^\r\n]+/gi,
      '[redacted]',
    )
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted]');
  for (const secret of secrets) {
    if (secret.length >= 8) {
      safe = safe.replaceAll(secret, '[redacted]');
    }
  }
  return safe;
}

function sanitizeReason(
  rawBody: string,
  status: number,
  statusMessage: string | undefined,
  secrets: string[],
): string {
  const clean = (value: string) =>
    redactSecrets(value, secrets)
      .replace(/[\u0000-\u001F\u007F-\u009F]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxReasonLength)
      .trim();
  const snippet = clean(rawBody);
  if (snippet) return snippet;
  const fallback = clean(statusMessage ?? '');
  if (fallback) return fallback;
  return STATUS_CODES[status] ?? `HTTP ${status}`;
}

function buildResult(
  status: number,
  statusMessage: string | undefined,
  rawBody: string,
  secrets: string[],
): WebPushResult {
  if (status >= 200 && status < 300) {
    return { ok: true, status, gone: false };
  }
  const reason = sanitizeReason(rawBody, status, statusMessage, secrets);
  if (status === 404 || status === 410) {
    return { ok: false, status, gone: true, reason };
  }
  return { ok: false, status, gone: false, reason };
}

export function createWebPushProvider(options?: {
  validate?: (endpoint: string) => Promise<{ url: URL; address: string }>;
  request?: typeof httpsRequest;
  timeoutMs?: number;
}): WebPushSender {
  const validate = options?.validate ?? validatePushEndpoint;
  const sendRequest = options?.request ?? httpsRequest;
  const timeoutMs = options?.timeoutMs ?? defaultTimeoutMs;

  async function validateEndpoint(endpoint: string): Promise<URL> {
    const { url } = await validate(endpoint);
    if (url.protocol !== 'https:') {
      throw new Error('Push notification endpoints must use HTTPS.');
    }
    return url;
  }

  async function send(message: WebPushMessage, signal?: AbortSignal): Promise<WebPushResult> {
    const timeoutController = new AbortController();
    const effectiveTimeoutMs =
      Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : defaultTimeoutMs;
    const timer = setTimeout(() => {
      timeoutController.abort(
        new DOMException('The push notification request timed out.', 'TimeoutError'),
      );
    }, effectiveTimeoutMs);
    const requestSignal = signal
      ? AbortSignal.any([signal, timeoutController.signal])
      : timeoutController.signal;

    try {
      requestSignal.throwIfAborted();

      const { url, address } = await new Promise<{ url: URL; address: string }>(
        (resolve, reject) => {
          let settled = false;
          const finish = (operation: () => void) => {
            if (settled) return;
            settled = true;
            requestSignal.removeEventListener('abort', onAbort);
            operation();
          };
          const onAbort = () => finish(() => reject(requestSignal.reason));
          requestSignal.addEventListener('abort', onAbort, { once: true });
          validate(message.endpoint).then(
            (value) => finish(() => resolve(value)),
            (error) => finish(() => reject(error)),
          );
          if (requestSignal.aborted) onAbort();
        },
      );

      requestSignal.throwIfAborted();
      if (url.protocol !== 'https:') {
        throw new Error('Push notification endpoints must use HTTPS.');
      }
      const family = isIP(address);
      if (family !== 4 && family !== 6) {
        throw new Error('Push notification endpoint did not resolve to a valid IP address.');
      }

      const body = encryptWebPushPayload(message.payload, message.p256dh, message.auth);
      const authorization = createVapidAuthorization({
        endpoint: url,
        subject: message.subject,
        publicKey: message.vapidPublicKey,
        privateKey: message.vapidPrivateKey,
      });
      const ttl = Number.isFinite(message.ttlSeconds)
        ? Math.max(0, Math.floor(message.ttlSeconds))
        : 0;
      const headers: Record<string, string> = {
        Authorization: authorization,
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'aes128gcm',
        'Content-Length': String(body.length),
        TTL: String(ttl),
        Urgency: message.urgency ?? 'normal',
        'User-Agent': 'nod/0.1.0',
      };
      if (message.topic && validTopic.test(message.topic)) {
        headers.Topic = message.topic;
      }

      const secrets = [authorization, message.vapidPrivateKey, message.auth, message.p256dh];

      return await new Promise<WebPushResult>((resolve, reject) => {
        let settled = false;
        let incomingRef: IncomingMessage | undefined;
        let outboundRef: ReturnType<typeof httpsRequest> | undefined;
        const finish = (operation: () => void) => {
          if (settled) return;
          settled = true;
          requestSignal.removeEventListener('abort', onAbort);
          operation();
        };
        const onAbort = () => {
          incomingRef?.destroy?.();
          outboundRef?.destroy?.();
          finish(() => reject(requestSignal.reason));
        };
        requestSignal.addEventListener('abort', onAbort, { once: true });

        try {
          const outbound = sendRequest(
            url,
            {
              method: 'POST',
              headers,
              signal: requestSignal,
              lookup: (_host, lookupOptions, callback) => {
                if (lookupOptions.all) callback(null, [{ address, family }]);
                else callback(null, address, family);
              },
            },
            (incoming) => {
              incomingRef = incoming;
              const status = incoming.statusCode ?? 0;
              if (status >= 300 && status < 400) {
                incoming.destroy?.();
                finish(() =>
                  resolve({
                    ok: false,
                    status,
                    gone: false,
                    reason: 'Push service returned an unexpected redirect.',
                  }),
                );
                return;
              }
              const chunks: Buffer[] = [];
              let totalBytes = 0;
              let truncated = false;
              const completeResponse = () => {
                const rawBody = Buffer.concat(chunks).toString('utf8');
                finish(() =>
                  resolve(buildResult(status, incoming.statusMessage, rawBody, secrets)),
                );
              };
              incoming.on('data', (chunk: Buffer | string) => {
                if (truncated) return;
                const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                const remaining = maxResponseBytes - totalBytes;
                if (buffer.length > remaining) {
                  if (remaining > 0) chunks.push(buffer.subarray(0, remaining));
                  totalBytes = maxResponseBytes;
                  truncated = true;
                  incoming.destroy?.();
                  completeResponse();
                  return;
                }
                chunks.push(buffer);
                totalBytes += buffer.length;
              });
              incoming.on('end', completeResponse);
              incoming.on('close', () => {
                if (truncated || incoming.complete) {
                  completeResponse();
                } else {
                  finish(() =>
                    reject(
                      new Error(
                        'Push service closed the connection before finishing the response.',
                      ),
                    ),
                  );
                }
              });
              incoming.on('error', (error) => {
                if (truncated) {
                  completeResponse();
                } else {
                  finish(() => reject(error));
                }
              });
            },
          );
          outboundRef = outbound;
          outbound.on('error', (error) => finish(() => reject(error)));
          outbound.end(body);
          if (requestSignal.aborted) onAbort();
        } catch (error) {
          finish(() => reject(error));
        }
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return { send, validateEndpoint };
}
