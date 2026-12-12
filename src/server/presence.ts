import type { PresenceReport } from '../shared/devices.ts';

interface PresenceEntry {
  botId: string | null;
  updatedAt: number;
}

export interface PresenceTracker {
  report(ownerId: string, input: PresenceReport): void;
  isChatFocused(ownerId: string, botId?: string | null): boolean;
  clear(ownerId?: string): void;
}

export function createPresenceTracker(options?: {
  ttlMs?: number;
  maxEntriesPerOwner?: number;
  now?: () => number;
}): PresenceTracker {
  const ttlMs = options?.ttlMs ?? 35_000;
  const maxEntriesPerOwner = Math.max(1, options?.maxEntriesPerOwner ?? 32);
  const now = () => options?.now?.() ?? Date.now();
  const owners = new Map<string, Map<string, PresenceEntry>>();

  function prune(ownerId: string, timestamp: number) {
    const entries = owners.get(ownerId);
    if (!entries) return null;
    for (const [clientId, entry] of entries) {
      if (timestamp - entry.updatedAt >= ttlMs) entries.delete(clientId);
    }
    if (entries.size === 0) {
      owners.delete(ownerId);
      return null;
    }
    return entries;
  }

  return {
    report(ownerId, input) {
      if (!ownerId || !input.clientId) return;
      const timestamp = now();
      let entries = prune(ownerId, timestamp);
      if (!input.visible || !input.focused) {
        if (!entries) return;
        entries.delete(input.clientId);
        if (entries.size === 0) owners.delete(ownerId);
        return;
      }
      if (!entries) {
        entries = new Map();
        owners.set(ownerId, entries);
      }
      entries.delete(input.clientId);
      entries.set(input.clientId, { botId: input.botId ?? null, updatedAt: timestamp });
      while (entries.size > maxEntriesPerOwner) {
        let oldestKey: string | undefined;
        let oldestTime = Infinity;
        for (const [key, entry] of entries) {
          if (entry.updatedAt < oldestTime) {
            oldestTime = entry.updatedAt;
            oldestKey = key;
          }
        }
        if (oldestKey === undefined) break;
        entries.delete(oldestKey);
      }
    },

    isChatFocused(ownerId, botId) {
      const entries = prune(ownerId, now());
      if (!entries) return false;
      const target = botId ?? null;
      for (const entry of entries.values()) {
        if (entry.botId === target) return true;
      }
      return false;
    },

    clear(ownerId) {
      if (ownerId === undefined) owners.clear();
      else owners.delete(ownerId);
    },
  };
}
