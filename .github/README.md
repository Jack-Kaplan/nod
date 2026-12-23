# Nod with isolated bots

An unofficial fork of [n8n's Nod](https://github.com/n8n-io/nod), the open source personal agent with its own computer. It adds an **Isolated** switch to each bot, for bots that shouldn't share what they know, such as a red team bot and a blue team bot.

It started from [n8n-io/nod discussion #2475](https://github.com/n8n-io/nod/discussions/2475). n8n doesn't maintain, review or support this fork.

**Based on:** Nod 0.11.3, plus n8n's [#2492](https://github.com/n8n-io/nod/pull/2492), which loads new Claude, Gemini and OpenAI models.

## What's different

| Change                     | What it does                                                                                                                                                      |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Isolated bots**          | Nod and your other bots can't read an isolated bot's chat, memory, learned skills, tasks, schedules or files, and it can't read theirs. You still see everything. |
| **Only you can switch it** | You turn isolation on or off in the bot's settings. No bot can change it, even when asked to in chat.                                                             |
| **Paste warning**          | Nod warns you when you copy text from an isolated bot and paste it into a chat your other bots can read.                                                          |
| **Removed bots**           | Nod and your other bots can no longer search a removed bot's chat or open its files.                                                                              |
| **Team notes**             | Only Nod can add files to the shared `team` folder, so a bot can't leave a note under another bot's name.                                                         |
| **Search results**         | Chat search gives each bot's ID as well as its name, because names can be reused.                                                                                 |
| **Memory**                 | When you answer "yes", the memory model also sees the message you replied to. It's told not to save jokes as facts.                                               |
| **Safety filters**         | When a model provider's safety filter stops a request, Nod says so and offers **Try again** where it can.                                                         |
| **Updates**                | A build can turn off n8n's automatic updates, which would replace the fork with the official app.                                                                 |

Read more in [Isolate a bot](../docs/src/content/docs/use/bots.md#isolate-a-bot) and [how the files are kept apart](../docs/src/content/docs/how-it-works/sandbox-and-browser.md#isolated-bots).

## What isolation doesn't cover

Isolation separates what bots know. It isn't a boundary for code you don't trust.

- Connected apps, saved logins, skills you added, your rules and settings stay shared. So do your computer's files, apps and Chrome in the desktop app.
- Bots run in one container. They can see each other's process names and arguments, reach each other's local ports and share `/dev/shm`.
- It can't take back what other bots read before you turned it on.
- It isn't available when you run Nod from source on a Mac. Use the desktop app or a self-hosted server.

## Branches

| Branch          | What's in it                                                                               |
| --------------- | ------------------------------------------------------------------------------------------ |
| `daily-driver`  | Everything above. Build the app from this one.                                             |
| `isolated-bots` | The isolation, removed bot, team note, search and paste warning changes, without the rest. |
| `main`          | A copy of n8n's code, without these changes. It can be behind.                             |

New official releases are merged into `isolated-bots` and `daily-driver` after the isolation tests pass. Published commits are never rewritten.

## Build it

There are no downloads. The desktop app has been built and used on Apple silicon Macs only.

You need the Node.js version in [`package.json`](../package.json), pnpm and Docker. From the `daily-driver` branch:

```sh
export NOD_DESKTOP_UPDATES=off
pnpm install --frozen-lockfile
pnpm --dir desktop install --frozen-lockfile
pnpm run desktop:prepare
node desktop/scripts/runtime-pack.mjs --seed-cache
pnpm run build
pnpm run desktop:build
```

These are n8n's [build steps](../docs/src/content/docs/deploy/desktop-app.mdx#build-the-app) with automatic updates turned off. Build the runtime from this branch too: n8n's own sandbox image doesn't close `/tmp` between bots.

> [!WARNING]
> The fork uses the same app name and profile as the official app. Quit Nod and back up its data before you switch. If you go back to the official app, it ignores the **Isolated** switch and your bots can read each other again.

## Problems

If a problem also happens in the official app, [report it to n8n](https://github.com/n8n-io/nod/issues). Otherwise it's probably ours, so please don't send it to them.

## License

[Apache License 2.0](../LICENSE), the same as Nod. The [notice](../NOTICE) lists its other components. Nod is made by n8n GmbH. n8n's own introduction is in the [original README](../README.md).
