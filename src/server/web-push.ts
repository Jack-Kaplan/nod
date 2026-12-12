import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import type { CredentialKeyStore } from '../ports/key-store.ts';
import type { WebPushResult, WebPushSender } from '../ports/web-push.ts';
import type { PushConfigResponse, PushSubscriptionInput } from '../shared/devices.ts';
import { assistantNotificationPreview, isQuietTime } from '../shared/notification-preview.mjs';
import { logFailure } from './failure-log.ts';
import type { PresenceTracker } from './presence.ts';
import { redactSecretText } from './redaction.ts';
import { transaction } from './transaction.ts';
import { openVaultValue, sealVaultValue } from './vault-crypto.ts';

export interface AssistantPushEvent {
  ownerId: string;
  threadId: string;
  messageId: string;
  botId: string | null;
  text: string;
  attachments?: Array<{ name?: string | null }>;
  answerChoices?: unknown;
  presentation?: { type?: string } | null;
  turnId?: string | null;
  streamId?: string | null;
}

export interface WebPushService {
  config(deviceSessionId?: string): Promise<PushConfigResponse>;
  saveSubscription(
    deviceSessionId: string,
    input: PushSubscriptionInput,
  ): Promise<{ showPreview: boolean }>;
  updateSubscription(deviceSessionId: string, input: { showPreview: boolean }): Promise<boolean>;
  deleteSubscription(deviceSessionId: string): Promise<void>;
  sendTest(deviceSessionId: string): Promise<WebPushResult>;
  notifyAssistantMessage(event: AssistantPushEvent): Promise<void>;
}

function httpError(message: string, statusCode: number) {
  return Object.assign(new Error(message), { statusCode });
}

const validBase64Key = /^(?:[A-Za-z0-9+/]+={0,2}|[A-Za-z0-9_-]+={0,2})$/;

function decodePushKey(value: unknown): Buffer | null {
  if (typeof value !== 'string' || !value || !validBase64Key.test(value)) return null;
  const hasPadding = value.includes('=');
  if (hasPadding && value.length % 4 !== 0) return null;
  const unpadded = value.replace(/=+$/, '');
  if (unpadded.length % 4 === 1) return null;
  if (hasPadding && (4 - (unpadded.length % 4)) % 4 !== value.length - unpadded.length) return null;
  const normalized = unpadded.replaceAll('-', '+').replaceAll('_', '/');
  return Buffer.from(normalized, 'base64');
}

function isUndefinedTable(error: unknown) {
  return (error as { code?: unknown } | null)?.code === '42P01';
}

function pushTopic(botId: string | null) {
  if (!botId) return 'nod-main';
  const cleaned = botId.replace(/[^A-Za-z0-9_]/g, '').slice(0, 28);
  return cleaned ? `nod-${cleaned}` : 'nod-bot';
}

function quietHoursActive(
  row: {
    quiet_hours_enabled: boolean;
    quiet_start: string;
    quiet_end: string;
    time_zone: string | null;
  },
  at: Date,
) {
  try {
    return isQuietTime(
      {
        quietHoursEnabled: row.quiet_hours_enabled,
        quietStart: row.quiet_start,
        quietEnd: row.quiet_end,
        timeZone: row.time_zone,
      },
      at,
    );
  } catch {
    return isQuietTime(
      {
        quietHoursEnabled: row.quiet_hours_enabled,
        quietStart: row.quiet_start,
        quietEnd: row.quiet_end,
        timeZone: null,
      },
      at,
    );
  }
}

