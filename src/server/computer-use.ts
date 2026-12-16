import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import type { LiveServices } from './live-conversation.ts';
import { createLiveDesktop, type LiveSpeech } from './live-desktop.ts';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { DesktopControl } from '../ports/desktop.ts';
import { IntegrationError } from './integration-connection.ts';
import { addKeepOut, removeKeepOut } from './keep-out.ts';
import { ownerRequest, type OwnedTurn } from './owner-started.ts';
import { redactSecretText } from './redaction.ts';

type Query = Pick<Pool, 'query'>;

const keepOutLimit = 100;
const grantLimit = 20;
const rootLimit = 50;
const refLimit = 5_000;
const treeChars = 24_000;
const pid = z.number().int().positive();
const ref = z
  .string()
  .regex(/^@[a-z0-9]{6,32}:e\d{1,7}$/, 'Use a ref like @s8f3k2p9:e12 from your latest snapshot.');
const window = z
  .string()
  .regex(/^[A-Za-z0-9:._-]{1,200}$/)
  .optional();
const bundle = z.string().min(1).max(255);
const schemas = {
  COMPUTER_APPS: z.object({}).strict(),
  COMPUTER_OPEN: z.object({ bundle }).strict(),
  COMPUTER_SNAPSHOT: z
    .object({ pid, window, ref: ref.optional(), menu: z.boolean().optional() })
    .strict(),
  COMPUTER_FIND: z
    .object({
      pid,
      window,
      text: z.string().min(1).max(200).optional(),
      role: z
        .string()
        .regex(/^[a-z]{1,40}$/)
        .optional(),
    })
    .strict()
    .refine((input) => input.text || input.role, 'Name the text or role to find.'),
  COMPUTER_SCREENSHOT: z.object({ pid, window }).strict(),
  COMPUTER_POINT: z.object({ ref, label: z.string().trim().min(1).max(80).optional() }).strict(),
  COMPUTER_WATCH: z.object({ pid, window }).strict(),
  COMPUTER_PRESS: z.object({ ref }).strict(),
  COMPUTER_FOCUS: z.object({ ref }).strict(),
  COMPUTER_SELECT: z.object({ ref, option: z.string().min(1).max(200) }).strict(),
  COMPUTER_SET_VALUE: z.object({ ref, text: z.string().max(100_000) }).strict(),
  COMPUTER_TYPE: z.object({ ref, text: z.string().min(1).max(10_000) }).strict(),
  COMPUTER_KEY: z.object({ pid, window, keys: z.string().min(1).max(40) }).strict(),
  COMPUTER_KEEP_OUT: z.object({ bundle: z.string().trim().min(1).max(200) }).strict(),
};
type Action = keyof typeof schemas;
const observing = new Set<Action>([
  'COMPUTER_APPS',
  'COMPUTER_SNAPSHOT',
  'COMPUTER_FIND',
  'COMPUTER_SCREENSHOT',
  'COMPUTER_WATCH',
  'COMPUTER_POINT',
]);
const findLimit = 40;
const targeted = new Set<Action>([
  'COMPUTER_POINT',
  'COMPUTER_PRESS',
  'COMPUTER_FOCUS',
  'COMPUTER_SELECT',
  'COMPUTER_SET_VALUE',
  'COMPUTER_TYPE',
]);
const beforeDelivery =
  /^(OWNER_ACTIVE|STALE_REF|ACTION_NOT_SUPPORTED|POLICY_DENIED|AMBIGUOUS_TARGET|PERM_DENIED|STOPPED|INVALID):/;
const step = (action: Action) => action.slice('COMPUTER_'.length).toLowerCase();
export const computerInternalArgs = ['pid', 'ref', 'window', 'windowBinding', 'liveRevision'];
export const computerRequestArgs = [
  ...computerInternalArgs,
  'windowContext',
  'typedKey',
  'typedInApp',
  'typedInAppIncomplete',
  'replacesText',
  'windowContextIncomplete',
];
const systemKeys = new Set([
  'cmd+q',
  'cmd+shift+delete',
  'cmd+shift+esc',
  'cmd+shift+q',
  'cmd+opt+shift+q',
  'cmd+ctrl+q',
  'cmd+opt+esc',
  'cmd+space',
  'ctrl+space',
  'cmd+tab',
  'cmd+shift+tab',
  'cmd+opt+d',
  'cmd+ctrl+f',
  'cmd+opt+shift+esc',
  'cmd+shift+3',
  'cmd+shift+4',
  'cmd+shift+5',
  'cmd+shift+6',
  'cmd+ctrl+shift+3',
  'cmd+ctrl+shift+4',
  'cmd+ctrl+power',
  'ctrl+opt+power',
  'cmd+opt+power',
  'ctrl+up',
  'ctrl+down',
  'ctrl+left',
  'ctrl+right',
]);
const otherSystemKeys = new Set([
  'opt+space',
  'opt+tab',
  'opt+shift+tab',
  'ctrl+opt+tab',
  'ctrl+esc',
  'opt+f1',
  'ctrl+opt+backspace',
  'opt+f2',
  'opt+f3',
  'opt+f4',
  'ctrl+opt+delete',
  'ctrl+opt+del',
  'ctrl+shift+esc',
  'ctrl+opt+t',
  'ctrl+opt+l',
  'ctrl+opt+up',
  'ctrl+opt+down',
  'ctrl+opt+left',
  'ctrl+opt+right',
  'print',
  'shift+print',
  'opt+print',
  ...Array.from({ length: 12 }, (_, index) => `ctrl+opt+f${index + 1}`),
]);
const modifierNames: Record<string, string> = {
  command: 'cmd',
  meta: 'cmd',
  super: 'cmd',
  win: 'cmd',
  windows: 'cmd',
  lwin: 'cmd',
  rwin: 'cmd',
  logo: 'cmd',
  mod4: 'cmd',
  '⌘': 'cmd',
  control: 'ctrl',
  ctl: 'ctrl',
  '⌃': 'ctrl',
  option: 'opt',
  alt: 'opt',
  '⌥': 'opt',
  '⇧': 'shift',
  escape: 'esc',
};
const systemMenu =
  /^(apple|services|restart|shut down|log out\b.*|lock screen|force quit\b.*|system settings|system preferences|sleep|about this mac|recent items)(…|\.\.\.)?$/i;

export function systemShortcut(keys: string, platform: string = process.platform) {
  const parts = keys
    .toLowerCase()
    .replace(/\s/g, '')
    .split('+')
    .map((part) => modifierNames[part.trim()] ?? part.trim());
  const key = parts.pop() ?? '';
  const pressed = [...parts, key];
  return (
    (platform !== 'darwin' &&
      (pressed.includes('cmd') || pressed.includes('print') || pressed.includes('sysrq'))) ||
    [...(platform === 'darwin' ? systemKeys : otherSystemKeys)].some((blocked) => {
      const needed = blocked.split('+');
      return needed.at(-1) === key && needed.slice(0, -1).every((part) => parts.includes(part));
    })
  );
}

function leaf(id: string) {
  return id.trim().toLowerCase().split(/[\\/]/).at(-1) ?? '';
}

export function appKey(id: string) {
  return leaf(id).replace(/\.(exe|desktop)$/, '');
}

