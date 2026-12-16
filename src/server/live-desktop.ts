import { PassThrough } from 'node:stream';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import { IntegrationError } from './integration-connection.ts';
import { createLiveConversation, type LiveServices } from './live-conversation.ts';
import { captureSpeech } from './live-audio.ts';
import { NoSpeechError } from '../ports/speech.ts';
import { SpeechSetupError, type SpeechService } from './speech.ts';

export type LiveSpeech = Pick<SpeechService, 'configured' | 'synthesize'> &
  Partial<
    Pick<
      SpeechService,
      'streamingConfigured' | 'streamTranscribe' | 'transcriptionConfigured' | 'transcribe'
    >
  >;

const chat = z
  .object({
    panelId: z.uuid(),
    realtime: z.boolean().optional(),
    continuous: z.enum(['google', 'openai']).optional(),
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
  chat.extend({
    mode: z.literal('computer'),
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
  channel?: ReturnType<typeof createLiveConversation>;
  answer?: { message: string; text: string };
  lastMessage?: string;
  capture?: ReturnType<typeof captureSpeech>;
  interrupted?: { text: string; revision: number };
  acted?: boolean;
  spoke?: string;
  heard?: number;
  settled?: Promise<void>;
  hold?: { message: string; at: number; released: Promise<void>; release(): void };
  expires: number;
  step?: string;
  lastView?: string;
  front?: { pid: number; window: string };
};
type Scope = { threadId?: string; botId?: string; clientMessageId?: string };
const lifetime = 12_000;
const sameBreath = 1_500;
const closed = () =>
  new IntegrationError('This live session ended. Start a new session in Nod.', 409);

export function createLiveDesktop(pool: Pool, ownerId: string) {
  let session: Session | undefined;
  let voice: LiveSpeech | undefined;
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
    session.channel?.close();
    session.hold?.release();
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

  function whole(id: string) {
    return session?.id === id && session.mode === 'computer' && Date.now() < session.expires;
  }

  function setStep(id: string, value: string | undefined, acting = false) {
    if (!session || session.id !== id) return;
    session.step = value;
    if (acting) session.acted = true;
  }

  function hold(current: Session, message: string) {
    if (current.capture && current.capture.message !== message) {
      current.capture.cancel();
      current.capture = undefined;
    }
    const previous = current.hold;
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const timer = setTimeout(() => resume(current, message), 100_000).unref();
    current.hold = {
      message,
      at: Date.now(),
      released,
      release() {
        clearTimeout(timer);
        release();
      },
    };
    previous?.release();
  }

  function resume(current: Session, message?: string) {
    if (!current.hold || current.hold.message !== message) return;
    current.hold.release();
    current.hold = undefined;
  }

  async function resumed(id: string, signal: AbortSignal) {
    for (let current = get(id); current.hold; current = get(id)) {
      const { released } = current.hold;
      await new Promise<void>((resolve, reject) => {
        const stop = () => reject(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        void released.then(() => {
          signal.removeEventListener('abort', stop);
          resolve();
        });
        if (signal.aborted) stop();
      });
    }
  }

  function intake(id: string, scope: Scope, spoken = false) {
    const current = get(id);
    current.controller.signal.throwIfAborted();
    if (scope.threadId !== current.threadId || scope.botId !== current.botId) throw closed();
    const message = scope.clientMessageId;
    const accept = () => {
      if (current.lastMessage === message) return;
      current.input.abort(
        new IntegrationError(
          'The owner sent a new instruction. Read it before taking another step.',
          409,
        ),
      );
      current.input = new AbortController();
      current.lastMessage = message;
      current.revision++;
      current.acted = false;
      if (current.interrupted?.revision !== current.revision) current.interrupted = undefined;
    };
    if (!spoken) accept();
    const arrived = Date.now();
    const held = spoken && current.hold?.message === message ? current.hold?.at : undefined;
    const earlier = current.settled;
    let done = () => {};
    if (spoken) {
      current.spoke = message;
      current.settled = new Promise<void>((resolve) => {
        done = resolve;
      });
    }
    const capture = current.capture;
    if (capture && capture.message !== message) {
      capture.cancel();
      current.capture = undefined;
    }
    const listen: SpeechService['transcribe'] = async (audio, signal, report) => {
      if (!current.realtime && !current.continuous) {
        if (!voice?.transcribe || !voice.transcriptionConfigured) throw new SpeechSetupError();
        return voice.transcribe(audio, signal, report);
      }
      if (!signal || !capture || current.capture !== capture || capture.message !== message)
        throw new IntegrationError('The live audio stream ended. Speak again.', 409);
      current.capture = undefined;
      const text = await capture.finish(audio, signal, report);
      if (!current.continuous || !text) return text;
      signal.throwIfAborted();
      if (!current.channel || get(id) !== current) throw closed();
      const reply = current.channel.take(capture.message);
      if (reply.answer !== null) {
        current.answer = { message: reply.message, text: reply.answer };
        return text;
      }
      if (current.mode === 'talk' || !voice?.transcribe)
        throw new IntegrationError('Set up speech recognition for computer requests.', 409);
      return voice.transcribe(audio, signal, report);
    };
    const finish: SpeechService['transcribe'] = async (audio, signal, report) => {
      try {
        const text = await listen(audio, signal, report).catch((error: unknown) => {
          if (error instanceof NoSpeechError) return '';
          throw error;
        });
        if (!text) return '';
        await earlier;
        signal?.throwIfAborted();
        if (get(id) !== current) throw closed();
        await cancel?.({ liveId: id, botId: current.botId });
        const { rows } = await pool.query<{ text: string }>(
          `SELECT left(m.text, 2000) AS text FROM messages m
           JOIN turns u ON u.id=m.turn_id AND u.owner_id=m.owner_id
           WHERE m.id=$1 AND m.owner_id=$2 AND m.thread_id=$3 AND u.live_id=$4
             AND m.role='user' AND m.hidden_at IS NULL AND u.status='cancelled'`,
          [current.lastMessage ?? null, ownerId, current.threadId, id],
        );
        if (get(id) !== current) throw closed();
        const joins = held !== undefined && held - (current.heard ?? 0) < sameBreath;
        const unstarted = joins && !current.acted ? rows[0]?.text : undefined;
        current.step = undefined;
        accept();
        current.heard = arrived;
        current.interrupted =
          unstarted === undefined && rows[0]
            ? { text: rows[0].text, revision: current.revision }
            : undefined;
        live.signal = AbortSignal.any([current.controller.signal, current.input.signal]);
        return unstarted === undefined ? text : `${unstarted} ${text}`;
      } finally {
        resume(current, message);
      }
    };
    const live = {
      id,
      signal: spoken
        ? current.controller.signal
        : AbortSignal.any([current.controller.signal, current.input.signal]),
      continuous: Boolean(current.continuous),
      finish: spoken ? finish : undefined,
      done,
    };
    return live;
  }

  function registerRoutes(
    app: FastifyInstance,
    verify: (target: Selection) => Promise<void>,
    stop: typeof cancel,
    speech?: LiveSpeech,
    services?: LiveServices,
    frame?: (
      target: Exclude<Session, { mode: 'talk' }>,
      signal: AbortSignal,
    ) => Promise<string | undefined>,
  ) {
    voice = speech;
    cancel = stop;
    app.addHook('preClose', async () => {
      await end();
    });
    app.post('/api/computer-use/live/start', async (request) => {
      const input = selection.parse(request.body);
      if (input.continuous) {
        if (
          input.realtime ||
          !services?.providers.some((p) => p.id === input.continuous && p.configured())
        )
          throw new IntegrationError('Select a connected live voice provider.', 409);
        if (input.mode !== 'talk' && input.mode !== 'computer' && (!input.pictures || !frame))
          throw new IntegrationError('Allow window pictures first.', 409);
        if ((input.mode === 'act' || input.mode === 'computer') && !speech?.transcriptionConfigured)
          throw new IntegrationError('Set up speech recognition for computer requests.', 409);
      }
      if (input.realtime && !speech?.streamingConfigured)
        throw new IntegrationError(
          'Live transcription is unavailable. Check the voice settings.',
          409,
        );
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
    app.post('/api/computer-use/live/connect', async (request, reply) => {
      const { id } = z.object({ id: z.uuid() }).strict().parse(request.body);
      const current = get(id);
      const provider = services?.providers.find((p) => p.id === current.continuous);
      if (!services || !provider?.configured())
        throw new IntegrationError('Continuous voice is off.', 409);
      const bot = current.botId
        ? (
            await pool.query<{ name: string; job: string; instructions: string }>(
              'SELECT name,job,instructions FROM bots WHERE owner_id=$1 AND id=$2 AND archived_at IS NULL',
              [ownerId, current.botId],
            )
          ).rows[0]
        : undefined;
      if (get(id) !== current || (current.botId && !bot) || reply.raw.destroyed) throw closed();
      if (current.channel && !current.channel.signal.aborted)
        throw new IntegrationError('This live voice session is connected.', 409);
      const persona = bot
        ? [bot.name, bot.job, bot.instructions].filter(Boolean).join('\n').slice(0, 8000)
        : '';
      const link = createLiveConversation(
        services,
        provider,
        persona,
        current.mode !== 'talk' && current.pictures && frame
          ? (signal) => frame(current, signal)
          : undefined,
        current.mode === 'computer',
      );
      current.channel = link;
      reply.raw.once('close', () => {
        link.close();
        if (current.channel === link) {
          current.capture?.cancel();
          current.capture = undefined;
          current.channel = undefined;
        }
      });
      void link.start();
      return reply
        .header('Cache-Control', 'no-store')
        .type('application/x-ndjson')
        .send(link.stream);
    });
    app.post(
      '/api/computer-use/live/audio',
      { config: { rateLimit: { max: 700, timeWindow: '1 minute' } }, bodyLimit: 32_768 },
      async (request) => {
        const { id, clientMessageId, offset, pcm } = z
          .object({
            id: z.uuid(),
            clientMessageId: z.uuid(),
            offset: z.number().int().nonnegative(),
            pcm: z.string().min(4).max(22_000).base64().nullable(),
          })
          .strict()
          .parse(request.body);
        const current = get(id);
        current.controller.signal.throwIfAborted();
        if (pcm === null) {
          if (current.capture?.message === clientMessageId) {
            current.capture.cancel();
            current.capture = undefined;
          }
          resume(current, clientMessageId);
          return { ok: true };
        }
        const transcribe = current.continuous
          ? current.channel?.transcribe(clientMessageId)
          : current.realtime && speech?.streamingConfigured
            ? speech.streamTranscribe
            : undefined;
        if (
          !transcribe ||
          current.lastMessage === clientMessageId ||
          current.spoke === clientMessageId
        )
          throw new IntegrationError('This session does not accept streamed audio.', 409);
        const bytes = Buffer.from(pcm, 'base64');
        if (!bytes.length || bytes.length % 640)
          throw new IntegrationError('Invalid live audio frame.', 400);
        if (!current.capture) {
          if (offset !== 0)
            throw new IntegrationError('The start of the recording is missing.', 409);
          current.capture = captureSpeech(clientMessageId, transcribe, current.controller.signal);
        }
        if (current.capture.message !== clientMessageId)
          throw new IntegrationError('Finish the current recording first.', 409);
        await current.capture.write(offset, bytes);
        return { ok: true };
      },
    );
    app.post('/api/computer-use/live/hold', async (request) => {
      const { id, clientMessageId } = z
        .object({ id: z.uuid(), clientMessageId: z.uuid() })
        .strict()
        .parse(request.body);
      const current = get(id);
      current.controller.signal.throwIfAborted();
      hold(current, clientMessageId);
      return { ok: true };
    });
    app.post('/api/computer-use/live/pulse', async (request) => {
      const { id } = z.object({ id: z.uuid() }).strict().parse(request.body);
      const current = get(id);
      const { rows } = await pool.query<{
        turn_id: string | null;
        message_id: string | null;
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
        `SELECT u.id AS turn_id, u.message_id,u.status, u.waiting_reason AS waiting,
           m.id AS reply_id, m.text AS reply,
           a.id AS approval_id, a.confirmation_message_id AS approval_message_id,
           COALESCE(a.card_question, cm.text, a.title) AS approval_question,
           a.action AS approval_action, a.decline AS approval_decline
         FROM threads t
         LEFT JOIN LATERAL (SELECT status,waiting_reason,id,message_id FROM turns WHERE owner_id=t.owner_id AND thread_id=t.id AND live_id=$3 AND (status<>'succeeded' OR started_at IS NOT NULL)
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
        direct: Boolean(current.answer && current.answer.message === row.message_id),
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
      const { id, messageId, stream } = z
        .object({ id: z.uuid(), messageId: z.uuid(), stream: z.boolean().optional() })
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
      const signal = AbortSignal.any([
        controller.signal,
        current.controller.signal,
        current.input.signal,
      ]);
      let output: PassThrough | undefined;
      const onPcm = async (chunk: Uint8Array) => {
        signal.throwIfAborted();
        if (!output) {
          output = new PassThrough();
          reply.type('audio/pcm').send(output);
        }
        if (!output.write(chunk)) await once(output, 'drain', { signal });
      };
      reply.header('Cache-Control', 'no-store');
      try {
        const audio = await speech.synthesize(text, signal, stream ? { onPcm } : undefined);
        if (!output) return reply.type(audio.mimeType).send(audio.bytes);
        output.end();
        return reply;
      } catch (cause) {
        if (!output) throw cause;
        output.destroy(new Error('The speech stream stopped.'));
        return reply;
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

  return { get, whole, setStep, resumed, intake, end, registerRoutes };
}
