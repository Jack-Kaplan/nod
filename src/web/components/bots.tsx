import { workspaceText } from '../strings/workspace';
import { plainText } from '../lib/markdown';
import { chatText } from '../strings/chat';
import { commonText } from '../strings/common';
import {
  lengthStyle,
  setter,
  onMount,
  defineView,
  onChanges,
  injectValue,
  injection,
  teleport,
  Suspense,
} from '../lib/view';
import { shallowRef, computed, defineAsyncComponent, type VNodeChild } from 'vue';
import type { Activity, Schedule, Task } from '../../shared/contracts';
import { botEmojis, botInstructionsLimit, botNameLimit, pickBotName } from '../../shared/bots';
import { defaultNodClayAvatar, parseClayAvatar, pickBotClayAvatar } from '../../shared/clay-avatar';
import { api, errorMessage } from '../lib/api';
import { botActivity, botPath, type Bot } from '../lib/bots';
import { clayRoles, useClayAvailable } from '../lib/clay-avatar';

import { ChevronRight, LoaderCircle, Pencil, Plus, Settings, X } from '../design/icons';
import { Tooltip } from '../design/tooltip';
import { NodModelName, BotModel } from './model-choices';
import { NodAvatar, BotAvatar } from './bot-avatar';
import { ClayAvatarDialog } from './clay-avatar-dialog';
import { LiveLine } from './live-line';
import { sidebarItems } from '../lib/navigation';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Loading,
  Notice,
} from '../design/ui';
import { EmojiCatalog } from './emoji-picker';
import { Tabs } from '../design/tabs';
import { PanelWork, sortSchedules, sortWork, type WorkView } from './bot-work';
import { usePageData } from '../hooks/use-page-data';
import { schedulesPath } from '../lib/schedule-reconciliation';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
const WorkDialog = defineAsyncComponent(() => import('./work-dialog'));
function botLine(bot: Bot) {
  if (bot.status === 'needs_you' && bot.question) return chatText.needsYou(plainText(bot.question));
  const last = bot.lastMessage;
  if (!last) return bot.job || chatText.noMessagesYet;
  return last.from === 'owner' ? workspaceText.you + plainText(last.text) : plainText(last.text);
}
function plain(event: MouseEvent) {
  return !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0);
}
export function toast(text: string) {
  window.dispatchEvent(
    new CustomEvent('nod:toast', {
      detail: text,
    }),
  );
}
export const Toasts = defineView(function Toasts() {
  const text = shallowRef('');

  const open = shallowRef(false);

  onMount(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const show = (event: Event) => {
      text.value = (event as CustomEvent<string>).detail;
      open.value = true;
      clearTimeout(timer);
      timer = setTimeout(() => {
        open.value = false;
      }, 2400);
    };
    window.addEventListener('nod:toast', show);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('nod:toast', show);
    };
  });
  return () => {
    return text.value ? (
      <div
        class="bot-toast"
        role="status"
        data-open={open.value || undefined}
        onTransitionend={(event) => {
          if (!open.value && event.propertyName === 'opacity') text.value = '';
        }}
      >
        {text.value}
      </div>
    ) : null;
  };
});
const botsChanged = () => window.dispatchEvent(new Event('nod:bots-changed'));
async function changeBot(id: string, body: object) {
  const result = await api<Bot>(`/api/bots/${id}`, {
    method: 'PATCH',
    headers: {
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  botsChanged();
  return result;
}
export function newBot() {
  window.dispatchEvent(new Event('nod:new-bot'));
}
async function removeBot(id: string) {
  await api(`/api/bots/${id}`, {
    method: 'DELETE',
  });
  botsChanged();
}
const ContextMenu = defineView(function ContextMenu(props: {
  bot: Bot;
  point: {
    x: number;
    y: number;
  };
  onClose(): void;
  onEdit(): void;
  onRemove(): void;
}) {
  const menu = shallowRef<HTMLDivElement | null>(null);
  const position = shallowRef(props.point);

  onChanges(
    () => [props.point],
    () => {
      const element = menu.value;
      if (!element) return;
      position.value = {
        x: Math.min(props.point.x, window.innerWidth - element.offsetWidth - 8),
        y: Math.min(props.point.y, window.innerHeight - element.offsetHeight - 8),
      };
      element.querySelector<HTMLButtonElement>('button')?.focus();
    },
  );
  onChanges(
    () => [props.onClose],
    () => {
      const outside = (event: PointerEvent) => {
        if (!menu.value?.contains(event.target as Node)) props.onClose();
      };
      const key = (event: globalThis.KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        props.onClose();
      };
      document.addEventListener('pointerdown', outside, true);
      document.addEventListener('keydown', key, true);
      window.addEventListener('scroll', props.onClose, true);
      window.addEventListener('resize', props.onClose);
      return () => {
        document.removeEventListener('pointerdown', outside, true);
        document.removeEventListener('keydown', key, true);
        window.removeEventListener('scroll', props.onClose, true);
        window.removeEventListener('resize', props.onClose);
      };
    },
  );
  return () => {
    return teleport(
      <div
        ref={menu}
        class="bot-context"
        role="menu"
        aria-label={chatText.valueOptions(String(props.bot.name))}
        style={{
          left: lengthStyle(position.value.x),
          top: lengthStyle(position.value.y),
        }}
      >
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            props.onClose();
            props.onEdit();
          }}
        >
          {chatText.editNod}
        </button>
        <button
          type="button"
          role="menuitem"
          class="danger"
          onClick={() => {
            props.onClose();
            props.onRemove();
          }}
        >
          {chatText.remove}
          {props.bot.name}
        </button>
      </div>,
      document.body,
    );
  };
});
const navBleed = 1.4;
function dotColor(avatar: string) {
  const clay = avatar ? parseClayAvatar(avatar) : defaultNodClayAvatar;
  return clay
    ? {
        ['--bot-dot' as string]: clayRoles(clay.color).base,
      }
    : undefined;
}
const BotScroll = defineView(function BotScroll(
  props: {
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const box = shallowRef<HTMLDivElement | null>(null);
  const thumb = shallowRef<HTMLDivElement | null>(null);
  const update = shallowRef<(show: boolean) => void>(() => {});
  onMount(() => {
    const scroller = box.value;
    const bar = thumb.value;
    if (!scroller || !bar) return;
    let hide: number | undefined;
    update.value = (show) => {
      const { scrollTop, clientHeight } = scroller;
      const content = scroller.firstElementChild;
      const scrollHeight =
        content instanceof HTMLElement ? content.offsetHeight : scroller.scrollHeight;
      const range = scrollHeight - clientHeight;
      scroller.toggleAttribute('data-above', scrollTop > 1);
      scroller.toggleAttribute('data-below', scrollTop < range - 1);
      bar.hidden = range <= 1;
      if (range <= 1) return;
      const size = Math.max(24, (clientHeight * clientHeight) / scrollHeight);
      bar.style.height = `${size}px`;
      bar.style.transform = `translateY(${(scrollTop / range) * (clientHeight - size)}px)`;
      if (!show) return;
      bar.toggleAttribute('data-active', true);
      window.clearTimeout(hide);
      hide = window.setTimeout(() => bar.toggleAttribute('data-active', false), 900);
    };
    const scroll = () => update.value(true);
    const observer = new ResizeObserver(() => update.value(false));
    observer.observe(scroller);
    if (scroller.firstElementChild) observer.observe(scroller.firstElementChild);
    scroller.addEventListener('scroll', scroll, {
      passive: true,
    });
    update.value(false);
    return () => {
      window.clearTimeout(hide);
      observer.disconnect();
      scroller.removeEventListener('scroll', scroll);
    };
  });
  return () => {
    const drag = (event: PointerEvent) => {
      const scroller = box.value;
      if (!scroller || event.button !== 0) return;
      event.preventDefault();
      const bar = event.currentTarget as HTMLDivElement;
      bar.setPointerCapture(event.pointerId);
      const startY = event.clientY;
      const startTop = scroller.scrollTop;
      const ratio =
        (scroller.scrollHeight - scroller.clientHeight) /
        Math.max(1, scroller.clientHeight - bar.offsetHeight);
      bar.toggleAttribute('data-dragging', true);
      const move = (next: PointerEvent) => {
        scroller.scrollTop = startTop + (next.clientY - startY) * ratio;
      };
      const stop = () => {
        bar.toggleAttribute('data-dragging', false);
        bar.removeEventListener('pointermove', move);
        bar.removeEventListener('pointerup', stop);
        bar.removeEventListener('pointercancel', stop);
      };
      bar.addEventListener('pointermove', move);
      bar.addEventListener('pointerup', stop);
      bar.addEventListener('pointercancel', stop);
    };
    return (
      <div class="bot-scroll">
        <div ref={box} class="bot-scroller">
          {renderSlotContent()}
        </div>
        <div ref={thumb} class="bot-thumb" aria-hidden="true" hidden onPointerdown={drag} />
      </div>
    );
  };
});
const EditBotDialog = defineView(function EditBotDialog(props: { bot: Bot; onClose(): void }) {
  const available = useClayAvailable();
  const open = shallowRef(true);

  const name = shallowRef(props.bot.name);

  const avatar = shallowRef(props.bot.avatar);
  const setAvatar = setter(avatar);
  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    async function save(nextName: string, nextAvatar: string) {
      const trimmed = nextName.trim();
      if (busy.value || !trimmed) return;
      const change = {
        ...(trimmed !== props.bot.name && {
          name: trimmed,
        }),
        ...(nextAvatar !== props.bot.avatar && {
          avatar: nextAvatar,
        }),
      };
      if (!Object.keys(change).length) {
        open.value = false;
        props.onClose();
        return;
      }
      busy.value = true;
      error.value = '';
      try {
        await changeBot(props.bot.id, change);
        toast(`Saved ${trimmed}`);
        open.value = false;
        props.onClose();
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    if (available.value) {
      return (
        <ClayAvatarDialog
          open={open.value}
          mode="edit"
          initialName={name.value}
          avatar={avatar.value}
          fallbackAvatar={parseClayAvatar(avatar.value) ?? defaultNodClayAvatar}
          busy={busy.value}
          error={error.value}
          onClearError={() => {
            error.value = '';
          }}
          onOpenChange={(next) => {
            open.value = next;
            if (!next) props.onClose();
          }}
          onSubmit={({ name: nextName, avatar: nextAvatar }) => save(nextName, nextAvatar)}
        />
      );
    }
    return (
      <Dialog
        open={open.value}
        onOpenChange={(next) => {
          if (busy.value) return;
          open.value = next;
          if (!next) props.onClose();
        }}
      >
        <DialogContent className="new-bot-dialog" aria-describedby={undefined}>
          <DialogTitle>
            {chatText.edit}
            {props.bot.name}
          </DialogTitle>
          <form
            autocomplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void save(name.value, avatar.value);
            }}
          >
            <div class="new-bot-identity">
              <AvatarField
                name={name.value.trim() || props.bot.name}
                avatar={avatar.value}
                onPick={setAvatar}
              />
              <Input
                aria-label={commonText.name}
                placeholder={commonText.name}
                value={name.value}
                maxlength={botNameLimit}
                disabled={busy.value}
                onInput={(event) => {
                  name.value = event.target.value;
                  error.value = '';
                }}
              />
            </div>
            {error.value && <Notice kind="error">{error.value}</Notice>}
            <Button type="submit" disabled={busy.value || !name.value.trim()}>
              {busy.value ? commonText.saving : commonText.save}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    );
  };
});
const RemoveBotDialog = defineView(function RemoveBotDialog(props: {
  bot: Bot;
  onClose(): void;
  onRemoved(): void;
}) {
  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    async function remove() {
      busy.value = true;
      error.value = '';
      try {
        await removeBot(props.bot.id);
        toast(`Removed ${props.bot.name}`);
        props.onRemoved();
        props.onClose();
      } catch (cause) {
        error.value = errorMessage(cause);
        busy.value = false;
      }
    }
    return (
      <Dialog open onOpenChange={(next) => !next && !busy.value && props.onClose()}>
        <DialogContent className="delete-plan-dialog">
          <DialogTitle>
            {chatText.remove}
            {props.bot.name}?
          </DialogTitle>
          <DialogDescription>{chatText.stopsItsChatAndWorkAndDeletes}</DialogDescription>
          {error.value && <Notice kind="error">{error.value}</Notice>}
          <div class="delete-plan-actions">
            <Button variant="ghost" disabled={busy.value} onClick={props.onClose}>
              {commonText.cancel}
            </Button>
            <Button variant="destructive" disabled={busy.value} onClick={() => void remove()}>
              {busy.value ? chatText.removing : commonText.remove}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    );
  };
});
const sidebarFootPaths = new Set(['/apps', '/channels', '/artifacts']);
export const BotNav = defineView(function BotNav(props: {
  bots: Bot[];
  activity?: Activity[];
  activeId?: string;
  mainActive: boolean;
  nodLine: string;
  nodUnread: boolean;
  nodWorking: boolean;
  path: string;
  settingsActive: boolean;
  unread(bot: Bot): boolean;
  onNavigate(path: string): void;
  onSettings(): void;
  rail?: boolean;
}) {
  const rail = computed(() => props.rail ?? false);
  const known = shallowRef<Set<string> | null>(null);
  const fresh = shallowRef<Set<string>>(new Set());

  const menu = shallowRef<{
    bot: Bot;
    point: {
      x: number;
      y: number;
    };
  }>();

  const editing = shallowRef<Bot>();

  const removing = shallowRef<Bot>();

  const ids = computed(() => props.bots.map((bot) => bot.id).join());
  const list = shallowRef<HTMLUListElement | null>(null);
  const rowTops = shallowRef(new Map<string, number>());
  onChanges(
    () => [ids.value],
    () => {
      const rows = [
        ...(list.value?.querySelectorAll<HTMLElement>(':scope > li[data-bot-id]') ?? []),
      ];
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const tops = new Map<string, number>();
      for (const row of rows) {
        const id = row.dataset.botId!;
        const top = row.offsetTop;
        tops.set(id, top);
        const before = rowTops.value.get(id);
        if (still || before === undefined || before === top) continue;
        row.animate(
          [
            {
              transform: `translateY(${before - top}px)`,
            },
            {
              transform: 'translateY(0)',
            },
          ],
          {
            duration: 360,
            easing: 'cubic-bezier(0.2, 0, 0, 1)',
          },
        );
      }
      rowTops.value = tops;
    },
  );
  onChanges(
    () => [ids.value],
    () => {
      const next = new Set(props.bots.map((bot) => bot.id));
      if (known.value) {
        const added = [...next].filter((id) => !known.value!.has(id));
        if (added.length) {
          fresh.value = new Set(added);
          const timer = window.setTimeout(() => {
            fresh.value = new Set();
          }, 1800);
          known.value = next;
          return () => window.clearTimeout(timer);
        }
      }
      known.value = next;
    },
  );
  return () => {
    const activeRemoving = removing.value;
    const activeMenu = menu.value;
    const link = (path: string) => (event: MouseEvent) => {
      if (!plain(event)) return;
      event.preventDefault();
      props.onNavigate(path);
    };
    const chatLink = (path: string) => (event: MouseEvent) => {
      link(path)(event);
      if (!event.defaultPrevented) return;
      let frames = 30;
      const focus = () => {
        const handled = !window.dispatchEvent(
          new Event('nod:focus-composer', {
            cancelable: true,
          }),
        );
        if (!handled && --frames > 0) requestAnimationFrame(focus);
      };
      requestAnimationFrame(focus);
    };
    const openMenu = (
      bot: Bot,
      point: {
        x: number;
        y: number;
      },
    ) => {
      menu.value = {
        bot,
        point,
      };
    };
    return (
      <nav class="bot-nav" aria-label={chatText.chats}>
        <div class="bot-top">
          <Button variant="ghost" size="icon" aria-label={chatText.newNod} onClick={newBot}>
            <Plus size={16} aria-hidden="true" />
          </Button>
        </div>
        <Tooltip
          content={rail.value ? commonText.nod : undefined}
          detail={props.nodLine || chatText.askMeAnything}
          side="right"
          delay={500}
        >
          <a
            href="/"
            class="bot-brand"
            aria-current={props.mainActive ? 'page' : undefined}
            onClick={chatLink('/')}
          >
            <NodAvatar
              state={props.nodWorking ? 'working' : 'idle'}
              paused={!props.nodWorking}
              bleed={navBleed}
            />
            <span class="bot-meta">
              <span class="bot-name">{commonText.nod}</span>
              <span class={`bot-sub${props.nodUnread ? ' bot-sub-unread' : ''}`}>
                {props.nodWorking ? (
                  <LiveLine
                    item={props.activity?.find((item) => !item.botId && !item.background)}
                    history={false}
                  />
                ) : (
                  props.nodLine || chatText.askMeAnything
                )}
              </span>
            </span>
            {props.nodWorking && <span class="sr-only">{commonText.working}</span>}
            {props.nodUnread && (
              <span class="bot-dot" style={dotColor('')}>
                <span class="sr-only">{chatText.unread}</span>
              </span>
            )}
          </a>
        </Tooltip>
        {props.bots.length > 0 && (
          <>
            <hr class="bot-divider" aria-hidden="true" />
            <BotScroll>
              <ul class="bot-list" ref={list}>
                {props.bots.map((bot) => {
                  const active = bot.id === props.activeId;
                  const isUnread = !active && props.unread(bot);
                  const live = botActivity(props.activity, bot.id);
                  return (
                    <li
                      key={bot.id}
                      data-bot-id={bot.id}
                      class={fresh.value.has(bot.id) ? 'bot-fresh' : ''}
                    >
                      <Tooltip
                        content={rail.value ? bot.name : undefined}
                        detail={botLine(bot)}
                        side="right"
                        delay={500}
                      >
                        <a
                          href={botPath(bot.id)}
                          class="bot-item"
                          aria-current={active ? 'page' : undefined}
                          onClick={chatLink(botPath(bot.id))}
                          onContextmenu={(event) => {
                            event.preventDefault();
                            openMenu(bot, {
                              x: event.clientX,
                              y: event.clientY,
                            });
                          }}
                          onKeydown={(event: KeyboardEvent) => {
                            if (
                              event.key !== 'ContextMenu' &&
                              !(event.shiftKey && event.key === 'F10')
                            )
                              return;
                            event.preventDefault();
                            const box = (
                              event.currentTarget as HTMLAnchorElement
                            ).getBoundingClientRect();
                            openMenu(bot, {
                              x: box.left + 24,
                              y: box.bottom,
                            });
                          }}
                        >
                          <BotAvatar
                            name={bot.name}
                            avatar={bot.avatar}
                            status={bot.status}
                            paused={bot.status === 'idle'}
                            bleed={navBleed}
                          />
                          <span class="bot-meta">
                            <span class="bot-name">{bot.name}</span>
                            <span class={`bot-sub${isUnread ? ' bot-sub-unread' : ''}`}>
                              {bot.status === 'working' ? (
                                <LiveLine item={live} history={false} />
                              ) : (
                                botLine(bot)
                              )}
                            </span>
                          </span>
                          {bot.status === 'working' && (
                            <span class="sr-only">{commonText.working}</span>
                          )}
                          {bot.status === 'needs_you' && (
                            <span class="sr-only">{commonText.needsYou}</span>
                          )}
                          {isUnread && (
                            <span class="bot-dot" style={dotColor(bot.avatar)}>
                              <span class="sr-only">{chatText.unread}</span>
                            </span>
                          )}
                        </a>
                      </Tooltip>
                    </li>
                  );
                })}
              </ul>
            </BotScroll>
          </>
        )}
        <div class="bot-foot">
          {sidebarItems
            .filter((item) => sidebarFootPaths.has(item.path))
            .map((item) => (
              <a
                key={item.path}
                href={item.path}
                class="bot-foot-item"
                aria-current={props.path === item.path ? 'page' : undefined}
                onClick={link(item.path)}
              >
                <item.icon size={16} aria-hidden="true" />
                <span>{item.label}</span>
              </a>
            ))}
          <button
            type="button"
            class="bot-foot-item"
            aria-current={props.settingsActive ? 'page' : undefined}
            onClick={props.onSettings}
          >
            <Settings size={16} aria-hidden="true" />
            <span>{commonText.settings}</span>
          </button>
        </div>
        {activeMenu && (
          <ContextMenu
            bot={activeMenu.bot}
            point={activeMenu.point}
            onClose={() => {
              menu.value = undefined;
            }}
            onEdit={() => {
              editing.value = activeMenu.bot;
            }}
            onRemove={() => {
              removing.value = activeMenu.bot;
            }}
          />
        )}
        {editing.value && (
          <EditBotDialog
            key={editing.value.id}
            bot={editing.value}
            onClose={() => {
              editing.value = undefined;
            }}
          />
        )}
        {activeRemoving && (
          <RemoveBotDialog
            key={activeRemoving.id}
            bot={activeRemoving}
            onClose={() => {
              removing.value = undefined;
            }}
            onRemoved={() => {
              if (activeRemoving.id === props.activeId) props.onNavigate('/');
            }}
          />
        )}
      </nav>
    );
  };
});
export const ChatTop = defineView(function ChatTop(props: {
  bot?: Bot;
  toolsRef?(element: HTMLDivElement | null): void;
}) {
  const panel = injectValue(PanelContext);
  return () => {
    const summary = props.bot ? props.bot.job || chatText.noJobYet : chatText.yourMainAssistant;
    return (
      <header class="chat-top">
        <h1 class="chat-pill-wrap">
          <button
            type="button"
            class="chat-pill"
            aria-expanded={panel.value.shown}
            aria-controls="bot-panel"
            title={summary}
            onClick={panel.value.toggle}
          >
            {props.bot ? (
              <BotAvatar
                name={props.bot.name}
                avatar={props.bot.avatar}
                status={props.bot.status}
                size="sm"
                paused={props.bot.status === 'idle'}
              />
            ) : (
              <NodAvatar size="sm" paused={!panel.value.running && !panel.value.needs} />
            )}
            <span class="chat-pill-name">{props.bot?.name ?? commonText.nod}</span>
            {(panel.value.needs > 0 || panel.value.running > 0) && (
              <span class="chat-pill-work" data-needs={panel.value.needs > 0 || undefined}>
                {panel.value.needs > 0 ? (
                  <>
                    <span class="chat-pill-dot" aria-hidden="true" />
                    {panel.value.needs === 1
                      ? commonText.needsYou
                      : chatText.needsNeedYou(String(panel.value.needs))}
                  </>
                ) : (
                  <>
                    <LoaderCircle size={12} className="spin" aria-hidden="true" />
                    {panel.value.running}
                    {chatText.running}
                  </>
                )}
              </span>
            )}
          </button>
        </h1>
        <div
          class="chat-top-tools"
          ref={(node) => props.toolsRef?.(node as HTMLDivElement | null)}
        />
      </header>
    );
  };
});
async function uploadAvatar(dataUrl: string) {
  const blob = await (await fetch(dataUrl)).blob();
  const body = new FormData();
  body.append(
    'file',
    new File([blob], `avatar.${blob.type.split('/')[1] ?? 'webp'}`, {
      type: blob.type,
    }),
  );
  return (
    await api<{
      url: string;
    }>('/api/uploads', {
      method: 'POST',
      body,
    })
  ).url;
}
function resizedImage(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (!/^image\/(png|jpeg|webp)$/.test(file.type))
      return reject(new Error(chatText.chooseAPngJpgOrWebpImage));
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => {
      const size = 256;
      const canvas = document.createElement('canvas');
      canvas.width = size;
      canvas.height = size;
      const context = canvas.getContext('2d')!;
      const side = Math.min(image.naturalWidth, image.naturalHeight);
      context.drawImage(
        image,
        (image.naturalWidth - side) / 2,
        (image.naturalHeight - side) / 2,
        side,
        side,
        0,
        0,
        size,
        size,
      );
      URL.revokeObjectURL(url);
      const webp = canvas.toDataURL('image/webp', 0.86);
      resolve(webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/jpeg', 0.86));
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(chatText.thisImageCouldNotBeRead));
    };
    image.src = url;
  });
}
const AvatarMenu = defineView(function AvatarMenu(props: {
  onPick(next: string): Promise<unknown> | void;
  onCustomize?(): void;
  onClose(): void;
}) {
  const tab = shallowRef<'emoji' | 'upload'>('emoji');

  const busy = shallowRef(false);

  const save = (next: string | Promise<string>, done?: string) => {
    busy.value = true;
    void Promise.resolve(next)
      .then(props.onPick)
      .then(() => {
        if (done) toast(done);
        props.onClose();
      })
      .catch((cause) => toast(errorMessage(cause)))
      .finally(() => {
        busy.value = false;
      });
  };
  const available = useClayAvailable();
  return () => {
    const activeOnCustomize = props.onCustomize;
    return (
      <div class="avatar-menu" role="dialog" aria-label={chatText.changeAvatar}>
        {activeOnCustomize && available.value && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => {
              props.onClose();
              activeOnCustomize();
            }}
          >
            {chatText.customize3dAvatar}
          </Button>
        )}
        <div class="avatar-tabs" role="tablist">
          {(
            [
              ['emoji', chatText.emoji],
              ['upload', chatText.upload],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab.value === key}
              onClick={() => {
                tab.value = key;
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {tab.value === 'emoji' ? (
          <div class="avatar-catalog">
            <Suspense fallback={<Loading />}>
              <EmojiCatalog
                autoFocus={false}
                skinTones={false}
                onSelect={(emoji) => !busy.value && save(emoji)}
              />
            </Suspense>
          </div>
        ) : (
          <div class="avatar-upload">
            <label>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                hidden
                onChange={(event) => {
                  const file = (event.currentTarget as HTMLInputElement).files?.[0];
                  (event.currentTarget as HTMLInputElement).value = '';
                  if (file) save(resizedImage(file).then(uploadAvatar), chatText.avatarUpdated);
                }}
              />
              <Button render={<span />} variant="secondary" size="sm">
                {chatText.chooseImage}
              </Button>
            </label>
            <span class="avatar-hint">{chatText.pngOrJpgSquareWorksBest}</span>
          </div>
        )}
        <button type="button" class="sr-only" onClick={props.onClose}>
          {commonText.close}
        </button>
      </div>
    );
  };
});
const AvatarField = defineView(function AvatarField(props: {
  name: string;
  avatar: string;
  status?: Bot['status'];
  bot?: Bot;
  size?: 'lg' | 'hero';
  onPick(next: string): Promise<unknown> | void;
}) {
  const size = computed(() => props.size ?? 'lg');
  const available = useClayAvailable();
  const menuOpen = shallowRef(false);
  const setMenuOpen = setter(menuOpen);
  const clayOpen = shallowRef(false);
  const setClayOpen = setter(clayOpen);
  const busy = shallowRef(false);

  const error = shallowRef('');

  const root = shallowRef<HTMLSpanElement | null>(null);
  const trigger = shallowRef<HTMLButtonElement | null>(null);
  const closeMenu = () => {
    setMenuOpen(false);
    trigger.value?.focus();
  };
  onChanges(
    () => [menuOpen.value],
    () => {
      if (!menuOpen.value) return;
      const outside = (event: PointerEvent) => {
        if (!root.value?.contains(event.target as Node)) setMenuOpen(false);
      };
      const key = (event: globalThis.KeyboardEvent) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
      };
      document.addEventListener('pointerdown', outside, true);
      window.addEventListener('keydown', key, true);
      return () => {
        document.removeEventListener('pointerdown', outside, true);
        window.removeEventListener('keydown', key, true);
      };
    },
  );
  onChanges(
    () => [available.value, clayOpen.value, props.bot],
    () => {
      if (!available.value && clayOpen.value && !props.bot) {
        setClayOpen(false);
        setMenuOpen(true);
      }
    },
  );
  return () => {
    const fallback = parseClayAvatar(props.avatar) ?? defaultNodClayAvatar;
    return (
      <span class="avatar-wrap" ref={root}>
        <button
          ref={trigger}
          type="button"
          class="avatar-button"
          aria-expanded={menuOpen.value || clayOpen.value}
          aria-label={chatText.changeAvatar}
          onClick={() => {
            if (available.value) {
              error.value = '';
              setClayOpen(true);
            } else {
              setMenuOpen((value) => !value);
            }
          }}
          onContextmenu={(event) => {
            if (!available.value) return;
            event.preventDefault();
            setMenuOpen(true);
          }}
        >
          <BotAvatar
            name={props.name}
            avatar={props.avatar}
            status={props.status}
            size={size.value}
            paused={!props.status || props.status === 'idle'}
          />
          <span class="avatar-edit-badge" aria-hidden="true">
            <Pencil size={11} />
          </span>
        </button>
        {menuOpen.value && (
          <AvatarMenu
            onPick={props.onPick}
            onCustomize={() => {
              error.value = '';
              setClayOpen(true);
            }}
            onClose={closeMenu}
          />
        )}
        {props.bot
          ? clayOpen.value && <EditBotDialog bot={props.bot} onClose={() => setClayOpen(false)} />
          : available.value && (
              <ClayAvatarDialog
                open={clayOpen.value}
                mode="edit"
                title={chatText.editValue(String(props.name))}
                initialName={props.name}
                canEditName={false}
                avatar={props.avatar}
                fallbackAvatar={fallback}
                busy={busy.value}
                error={error.value}
                onClearError={() => {
                  error.value = '';
                }}
                onOpenChange={setClayOpen}
                onSubmit={async ({ avatar: next }) => {
                  busy.value = true;
                  error.value = '';
                  try {
                    await props.onPick(next);
                    toast(chatText.avatarUpdated);
                    setClayOpen(false);
                  } catch (cause) {
                    error.value = errorMessage(cause);
                  } finally {
                    busy.value = false;
                  }
                }}
              />
            )}
      </span>
    );
  };
});
export const NewBotDialog = defineView(function NewBotDialog(props: {
  bots: Bot[];
  onCreated(bot: Bot): void;
}) {
  const available = useClayAvailable();
  const open = shallowRef(false);
  const setOpen = setter(open);
  const name = shallowRef('');

  const avatar = shallowRef('');
  const setAvatar = setter(avatar);
  const clayAvatar = shallowRef('');

  const error = shallowRef('');

  const busy = shallowRef(false);

  const taken = shallowRef(props.bots);
  const createdBot = shallowRef(false);
  onMount(() => {
    const show = () => {
      clayAvatar.value = pickBotClayAvatar(taken.value.map((bot) => bot.avatar));
      const free = botEmojis.filter((emoji) => !taken.value.some((bot) => bot.avatar === emoji));
      const choices = free.length ? free : botEmojis;
      setAvatar(choices[Math.floor(Math.random() * choices.length)]!);
      name.value = pickBotName(taken.value.map((bot) => bot.name));
      error.value = '';
      createdBot.value = false;
      setOpen(true);
    };
    window.addEventListener('nod:new-bot', show);
    return () => window.removeEventListener('nod:new-bot', show);
  });
  return () => {
    taken.value = props.bots;
    async function create(nextName: string, nextAvatar: string) {
      if (busy.value || !nextName.trim()) return;
      busy.value = true;
      error.value = '';
      try {
        const created = await api<Bot>('/api/bots', {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            name: nextName,
            avatar: nextAvatar,
          }),
        });
        botsChanged();
        createdBot.value = true;
        setOpen(false);
        props.onCreated(created);
      } catch (cause) {
        error.value = errorMessage(cause);
      } finally {
        busy.value = false;
      }
    }
    if (available.value) {
      const fallback = parseClayAvatar(clayAvatar.value) ?? defaultNodClayAvatar;
      return (
        <ClayAvatarDialog
          open={open.value}
          mode="create"
          initialName={name.value}
          avatar={clayAvatar.value}
          fallbackAvatar={fallback}
          busy={busy.value}
          error={error.value}
          onClearError={() => {
            error.value = '';
          }}
          onOpenChange={setOpen}
          finalFocus={() => !createdBot.value}
          onSubmit={({ name: nextName, avatar: nextAvatar }) => create(nextName, nextAvatar)}
        />
      );
    }
    return (
      <Dialog open={open.value} onOpenChange={(next) => !busy.value && setOpen(next)}>
        <DialogContent
          className="new-bot-dialog"
          aria-describedby={undefined}
          finalFocus={() => !createdBot.value}
        >
          <DialogTitle>{chatText.styleYourNod}</DialogTitle>
          <form
            autocomplete="off"
            onSubmit={(event) => {
              event.preventDefault();
              void create(name.value, avatar.value);
            }}
          >
            <div class="new-bot-identity">
              <AvatarField
                name={name.value.trim() || 'A'}
                avatar={avatar.value}
                onPick={setAvatar}
              />
              <Input
                autofocus
                aria-label={commonText.name}
                placeholder={commonText.name}
                value={name.value}
                onFocus={(event) => (event.currentTarget as HTMLInputElement).select()}
                maxlength={botNameLimit}
                disabled={busy.value}
                onInput={(event) => {
                  name.value = event.target.value;
                  error.value = '';
                }}
              />
            </div>
            {error.value && <Notice kind="error">{error.value}</Notice>}
            <Button type="submit" disabled={busy.value || !name.value.trim()}>
              {busy.value ? commonText.creating : chatText.create}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    );
  };
});
const NameField = defineView(function NameField(props: { bot: Bot }) {
  const value = shallowRef(props.bot.name);
  const setValue = setter(value);
  const editing = shallowRef(false);
  onChanges(
    () => [props.bot.name],
    () => {
      if (!editing.value) setValue(props.bot.name);
    },
  );
  return () => {
    function commit() {
      if (!editing.value) return setValue(props.bot.name);
      editing.value = false;
      const next = value.value.replace(/\s+/g, ' ').trim();
      if (!next || next === props.bot.name) return setValue(props.bot.name);
      void changeBot(props.bot.id, {
        name: next,
      }).catch((cause) => {
        toast(errorMessage(cause));
        setValue(props.bot.name);
      });
    }
    return (
      <input
        class="panel-name"
        value={value.value}
        maxlength={botNameLimit}
        aria-label={commonText.name}
        onFocus={() => {
          editing.value = true;
        }}
        onInput={(event) => setValue((event.currentTarget as HTMLInputElement).value)}
        onBlur={commit}
        onKeydown={(event) => {
          if (event.key === 'Enter') (event.currentTarget as HTMLInputElement).blur();
          if (event.key !== 'Escape') return;
          event.preventDefault();
          editing.value = false;
          setValue(props.bot.name);
          (event.currentTarget as HTMLInputElement).blur();
        }}
      />
    );
  };
});
const InstructionsRow = defineView(function InstructionsRow(props: { bot: Bot }) {
  const editing = shallowRef(false);

  return () => {
    const text = props.bot.instructions.trim();
    const words = text ? text.split(/\s+/u).length : 0;
    const lines = text ? text.split(/\n+/u).length : 0;
    const count = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
    const summary = !words
      ? commonText.none
      : lines > 1
        ? `${count(lines, 'line')} · ${count(words, 'word')}`
        : count(words, 'word');
    return (
      <>
        <button
          type="button"
          class="panel-row-head"
          aria-label={chatText.editInstructions}
          onClick={() => {
            editing.value = true;
          }}
        >
          <span>{chatText.instructions}</span>
          <span class="panel-row-value">{summary}</span>
          <ChevronRight size={14} aria-hidden="true" className="panel-row-icon" />
        </button>
        {editing.value && (
          <InstructionsDialog
            bot={props.bot}
            onClose={() => {
              editing.value = false;
            }}
          />
        )}
      </>
    );
  };
});
const InstructionsDialog = defineView(function InstructionsDialog(props: {
  bot: Bot;
  onClose(): void;
}) {
  const value = shallowRef(props.bot.instructions);

  const busy = shallowRef(false);

  const error = shallowRef('');

  return () => {
    const changed = value.value.trim() !== props.bot.instructions.trim();
    async function save() {
      if (!changed) return props.onClose();
      busy.value = true;
      error.value = '';
      try {
        await changeBot(props.bot.id, {
          instructions: value.value.trim(),
        });
        props.onClose();
      } catch (cause) {
        error.value = errorMessage(cause);
        busy.value = false;
      }
    }
    return (
      <Dialog open onOpenChange={(next) => !next && !busy.value && props.onClose()}>
        <DialogContent className="instructions-dialog">
          <DialogTitle>{chatText.instructions}</DialogTitle>
          <DialogDescription>
            {chatText.tell}
            {props.bot.name}
            {chatText.whatToAlwaysOrNeverDoInstructions}
          </DialogDescription>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <textarea
              class="input"
              value={value.value}
              rows={10}
              autofocus
              aria-label={chatText.instructions}
              placeholder={chatText.keepAnswersShortAlwaysReplyInEnglish}
              maxlength={botInstructionsLimit}
              disabled={busy.value}
              onInput={(event) => {
                value.value = (event.currentTarget as HTMLTextAreaElement).value;
                error.value = '';
              }}
              onKeydown={(event) => {
                if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                void save();
              }}
            />
            {error.value && <Notice kind="error">{error.value}</Notice>}
            <div class="instructions-dialog-actions">
              <Button type="button" variant="ghost" disabled={busy.value} onClick={props.onClose}>
                {commonText.cancel}
              </Button>
              <Button type="submit" disabled={busy.value || !changed}>
                {busy.value ? commonText.saving : commonText.save}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    );
  };
});
const PanelContext = injection<{
  shown: boolean;
  toggle(): void;
  needs: number;
  running: number;
}>({
  shown: false,
  toggle() {},
  needs: 0,
  running: 0,
});
function useFirstWork(
  source: () => {
    botId: string;
    visible: boolean;
    tasks: string[] | null;
    schedules: string[] | null;
    onFirst: () => void;
  },
) {
  const inputs = computed(source);
  const seen = shallowRef(new Map<string, Set<string>>());
  const tasksKey = computed(() => inputs.value.tasks?.join() ?? null);
  const schedulesKey = computed(() => inputs.value.schedules?.join() ?? null);
  onChanges(
    () => [inputs.value.botId, inputs.value.visible, tasksKey.value, schedulesKey.value],
    () => {
      if (!inputs.value.visible) return;
      const fresh = (kind: 'task' | 'schedule', ids: string[] | null) => {
        if (!ids) return false;
        const key = `${kind}:${inputs.value.botId}`;
        const known = seen.value.get(key);
        seen.value.set(key, new Set(ids));
        const preference = `nod.panel-first.${kind}.${inputs.value.botId}` as const;
        if (!known) {
          if (ids.length) writeUiPreference(preference, 'seen');
          return false;
        }
        if (readUiPreference(preference) || !ids.some((id) => !known.has(id))) return false;
        writeUiPreference(preference, 'opened');
        return true;
      };
      const task = fresh('task', inputs.value.tasks);
      const schedule = fresh('schedule', inputs.value.schedules);
      if (task || schedule) inputs.value.onFirst();
    },
  );
}
export const PanelProvider = defineView(function PanelProvider(
  props: {
    path: string;
    bot?: Bot;
    available: boolean;
    ready: boolean;
    threadId?: string;
    tasks: Task[];
    activity: Activity[];
    onAsk(text: string): void;
    children: VNodeChild;
  },
  renderSlotContent,
) {
  const open = shallowRef(false);

  const leavingFrom = shallowRef<string>();

  const shown = computed(() => open.value && props.available);
  const close = () => {
    if (shown.value) leavingFrom.value = props.path;
    open.value = false;
  };
  const toggle = () => {
    if (shown.value) return close();
    leavingFrom.value = undefined;
    open.value = true;
  };
  const schedules = usePageData<Schedule[]>(schedulesPath);
  const work = computed(() => sortWork(props.tasks, props.bot?.id));
  const plans = computed(
    () => schedules.value.data && sortSchedules(schedules.value.data, props.bot?.id),
  );
  useFirstWork(() => ({
    botId: props.bot?.id ?? `nod-${props.threadId ?? ''}`,
    visible: props.available && Boolean(props.bot || props.threadId),
    tasks: props.ready ? [...work.value.open, ...work.value.done].map((task) => task.id) : null,
    schedules: plans.value
      ? [...plans.value.upcoming, ...plans.value.inactive].map((item) => item.id)
      : null,
    onFirst: () => {
      leavingFrom.value = undefined;
      open.value = true;
    },
  }));
  const needs = computed(
    () =>
      work.value.open.filter((task) => task.status === 'needs_you' || task.status === 'failed')
        .length,
  );
  const view = shallowRef<WorkView | null>(null);
  const setView = setter(view);
  onChanges(
    () => [props.available],
    () => {
      if (!props.available) return;
      const openSchedules = (event: globalThis.MouseEvent) => {
        const link =
          event.target instanceof Element && event.target.closest<HTMLAnchorElement>('a[href]');
        if (!link || event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
        if (!link.closest('.chat-page')) return;
        const url = new URL(link.href);
        if (url.origin !== window.location.origin || url.pathname !== '/tasks') return;
        event.preventDefault();
        setView({
          kind: 'schedules',
        });
      };
      const openTask = (event: Event) => {
        const id = (
          event as CustomEvent<{
            taskId?: unknown;
          }>
        ).detail?.taskId;
        if (typeof id !== 'string') return;
        event.preventDefault();
        setView({
          kind: 'task',
          id,
        });
      };
      const openSchedule = (event: Event) => {
        const id = (
          event as CustomEvent<{
            scheduleId?: unknown;
          }>
        ).detail?.scheduleId;
        event.preventDefault();
        setView(
          typeof id === 'string'
            ? {
                kind: 'schedule',
                id,
              }
            : {
                kind: 'schedules',
              },
        );
      };
      document.addEventListener('click', openSchedules, true);
      window.addEventListener('nod:open-schedule', openSchedule);
      window.addEventListener('nod:open-task', openTask);
      return () => {
        window.removeEventListener('nod:open-task', openTask);
        document.removeEventListener('click', openSchedules, true);
        window.removeEventListener('nod:open-schedule', openSchedule);
      };
    },
  );
  return () => {
    if (open.value && !props.available) open.value = false;
    if (view.value && !props.available) setView(null);
    return (
      <PanelContext.Provider
        value={{
          shown: shown.value,
          toggle,
          needs: needs.value,
          running: work.value.open.length - needs.value,
        }}
      >
        {renderSlotContent()}
        {(shown.value || leavingFrom.value === props.path) && (
          <BotPanel
            bot={props.bot}
            closing={!shown.value}
            tasks={props.tasks}
            dialogOpen={Boolean(view.value)}
            onOpen={setView}
            onAsk={props.onAsk}
            onClose={close}
            onClosed={() => {
              leavingFrom.value = undefined;
            }}
          />
        )}
        {view.value && (
          <Suspense fallback={null}>
            <WorkDialog
              view={view.value}
              name={props.bot?.name ?? 'Nod'}
              botId={props.bot?.id}
              tasks={props.tasks}
              activity={props.activity}
              onView={setView}
              onAsk={props.onAsk}
              onClose={() => setView(null)}
            />
          </Suspense>
        )}
      </PanelContext.Provider>
    );
  };
});
export const BotPanel = defineView(function BotPanel(props: {
  bot?: Bot;
  closing: boolean;
  tasks: Task[];
  dialogOpen: boolean;
  onOpen(view: WorkView): void;
  onAsk(text: string): void;
  onClose(): void;
  onClosed(): void;
}) {
  const tab = shallowRef<'work' | 'settings'>('work');
  const setTab = setter(tab);
  onChanges(
    () => [props.onClose, props.dialogOpen],
    () => {
      if (props.dialogOpen) return;
      const key = (event: globalThis.KeyboardEvent) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return;
        props.onClose();
      };
      document.addEventListener('keydown', key);
      return () => document.removeEventListener('keydown', key);
    },
  );
  return () => {
    const activeBot = props.bot;
    const close = (
      <Button
        variant="ghost"
        size="icon"
        aria-label={chatText.closeSettings}
        onClick={props.onClose}
      >
        <X size={16} aria-hidden="true" />
      </Button>
    );
    return (
      <aside
        id="bot-panel"
        class={`bot-panel${props.closing ? ' bot-panel-closing' : ''}`}
        aria-label={
          activeBot ? chatText.valueSettings(String(activeBot.name)) : chatText.nodSettings
        }
        inert={props.closing}
        onTransitionend={(event) => {
          if (
            props.closing &&
            event.target === (event.currentTarget as HTMLElement) &&
            event.propertyName === 'opacity'
          )
            props.onClosed();
        }}
      >
        <div class="panel-head">
          <div class="panel-head-top">{close}</div>
          <div class="panel-identity">
            {activeBot ? (
              <AvatarField
                key={activeBot.id}
                name={activeBot.name}
                avatar={activeBot.avatar}
                status={activeBot.status}
                bot={activeBot}
                size="hero"
                onPick={(avatar) =>
                  changeBot(activeBot.id, {
                    avatar,
                  })
                }
              />
            ) : (
              <NodAvatar size="hero" pokeable paused />
            )}
            <div class="panel-identity-text">
              {activeBot ? (
                <NameField key={activeBot.id} bot={activeBot} />
              ) : (
                <>
                  <h2>{commonText.nod}</h2>
                  <p>{chatText.yourMainAssistant}</p>
                </>
              )}
            </div>
          </div>
        </div>
        <Tabs
          id="panel-tabs"
          panelId="panel-body"
          label={activeBot ? chatText.valuePanel(String(activeBot.name)) : chatText.nodPanel}
          className="panel-tabs"
          items={[
            {
              value: 'work',
              label: chatText.tasks,
            },
            {
              value: 'settings',
              label: commonText.settings,
            },
          ]}
          value={tab.value}
          onValueChange={setTab}
        />
        <div
          class="panel-body"
          id="panel-body"
          role="tabpanel"
          aria-labelledby={`panel-tabs-${tab.value}`}
        >
          {tab.value === 'work' ? (
            <PanelWork
              botId={activeBot?.id}
              name={activeBot?.name ?? 'Nod'}
              tasks={props.tasks}
              onOpen={props.onOpen}
              onAsk={props.onAsk}
            />
          ) : activeBot ? (
            <>
              <div class="panel-rows">
                <div class="panel-row">
                  <div class="panel-row-head panel-row-still">
                    <span>{commonText.model}</span>
                    <BotModel bot={activeBot} />
                  </div>
                </div>
                <div class="panel-row">
                  <InstructionsRow key={activeBot.id} bot={activeBot} />
                </div>
              </div>
            </>
          ) : (
            <>
              <div class="panel-rows">
                <div class="panel-row">
                  <div class="panel-row-head panel-row-still">
                    <span>{commonText.model}</span>
                    <span class="panel-row-value">
                      <NodModelName />
                    </span>
                  </div>
                </div>
                <div class="panel-row">
                  <div class="panel-row-head panel-row-still">
                    <span>{commonText.apps}</span>
                    <span class="panel-row-value">{chatText.allConnectedApps}</span>
                  </div>
                </div>
                <div class="panel-row">
                  <div class="panel-row-head panel-row-still">
                    <span>{commonText.memory}</span>
                    <span class="panel-row-value">{chatText.yours}</span>
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </aside>
    );
  };
});
