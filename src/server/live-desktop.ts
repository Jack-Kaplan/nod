import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { IntegrationError } from './integration-connection.ts';
import type { SpeechService } from './speech.ts';

const chat = z
  .object({
    panelId: z.uuid(),
    threadId: z.uuid(),
    botId: z.uuid().optional(),
  })
  .strict();

const selection = z.union([
  chat.extend({ mode: z.literal('talk') }),
  chat.extend({
    pid: z.number().int().positive(),
    bundle: z.string().max(255),
    window: z.string().regex(/^[A-Za-z0-9:._-]{1,200}$/),
    mode: z.enum(['guide', 'act']),
    pictures: z.boolean(),
    pace: z.enum(['follow', 'fast']),
  }),
]);

type Selection = z.infer<typeof selection>;
type Session = Selection & {
  id: string;
  controller: AbortController;
  input: AbortController;
  revision: number;
  lastMessage?: string;
  interrupted?: { text: string; revision: number };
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
  let startingPanelId: string | undefined;
  let timer: NodeJS.Timeout | undefined;
  let generation = 0;
  let cancel: ((scope: { liveId: string; botId?: string }) => Promise<unknown>) | undefined;

  async function end(panelId?: string) {
    if (panelId && (session ? session.panelId !== panelId : startingPanelId !== panelId)) return;
    generation++;
    startingPanelId = undefined;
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

  function setStep(id: string, value: string | undefined) {
    if (session && session.id === id) session.step = value;
  }

  function intake(id: string, scope: Scope) {
    const current = get(id);
    current.controller.signal.throwIfAborted();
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
      if (current.interrupted?.revision !== current.revision) current.interrupted = undefined;
    }
    return { id, signal: current.controller.signal };
  }

  function registerRoutes(
    app: FastifyInstance,
    verify: (target: Selection) => Promise<void>,
    stop: typeof cancel,
    speech?: Pick<SpeechService, 'configured' | 'synthesize'>,
  ) {
    cancel = stop;
    app.addHook('preClose', async () => {
      await end();
    });
    app.post('/api/computer-use/live/start', async (request) => {
      const input = selection.parse(request.body);
      if (session && Date.now() >= session.expires) await end(session.panelId);
      if (session) throw new IntegrationError('Stop the current live session first.', 409);
      const version = ++generation;
      startingPanelId = input.panelId;
      try {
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
      } finally {
        if (generation === version) startingPanelId = undefined;
      }
    });
    app.post('/api/computer-use/live/interrupt', async (request) => {
      const { id } = z.object({ id: z.uuid() }).strict().parse(request.body);
      const current = get(id);
      current.controller.signal.throwIfAborted();
      current.controller.abort(closed());
      current.step = undefined;
      current.revision++;
      try {
        await cancel?.({ liveId: id, botId: current.botId });
        const { rows } = await pool.query<{ text: string }>(
          `SELECT left(m.text, 2000) AS text FROM messages m
           JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
           WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND u.live_id=$4
             AND m.role='user' AND m.hidden_at IS NULL AND u.status='cancelled'`,
          [current.lastMessage ?? null, ownerId, current.threadId, id],
        );
        if (get(id) !== current) throw closed();
        current.interrupted = rows[0] && { text: rows[0].text, revision: current.revision + 1 };
        current.controller = new AbortController();
        current.input = new AbortController();
        renew(current);
        return { ok: true };
      } catch (cause) {
        if (session === current) await end(current.panelId);
        throw cause;
      }
    });
    app.post('/api/computer-use/live/pulse', async (request) => {
      const { id } = z.object({ id: z.uuid() }).strict().parse(request.body);
      const current = get(id);
      const { rows } = await pool.query<{
        turn_id: string | null;
        status: string | null;
        waiting: string | null;
        reply_id: string | null;
        reply: string | null;
        approval_id: string | null;
        approval_message_id: string | null;
        approval_question: string | null;
        approval_action: string | null;
        approval_decline: string | null;
      }>(
        `SELECT u.id AS turn_id, u.status, u.waiting_reason AS waiting,
           m.id AS reply_id, m.text AS reply,
           a.id AS approval_id, a.confirmation_message_id AS approval_message_id,
           COALESCE(a.card_question, cm.text, a.title) AS approval_question,
           a.action AS approval_action, a.decline AS approval_decline
         FROM threads t
         LEFT JOIN LATERAL (SELECT status,waiting_reason,id FROM turns WHERE owner_id=t.owner_id AND thread_id=t.id AND live_id=$3 AND (status<>'succeeded' OR started_at IS NOT NULL)
           ORDER BY (status='running') DESC,created_at DESC,id DESC LIMIT 1) u ON true
         LEFT JOIN LATERAL (SELECT id, left(text,2000) AS text FROM messages WHERE owner_id=t.owner_id AND thread_id=t.id
           AND turn_id=u.id AND hidden_at IS NULL AND role='assistant' ORDER BY created_at DESC,id DESC LIMIT 1) m ON true
         LEFT JOIN LATERAL (SELECT id,confirmation_message_id,card_question,title,action,decline FROM approvals
           WHERE owner_id=t.owner_id AND turn_id=u.id AND status='pending' ORDER BY created_at DESC LIMIT 1) a ON u.status='waiting' AND u.waiting_reason='approval'
         LEFT JOIN messages cm ON cm.id=a.confirmation_message_id AND cm.owner_id=t.owner_id
         WHERE t.owner_id=$1 AND t.id=$2 AND t.archived_at IS NULL
           AND ($4::uuid IS NULL OR EXISTS (SELECT 1 FROM bots b WHERE b.id=$4 AND b.owner_id=t.owner_id AND b.archived_at IS NULL))`,
        [ownerId, current.threadId, id, current.botId ?? null],
      );
      if (!rows.length) {
        if (session === current) await end(current.panelId);
        throw closed();
      }
      const { rows: history } = await pool.query<{
        id: string;
        role: 'user' | 'assistant';
        text: string;
      }>(
        `SELECT id, role, text FROM (
           SELECT m.id, m.role, left(m.text, 2000) AS text, m.created_at
           FROM messages m
           JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
           WHERE m.owner_id=$1 AND m.thread_id=$2 AND u.live_id=$3
             AND m.hidden_at IS NULL AND m.role IN ('user','assistant') AND length(trim(m.text)) > 0
           ORDER BY m.created_at DESC, m.id DESC LIMIT 20
         ) recent ORDER BY created_at ASC, id ASC`,
        [ownerId, current.threadId, id],
      );
      renew(get(id));
      const row = rows[0]!;
      return {
        turnId: row.turn_id,
        status: row.status,
        waiting: row.waiting,
        reply: row.reply,
        replyId: row.reply_id,
        step: row.status === 'running' ? current.step : undefined,
        approval:
          row.approval_id && row.approval_message_id
            ? {
                id: row.approval_id,
                messageId: row.approval_message_id,
                question: row.approval_question || 'Approve this step?',
                action: row.approval_action,
                decline: row.approval_decline,
              }
            : null,
        messages: history,
      };
    });
    app.post('/api/computer-use/live/speak', async (request, reply) => {
      if (!speech?.configured)
        return reply.code(409).send({ error: 'Set up a voice in Settings first.' });
      const { id, messageId } = z
        .object({ id: z.uuid(), messageId: z.uuid() })
        .strict()
        .parse(request.body);
      const current = get(id);
      const { rows } = await pool.query<{ text: string }>(
        `SELECT left(m.text, 2000) AS text FROM messages m
         JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
         WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND u.live_id=$4
           AND m.hidden_at IS NULL AND m.role='assistant'`,
        [messageId, ownerId, current.threadId, id],
      );
      const text = rows[0]?.text?.trim();
      if (!text) return reply.code(404).send({ error: 'That live reply is unavailable.' });
      const controller = new AbortController();
      const abort = () => controller.abort();
      reply.raw.once('close', abort);
      const signal = AbortSignal.any([controller.signal, current.controller.signal]);
      try {
        const audio = await speech.synthesize(text, signal);
        return reply.header('Cache-Control', 'no-store').type(audio.mimeType).send(audio.bytes);
      } finally {
        reply.raw.off('close', abort);
      }
    });
    app.post('/api/computer-use/live/stop', async (request) => {
      const { panelId } = z.object({ panelId: z.uuid() }).strict().parse(request.body);
      await end(panelId);
      return { ok: true };
    });
  }

  return { get, setStep, intake, end, registerRoutes };
}