export function createWebPushService(options: {
  pool: Pool;
  ownerId: string;
  publicOrigin: string;
  remoteOrigin?: string;
  desktopMode: boolean;
  keyStore: CredentialKeyStore;
  sender: WebPushSender;
  presence: PresenceTracker;
  redactText: (text: string) => string;
  now?: () => Date;
}): WebPushService {
  const currentTime = () => options.now?.() ?? new Date();
  const pushOrigin = options.desktopMode ? options.remoteOrigin : options.publicOrigin;
  const subject = (pushOrigin ?? '').replace(/\/+$/, '');

  const supported = () =>
    Boolean(pushOrigin?.startsWith('https://')) && options.keyStore.configured;

  const unsupportedReason = () =>
    options.desktopMode && !options.remoteOrigin
      ? 'Turn on remote access in Settings → Devices to send push notifications to paired devices.'
      : !pushOrigin?.startsWith('https://')
        ? 'Web Push requires an HTTPS public address (NOD_PUBLIC_URL).'
        : 'Credential encryption key is not configured.';

  async function ensureVapidKeys(existingKey?: Buffer) {
    const encryptionKey = existingKey ?? (await options.keyStore.getKey());
    const found = await options.pool.query<{
      public_key: string;
      private_key_ciphertext: string;
    }>(
      `SELECT public_key, private_key_ciphertext
       FROM web_push_keys
       WHERE owner_id = $1`,
      [options.ownerId],
    );
    let row = found.rows[0];
    if (!row) {
      const { publicKey: generatedPublic, privateKey: generatedPrivate } = generateKeyPairSync(
        'ec',
        { namedCurve: 'prime256v1' },
      );
      const jwk = generatedPublic.export({ format: 'jwk' });
      if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string')
        throw new Error('Failed to generate VAPID public key.');
      const rawPublic = Buffer.concat([
        Buffer.from([0x04]),
        Buffer.from(jwk.x, 'base64url'),
        Buffer.from(jwk.y, 'base64url'),
      ]);
      if (rawPublic.length !== 65 || rawPublic[0] !== 0x04)
        throw new Error('Invalid generated VAPID public key.');
      const publicKey = rawPublic.toString('base64url');
      const privateKeyBase64 = generatedPrivate
        .export({ format: 'der', type: 'pkcs8' })
        .toString('base64');
      const ciphertext = sealVaultValue(
        encryptionKey,
        ['web-push-vapid', options.ownerId],
        privateKeyBase64,
      );
      await options.pool.query(
        `INSERT INTO web_push_keys(owner_id, public_key, private_key_ciphertext)
         VALUES($1, $2, $3)
         ON CONFLICT (owner_id) DO NOTHING`,
        [options.ownerId, publicKey, ciphertext],
      );
      const reloaded = await options.pool.query<{
        public_key: string;
        private_key_ciphertext: string;
      }>(
        `SELECT public_key, private_key_ciphertext
         FROM web_push_keys
         WHERE owner_id = $1`,
        [options.ownerId],
      );
      row = reloaded.rows[0];
      if (!row) throw new Error('Failed to store VAPID keys.');
    }
    const privateKey = openVaultValue(
      encryptionKey,
      ['web-push-vapid', options.ownerId],
      row.private_key_ciphertext,
    );
    return { publicKey: row.public_key, privateKey };
  }

  async function recordDeliveryResult(subscriptionId: string, result: WebPushResult) {
    if (result.gone) {
      await options.pool.query(
        `DELETE FROM push_subscriptions
         WHERE owner_id = $1 AND id = $2`,
        [options.ownerId, subscriptionId],
      );
      return;
    }
    if (result.ok) {
      await options.pool.query(
        `UPDATE push_subscriptions
         SET last_delivered_at = $3, last_error = NULL
         WHERE owner_id = $1 AND id = $2`,
        [options.ownerId, subscriptionId, currentTime()],
      );
      return;
    }
    const statusLabel = `HTTP ${result.status}${result.reason ? `: ${result.reason}` : ''}`;
    await options.pool.query(
      `UPDATE push_subscriptions
       SET last_error = $3
       WHERE owner_id = $1 AND id = $2`,
      [options.ownerId, subscriptionId, statusLabel],
    );
    logFailure(
      'web_push_delivery_failed',
      Object.assign(new Error(`Web Push delivery failed with ${statusLabel}`), {
        status: result.status,
      }),
    );
  }

  async function recordDeliveryException(subscriptionId: string, error: unknown) {
    const code =
      typeof (error as { code?: unknown } | null)?.code === 'string'
        ? (error as { code: string }).code.slice(0, 64)
        : undefined;
    const safeError = Object.assign(new Error('Web Push delivery failed'), {
      ...(code ? { code } : {}),
    });
    await options.pool
      .query(
        `UPDATE push_subscriptions
         SET last_error = $3
         WHERE owner_id = $1 AND id = $2`,
        [options.ownerId, subscriptionId, code ? `Error ${code}` : 'Delivery failed'],
      )
      .catch(() => {});
    logFailure('web_push_delivery_failed', safeError);
  }

  return {
    async config(deviceSessionId) {
      if (!supported()) {
        return {
          supported: false,
          reason: unsupportedReason(),
          subscribed: false,
          showPreview: true,
          deviceId: deviceSessionId ?? null,
        };
      }
      const { publicKey } = await ensureVapidKeys();
      let row: { show_preview: boolean } | undefined;
      if (deviceSessionId) {
        const result = await options.pool.query<{ show_preview: boolean }>(
          `SELECT show_preview
           FROM push_subscriptions
           WHERE owner_id = $1 AND device_session_id = $2`,
          [options.ownerId, deviceSessionId],
        );
        row = result.rows[0];
      }
      return {
        supported: true,
        publicKey,
        subscribed: Boolean(row),
        showPreview: row?.show_preview ?? true,
        deviceId: deviceSessionId ?? null,
      };
    },

    async saveSubscription(deviceSessionId, input) {
      if (!supported()) throw httpError(unsupportedReason(), 400);
      let validatedUrl: URL;
      try {
        validatedUrl = await options.sender.validateEndpoint(input.endpoint);
      } catch (error) {
        if (error instanceof Error && !('statusCode' in error))
          throw Object.assign(error, { statusCode: 400 });
        throw error;
      }
      const p256dhBytes = decodePushKey(input.keys?.p256dh);
      if (!p256dhBytes || p256dhBytes.length !== 65 || p256dhBytes[0] !== 0x04)
        throw httpError('Invalid push subscription p256dh key.', 400);
      const authBytes = decodePushKey(input.keys?.auth);
      if (!authBytes || authBytes.length !== 16)
        throw httpError('Invalid push subscription auth key.', 400);
      const encryptionKey = await options.keyStore.getKey();
      const now = currentTime();
      const savedPreview = await transaction(async (client) => {
        const existing = await client.query<{ id: string; show_preview: boolean }>(
          `SELECT id, show_preview
           FROM push_subscriptions
           WHERE owner_id = $1 AND device_session_id = $2
           FOR UPDATE`,
          [options.ownerId, deviceSessionId],
        );
        const id = existing.rows[0]?.id ?? randomUUID();
        const showPreview = input.showPreview ?? existing.rows[0]?.show_preview ?? true;
        const ciphertext = sealVaultValue(
          encryptionKey,
          ['web-push-subscription', options.ownerId, id],
          JSON.stringify({ p256dh: input.keys.p256dh, auth: input.keys.auth }),
        );
        await client.query(
          `INSERT INTO push_subscriptions(
             id, owner_id, device_session_id, endpoint, keys_ciphertext, show_preview, created_at, updated_at, last_error
           )
           VALUES($1, $2, $3, $4, $5, $6, $7, $7, NULL)
           ON CONFLICT (owner_id, device_session_id) DO UPDATE SET
             id = EXCLUDED.id,
             endpoint = EXCLUDED.endpoint,
             keys_ciphertext = EXCLUDED.keys_ciphertext,
             show_preview = EXCLUDED.show_preview,
             updated_at = EXCLUDED.updated_at,
             last_error = NULL`,
          [id, options.ownerId, deviceSessionId, validatedUrl.href, ciphertext, showPreview, now],
        );
        return showPreview;
      }, options.pool);
      return { showPreview: savedPreview };
    },

    async updateSubscription(deviceSessionId, input) {
      const result = await options.pool.query(
        `UPDATE push_subscriptions
         SET show_preview = $3, updated_at = $4
         WHERE owner_id = $1 AND device_session_id = $2`,
        [options.ownerId, deviceSessionId, input.showPreview, currentTime()],
      );
      return (result.rowCount ?? 0) > 0;
    },

    async deleteSubscription(deviceSessionId) {
      await options.pool.query(
        `DELETE FROM push_subscriptions
         WHERE owner_id = $1 AND device_session_id = $2`,
        [options.ownerId, deviceSessionId],
      );
    },

    async sendTest(deviceSessionId) {
      if (!supported()) throw httpError(unsupportedReason(), 400);
      const result = await options.pool.query<{
        id: string;
        endpoint: string;
        keys_ciphertext: string;
      }>(
        `SELECT id, endpoint, keys_ciphertext
         FROM push_subscriptions
         WHERE owner_id = $1 AND device_session_id = $2`,
        [options.ownerId, deviceSessionId],
      );
      const sub = result.rows[0];
      if (!sub) throw httpError('Push notifications are not enabled on this device.', 404);
      const encryptionKey = await options.keyStore.getKey();
      const vapid = await ensureVapidKeys(encryptionKey);
      const keys = JSON.parse(
        openVaultValue(
          encryptionKey,
          ['web-push-subscription', options.ownerId, sub.id],
          sub.keys_ciphertext,
        ),
      ) as { p256dh: string; auth: string };
      const payload = JSON.stringify({
        title: 'Nod',
        body: 'Push notifications are active on this device.',
        route: '/settings/notifications',
        tag: 'nod-test',
      });
      const delivery = await options.sender.send({
        endpoint: sub.endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        vapidPublicKey: vapid.publicKey,
        vapidPrivateKey: vapid.privateKey,
        subject,
        payload,
        ttlSeconds: 300,
        urgency: 'high',
      });
      await recordDeliveryResult(sub.id, delivery);
      return delivery;
    },

    async notifyAssistantMessage(event) {
      if (!supported() || event.ownerId !== options.ownerId) return;
      const now = currentTime();
      const subscriptions = await options.pool.query<{
        id: string;
        endpoint: string;
        keys_ciphertext: string;
        show_preview: boolean;
      }>(
        `SELECT p.id, p.endpoint, p.keys_ciphertext, p.show_preview
         FROM push_subscriptions p
         JOIN device_sessions d
           ON d.id = p.device_session_id AND d.owner_id = p.owner_id
         WHERE p.owner_id = $1
           AND d.revoked_at IS NULL
           AND d.expires_at > $2`,
        [options.ownerId, now],
      );
      if (subscriptions.rows.length === 0) return;
      if (options.presence.isChatFocused(options.ownerId, event.botId)) return;

      try {
        const preferences = await options.pool.query<{
          quiet_hours_enabled: boolean;
          quiet_start: string;
          quiet_end: string;
          time_zone: string | null;
        }>(
          `SELECT quiet_hours_enabled, quiet_start, quiet_end, time_zone
           FROM preferences
           WHERE owner_id = $1`,
          [options.ownerId],
        );
        const prefRow = preferences.rows[0];
        if (prefRow && quietHoursActive(prefRow, now)) return;
      } catch (error) {
        if (!isUndefinedTable(error)) throw error;
      }

      let title = 'Nod';
      if (event.botId) {
        try {
          const bot = await options.pool.query<{ name: string }>(
            `SELECT name
             FROM bots
             WHERE id = $1 AND owner_id = $2`,
            [event.botId, options.ownerId],
          );
          if (bot.rows[0]?.name) title = bot.rows[0].name;
        } catch (error) {
          if (!isUndefinedTable(error)) throw error;
        }
      }

      let pendingApproval = false;
      try {
        const approval = await options.pool.query(
          `SELECT 1
           FROM approvals
           WHERE owner_id = $1
             AND status = 'pending'
             AND (confirmation_message_id = $2 OR turn_id = $3)
           LIMIT 1`,
          [options.ownerId, event.messageId, event.turnId ?? null],
        );
        pendingApproval = (approval.rowCount ?? 0) > 0;
      } catch (error) {
        if (!isUndefinedTable(error)) throw error;
      }

      const hasAnswerChoices =
        (Array.isArray(event.answerChoices) && event.answerChoices.length > 0) ||
        (typeof event.answerChoices === 'object' &&
          event.answerChoices !== null &&
          Array.isArray((event.answerChoices as { options?: unknown }).options) &&
          (event.answerChoices as { options: unknown[] }).options.length > 0);
      const needsReply =
        pendingApproval ||
        hasAnswerChoices ||
        ['payment', 'sign-in'].includes(event.presentation?.type ?? '');
      const urgency: 'normal' | 'high' = needsReply ? 'high' : 'normal';
      const genericLabel = needsReply
        ? pendingApproval
          ? 'Needs your approval'
          : 'Needs your reply'
        : event.streamId?.startsWith('task:')
          ? 'Task update'
          : 'New reply';

      const scrubbedText = redactSecretText(options.redactText(event.text));
      const scrubbedAttachments = (event.attachments ?? []).map((item) => ({
        name:
          typeof item.name === 'string'
            ? redactSecretText(options.redactText(item.name))
            : item.name,
      }));
      const preview = assistantNotificationPreview({
        text: scrubbedText,
        attachments: scrubbedAttachments,
      });

      const route = event.botId
        ? `/bot/${encodeURIComponent(event.botId)}?message=${encodeURIComponent(event.messageId)}`
        : `/?message=${encodeURIComponent(event.messageId)}`;
      const tag = event.botId ? `nod-bot-${event.botId}` : 'nod-main';
      const topic = pushTopic(event.botId);

      let unreadCount = 1;
      try {
        const countResult = await options.pool.query<{ count: number }>(
          `SELECT COUNT(*)::int AS count
           FROM approvals
           WHERE owner_id = $1 AND status = 'pending'`,
          [options.ownerId],
        );
        unreadCount = Math.max(1, Number(countResult.rows[0]?.count ?? 0));
      } catch {
        unreadCount = 1;
      }

      const encryptionKey = await options.keyStore.getKey();
      const vapid = await ensureVapidKeys(encryptionKey);

      await Promise.allSettled(
        subscriptions.rows.map(async (sub) => {
          try {
            const keys = JSON.parse(
              openVaultValue(
                encryptionKey,
                ['web-push-subscription', options.ownerId, sub.id],
                sub.keys_ciphertext,
              ),
            ) as { p256dh: string; auth: string };
            const payload = JSON.stringify({
              title,
              body: sub.show_preview ? preview : genericLabel,
              route,
              tag,
              unreadCount,
            });
            const delivery = await options.sender.send({
              endpoint: sub.endpoint,
              p256dh: keys.p256dh,
              auth: keys.auth,
              vapidPublicKey: vapid.publicKey,
              vapidPrivateKey: vapid.privateKey,
              subject,
              payload,
              ttlSeconds: 86_400,
              urgency,
              topic,
            });
            await recordDeliveryResult(sub.id, delivery);
          } catch (error) {
            await recordDeliveryException(sub.id, error);
          }
        }),
      );
    },
  };
}
