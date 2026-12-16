import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { IntegrationError } from './integration-connection.ts';

const selection = z
  .object({
    panelId: z.uuid(),
    threadId: z.uuid(),
    botId: z.uuid().optional(),
    pid: z.number().int().positive(),
    bundle: z.string().max(255),
    window: z.string().regex(/^[A-Za-z0-9:._-]{1,200}$/),
    mode: z.enum(['guide', 'act']),
    pictures: z.boolean(),
    pace: z.enum(['follow', 'fast']),
  })
  .strict();

type Selection = z.infer<typeof selection>;
type Session = Selection & {
  id: string;
  controller: AbortController;
  input: AbortController;
  revision: number;
  lastMessage?: string;
  expires: number;
  step?: string;
  lastView?: string;
};
type Scope = { threadId?: string; botId?: string; clientMessageId?: string };
const lifetime = 12_000;
const closed = () =>
  new IntegrationError('This live session ended. Start a new session in Nod.', 409);

export function createLiveDesktop(pool: Pool, ownerId: string) {
  let session: Session | undefined;
  let timer: NodeJS.Timeout | undefined;
  let generation = 0;
  let cancel: ((scope: { liveId: string; botId?: string }) => Promise<unknown>) | undefined;

  async function end(panelId?: string) {
    if (panelId && session && session.panelId !== panelId) return;
    generation++;
    if (!session) return;
    const { id, controller, botId } = session;
    session = undefined;
    clearTimeout(timer);
    controller.abort(closed());
    await cancel?.({ liveId: id, botId });
  }

  function renew(current: Session) {
    current.expires = Date.now() + lifetime;
    clearTimeout(timer);
    timer = setTimeout(() => void end(current.panelId).catch(() => {}), lifetime).unref();
  }

  function get(id: string) {
    if (!session || session.id !== id || Date.now() >= session.expires) throw closed();
    return session;
  }

  function intake(id: string, scope: Scope) {
    const current = get(id);
    if (scope.threadId !== current.threadId || scope.botId !== current.botId) throw closed();
    if (current.lastMessage !== scope.clientMessageId) {
      current.input.abort(
        new IntegrationError(
          'The owner sent a new instruction. Read it before taking another step.',
          409,
        ),
      );
      current.input = new AbortController();
      current.lastMessage = scope.clientMessageId;
      current.revision++;
    }
    return { id, signal: current.controller.signal };
  }

  function registerRoutes(
    app: FastifyInstance,
    verify: (target: Selection) => Promise<void>,
    stop: typeof cancel,
  ) {
    cancel = stop;
    app.addHook('preClose', async () => {
      await end();
    });
    app.post('/api/computer-use/live/start', async (request) => {
      const input = selection.parse(request.body);
      if (session) throw new IntegrationError('Stop the current live session first.', 409);
      const version = ++generation;
      const active = await pool.query(
        `SELECT 1 FROM threads t WHERE t.owner_id=$1 AND t.id=$2 AND t.archived_at IS NULL
         AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM bots b WHERE b.id=$3 AND b.owner_id=t.owner_id AND b.archived_at IS NULL))`,
        [ownerId, input.threadId, input.botId ?? null],
      );
      if (!active.rowCount)
        throw new IntegrationError('This chat is unavailable. Open the current chat.', 409);
      await verify(input);
      if (generation !== version) throw closed();
      session = {
        ...input,
        id: randomUUID(),
        controller: new AbortController(),
        input: new AbortController(),
        revision: 0,
        expires: 0,
      };
      renew(session);
      return { id: session.id };
    });
    app.post('/api/computer-use/live/pulse', async (request) => {
      const { id } = z.object({ id: z.uuid() }).strict().parse(request.body);
      const current = get(id);
      const { rows } = await pool.query(
        `SELECT u.status,u.waiting_reason AS waiting, m.text AS reply FROM threads t
         LEFT JOIN LATERAL (SELECT status,waiting_reason,id FROM turns WHERE owner_id=t.owner_id AND thread_id=t.id AND live_id=$3 AND (status<>'succeeded' OR started_at IS NOT NULL)
           ORDER BY (status='running') DESC,created_at DESC,id DESC LIMIT 1) u ON true
         LEFT JOIN LATERAL (SELECT left(text,2000) AS text FROM messages WHERE owner_id=t.owner_id AND thread_id=t.id
           AND turn_id=u.id AND hidden_at IS NULL AND role='assistant' ORDER BY created_at DESC,id DESC LIMIT 1) m ON true
         WHERE t.owner_id=$1 AND t.id=$2 AND t.archived_at IS NULL
           AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM bots b WHERE b.id=$4 AND b.owner_id=t.owner_id AND b.archived_at IS NULL))`,
        [ownerId, current.threadId, id, current.botId ?? null],
      );
      if (!rows.length) {
        if (session === current) await end(current.panelId);
        throw closed();
      }
      renew(get(id));
      return { ...rows[0], step: current.step };
    });
    app.post('/api/computer-use/live/stop', async (request) => {
      const { panelId } = z.object({ panelId: z.uuid() }).strict().parse(request.body);
      await end(panelId);
      return { ok: true };
    });
  }

  return { get, intake, end, registerRoutes };
}
