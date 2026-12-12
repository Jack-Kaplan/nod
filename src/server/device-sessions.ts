import { createHash, randomBytes, randomInt, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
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
      const now = currentTime();
      const expiresAt = new Date(now.getTime() + pairingDurationMs);
      const id = randomUUID();
      const qrToken = randomBytes(32).toString('base64url');
      const rawCode = generateShortCode();
      const shortCode = `${rawCode.slice(0, 4)}-${rawCode.slice(4)}`;
      await transaction(async (client) => {
        await client.query(
          `UPDATE pairing_codes
           SET consumed_at = $2
           WHERE owner_id = $1 AND consumed_at IS NULL`,
          [options.ownerId, now],
        );
        await client.query(
          `INSERT INTO pairing_codes(
             id, owner_id, qr_token_hash, short_code_hash, created_by_device_id, created_at, expires_at
           )
           VALUES($1, $2, $3, $4, $5, $6, $7)`,
          [
            id,
            options.ownerId,
            hashToken(qrToken),
            hashToken(rawCode),
            input.createdByDeviceId || null,
            now,
            expiresAt,
          ],
        );
      }, options.pool);
      return {
        url: `${input.publicOrigin.replace(/\/+$/, '')}/pair#${qrToken}`,
        shortCode,
        expiresAt: expiresAt.toISOString(),
      };
    },

    async redeemPairing(input) {
      const qrToken = typeof input.qrToken === 'string' ? input.qrToken.trim() : '';
      const hasShortCode = typeof input.shortCode === 'string';
      if (!qrToken && !hasShortCode) return null;
      return transaction(async (client) => {
        const now = currentTime();
        let matched = false;
        if (qrToken) {
          const consumed = await client.query<{ id: string }>(
            `UPDATE pairing_codes
             SET consumed_at = $3
             WHERE owner_id = $1
               AND qr_token_hash = $2
               AND consumed_at IS NULL
               AND expires_at > $3
               AND failed_attempts < $4
             RETURNING id`,
            [options.ownerId, hashToken(qrToken), now, maxPairingAttempts],
          );
          matched = (consumed.rowCount ?? 0) > 0;
        } else if (hasShortCode) {
          const normalized = normalizeShortCode(input.shortCode!);
          if (normalized.length === 8) {
            const consumed = await client.query<{ id: string }>(
              `UPDATE pairing_codes
               SET consumed_at = $3
               WHERE owner_id = $1
                 AND short_code_hash = $2
                 AND consumed_at IS NULL
                 AND expires_at > $3
                 AND failed_attempts < $4
               RETURNING id`,
              [options.ownerId, hashToken(normalized), now, maxPairingAttempts],
            );
            matched = (consumed.rowCount ?? 0) > 0;
          }
          if (!matched) {
            await client.query(
              `UPDATE pairing_codes
               SET failed_attempts = failed_attempts + 1,
                   consumed_at = CASE WHEN failed_attempts + 1 >= $3 THEN $2 ELSE consumed_at END
               WHERE owner_id = $1
                 AND consumed_at IS NULL
                 AND expires_at > $2`,
              [options.ownerId, now, maxPairingAttempts],
            );
            return null;
          }
        }
        if (!matched) return null;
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
      const now = currentTime();
      const revoked = await transaction(async (client) => {
        const updated = await client.query(
          `UPDATE device_sessions
           SET revoked_at = $3
           WHERE owner_id = $1 AND id = $2 AND revoked_at IS NULL`,
          [options.ownerId, deviceId, now],
        );
        await client.query(
          `DELETE FROM push_subscriptions
           WHERE owner_id = $1 AND device_session_id = $2`,
          [options.ownerId, deviceId],
        );
        return (updated.rowCount ?? 0) > 0;
      }, options.pool);
      lastSeen.delete(deviceId);
      return revoked;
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
           AND ((consumed_at IS NOT NULL AND consumed_at <= $2) OR expires_at <= $2)`,
        [options.ownerId, pairingCutoff],
      );
      const staleCutoff = now.getTime() - lastSeenThrottleMs;
      for (const [id, at] of lastSeen) {
        if (at <= staleCutoff) lastSeen.delete(id);
      }
    },
  };
}
