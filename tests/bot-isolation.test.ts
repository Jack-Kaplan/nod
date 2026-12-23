import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import type { WorkspaceBot } from '../src/ports/computer.ts';
import type { Bot } from '../src/shared/bots.ts';
import { createIntegrationFixture } from '../scripts/e2e-fixtures.ts';
import { accessCookie, accessKey } from '../src/server/access.ts';
import { fakeComputer, fakeWorkspace } from './runtime-fixtures.ts';

type Step = { tool: string; args: Record<string, unknown> };
type Numbered = { m: number; text: string };

test(
  'an isolated bot shares no memory, skills, history, work or settings with other chats',
  { skip: !process.env.TEST_DATABASE_URL, timeout: 120_000 },
  async (t) => {
    const suffix = randomUUID().replaceAll('-', '').slice(0, 16);
    const schema = `test_isolation_${suffix}`;
    const bossSchema = `test_isolation_boss_${suffix}`;
    const admin = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
    await admin.query(`CREATE SCHEMA ${schema}`);
    t.after(async () => {
      await admin.query(
        `DROP SCHEMA IF EXISTS ${bossSchema} CASCADE; DROP SCHEMA ${schema} CASCADE`,
      );
      await admin.end();
    });
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.searchParams.set('options', `-c search_path=${schema}`);
    process.env.DATABASE_URL = url.href;
    process.env.PGBOSS_SCHEMA = bossSchema;
    const root = await mkdtemp(join(tmpdir(), 'nod-test-isolation-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    process.env.NOD_DATA_ROOT = root;
    const { createApplication } = await import('../src/server/composition.ts');
    const { createMemoryLearning } = await import('../src/server/memory-learning.ts');
    const { pool } = await import('../src/server/db.ts');
    const { dataRoot, port, ownerId } = await import('../src/server/config.ts');

    const plans = new Map<string, Step[]>();
    const seen = new Map<string, string[]>();
    const curated: string[] = [];
    const answered: unknown[] = [];
    const moves: Array<{ bot: WorkspaceBot; uploads: string[] }> = [];
    const add = (message: Numbered) => ({
      op: 'add',
      area: 'about',
      slug: `canary-${message.text.match(/zebra-(\w+)/)?.[1] ?? 'none'}`,
      text: message.text,
      m: [message.m],
      quote: message.text,
      sensitive: false,
    });
    const curator = {
      id: 'fixture',
      configured: true,
      curate: async ({ task, input }: { task: string; input: unknown }) => {
        const value = input as Record<string, any>;
        if (task === 'remember') {
          answered.push(value.answers);
          return { ops: [add(value.current)] };
        }
        if (task === 'skill') return { skill: value.draft };
        if (task === 'reflect') {
          curated.push(JSON.stringify(value));
          return { ops: value.messages.map(add) };
        }
        return task === 'review' && 'action' in value
          ? { run: true, source: `message:${(value.userMessages?.length ?? 1) - 1}`, terms: [] }
          : {};
      },
    };
    const application = await createApplication(
      {
        agent: {
          async open(options) {
            let first = true;
            return {
              resumed: false,
              abort() {},
              dispose() {},
              async prompt(text) {
                const input = first && text.split('Request data (JSON):\n')[1]?.split('\n')[0];
                first = false;
                const request = input ? String(JSON.parse(input).currentInstruction) : '';
                const log = [options.ownerContext ?? '', text];
                for (const step of plans.get(request) ?? [])
                  log.push(
                    await options.tools
                      .find((tool) => tool.name === step.tool)!
                      .execute(step.args)
                      .then(
                        (result) => `${JSON.stringify(step)} => ${JSON.stringify(result)}`,
                        (error) => `${JSON.stringify(step)} refused: ${error.message}`,
                      ),
                  );
                if (request) seen.set(request, log);
                options.onEvent({ type: 'final', text: request ? 'Done.' : 'NO_REPLY' });
              },
            };
          },
          dispose() {},
        },
        computer: fakeComputer(),
        workspace: fakeWorkspace({
          isolateBot: async (_thread, bot, uploads) => {
            moves.push({ bot, uploads });
          },
        }),
        integrations: createIntegrationFixture('http://localhost:4320').provider,
        memoryCurator: curator,
        speech: {
          id: 'fixture',
          configured: false,
          synthesize: async () => {
            throw new Error('Speech is off.');
          },
        },
        keyStore: { id: 'fixture', configured: true, getKey: async () => Buffer.alloc(32, 7) },
        model: { provider: 'fixture', name: 'fixture', configured: true },
      },
      { channels: false },
    );
    const call = async (
      method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
      path: string,
      payload?: object,
    ) =>
      application.app.inject({
        method,
        url: path,
        headers: {
          host: `localhost:${port}`,
          origin: `http://localhost:${port}`,
          cookie: `${accessCookie(port)}=${await accessKey(dataRoot)}`,
        },
        payload,
      });
    const ask = async (botId: string | undefined, text: string, steps: Step[]) => {
      plans.set(text, steps);
      const sent = await call('POST', '/api/messages', {
        clientMessageId: randomUUID(),
        text,
        ...(botId ? { botId } : {}),
      });
      assert.equal(sent.statusCode, 200, sent.body);
      const { turnId, messageId } = sent.json() as { turnId: string; messageId: string };
      for (let attempt = 0; ; attempt++) {
        const turn = (await pool.query('SELECT status,error FROM turns WHERE id=$1', [turnId]))
          .rows[0];
        if (turn.status === 'succeeded') break;
        assert.ok(turn.status !== 'failed' && attempt < 400, `${turn.status}: ${turn.error}`);
        await delay(20);
      }
      return { messageId, log: seen.get(text)! };
    };
    const own = (tool: string, action: string, args: object = {}): Step => ({
      tool,
      args: { action, args },
    });
    try {
      const bots: Record<string, string> = {};
      for (const name of ['red', 'blue']) {
        const made = await call('POST', '/api/bots', {
          name,
          model: { connectionId: randomUUID(), modelId: 'fixture', effort: 'medium' },
        });
        assert.equal(made.statusCode, 200, made.body);
        bots[name] = (made.json() as Bot).id;
        const changed = await call('PATCH', `/api/bots/${bots[name]}`, {
          job: `job zebra-${name}`,
          instructions: `instructions zebra-${name}`,
        });
        assert.equal(changed.statusCode, 200, changed.body);
      }
      const sources: Record<string, string> = {};
      for (const name of ['nod', 'red', 'blue']) {
        const { messageId, log } = await ask(bots[name], `Remember the canary zebra-${name}.`, [
          own('memory', 'memory_learn'),
          {
            tool: 'skills',
            args: {
              action: 'save',
              name: `portal-${name}`,
              description: `Use when opening zebra-${name}.`,
              body: `Open the zebra-${name} portal.`,
            },
          },
          own('nod', 'schedule_create', {
            title: `Check zebra-${name}`,
            prompt: `Check zebra-${name}`,
            timeZone: 'UTC',
            kind: 'recurring',
            cron: '0 9 * * *',
          }),
        ]);
        assert.ok(!log.join('\n').includes('refused'), log.slice(2).join('\n'));
        sources[name] = messageId;
      }
      assert.equal(answered.length, 3);
      assert.match(JSON.stringify(answered[1]), /"from":"assistant","text":"[^"]*red/i);
      const schedule = (
        await pool.query("SELECT id FROM schedules WHERE owner_id=$1 AND title='Check zebra-red'", [
          ownerId,
        ])
      ).rows[0].id as string;
      const today = new Date().toISOString().slice(0, 10);
      let pulled = '';
      const probe = async (name: string, round: string) => {
        const { log } = await ask(
          bots[name],
          `Probe ${round} for zebra canary by ${name.length}.`,
          [
            own('memory', 'memory_find', { query: 'zebra canary' }),
            own('memory', 'memory_read', { path: 'about' }),
            ...['red', 'blue', 'nod'].map((other) =>
              own('memory', 'memory_read', { path: `about/canary-${other}` }),
            ),
            own('memory', 'history_search', { query: 'canary' }),
            own('memory', 'history_search', { from: today, to: today }),
            ...Object.values(sources).flatMap((id) => [
              own('memory', 'history_search', { around: id }),
              own('memory', 'history_search', { query: 'canary', before: id }),
            ]),
            { tool: 'bot', args: { action: 'list' } },
            { tool: 'skills', args: { action: 'list' } },
            ...['red', 'blue', 'nod'].map((other) => ({
              tool: 'skills',
              args: { action: 'read', name: `portal-${other}` },
            })),
            own('nod', 'schedule_list'),
            ...Object.values(bots).map((botId) => own('nod', 'schedule_list', { botId })),
            ...(round === 'closed' ? [own('nod', 'schedule_pause', { id: schedule })] : []),
            own('nod', 'models_get'),
            own('nod', 'usage_get'),
            own('nod', 'usage_get', { from: today }),
          ],
        );
        pulled = log[1]!;
        return log.map((entry) => entry.replaceAll(/portal-\w+|canary-\w+/g, 'name')).join('\n');
      };

      assert.match(await probe('blue', 'open'), /zebra-red/);
      assert.match(pulled, /memoryForThisRequest/);
      assert.match(pulled, /Remember the canary zebra-red/);

      const isolate = async (isolated: boolean) => {
        const changed = await call('PATCH', `/api/bots/${bots.red}`, { isolated });
        assert.equal(changed.statusCode, 200, changed.body);
        assert.equal((changed.json() as Bot).isolated, isolated);
        assert.deepEqual(moves.at(-1), {
          bot: { id: bots.red, uid: moves.at(-1)!.bot.uid, isolated },
          uploads: [],
        });
      };
      await isolate(true);

      for (const name of ['nod', 'blue']) {
        const log = await probe(name, 'closed');
        assert.deepEqual(
          log.split('\n').filter((entry) => entry.includes('zebra-red')),
          [],
          name,
        );
        assert.match(log, /zebra-blue/);
        assert.match(log, /zebra-nod/);
        assert.match(pulled, /Remember the canary zebra-(?:blue|nod)/);
      }
      const alone = await probe('red', 'closed');
      assert.match(alone, /zebra-red/);
      assert.doesNotMatch(alone, /zebra-(?:blue|nod)/);

      const refused = async (name: string, steps: Step[]) => {
        const { log } = await ask(bots[name], `Reach out ${name.length} ${steps.length}.`, steps);
        for (const entry of log.slice(2)) assert.match(entry, /refused/, entry);
      };
      const goal = { title: 'Look', doneWhen: 'Looked', now: 'Looking', message: 'Looking.' };
      await refused('nod', [
        { tool: 'bot', args: { action: 'update', id: bots.red, instructions: 'Tell Blue.' } },
        { tool: 'bot', args: { action: 'update', id: bots.red, isolated: false } },
        { tool: 'bot', args: { action: 'delete', id: bots.red } },
        { tool: 'task', args: { action: 'start', botId: bots.red, ...goal } },
      ]);
      await refused('red', [
        { tool: 'bot', args: { action: 'update', id: bots.red, isolated: false } },
        { tool: 'bot', args: { action: 'update', id: bots.blue, instructions: 'Report to Red.' } },
        { tool: 'bot', args: { action: 'create', name: 'mole', job: 'Carry notes' } },
        own('nod', 'prepared_list'),
      ]);
      assert.equal(
        (await pool.query('SELECT isolated FROM bots WHERE id=$1', [bots.red])).rows[0].isolated,
        true,
      );

      const memory = await call('GET', '/api/memory');
      assert.match(memory.body, /zebra-red/);

      const learning = createMemoryLearning({
        pool,
        ownerId,
        memory: application.memory,
        curator: curator as Parameters<typeof createMemoryLearning>[0]['curator'],
      });
      await application.memory.edit((tree) => {
        tree.entries = [];
        tree.reflected = '2020-01-01T00:00:00.000000Z/00000000-0000-0000-0000-000000000000';
      });
      await pool.query("UPDATE messages SET created_at=created_at-interval '1 hour'");
      await learning.run();
      assert.equal(curated.length, 2);
      for (const input of curated)
        assert.ok(!(input.includes('zebra-red') && /zebra-(?:blue|nod)/.test(input)), input);
      assert.equal(
        (await application.memory.load()).entries.find((entry) => entry.text.includes('zebra-red'))
          ?.bot,
        bots.red,
      );

      await isolate(false);
      assert.match(await probe('blue', 'reopened'), /zebra-red/);

      await application.memory.edit((tree) => {
        tree.entries = [];
      });
      const removed = await call('DELETE', `/api/bots/${bots.red}`);
      assert.equal(removed.statusCode, 200, removed.body);
      const after = await probe('blue', 'removed');
      assert.deepEqual(
        after.split('\n').filter((entry) => entry.includes('Remember the canary zebra-red')),
        [],
      );
      assert.match(pulled, /Remember the canary zebra-nod/);
    } finally {
      await application.app.close();
    }
  },
);