const blockedApps: Array<[RegExp, string]> = [
  [/^(dev\.nod\.desktop(\..+)?|com\.github\.electron|io\.n8n\.nod|nod)$/, 'Nod itself'],
  [
    /^(com\.apple\.terminal|com\.googlecode\.iterm2|dev\.warp\.warp.*|com\.mitchellh\.ghostty|net\.kovidgoyal\.kitty|(io|org)\.alacritty|co\.zeit\.hyper|com\.github\.wez\.wezterm|org\.wezfurlong\.wezterm|com\.raphaelamorim\.rio|org\.tabby|wt|windowsterminal|cmd|powershell(_ise)?|pwsh|conhost|openconsole|wsl|bash|mintty|org\.gnome\.terminal|org\.gnome\.console|org\.gnome\.ptyxis|ptyxis|kgx|gnome-terminal(-server)?|org\.kde\.konsole|konsole|org\.kde\.yakuake|yakuake|guake|xterm|uxterm|com\.gexperts\.tilix|tilix|terminator|kitty|alacritty|wezterm|xfce4-terminal|lxterminal|terminology|foot|x-terminal-emulator)$/,
    'a terminal',
  ],
  [
    /^(com\.apple\.scripteditor2|com\.apple\.automator|com\.apple\.shortcuts|com\.raycast\.macos|com\.runningwithcrayons\.alfred|com\.docker\.docker|docker desktop|wscript|cscript|mshta|rundll32|regsvr32|org\.python\..*|python[w0-9.]*|node)$/,
    'an app that runs scripts or commands',
  ],
  [
    /^(com\.apple\.systempreferences|com\.apple\.settings|com\.apple\.keychainaccess|com\.apple\.activitymonitor|com\.apple\.diskutility|com\.apple\.securityagent|com\.apple\.migrateassistant|com\.apple\.installer|com\.apple\.loginwindow|systemsettings|control|mmc|regedit|regedt32|taskmgr|gpedit|msconfig|secpol|lusrmgr|compmgmt|services|eventvwr|devmgmt|diskmgmt|consent|credentialuibroker|logonui|lockapp|org\.gnome\.settings|gnome-control-center|org\.kde\.systemsettings|org\.gnome\.seahorse\.application|seahorse|org\.gnome\.diskutility|gnome-disks|org\.gnome\.systemmonitor|gnome-system-monitor|org\.kde\.plasma-systemmonitor|org\.kde\.kwalletmanager5?|kwalletmanager5?|polkit-.*|org\.gnome\.software|software-properties-.*|synaptic|sechealthui|securityhealthsystray|gcr-prompter|pinentry.*|quickassist|msra|mstsc|logoff|tsdiscon|shutdown|schtasks|certutil|reg|sc|net1?|wmic|msiexec|systemreset|rstrui|credwiz|systemproperties.*|msdt|resmon|perfmon|netplwiz|useraccountcontrolsettings|rekeywiz|sysdm)$/,
    'system settings or security',
  ],
  [
    /^(searchhost|searchapp|searchui|startmenuexperiencehost|shellexperiencehost|applicationframehost|gnome-shell|org\.gnome\.shell.*|plasmashell|krunner|org\.kde\.krunner)$/,
    'the system shell or search, which can start any app',
  ],
  [
    /^(com\.apple\.finder|explorer|org\.gnome\.nautilus|nautilus|org\.kde\.dolphin|dolphin|nemo|thunar|pcmanfm|caja)$/,
    'a file manager; use the files tool for local files',
  ],
  [
    /(^com\.apple\.passwords$)|1password|onepassword|bitwarden|dashlane|lastpass|keepass|nordpass|enpass|proton\.pass|keeper/,
    'a password manager',
  ],
  [/ledger\.live|exodus|electrum|trezor|metamask|phantom|wallet/, 'a crypto wallet'],
];
const viewOnlyApps: Array<[pattern: RegExp, why: string, usedInLive?: boolean]> = [
  [
    /^(com\.google\.chrome.*|com\.apple\.safari.*|company\.thebrowser\..*|org\.mozilla\.(?!thunderbird).*|com\.microsoft\.edge.*|com\.brave\.browser.*|com\.operasoftware\..*|com\.vivaldi\..*|app\.zen-browser\..*|com\.kagi\..*|ai\.perplexity\..*|com\.openai\.atlas.*|org\.chromium\..*|chrome|google-chrome(-stable|-beta)?|chromium(-browser)?|msedge|microsoft-edge(-stable)?|firefox(-esr)?|brave(-browser)?|opera|vivaldi(-stable)?|arc|librewolf|zen|org\.gnome\.epiphany|epiphany)$/,
    "a web browser; use Nod's own browser for websites",
    true,
  ],
  [
    /^(com\.microsoft\.vscode.*|com\.visualstudio\.code.*|com\.todesktop\..*|com\.exafunction\..*|dev\.zed\..*|com\.jetbrains\..*|com\.apple\.dt\.xcode|com\.stablyai\.orca|code(-insiders)?|cursor|windsurf|zed|devenv|jetbrains-.*|idea64|pycharm64|webstorm64)$/,
    'a code editor that can run commands',
  ],
];

type Window = { id: string; title: string; hidden?: boolean };
type App = {
  pid: number;
  bundle: string;
  program?: string;
  name: string;
  windows?: Window[];
  windowsError?: string;
};
type Identity = { bundle: string; program?: string; name: string; pid?: number };
type Node = {
  role?: string;
  name?: string | null;
  value?: string | null;
  ref_id?: string;
  states?: string[];
  available_actions?: string[];
  children?: Node[];
  children_count?: number;
};
type Control = {
  bundle: string;
  program?: string;
  pid?: number;
  app: string;
  window: string;
  windowId?: string;
  menu: boolean;
  role: string;
  name: string;
  secure: boolean;
};
export type ComputerPrepared = Record<string, unknown> & {
  app?: Identity;
  control?: { role: string; name: string; window: string };
  windowBinding?: {
    state: string;
    window?: string;
    menu?: boolean;
    focus?: string;
    target?: { role: string; name: string };
  };
};
type Refusal = IntegrationError & { notRun?: boolean };
type Limits = { keptOut: string[]; inLive: boolean };

export function isComputerAction(action: string): action is Action {
  return Object.hasOwn(schemas, action);
}

export function computerAppRule(bundleId: string, keptOut: string[] = [], inLive = false) {
  const names = [appKey(bundleId), leaf(bundleId)];
  const matches = (pattern: RegExp) => names.some((name) => pattern.test(name));
  if (keptOut.some((entry) => names.includes(appKey(entry))))
    return { kind: 'blocked' as const, why: 'an app the owner keeps Nod out of' };
  for (const [pattern, why] of blockedApps)
    if (matches(pattern)) return { kind: 'blocked' as const, why };
  for (const [pattern, why, usedInLive] of viewOnlyApps)
    if (matches(pattern) && !(inLive && usedInLive)) return { kind: 'view' as const, why };
  return { kind: 'use' as const };
}

function shownWindow(app: App) {
  return app.windows?.find((window) => !window.hidden) ?? app.windows?.[0];
}

function replacesText(action: Action, node: Node, selectedByNod: boolean) {
  return (
    node.value !== '' &&
    (action === 'COMPUTER_SET_VALUE' || selectedByNod || !node.states?.includes('focused'))
  );
}

function secure(node: Node) {
  return (node.states?.includes('secure') ?? false) || /secure|password/i.test(node.role ?? '');
}

