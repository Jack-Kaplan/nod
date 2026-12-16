import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import type { DeviceListResponse, PairedDevice, PairingCodeResponse } from '../shared/devices.ts';
import { transaction } from './transaction.ts';

const sessionDurationMs = 400 * 24 * 60 * 60 * 1000;
const pairingDurationMs = 2 * 60 * 1000;
const pairingPruneAgeMs = 60 * 60 * 1000;
const lastSeenThrottleMs = 5 * 60 * 1000;
const maxPairingAttempts = 5;
const maxLabelLength = 80;
const pairingAlphabet = 'ABCDEFGHJKMNPQRSTVWXYZ23456789';

export function hashToken(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function normalizeShortCode(value: string): string {
  return value.toUpperCase().replace(/[\s-]+/g, '');
}

export function deriveDeviceLabel(userAgent?: string, standalone?: boolean): string {
  const ua = typeof userAgent === 'string' ? userAgent : '';
  const os = /iPad/i.test(ua)
    ? 'iPad'
    : /iPhone|iPod/i.test(ua)
      ? 'iPhone'
      : /Android/i.test(ua)
        ? 'Android'
        : /Macintosh|Mac OS X|macOS/i.test(ua)
          ? 'macOS'
          : /Windows/i.test(ua)
            ? 'Windows'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'Unknown device';
  if (standalone) return `${os} · Nod app`;
  const browser = /Edg(?:A|iOS)?\//i.test(ua)
    ? 'Edge'
    : /(?:Firefox|FxiOS)\//i.test(ua)
      ? 'Firefox'
      : /(?:Chrome|CriOS)\//i.test(ua)
        ? 'Chrome'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${os} · ${browser}`;
}

function sanitizeLabel(input: { label?: string; userAgent?: string; standalone?: boolean }) {
  if (typeof input.label === 'string') {
    const cleaned = input.label
      .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLabelLength)
      .trim();
    if (cleaned) return cleaned;
  }
  return deriveDeviceLabel(input.userAgent, input.standalone);
}

function toIso(value: Date | string) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function generateShortCode() {
  let raw = '';
  for (let i = 0; i < 8; i++) raw += pairingAlphabet[randomInt(pairingAlphabet.length)];
  return raw;
}

export interface DeviceSessions {
  masterTokenHash: string;
  issue(input: {
    label?: string;
    userAgent?: string;
    standalone?: boolean;
  }): Promise<{ id: string; token: string; label: string; expiresAt: string }>;
  verify(token: string): Promise<{ id: string; label: string } | null>;
  createPairing(input: {
    createdByDeviceId?: string;
    publicOrigin: string;
  }): Promise<PairingCodeResponse>;
  redeemPairing(input: {
    qrToken?: string;
    shortCode?: string;
    label?: string;
    userAgent?: string;
    standalone?: boolean;
  }): Promise<{ id: string; token: string; label: string } | null>;
  list(currentDeviceId?: string): Promise<DeviceListResponse>;
  revoke(deviceId: string): Promise<boolean>;
  pruneStale(): Promise<void>;
}

export function createDeviceSessions(options: {
  pool: Pool;
  ownerId: string;
  masterKey: string;
  now?: () => Date;
}): DeviceSessions {
  const masterTokenHash = hashToken(options.masterKey);
  const currentTime = () => options.now?.() ?? new Date();
  const lastSeen = new Map<string, number>();

  async function lockIssuer(client: PoolClient, deviceId?: string | null) {
    if (deviceId == null) return true;
    const result = await client.query<{ expires_at: Date }>(
      `SELECT expires_at FROM device_sessions
       WHERE owner_id = $1 AND id = $2 AND master_token_hash = $3 AND revoked_at IS NULL
       FOR SHARE`,
      [options.ownerId, deviceId, masterTokenHash],
    );
    const issuer = result.rows[0];
    return issuer !== undefined && issuer.expires_at > currentTime();
  }

  return {
    masterTokenHash,

    async issue(input) {
      const id = randomUUID();
      const token = randomBytes(32).toString('base64url');
      const label = sanitizeLabel(input);
      const now = currentTime();
      const expiresAt = new Date(now.getTime() + sessionDurationMs);
      await options.pool.query(
        `INSERT INTO device_sessions(
           id, owner_id, token_hash, master_token_hash, label, created_at, last_seen_at, expires_at
         )
         VALUES($1, $2, $3, $4, $5, $6, $6, $7)`,
        [id, options.ownerId, hashToken(token), masterTokenHash, label, now, expiresAt],
      );
      return { id, token, label, expiresAt: expiresAt.toISOString() };
    },

    async verify(token) {
      if (!token) return null;
      const now = currentTime();
      const result = await options.pool.query<{ id: string; label: string }>(
        `SELECT id, label
         FROM device_sessions
         WHERE owner_id = $1
           AND token_hash = $2
           AND master_token_hash = $3
           AND revoked_at IS NULL
           AND expires_at > $4`,
        [options.ownerId, hashToken(token), masterTokenHash, now],
      );
      const row = result.rows[0];
      if (!row) return null;
      const nowMs = now.getTime();
      const previous = lastSeen.get(row.id);
      if (previous === undefined || nowMs - previous >= lastSeenThrottleMs) {
        lastSeen.delete(row.id);
        lastSeen.set(row.id, nowMs);
        if (lastSeen.size > 1000) lastSeen.delete(lastSeen.keys().next().value!);
        void options.pool
          .query(
            `UPDATE device_sessions
             SET last_seen_at = $3
             WHERE owner_id = $1 AND id = $2 AND revoked_at IS NULL`,
            [options.ownerId, row.id, now],
          )
          .catch(() => {});
      }
      return { id: row.id, label: row.label };
    },

    async createPairing(input) {
      return transaction(async (client) => {
        if (!(await lockIssuer(client, input.createdByDeviceId)))
          throw Object.assign(new Error('This device session is no longer active.'), {
            statusCode: 401,
          });
        const now = currentTime();
        const expiresAt = new Date(now.getTime() + pairingDurationMs);
        const qrToken = randomBytes(32).toString('base64url');
        const rawCode = generateShortCode();
        await client.query(
          `INSERT INTO pairing_codes(
             id, owner_id, master_token_hash, qr_token_hash, short_code_hash, created_by_device_id, created_at, expires_at
           )
           VALUES($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (owner_id) WHERE consumed_at IS NULL DO UPDATE SET
             id = EXCLUDED.id, master_token_hash = EXCLUDED.master_token_hash,
             qr_token_hash = EXCLUDED.qr_token_hash, short_code_hash = EXCLUDED.short_code_hash,
             created_by_device_id = EXCLUDED.created_by_device_id, failed_attempts = 0,
             created_at = EXCLUDED.created_at, expires_at = EXCLUDED.expires_at`,
          [
            randomUUID(),
            options.ownerId,
            masterTokenHash,
            hashToken(qrToken),
            hashToken(rawCode),
            input.createdByDeviceId ?? null,
            now,
            expiresAt,
          ],
        );
        return {
          url: `${input.publicOrigin.replace(/\/+$/, '')}/pair#${qrToken}`,
          shortCode: `${rawCode.slice(0, 4)}-${rawCode.slice(4)}`,
          expiresAt: expiresAt.toISOString(),
        };
      }, options.pool);
    },

    async redeemPairing(input) {
      const qrToken = typeof input.qrToken === 'string' ? input.qrToken.trim() : '';
      const shortCode =
        typeof input.shortCode === 'string' ? normalizeShortCode(input.shortCode) : '';
      if (!qrToken && shortCode.length !== 8) return null;
      return transaction(async (client) => {
        const pending = await client.query<{ id: string; created_by_device_id: string | null }>(
          `SELECT id, created_by_device_id FROM pairing_codes
           WHERE owner_id = $1 AND master_token_hash = $2 AND consumed_at IS NULL`,
          [options.ownerId, masterTokenHash],
        );
        const pairing = pending.rows[0];
        if (!pairing || !(await lockIssuer(client, pairing.created_by_device_id))) return null;
        const now = currentTime();
        const consumed = await client.query(
          `UPDATE pairing_codes SET consumed_at = $3
           WHERE owner_id = $1 AND id = $2 AND consumed_at IS NULL AND expires_at > $3
             AND (qr_token_hash = $4 OR (short_code_hash = $5 AND failed_attempts < $6))`,
          [
            options.ownerId,
            pairing.id,
            now,
            qrToken ? hashToken(qrToken) : null,
            qrToken ? null : hashToken(shortCode),
            maxPairingAttempts,
          ],
        );
        if (!consumed.rowCount) {
          if (!qrToken)
            await client.query(
              `UPDATE pairing_codes
               SET failed_attempts = failed_attempts + 1
               WHERE owner_id = $1 AND id = $2 AND consumed_at IS NULL
                 AND expires_at > $3 AND failed_attempts < $4`,
              [options.ownerId, pairing.id, now, maxPairingAttempts],
            );
          return null;
        }
        const id = randomUUID();
        const token = randomBytes(32).toString('base64url');
        const label = sanitizeLabel(input);
        const expiresAt = new Date(now.getTime() + sessionDurationMs);
        await client.query(
          `INSERT INTO device_sessions(
             id, owner_id, token_hash, master_token_hash, label, created_at, last_seen_at, expires_at
           )
           VALUES($1, $2, $3, $4, $5, $6, $6, $7)`,
          [id, options.ownerId, hashToken(token), masterTokenHash, label, now, expiresAt],
        );
        return { id, token, label };
      }, options.pool);
    },

    async list(currentDeviceId) {
      const now = currentTime();
      const result = await options.pool.query<{
        id: string;
        label: string;
        created_at: Date | string;
        last_seen_at: Date | string;
        push_enabled: boolean;
        show_preview: boolean;
      }>(
        `SELECT d.id, d.label, d.created_at, d.last_seen_at,
                (p.id IS NOT NULL) AS push_enabled,
                COALESCE(p.show_preview, true) AS show_preview
         FROM device_sessions d
         LEFT JOIN push_subscriptions p
           ON p.device_session_id = d.id AND p.owner_id = d.owner_id
         WHERE d.owner_id = $1
           AND d.master_token_hash = $2
           AND d.revoked_at IS NULL
           AND d.expires_at > $3
         ORDER BY d.last_seen_at DESC, d.created_at DESC`,
        [options.ownerId, masterTokenHash, now],
      );
      const devices: PairedDevice[] = result.rows.map((row) => ({
        id: row.id,
        label: row.label,
        createdAt: toIso(row.created_at),
        lastSeenAt: toIso(row.last_seen_at),
        pushEnabled: Boolean(row.push_enabled),
        showPreview: Boolean(row.show_preview),
      }));
      return { currentDeviceId: currentDeviceId ?? null, devices };
    },

    async revoke(deviceId) {
      const revoked = await options.pool.query(
        `DELETE FROM device_sessions
         WHERE owner_id = $1 AND id = $2 AND master_token_hash = $3 AND revoked_at IS NULL`,
        [options.ownerId, deviceId, masterTokenHash],
      );
      lastSeen.delete(deviceId);
      return revoked.rowCount === 1;
    },

    async pruneStale() {
      const now = currentTime();
      const pairingCutoff = new Date(now.getTime() - pairingPruneAgeMs);
      await options.pool.query(
        `DELETE FROM device_sessions
         WHERE owner_id = $1
           AND (master_token_hash <> $2 OR revoked_at IS NOT NULL OR expires_at <= $3)`,
        [options.ownerId, masterTokenHash, now],
      );
      await options.pool.query(
        `DELETE FROM pairing_codes
         WHERE owner_id = $1
           AND (master_token_hash <> $2 OR consumed_at <= $3 OR expires_at <= $3)`,
        [options.ownerId, masterTokenHash, pairingCutoff],
      );
      const staleCutoff = now.getTime() - lastSeenThrottleMs;
      for (const [id, at] of lastSeen) {
        if (at <= staleCutoff) lastSeen.delete(id);
      }
    },
  };
}
