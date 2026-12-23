import type { Pool } from 'pg';
import { z } from 'zod';

type Queryable = Pick<Pool, 'query'>;

export interface ChatScope {
  chat: string | null;
  isolated: boolean;
  hidden: ReadonlySet<string>;
}

export async function chatScope(
  db: Queryable,
  ownerId: string,
  chat: string | null,
): Promise<ChatScope> {
  const { rows } = await db.query<{ id: string }>(
    'SELECT id FROM bots WHERE owner_id=$1 AND isolated',
    [ownerId],
  );
  const hidden = new Set(rows.map((row) => row.id));
  const isolated = chat !== null && hidden.delete(chat);
  return { chat, isolated, hidden };
}

export const sees = (scope: ChatScope, bot: string | null | undefined) =>
  (bot ?? null) === scope.chat || (!scope.isolated && !scope.hidden.has(bot ?? ''));

export function visibleChatSql(alias: string, scope: ChatScope) {
  const id = (value: string | null) => `'${z.uuid().parse(value)}'::uuid`;
  if (scope.isolated) return `${alias}.bot_id=${id(scope.chat)}`;
  const hidden = scope.hidden.size ? ` OR gone.id IN (${[...scope.hidden].map(id).join(',')})` : '';
  return `NOT EXISTS (SELECT 1 FROM bots gone WHERE gone.id=${alias}.bot_id AND gone.owner_id=${alias}.owner_id AND (gone.archived_at IS NOT NULL${hidden}))`;
}

export function assertReach(scope: ChatScope, bot: string | null) {
  if (sees(scope, bot)) return;
  throw Object.assign(
    new Error(
      scope.isolated
        ? 'You are isolated, so you can only manage your own work and settings.'
        : 'This bot is isolated. Only the owner can manage it, in its own chat or its settings.',
    ),
    { statusCode: 403, notRun: true },
  );
}