function renderComputerTree(tree: Node | undefined, menuBar = false, mac = true, track = false) {
  const digest = track ? createHash('sha256') : undefined;
  const lines: string[] = [];
  const refs: Array<Node & { ref_id: string }> = [];
  let length = 0;
  const walk = (node: Node, depth: number, index: number) => {
    if (
      length > treeChars ||
      (mac && menuBar && depth === 1 && index < 2) ||
      (mac && /menu/i.test(node.role ?? '') && systemMenu.test(node.name?.trim() ?? ''))
    )
      return;
    const hidden = secure(node);
    let line = `${'  '.repeat(depth)}- ${node.role ?? 'element'}`;
    if (!hidden && node.name) line += ` "${node.name.replaceAll('\n', ' ').slice(0, 120)}"`;
    if (hidden) line += ' [password, hidden]';
    else if (
      node.value != null &&
      node.value !== '' &&
      !(track && node.role === 'statictext' && node.value === node.name && node.value.length <= 120)
    )
      line += ` = "${String(node.value).replaceAll('\n', '⏎').slice(0, 300)}"`;
    const label = line;
    if (node.ref_id && !hidden) {
      line += ` ${node.ref_id}`;
      refs.push({ ...node, children: undefined, ref_id: node.ref_id });
    }
    const states = node.states?.filter((state) => state !== 'secure');
    if (states?.length) line += ` (${states.join(', ')})`;
    if (node.children_count && !node.children?.length) line += ` [${node.children_count} inside]`;
    if (node.role || node.name || node.ref_id) {
      digest?.update(JSON.stringify([label, states, node.children_count]));
      lines.push(line);
      length += line.length + 1;
    }
    if (!hidden) node.children?.forEach((child, position) => walk(child, depth + 1, position));
  };
  if (tree) walk(tree, 0, 0);
  return { text: lines.join('\n'), refs, truncated: length > treeChars, digest };
}

export function createComputerUse(
  pool: Pool,
  ownerId: string,
  options: { desktop?: DesktopControl; platform?: string; continuous?: LiveServices },
) {
  const { desktop, platform = process.platform } = options;
  const sessions = createLiveDesktop(pool, ownerId);
  const mac = platform === 'darwin';
  const identity = (app: { bundle?: string; pid?: number }) =>
    app.bundle ? `id:${appKey(app.bundle)}` : app.pid ? `pid:${app.pid}` : '';
  const sameApp = (item: Identity, target: { bundle?: string }) =>
    Boolean(item.bundle) && appKey(item.bundle) === appKey(target.bundle ?? '');
  const isGranted = (root: string, app: Identity) =>
    sessions.whole(root) ||
    [...(grants.get(root)?.values() ?? [])].some((ids) => ids.includes(identity(app)));
  const grants = new Map<string, Map<string, string[]>>();
  const controls = new Map<string, Map<string, Control>>();
  const selecting = new Map<string, Set<string>>();
  let access = new AbortController();
  let listing: { at: number; apps: Promise<App[]> } | undefined;

  function unavailable() {
    return new IntegrationError('Computer use works only in the Nod desktop app.', 503);
  }

  async function settings(database: Query = pool) {
    const { rows } = await database.query<{ computer_use: boolean; computer_keep_out: string[] }>(
      'SELECT computer_use,computer_keep_out FROM preferences WHERE owner_id=$1',
      [ownerId],
    );
    return { enabled: rows[0]?.computer_use ?? false, keptOut: rows[0]?.computer_keep_out ?? [] };
  }

  async function lineage(turn: OwnedTurn, database: Query = pool) {
    return ownerRequest(
      database,
      ownerId,
      turn,
      "Computer use only works in work the owner started: a message, or a schedule the owner set up. Nod didn't touch any app.",
    );
  }

  async function ask(request: Record<string, unknown>, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (!desktop) throw unavailable();
    if (
      ![
        'apps',
        'windows',
        'locate',
        'snapshot',
        'inspect',
        'screenshot',
        'point',
        'foreground',
      ].includes(String(request.op))
    )
      listing = undefined;
    try {
      const result = await desktop.request(request as { op: string }, signal);
      signal?.throwIfAborted();
      return result;
    } catch (error) {
      signal?.throwIfAborted();
      throw new IntegrationError(error instanceof Error ? error.message : String(error), 409);
    }
  }

  function running(signal?: AbortSignal) {
    if (!listing || Date.now() - listing.at > 1_000) {
      const apps = ask({ op: 'apps' }, signal).then((result) => (result.apps as App[]) ?? []);
      listing = { at: Date.now(), apps };
      apps.catch(() => (listing = undefined));
    }
    return listing.apps;
  }

  function ruleFor(app: Identity, { keptOut, inLive }: Limits) {
    if (!mac && !app.bundle && !app.program)
      return { kind: 'blocked' as const, why: 'an app Nod can’t identify' };
    const rules = [app.bundle, app.program]
      .filter((id): id is string => Boolean(id))
      .map((id) => computerAppRule(id, keptOut, inLive));
    return (
      rules.find((rule) => rule.kind === 'blocked') ??
      rules.find((rule) => rule.kind === 'view') ?? { kind: 'use' as const }
    );
  }

  function allowed(app: Identity, limits: Limits, acting: boolean) {
    const rule = ruleFor(app, limits);
    if (rule.kind === 'blocked')
      throw new IntegrationError(`${app.name} is ${rule.why}, so Nod never uses it.`, 403);
    if (acting && rule.kind === 'view')
      throw new IntegrationError(`${app.name} is ${rule.why}. Nod can only look at it.`, 403);
  }

  function granted(root: string, app: Identity) {
    if (!isGranted(root, app))
      throw new IntegrationError(
        `Nod hasn't opened ${app.name} in this request. Use open {bundle: "${app.bundle}"} first.`,
        403,
      );
  }

  function forRoot<T>(map: Map<string, T>, root: string, create: () => T) {
    const current = map.get(root) ?? create();
    map.delete(root);
    map.set(root, current);
    for (const key of map.keys()) {
      if (map.size <= rootLimit) break;
      map.delete(key);
    }
    return current;
  }

  function grant(root: string, target: Identity, app?: Identity) {
    const current = forRoot(grants, root, () => new Map<string, string[]>());
    const key = identity(target);
    if (current.size >= grantLimit && !current.has(key))
      throw new IntegrationError(`This request already opened ${grantLimit} apps.`, 409);
    const ids = new Set([key, ...(current.get(key) ?? []), ...(app ? [identity(app)] : [])]);
    current.set(
      key,
      [...ids].filter((id) => id),
    );
  }

  function selectedByNod(root: string, bundle: string) {
    return selecting.get(root)?.has(appKey(bundle)) ?? false;
  }

  function tracked(root: string, bundle: string, action: Action) {
    const mark = (selects: boolean) => {
      const apps = forRoot(selecting, root, () => new Set<string>());
      if (selects) apps.add(appKey(bundle));
      else apps.delete(appKey(bundle));
    };
    return [
      (result: Record<string, unknown>) => {
        mark(action !== 'COMPUTER_TYPE' && action !== 'COMPUTER_SET_VALUE');
        return result;
      },
      (error: unknown) => {
        if (!(error instanceof Error && beforeDelivery.test(error.message))) mark(true);
        throw error;
      },
    ] as const;
  }

  function remember(root: string, entries: Array<[string, Control]>) {
    const current = forRoot(controls, root, () => new Map<string, Control>());
    for (const [key, value] of entries) current.set(key, value);
    for (const key of current.keys()) {
      if (current.size <= refLimit) break;
      current.delete(key);
    }
  }

  async function live(found: Control, ref: string, signal?: AbortSignal, passive = false) {
    const { tree } = (await ask(
      {
        op: 'snapshot',
        app: found.app,
        bundle: found.bundle,
        ...(passive ? { passive, full: true } : {}),
        ref,
        ...(found.windowId ? { window: found.windowId } : {}),
      },
      signal,
    )) as { tree?: Node };
    if (!tree) throw new IntegrationError('That control is gone. Take a new snapshot.', 409);
    if (secure(tree)) throw new IntegrationError('Nod never uses password fields.', 403);
    if (tree.role !== found.role || (tree.name ?? '') !== found.name)
      throw new IntegrationError('That control changed. Take a new snapshot.', 409);
    return tree;
  }

  async function windowContext(
    app: Identity,
    window: string | undefined,
    signal?: AbortSignal,
    focus = false,
    menu = false,
    target?: { role: string; name: string },
    drive = false,
  ) {
    const result = await ask(
      {
        op: 'inspect',
        app: app.name,
        bundle: app.bundle,
        ...(drive ? { drive } : {}),
        ...(window ? { window } : {}),
        ...(focus ? { focus: true } : {}),
        ...(menu ? { menu: true } : {}),
        ...(target ? { control: target } : {}),
      },
      signal,
    );
    const context = typeof result.context === 'string' ? result.context : '';
    const text =
      focus && context ? `${context}\n\nFocused: ${JSON.stringify(result.focused)}` : context;
    if (
      !text ||
      typeof result.state !== 'string' ||
      !/^[a-f0-9]{64}$/.test(result.state) ||
      (focus && (typeof result.focus !== 'string' || !/^[a-f0-9]{64}$/.test(result.focus))) ||
      text.length > treeChars
    )
      throw new IntegrationError(
        'Nod could not read the complete window within its size limit, so this step did not run.',
        409,
      );
    return {
      windowContext: redactSecretText(text),
      ...(result.incomplete ? { windowContextIncomplete: true } : {}),
      windowBinding: {
        state: result.state,
        ...(window ? { window } : {}),
        ...(menu ? { menu: true } : {}),
        ...(focus ? { focus: String(result.focus) } : {}),
        ...(target ? { target } : {}),
      },
    };
  }

  function checkedWindow(prepared: ComputerPrepared) {
    if (!prepared.windowBinding)
      throw new IntegrationError('This step has no checked window. Take a new snapshot.', 409);
  }

  async function windowsOf(app: App, signal?: AbortSignal): Promise<App> {
    const { windows } = await ask(
      { op: 'windows', app: app.name, bundle: app.bundle, pid: app.pid },
      signal,
    );
    return { ...app, windows: (windows as Window[]) ?? [] };
  }

  async function windowsOrReason(app: App, signal?: AbortSignal): Promise<App> {
    try {
      return await windowsOf(app, signal);
    } catch (error) {
      signal?.throwIfAborted();
      const message = error instanceof Error ? error.message : String(error);
      if (message.startsWith('STOPPED:')) throw error;
      return { ...app, windowsError: message };
    }
  }

  function shown(root: string, refId: string) {
    const found = controls.get(root)?.get(refId);
    if (!found)
      throw new IntegrationError(
        'Nod has no snapshot with that ref in this request. Take a snapshot and use a ref from it.',
        404,
      );
    return found;
  }

  function targetOf(root: string, refId: string, limits: Limits, acting = true) {
    const found = shown(root, refId);
    if (found.secure) throw new IntegrationError('Nod never uses password fields.', 403);
    const app = { bundle: found.bundle, program: found.program, pid: found.pid, name: found.app };
    allowed(app, limits, acting);
    granted(root, app);
    return found;
  }

  async function appFor(
    root: string,
    processId: number,
    limits: Limits,
    acting: boolean,
    signal?: AbortSignal,
  ) {
    const apps = await running(signal);
    const app = apps.find((item) => item.pid === processId);
    if (!app)
      throw new IntegrationError(`No running app has pid ${processId}. List apps again.`, 404);
    allowed(app, limits, acting);
    granted(root, app);
    unique(apps, app);
    return app;
  }

  function unique(apps: App[], app: Identity) {
    const same = (item: App) =>
      mac ? sameApp(item, app) || item.name === app.bundle : item.name === app.name;
    if (apps.filter(same).length > 1)
      throw new IntegrationError(
        `More than one running app matches ${app.name}, so Nod can't tell them apart.`,
        409,
      );
  }

  function validate(action: Action, args: Record<string, unknown>) {
    const parsed = schemas[action].safeParse(args);
    if (!parsed.success)
      throw new IntegrationError(`Invalid ${action} input: ${z.prettifyError(parsed.error)}`);
    return parsed.data as Record<string, unknown> & {
      pid?: number;
      ref?: string;
      bundle?: string;
      window?: string;
      menu?: boolean;
      keys?: string;
    };
  }

  async function selected(
    input: { pid: number; bundle: string; window?: string },
    acting: boolean,
    signal?: AbortSignal,
  ) {
    if (!desktop) throw unavailable();
    const { enabled, keptOut } = await settings();
    if (!enabled) throw new IntegrationError('Turn on Computer use in Settings first.', 403);
    const apps = await running(signal);
    const app = apps.find((item) => item.pid === input.pid && item.bundle === input.bundle);
    if (!app) throw new IntegrationError('That app closed. Select an open app.', 409);
    allowed(app, { keptOut, inLive: true }, acting);
    unique(apps, app);
    const windows = (await windowsOf(app, signal)).windows?.filter((item) => !item.hidden) ?? [];
    if (input.window && !windows.some((item) => item.id === input.window))
      throw new IntegrationError(
        'The selected window closed or is hidden. Select a visible window.',
        409,
      );
    return { app, windows };
  }

  async function ready(
    turn: OwnedTurn,
    action: Action,
    args: Record<string, unknown>,
    signal?: AbortSignal,
    owner?: Awaited<ReturnType<typeof lineage>>,
  ) {
    if (!desktop) throw unavailable();
    const [{ enabled, keptOut }, { id: root, live_id }] = await Promise.all([
      settings(),
      owner ?? lineage(turn),
    ]);
    if (!enabled)
      throw new IntegrationError(
        'Computer use is off. The owner can turn it on in Settings, Computer use.',
        403,
      );
    if (!live_id) {
      if (action === 'COMPUTER_POINT' || action === 'COMPUTER_WATCH')
        throw new IntegrationError('Start a live session first.', 403);
      return { root, limits: { keptOut, inLive: false }, signal };
    }
    const shared = sessions.get(live_id);
    if (shared.mode === 'talk')
      throw new IntegrationError('This conversation has no window access.', 403);
    const session = shared.mode === 'computer' ? undefined : shared;
    const limits = { keptOut, inLive: true };
    const acting = !observing.has(action);
    if (
      (acting && shared.mode === 'guide') ||
      action === 'COMPUTER_FOCUS' ||
      action === 'COMPUTER_APPS' ||
      action === 'COMPUTER_KEEP_OUT' ||
      (action === 'COMPUTER_SCREENSHOT' && !shared.pictures) ||
      (session
        ? action === 'COMPUTER_OPEN' ||
          args.menu ||
          (args.pid !== undefined && args.pid !== session.pid) ||
          (args.window !== undefined && args.window !== session.window)
        : action === 'COMPUTER_WATCH')
    )
      throw new IntegrationError('This step is outside the selected window or live mode.', 403);
    if (session && typeof args.ref === 'string') {
      const found = shown(root, args.ref);
      if (
        found.pid !== session.pid ||
        found.bundle !== session.bundle ||
        found.windowId !== session.window ||
        found.menu
      )
        throw new IntegrationError('This control is outside the selected window.', 403);
    }
    signal = signal
      ? AbortSignal.any([signal, shared.controller.signal])
      : shared.controller.signal;
    await sessions.resumed(shared.id, signal);
    if (acting || action === 'COMPUTER_WATCH' || action === 'COMPUTER_POINT')
      signal = AbortSignal.any([signal, shared.input.signal]);
    if (!session) return { root: shared.id, limits, shared, signal };
    const apps = await running(signal);
    signal.throwIfAborted();
    const app = apps.find((item) => item.pid === session.pid && item.bundle === session.bundle);
    if (!app) throw new IntegrationError('The selected app closed. Stop this session.', 409);
    allowed(app, limits, acting);
    unique(apps, app);
    grant(root, app);
    return { root, limits, session, shared, signal };
  }

  async function front(
    shared: { front?: { pid: number; window: string } },
    limits: Limits,
    signal?: AbortSignal,
  ) {
    const [listed, focused] = await Promise.all([
      running(signal),
      ask({ op: 'foreground' }, signal) as Promise<{
        pid?: number;
        window?: string;
        own?: boolean;
        open?: number[];
      }>,
    ]);
    const apps = focused.open?.length
      ? listed.filter((item) => focused.open!.includes(item.pid))
      : listed;
    const at = focused.own ? shared.front : focused;
    const app = apps.find((item) => item.pid === at?.pid);
    if (
      !app ||
      ruleFor(app, limits).kind === 'blocked' ||
      apps.filter((item) => identity(item) === identity(app)).length > 1
    )
      return { apps };
    const window = (await windowsOrReason(app, signal)).windows?.find(
      (item) => item.id === at?.window && !item.hidden,
    );
    if (!window) return { apps };
    shared.front = { pid: app.pid, window: window.id };
    return { apps, app, window };
  }

  async function settled(
    root: string,
    limits: Limits,
    at: { pid: number; window?: string },
    session?: { lastView?: string },
    signal?: AbortSignal,
  ) {
    try {
      await delay(session ? 120 : 250, undefined, { signal });
      listing = undefined;
      const app = await appFor(root, at.pid, limits, false, signal);
      const windows = (await windowsOf(app, signal)).windows?.filter((item) => !item.hidden) ?? [];
      const window =
        windows.find((item) => item.id === at.window) ?? (session ? undefined : windows[0]);
      if (!window)
        return session ? { view: { error: 'The selected window closed.' } } : { windows };
      const read = () =>
        snapshot(
          root,
          app,
          { window: window.id, windowTitle: window.title },
          signal,
          session,
          true,
        );
      let view = await read();
      if (session && 'changed' in view && view.changed === false) {
        await delay(220, undefined, { signal });
        view = await read();
      }
      return session ? { view } : { view, windows };
    } catch (error) {
      if (signal?.aborted) return {};
      return {
        view: {
          error: `The input ran. Nod could not read the result. ${error instanceof Error ? error.message : String(error)}`,
        },
      };
    }
  }

  async function liveWindow(turn: OwnedTurn, signal: AbortSignal) {
    const owner = await lineage(turn);
    const current = owner.live_id ? sessions.get(owner.live_id) : undefined;
    current?.controller.signal.throwIfAborted();
    if (current?.continuous && owner.message_id !== current.lastMessage)
      throw new IntegrationError('The live request changed. Speak again.', 409);
    if (current?.answer && current.answer.message === owner.message_id)
      return { mode: 'talk' as const, pictures: false as const, spoken: current.answer.text };
    const interrupted = current?.interrupted?.text;
    if (current?.mode === 'talk')
      return { mode: 'talk' as const, pictures: false as const, interrupted };
    const {
      root,
      session,
      shared,
      limits,
      signal: active,
    } = await ready(turn, 'COMPUTER_SNAPSHOT', {}, signal, owner);
    if (!shared) throw new IntegrationError('This live session ended.', 409);
    sessions.setStep(shared.id, 'snapshot');
    try {
      if (!session) {
        listing = undefined;
        const {
          apps,
          app,
          window,
          unread,
        }: Awaited<ReturnType<typeof front>> & { unread?: string } = await front(
          shared,
          limits,
          active,
        ).catch((error: unknown) => {
          active.throwIfAborted();
          return { apps: [], unread: error instanceof Error ? error.message : String(error) };
        });
        const view =
          app &&
          window &&
          (await snapshot(
            root,
            app,
            { window: window.id, windowTitle: window.title },
            active,
            undefined,
            true,
          ).catch((error: unknown) => {
            active.throwIfAborted();
            return {
              window: redactSecretText(window.title),
              error: error instanceof Error ? error.message : String(error),
            };
          }));
        return {
          mode: 'computer' as const,
          pictures: shared.pictures,
          interrupted,
          apps: apps.flatMap((item) => {
            const rule = ruleFor(item, limits);
            return rule.kind === 'blocked'
              ? []
              : [
                  {
                    pid: item.pid,
                    bundle: item.bundle,
                    name: item.name,
                    ...(rule.kind === 'view' ? { viewOnly: true } : {}),
                  },
                ];
          }),
          ...(app && view
            ? { front: { pid: app.pid, bundle: app.bundle, name: app.name, ...view } }
            : {}),
          ...(unread ? { unread } : {}),
        };
      }
      const app = await appFor(root, session.pid, limits, false, active);
      const win = (await windowsOf(app, active)).windows?.find(
        (item) => item.id === session.window && !item.hidden,
      );
      if (!win) throw new IntegrationError('The selected window closed or is hidden.', 409);
      const view = await snapshot(
        root,
        app,
        { window: win.id, windowTitle: win.title },
        active,
        session,
      );
      return { mode: session.mode, pictures: session.pictures, view, interrupted };
    } finally {
      sessions.setStep(shared.id, undefined);
    }
  }

  async function prepare(
    turn: OwnedTurn,
    action: Action,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<ComputerPrepared> {
    signal = signal ? AbortSignal.any([signal, access.signal]) : access.signal;
    if (typeof args.ref === 'string' && !args.ref.startsWith('@'))
      args = { ...args, ref: `@${args.ref}` };
    const {
      root,
      limits,
      session,
      shared,
      signal: active,
    } = await ready(turn, action, args, signal);
    signal = active;
    const whole = Boolean(shared && !session);
    if (shared) sessions.setStep(shared.id, step(action));
    try {
      const revision = shared && needsCheck(action) ? { liveRevision: shared.revision } : {};
      const input = validate(
        action,
        session && !targeted.has(action)
          ? { ...args, pid: session.pid, window: session.window }
          : args,
      );
      if (action === 'COMPUTER_APPS') return input;
      if (action === 'COMPUTER_OPEN') {
        const app =
          (await running(signal)).find((item) => sameApp(item, { bundle: input.bundle })) ??
          ((await ask({ op: 'locate', bundle: input.bundle }, signal)) as Identity);
        allowed(app, limits, false);
        return {
          ...revision,
          app: {
            bundle: app.bundle,
            name: app.name,
            program: app.program,
          },
        };
      }
      if (targeted.has(action)) {
        const found = targetOf(root, input.ref!, limits, !observing.has(action));
        const node =
          action === 'COMPUTER_POINT'
            ? undefined
            : await live(found, input.ref!, signal, Boolean(session));
        const app = await appFor(root, found.pid!, limits, !observing.has(action), signal);
        const chosen = found.menu
          ? undefined
          : (found.windowId ?? shownWindow(await windowsOf(app, signal))?.id);
        if (!chosen && !found.menu)
          throw new IntegrationError(`${found.app} has no open window.`, 409);
        return {
          ...input,
          ...revision,
          app: { bundle: found.bundle, name: found.app },
          control: { role: found.role, name: found.name, window: found.window },
          ...(node && ['COMPUTER_SET_VALUE', 'COMPUTER_TYPE'].includes(action)
            ? { replacesText: replacesText(action, node, selectedByNod(root, found.bundle)) }
            : {}),
          ...(needsCheck(action)
            ? await windowContext(
                app,
                chosen,
                signal,
                false,
                !chosen && found.menu,
                { role: found.role, name: found.name },
                whole,
              )
            : {}),
        };
      }
      if (action === 'COMPUTER_KEY' && systemShortcut(input.keys!, platform))
        throw new IntegrationError(
          `${input.keys} is a system shortcut, so Nod never sends it. Use the app's own controls.`,
          403,
        );
      const app = await appFor(root, input.pid!, limits, !observing.has(action), signal);
      const base = { ...input, ...revision, app: { bundle: app.bundle, name: app.name } };
      if (input.ref) {
        const part = shown(root, input.ref);
        if (identity(part) !== identity(app))
          throw new IntegrationError(`That ref is not part of ${app.name}.`, 403);
        return {
          ...base,
          menu: part.menu,
          windowTitle: part.window,
          ...(part.windowId ? { window: part.windowId } : {}),
        };
      }
      if (input.menu) return { ...base, menu: true, windowTitle: 'menu bar' };
      if (session && (action === 'COMPUTER_SNAPSHOT' || action === 'COMPUTER_WATCH')) return base;
      const listed = await windowsOf(app, signal);
      const chosen = input.window
        ? listed.windows?.find((item) => item.id === input.window)
        : shownWindow(listed);
      if (!chosen || (session && chosen.hidden))
        throw new IntegrationError(
          input.window
            ? `${app.name} has no window ${input.window}.`
            : `${app.name} has no open window.`,
          404,
        );
      return {
        ...base,
        menu: false,
        window: chosen.id,
        windowTitle: chosen.title,
        ...(action === 'COMPUTER_KEY'
          ? await windowContext(app, chosen.id, signal, true, false, undefined, whole)
          : {}),
      };
    } catch (error) {
      if (shared) sessions.setStep(shared.id, undefined);
      throw error;
    }
  }

  function needsCheck(action: Action, _prepared?: ComputerPrepared) {
    return !observing.has(action) && action !== 'COMPUTER_FOCUS';
  }

  function checked(action: Action, prepared: ComputerPrepared): Record<string, unknown> {
    const visible = Object.fromEntries(
      Object.entries(prepared).filter(([key]) => !computerInternalArgs.includes(key)),
    );
    return { ...visible, step: step(action) };
  }

  async function snapshot(
    root: string,
    app: App,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
    session?: { lastView?: string },
    inLive = Boolean(session),
  ) {
    const menu = Boolean(prepared.menu);
    const full = inLive && Boolean(prepared.window) && !menu;
    const request = {
      op: 'snapshot',
      ...(full ? { full: true } : {}),
      ...(session ? { passive: true } : inLive ? { drive: true } : {}),
      app: app.name,
      bundle: app.bundle,
      ...(prepared.window ? { window: prepared.window } : {}),
      ...(prepared.ref ? { ref: prepared.ref } : {}),
      ...(menu && !prepared.ref ? { menu: true } : {}),
    };
    const data = (await ask(request, signal)) as { tree?: Node; windowTitle?: string };
    if (full && !prepared.ref)
      prepared = {
        ...prepared,
        windowTitle: data.windowTitle ?? prepared.windowTitle ?? data.tree?.name,
      };
    let rendered = renderComputerTree(data.tree, Boolean(request.menu), mac, full);
    let note = '';
    if (rendered.truncated && !prepared.ref && !menu) {
      rendered = renderComputerTree(
        ((await ask({ ...request, skeleton: true }, signal)) as { tree?: Node }).tree,
        false,
        mac,
        full,
      );
      note =
        'This window is large, so this is its outline. Snapshot again with the ref of one part to read it.\n';
    }
    remember(
      root,
      rendered.refs.map((node) => [node.ref_id, control(app, prepared, node, menu)]),
    );
    const window = redactSecretText(String(prepared.windowTitle ?? ''));
    const view = { window, tree: note + redactSecretText(rendered.text) };
    if (!session || prepared.ref || !rendered.digest) return view;
    const signature = rendered.digest.update(window).digest('hex');
    const changed = session.lastView !== signature;
    session.lastView = signature;
    return { ...view, changed };
  }

  function control(app: App, prepared: ComputerPrepared, node: Node, menu = false): Control {
    return {
      bundle: app.bundle,
      program: app.program,
      pid: app.pid,
      app: app.name,
      window: String(prepared.windowTitle ?? ''),
      ...(prepared.window ? { windowId: String(prepared.window) } : {}),
      menu,
      role: node.role ?? '',
      name: node.name ?? '',
      secure: secure(node),
    };
  }

  async function find(
    root: string,
    app: App,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
    passive = false,
  ) {
    const { matches = [] } = (await ask(
      {
        op: 'find',
        ...(passive ? { passive } : {}),
        app: app.name,
        bundle: app.bundle,
        ...(prepared.window ? { window: prepared.window } : {}),
        ...(prepared.text ? { text: prepared.text } : {}),
        ...(prepared.role ? { role: prepared.role } : {}),
      },
      signal,
    )) as { matches?: Node[] };
    const shownMatches = matches.filter((node) => node.ref_id).slice(0, findLimit);
    const rendered = shownMatches.map((node) => renderComputerTree(node, false, mac));
    remember(
      root,
      rendered.flatMap(({ refs }) =>
        refs.map((node): [string, Control] => [node.ref_id, control(app, prepared, node)]),
      ),
    );
    const more =
      matches.length > shownMatches.length
        ? `\n${matches.length - shownMatches.length} more matches; narrow the search.`
        : '';
    return {
      window: prepared.windowTitle ?? '',
      matches: redactSecretText(
        (rendered.map(({ text }) => text).join('\n') || 'Nothing matched.') + more,
      ),
    };
  }

  async function plan(
    turn: OwnedTurn,
    action: Action,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
  ): Promise<() => Promise<unknown>> {
    signal?.throwIfAborted();
    const {
      root,
      limits,
      session,
      shared,
      signal: active,
    } = await ready(turn, action, prepared, signal);
    signal = active;
    if (shared && needsCheck(action) && prepared.liveRevision !== shared.revision)
      throw new IntegrationError('The owner changed the instruction. This step did not run.', 409);
    const whole = shared && !session ? shared : undefined;
    if (action === 'COMPUTER_APPS') {
      const apps = await Promise.all(
        (await running(signal)).map((app) =>
          ruleFor(app, limits).kind !== 'blocked' && isGranted(root, app)
            ? windowsOrReason(app, signal)
            : app,
        ),
      );
      return async () => ({
        apps: apps.map((app) => {
          const rule = ruleFor(app, limits);
          return {
            pid: app.pid,
            bundle: app.bundle,
            name: app.name,
            ...(rule.kind === 'blocked'
              ? { blocked: rule.why }
              : {
                  ...(rule.kind === 'view' ? { viewOnly: rule.why } : {}),
                  ...(isGranted(root, app)
                    ? {
                        opened: true,
                        ...(app.windowsError
                          ? { windowsError: app.windowsError }
                          : { windows: app.windows }),
                      }
                    : { opened: false }),
                }),
          };
        }),
      });
    }
    if (action === 'COMPUTER_OPEN') {
      const target = prepared.app!;
      allowed(target, limits, false);
      return async () => {
        listing = undefined;
        const before = await running(signal);
        const already = before.find((item) => sameApp(item, target));
        if (already) unique(before, already);
        let pid = already?.pid;
        if (pid === undefined)
          try {
            pid = (
              (await ask({ op: 'open', bundle: target.bundle, app: target.name }, signal)) as {
                pid?: number;
              }
            ).pid;
          } catch (error) {
            pid = (await running(signal)).find((item) => sameApp(item, target))?.pid;
            if (pid === undefined) throw error;
          }
        let app: App | undefined;
        let read: App | undefined;
        for (let attempt = 0; ; attempt++) {
          listing = undefined;
          const after = await running(signal);
          app =
            after.find((item) => item.pid === pid) ?? after.find((item) => sameApp(item, target));
          if (app) unique(after, app);
          read = app && (await windowsOrReason(app, signal));
          if (
            !whole ||
            attempt === 12 ||
            read?.windowsError ||
            read?.windows?.some((item) => !item.hidden)
          )
            break;
          await delay(300, undefined, { signal });
        }
        grant(root, target, app);
        const window = whole && read?.windows?.find((item) => !item.hidden);
        return {
          pid: app?.pid ?? pid,
          bundle: target.bundle,
          name: target.name,
          ...(read
            ? read.windowsError
              ? { windowsError: read.windowsError }
              : { windows: read.windows }
            : { windows: [] }),
          ...(app && window
            ? {
                ...(await ask(
                  { op: 'raise', app: app.name, bundle: app.bundle, window: window.id },
                  signal,
                ).then(
                  () => ({ inFront: true }),
                  (error: Error) => {
                    signal?.throwIfAborted();
                    return { inFront: false, notInFront: error.message };
                  },
                )),
                view: await snapshot(
                  root,
                  app,
                  { window: window.id, windowTitle: window.title },
                  signal,
                  undefined,
                  true,
                ).catch((error: Error) => {
                  signal?.throwIfAborted();
                  return { error: error.message };
                }),
              }
            : {}),
        };
      };
    }
    if (targeted.has(action)) {
      const found = targetOf(root, String(prepared.ref), limits, !observing.has(action));
      if (
        found.role !== prepared.control?.role ||
        found.name !== prepared.control?.name ||
        found.window !== prepared.control?.window
      )
        throw new IntegrationError('That control changed since this step was checked.', 409);
      unique(await running(signal), { bundle: found.bundle, name: found.app });
      const current =
        session && ['COMPUTER_SET_VALUE', 'COMPUTER_SELECT', 'COMPUTER_PRESS'].includes(action)
          ? undefined
          : await live(found, String(prepared.ref), signal, Boolean(session));
      if (action === 'COMPUTER_POINT')
        return () =>
          ask(
            {
              op: 'point',
              ...(whole ? { drive: true } : {}),
              ref: prepared.ref,
              ...(typeof prepared.label === 'string' ? { label: prepared.label } : {}),
              app: found.app,
              bundle: found.bundle,
              window: found.windowId,
              pid: found.pid,
            },
            signal,
          );
      const unsettable =
        action === 'COMPUTER_TYPE' &&
        current?.role === 'textfield' &&
        current.available_actions &&
        !current.available_actions.some((name) => ['SetValue', 'TypeText'].includes(name)) &&
        !current.states?.includes('readonly');
      if (needsCheck(action)) checkedWindow(prepared);
      const appending =
        action === 'COMPUTER_TYPE' &&
        prepared.replacesText === false &&
        current &&
        current.value !== '';
      if (appending && replacesText(action, current, selectedByNod(root, found.bundle)))
        throw new IntegrationError(
          "That field's text or keyboard focus changed since this step was checked, so Nod typed nothing.",
          409,
        );
      return async () => {
        const result = (await ask(
          {
            op: step(action),
            ...(session ? { pace: session.pace, pid: session.pid, noSecureFocus: true } : {}),
            ...(whole
              ? {
                  drive: true,
                  noSecureFocus: true,
                  ...(found.windowId ? { pace: whole.pace } : {}),
                }
              : {}),
            ref: prepared.ref,
            app: found.app,
            bundle: found.bundle,
            role: found.role,
            control: { role: found.role, name: found.name },
            ...(prepared.windowBinding
              ? {
                  ...(prepared.windowBinding.window
                    ? { window: prepared.windowBinding.window }
                    : {}),
                  ...(prepared.windowBinding.menu ? { menu: true } : {}),
                  expected: prepared.windowBinding.state,
                }
              : found.windowId
                ? { window: found.windowId }
                : {}),
            ...(prepared.text !== undefined ? { text: prepared.text } : {}),
            ...(unsettable ? { settable: false } : {}),
            ...(appending ? { keepFocus: true } : {}),
            ...(prepared.option !== undefined ? { option: prepared.option } : {}),
          },
          signal,
        ).then(...tracked(root, found.bundle, action))) as { disposition?: { delivery?: string } };
        return {
          done: true,
          ...(result.disposition?.delivery ? { delivery: result.disposition.delivery } : {}),
          ...(shared
            ? await settled(
                root,
                limits,
                { pid: found.pid!, window: found.windowId },
                session,
                signal,
              )
            : {}),
        };
      };
    }
    const app = await appFor(root, Number(prepared.pid), limits, !observing.has(action), signal);
    if (app.bundle !== prepared.app?.bundle)
      throw new IntegrationError('That app closed or changed since this step was checked.', 409);
    if (session && (action === 'COMPUTER_WATCH' || action === 'COMPUTER_SNAPSHOT') && !prepared.ref)
      return async () => {
        const until = Date.now() + 5_000;
        for (;;) {
          const view = await snapshot(root, app, prepared, signal, session);
          if (
            action === 'COMPUTER_SNAPSHOT' ||
            ('changed' in view && view.changed) ||
            Date.now() >= until
          )
            return view;
          await delay(350, undefined, { signal });
        }
      };
    if (action === 'COMPUTER_SNAPSHOT')
      return () => snapshot(root, app, prepared, signal, session, Boolean(shared));
    if (action === 'COMPUTER_FIND')
      return () => find(root, app, prepared, signal, session?.mode === 'guide');
    const scope = {
      app: app.name,
      bundle: app.bundle,
      window: prepared.window,
      ...(session ? { pace: session.pace, pid: session.pid } : {}),
      ...(whole ? { drive: true } : {}),
    };
    if (action === 'COMPUTER_SCREENSHOT')
      return () =>
        ask(
          {
            op: 'screenshot',
            ...scope,
            ...(session?.mode === 'guide' ? { passive: true } : {}),
            noSecureFocus: true,
          },
          signal,
        );
    checkedWindow(prepared);
    return async () => {
      await ask(
        {
          op: 'key',
          keys: prepared.keys,
          ...scope,
          expected: prepared.windowBinding!.state,
          expectedFocus: prepared.windowBinding!.focus,
          noSecureFocus: true,
        },
        signal,
      ).then(...tracked(root, app.bundle, action));
      return {
        done: true,
        ...(shared
          ? await settled(
              root,
              limits,
              { pid: app.pid, window: prepared.window as string | undefined },
              session,
              signal,
            )
          : {}),
      };
    };
  }

  async function execute(
    turn: OwnedTurn,
    action: Action,
    prepared: ComputerPrepared,
    signal?: AbortSignal,
  ) {
    signal = signal ? AbortSignal.any([signal, access.signal]) : access.signal;
    const liveId = (await lineage(turn).catch(() => undefined))?.live_id;
    if (liveId) sessions.setStep(liveId, step(action));
    try {
      const run = await plan(turn, action, prepared, signal).catch((error: Refusal) => {
        error.notRun = true;
        throw error;
      });
      if (liveId && !observing.has(action)) sessions.setStep(liveId, step(action), true);
      return await run().catch((error: Refusal) => {
        if (beforeDelivery.test(error.message)) error.notRun = true;
        throw error;
      });
    } finally {
      if (liveId) sessions.setStep(liveId, undefined);
    }
  }

  async function keepOut(turn: OwnedTurn, bundleId: string, database: Query) {
    if (!desktop) throw unavailable();
    if ((await lineage(turn, database)).live_id)
      throw new IntegrationError('Change app access in chat outside the live session.', 403);
    const input = validate('COMPUTER_KEEP_OUT', { bundle: bundleId });
    if (
      mac
        ? !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(input.bundle!)
        : !/^[A-Za-z0-9][A-Za-z0-9 _.-]*$/.test(input.bundle!)
    )
      throw new IntegrationError(
        mac
          ? 'Name the app by its bundle ID, such as com.apple.MobileSMS for Messages; apps lists them.'
          : platform === 'win32'
            ? 'Name the app by its program name, such as slack.exe; apps lists them.'
            : 'Name the app by its desktop ID, such as org.gnome.TextEditor; apps lists them.',
      );
    return addKeepOut(database, ownerId, 'computer_keep_out', input.bundle!, keepOutLimit, 'apps');
  }

  async function status() {
    const { enabled, keptOut } = desktop ? await settings() : { enabled: false, keptOut: [] };
    const permissions =
      desktop && enabled
        ? ((await desktop
            .request({ op: 'permissions' }, AbortSignal.timeout(3_000))
            .catch(() => undefined)) as
            | { accessibility?: string; screen?: string; surfaces?: string[]; sandboxed?: boolean }
            | undefined)
        : undefined;
    return {
      available: Boolean(desktop),
      platform,
      enabled,
      keptOut,
      permissions: {
        accessibility: permissions?.accessibility ?? 'unknown',
        screen: permissions?.screen ?? 'unknown',
        ready: (permissions?.surfaces?.length ?? 0) > 0,
        sandboxed: permissions?.sandboxed ?? false,
      },
    };
  }

  function registerRoutes(
    app: FastifyInstance,
    stop?: (scope: { liveId: string; botId?: string }) => Promise<unknown>,
    speech?: LiveSpeech,
  ) {
    sessions.registerRoutes(
      app,
      async (input) => {
        if (!desktop) throw unavailable();
        if (input.mode === 'talk') return;
        if (input.mode !== 'computer') return void (await selected(input, input.mode === 'act'));
        if (!(await settings()).enabled)
          throw new IntegrationError('Turn on Computer use in Settings first.', 403);
      },
      stop,
      speech,
      options.continuous,
      async (target, signal) => {
        listing = undefined;
        const picture = (app: App, window: string) =>
          ask(
            {
              op: 'screenshot',
              app: app.name,
              bundle: app.bundle,
              pid: app.pid,
              window,
              passive: true,
              noSecureFocus: true,
              liveFrame: true,
            },
            signal,
          );
        if (target.mode === 'computer') {
          const { enabled, keptOut } = await settings();
          if (!enabled) throw new IntegrationError('Turn on Computer use in Settings first.', 403);
          const { app, window } = await front(target, { keptOut, inLive: true }, signal);
          if (!app || !window) return;
          const response = await picture(app, window.id).catch((error: Error) => {
            if (signal.aborted || !/^(STALE_REF|POLICY_DENIED):/.test(error.message)) throw error;
          });
          return typeof response?.image === 'string' ? response.image : undefined;
        }
        const { app } = await selected(target, target.mode === 'act', signal);
        const response = await picture(app, target.window);
        if (typeof response.image !== 'string')
          throw new IntegrationError('The selected window has no image.', 409);
        return response.image;
      },
    );
    app.get('/api/computer-use/live/foreground', async () => {
      if (!desktop) throw unavailable();
      const { enabled, keptOut } = await settings();
      if (!enabled) return { enabled };
      const focused = await ask({ op: 'foreground' });
      if (!focused.pid || !focused.window) return { enabled };
      listing = undefined;
      const apps = await running();
      const target = apps.find((item) => item.pid === focused.pid);
      if (!target) return { enabled };
      const rule = ruleFor(target, { keptOut, inLive: true });
      if (rule.kind === 'blocked') return { enabled };
      unique(apps, target);
      const window = (await windowsOf(target)).windows?.find(
        (item) => item.id === focused.window && !item.hidden,
      );
      if (!window) return { enabled };
      const { pid, bundle, name } = target;
      return { enabled, target: { pid, bundle, name, viewOnly: rule.kind === 'view' }, window };
    });
    app.get('/api/computer-use/live/apps', async () => {
      if (!desktop) throw unavailable();
      const { enabled, keptOut } = await settings();
      if (!enabled) throw new IntegrationError('Turn on Computer use in Settings first.', 403);
      listing = undefined;
      return (await running()).flatMap((item) => {
        const rule = ruleFor(item, { keptOut, inLive: true });
        return rule.kind === 'blocked'
          ? []
          : [
              {
                pid: item.pid,
                bundle: item.bundle,
                name: item.name,
                viewOnly: rule.kind === 'view',
              },
            ];
      });
    });
    app.post('/api/computer-use/live/windows', async (request) =>
      selected(
        z
          .object({ pid, bundle: z.string().max(255) })
          .strict()
          .parse(request.body),
        false,
      ).then(({ windows }) => windows),
    );
    app.get('/api/computer-use', status);
    app.patch('/api/computer-use', async (request, reply) => {
      if (!desktop) return reply.code(503).send({ error: unavailable().message });
      const input = z.object({ enabled: z.boolean() }).strict().safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Send enabled as true or false.' });
      await pool.query(
        `INSERT INTO preferences(owner_id,computer_use) VALUES($1,$2)
         ON CONFLICT(owner_id) DO UPDATE SET computer_use=EXCLUDED.computer_use`,
        [ownerId, input.data.enabled],
      );
      if (!input.data.enabled) {
        access.abort(
          new IntegrationError('Computer use was turned off, so this step did not run.', 403),
        );
        await sessions.end();
        grants.clear();
        controls.clear();
        await desktop.request({ op: 'cancel' }).catch(() => {});
      } else if (access.signal.aborted) access = new AbortController();
      return status();
    });
    app.post('/api/computer-use/permission', async (request, reply) => {
      if (!desktop) return reply.code(503).send({ error: unavailable().message });
      const input = z
        .object({ which: z.enum(['accessibility', 'screen']) })
        .strict()
        .safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Name accessibility or screen.' });
      try {
        await desktop.request({ op: 'request', which: input.data.which });
      } catch (error) {
        return reply.code(409).send({
          error: `Nod couldn't ask for this permission: ${error instanceof Error ? error.message : String(error)}`,
        });
      }
      return status();
    });
    app.delete('/api/computer-use/keep-out', async (request, reply) => {
      if (!desktop) return reply.code(503).send({ error: unavailable().message });
      const input = z.object({ bundle }).strict().safeParse(request.body);
      if (!input.success) return reply.code(400).send({ error: 'Name the app to let Nod use.' });
      await removeKeepOut(pool, ownerId, 'computer_keep_out', input.data.bundle);
      return status();
    });
  }

  return {
    available: Boolean(desktop),
    liveWindow,
    liveIntake: sessions.intake,
    prepare,
    needsCheck,
    checked,
    execute,
    keepOut,
    registerRoutes,
  };
}

export type ComputerUse = ReturnType<typeof createComputerUse>;
