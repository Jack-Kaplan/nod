import { browserText } from '../strings/browser';
import { commonText } from '../strings/common';
import { setter, onChanges, defineView, teleport, TargetEvent } from '../lib/view';
import { computed, shallowRef } from 'vue';
import { ArrowLeft, Keyboard, LockKeyhole, Maximize2, Minimize2, RotateCw } from '../design/icons';
import type { BrowserHandoffInput } from '../../shared/browser-handoff';
import { ApiError, api, apiStream, errorMessage } from '../lib/api';
import { browserFrames } from '../lib/browser-frames';
import { analyticsForCurrentSession } from '../lib/analytics';
import { isPrimaryModifier } from '../lib/navigation';
import { BrandMark } from './brand';
import { Button, Loading } from '../design/ui';
const namedKeys = new Set([
  'Enter',
  'Tab',
  'Backspace',
  'Delete',
  'Escape',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);
const buttons = ['left', 'middle', 'right'] as const;
const batchBytes = 64 * 1024;
const textPiece = 2000;
const encoder = new TextEncoder();
const revealed = new Set<string>();
async function post<T = unknown>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  try {
    return await api<T>(path, {
      method: 'POST',
      body: JSON.stringify(body),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(75_000)])
        : AbortSignal.timeout(75_000),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError')
      throw new Error(browserText.theBrowserDidNotConfirmThisRequestCheck);
    throw error;
  }
}
export const BrowserHandoff = defineView(function BrowserHandoff(props: {
  turnId: string;
  paused?: boolean;
  onKeep?(keep: boolean): void;
}) {
  const paused = computed(() => props.paused ?? false);
  const screen = shallowRef<HTMLDivElement | null>(null);
  const keyboard = shallowRef<HTMLTextAreaElement | null>(null);
  const typed = shallowRef('');
  const drag = shallowRef<{
    x: number;
    y: number;
  } | null>(null);
  const touch = shallowRef(window.matchMedia('(any-pointer: coarse)').matches);
  const dialog = shallowRef<HTMLDivElement | null>(null);
  const pending = shallowRef<BrowserHandoffInput[]>([]);
  const sending = shallowRef<Promise<void> | null>(null);
  const lifetime = shallowRef(new AbortController());
  const clipboardCopies = shallowRef(
    new Map<
      BrowserHandoffInput,
      {
        resolve(value: Blob): void;
        reject(reason: unknown): void;
        writing: Promise<void>;
      }
    >(),
  );
  const imageLoad = shallowRef<{
    url: string;
    resolve: () => void;
    reject: (reason: unknown) => void;
  } | null>(null);
  const pressed = shallowRef<{
    x: number;
    y: number;
    button: (typeof buttons)[number];
  } | null>(null);
  const pasteFallback = shallowRef<ReturnType<typeof setTimeout> | null>(null);
  const pasteToken = shallowRef(0);
  const attempt = shallowRef(0);
  const setAttempt = setter(attempt);
  const live = shallowRef(false);

  const shown = shallowRef(false);

  const failures = shallowRef(0);
  const setFailures = setter(failures);
  const error = shallowRef('');

  const loading = shallowRef<'back' | 'reload' | 'resize' | null>(null);

  const returning = shallowRef(false);

  const closed = shallowRef(false);

  const returned = shallowRef(false);

  const expanded = shallowRef(false);

  const naturalSize = shallowRef({
    width: 0,
    height: 0,
  });
  const setNaturalSize = setter(naturalSize);
  const frame = shallowRef('');

  const origin = shallowRef<string>();

  const savable = shallowRef(false);

  const saving = shallowRef(false);

  const saved = shallowRef(false);

  const saveError = shallowRef('');

  const unavailable = computed(() => failures.value >= 3);
  function clearPasteFallback() {
    pasteToken.value += 1;
    if (pasteFallback.value === null) return;
    clearTimeout(pasteFallback.value);
    pasteFallback.value = null;
  }
  function stopInput(controller: AbortController = lifetime.value) {
    clearPasteFallback();
    controller.abort();
    pending.value.length = 0;
    for (const copy of clipboardCopies.value.values()) copy.reject(controller.signal.reason);
    clipboardCopies.value.clear();
  }
  onChanges(
    () => [closed.value],
    () => {
      if (closed.value) return;
      if (lifetime.value.signal.aborted) lifetime.value = new AbortController();
      const controller = lifetime.value;
      return () => stopInput(controller);
    },
  );
  function flush(): Promise<void> {
    const signal = lifetime.value.signal;
    sending.value ??= (async () => {
      while (pending.value.length && !signal.aborted) {
        const inputs: BrowserHandoffInput[] = [];
        let bytes = 0;
        for (const input of pending.value) {
          const size = encoder.encode(JSON.stringify(input)).length;
          if (
            inputs.length &&
            (bytes + size > batchBytes || input.type === 'copy' || inputs.at(-1)?.type === 'copy')
          )
            break;
          inputs.push(input);
          bytes += size;
        }
        pending.value.splice(0, inputs.length);
        try {
          const result = await post<{
            copiedText?: string;
          }>(
            '/api/browser-handoff',
            {
              turnId: props.turnId,
              inputs,
            },
            signal,
          );
          if (signal.aborted) return;
          if (inputs.some((input) => input.type !== 'mouse' || input.event !== 'move'))
            error.value = '';
          const copy = inputs.find((input) => input.type === 'copy');
          const deferred = copy ? clipboardCopies.value.get(copy) : undefined;
          const copiedText =
            typeof result.copiedText === 'string' && result.copiedText.length
              ? result.copiedText
              : undefined;
          if (copy) clipboardCopies.value.delete(copy);
          if (deferred) {
            if (copiedText) {
              void deferred.writing.catch(() => {
                if (!signal.aborted) error.value = browserText.theSelectedTextCouldNotBeCopied;
              });
              deferred.resolve(
                new Blob([copiedText], {
                  type: 'text/plain',
                }),
              );
            } else deferred.reject(new Error(browserText.noSelectedText));
          } else if (copy && copiedText)
            try {
              void navigator.clipboard.writeText(copiedText).catch(() => {
                if (!signal.aborted) error.value = browserText.theSelectedTextCouldNotBeCopied;
              });
            } catch {
              error.value = browserText.theSelectedTextCouldNotBeCopied;
            }
        } catch (reason) {
          if (signal.aborted) return;
          for (const input of [...inputs, ...pending.value]) {
            const deferred = clipboardCopies.value.get(input);
            if (!deferred) continue;
            clipboardCopies.value.delete(input);
            deferred.reject(reason);
          }
          error.value = errorMessage(reason);
          live.value = false;
          pending.value.length = 0;
          setAttempt((value) => value + 1);
          throw reason;
        }
      }
    })().finally(() => {
      sending.value = null;
      if (pending.value.length && !signal.aborted) void flush().catch(() => {});
    });
    return sending.value;
  }
  function queue(input: BrowserHandoffInput) {
    if (!live.value || returning.value || loading.value) return;
    const queued = pending.value;
    const last = queued.at(-1);
    if (
      last?.type === 'mouse' &&
      last.event === 'move' &&
      input.type === 'mouse' &&
      input.event === 'move'
    )
      queued[queued.length - 1] = input;
    else if (last?.type === 'wheel' && input.type === 'wheel')
      queued[queued.length - 1] = {
        type: 'wheel',
        deltaX: last.deltaX + input.deltaX,
        deltaY: last.deltaY + input.deltaY,
      };
    else if (
      last?.type === 'text' &&
      input.type === 'text' &&
      last.text.length + input.text.length <= textPiece
    )
      queued[queued.length - 1] = {
        type: 'text',
        text: last.text + input.text,
      };
    else queued.push(input);
    void flush().catch(() => {});
  }
  function zoom(element: HTMLImageElement) {
    const box = element.getBoundingClientRect();
    if (!box.width || !box.height || !naturalSize.value.width || !naturalSize.value.height)
      return null;
    return {
      box,
      scale: Math.min(box.width / naturalSize.value.width, box.height / naturalSize.value.height),
    };
  }
  function point(element: HTMLImageElement, clientX: number, clientY: number) {
    const shown = zoom(element);
    if (!shown) return null;
    const { box, scale } = shown;
    const width = naturalSize.value.width * scale;
    const height = naturalSize.value.height * scale;
    const x = (clientX - box.left - (box.width - width) / 2) / width;
    const y = (clientY - box.top - (box.height - height) / 2) / height;
    return x < 0 || x > 1 || y < 0 || y > 1
      ? null
      : {
          x,
          y,
        };
  }
  function forget() {
    typed.value = '';
    if (keyboard.value) keyboard.value.value = '';
  }
  function retype(next: string) {
    const before = Array.from(typed.value);
    const after = Array.from(next);
    let same = 0;
    while (same < before.length && same < after.length && before[same] === after[same]) same++;
    for (let index = same; index < before.length; index++)
      queue({
        type: 'key',
        key: 'Backspace',
      });
    const text = after.slice(same).join('');
    if (text)
      queue({
        type: 'text',
        text,
      });
    typed.value = next;
  }
  function typing(event: Event) {
    const field = event.currentTarget as HTMLTextAreaElement;
    const [line, ...rest] = field.value.split('\n');
    retype(line);
    if (rest.length) {
      queue({
        type: 'key',
        key: 'Enter',
      });
      return forget();
    }
    if (!(event as InputEvent).isComposing && line.length > 64) forget();
  }
  function typingKey(event: KeyboardEvent) {
    if (event.isComposing || event.key === 'Backspace' || !namedKeys.has(event.key)) return;
    event.preventDefault();
    queue({
      type: 'key',
      key: `${event.shiftKey ? 'Shift+' : ''}${event.key}`,
    });
    forget();
  }
  function showKeyboard() {
    keyboard.value?.blur();
    keyboard.value?.focus();
  }
  function mouse(event: MouseEvent, kind: 'move' | 'down' | 'up') {
    const at = point(event.currentTarget as HTMLImageElement, event.clientX, event.clientY);
    const button = buttons[event.button];
    if (kind !== 'move' && !button) return event.preventDefault();
    if (!at) return;
    if (kind === 'down') {
      if (keyboard.value && document.activeElement === keyboard.value) {
        event.preventDefault();
        forget();
      } else screen.value?.focus();
      pressed.value = {
        ...at,
        button,
      };
    }
    if (kind === 'up') pressed.value = null;
    queue({
      type: 'mouse',
      event: kind,
      ...at,
      ...(kind === 'move'
        ? {}
        : {
            button,
          }),
    });
  }
  function release() {
    const held = pressed.value;
    pressed.value = null;
    if (held)
      queue({
        type: 'mouse',
        event: 'up',
        x: held.x,
        y: held.y,
        button: held.button,
      });
  }
  function copy() {
    if (!live.value || returning.value || loading.value) return;
    const input: BrowserHandoffInput = {
      type: 'copy',
    };
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      let resolve!: (value: Blob) => void;
      let reject!: (reason: unknown) => void;
      const data = new Promise<Blob>((done, fail) => {
        resolve = done;
        reject = fail;
      });
      try {
        const writing = navigator.clipboard.write([
          new ClipboardItem({
            'text/plain': data,
          }),
        ]);
        void writing.catch(() => {});
        clipboardCopies.value.set(input, {
          resolve,
          reject,
          writing,
        });
      } catch {}
    }
    queue(input);
  }
  function key(event: KeyboardEvent) {
    if (event.target !== (event.currentTarget as HTMLDivElement)) return;
    const mac = /Mac|iPhone|iPad/.test(window.navigator.platform);
    if (
      event.key.length === 1 &&
      !event.metaKey &&
      (event.getModifierState('AltGraph') || (!event.ctrlKey && (!event.altKey || mac)))
    ) {
      event.preventDefault();
      return queue({
        type: 'text',
        text: event.key,
      });
    }
    if (event.altKey) return;
    const letter = event.key.toLowerCase();
    if (event.ctrlKey || event.metaKey) {
      if (!isPrimaryModifier(event, mac) || !/^[a-z0-9]$/.test(letter)) return;
      if (letter === 'v') {
        if (typeof navigator.clipboard?.readText === 'function') {
          clearPasteFallback();
          const token = pasteToken.value;
          pasteFallback.value = setTimeout(() => {
            pasteFallback.value = null;
            if (pasteToken.value !== token || lifetime.value.signal.aborted) return;
            void navigator.clipboard
              .readText()
              .then((text) => {
                if (text && pasteToken.value === token && !lifetime.value.signal.aborted)
                  pasteText(text);
              })
              .catch(() => {});
          }, 0);
        }
        return;
      }
      event.preventDefault();
      if (letter === 'c' && !event.shiftKey) return copy();
      return queue({
        type: 'key',
        key: `Control+${event.shiftKey ? 'Shift+' : ''}${letter}`,
      });
    }
    if (namedKeys.has(event.key)) {
      event.preventDefault();
      return queue({
        type: 'key',
        key: `${event.shiftKey ? 'Shift+' : ''}${event.key}`,
      });
    }
  }
  function pasteText(raw: string) {
    const text = raw.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    for (const piece of text.match(/[\s\S]{1,2000}/gu) ?? [])
      queue({
        type: 'text',
        text: piece,
      });
  }
  function paste(event: ClipboardEvent | TargetEvent<ClipboardEvent, HTMLDivElement>) {
    clearPasteFallback();
    event.preventDefault();
    const text = event.clipboardData?.getData('text/plain');
    if (text) pasteText(text);
  }
  async function navigate(action: 'back' | 'reload') {
    const capture = analyticsForCurrentSession();
    loading.value = action;
    try {
      await flush();
      await post('/api/browser-handoff/navigate', {
        turnId: props.turnId,
        action,
      });
      capture('browser_handoff_action', {
        action,
      });
      error.value = '';
    } catch (reason) {
      error.value = errorMessage(reason);
    } finally {
      loading.value = null;
    }
  }
  async function done() {
    if (paused.value) return;
    const capture = analyticsForCurrentSession();
    returning.value = true;
    props.onKeep?.(true);
    try {
      await flush();
      const result = await post<{
        savableLogin?: {
          host: string;
        };
      }>('/api/browser-handoff/done', {
        turnId: props.turnId,
      });
      savable.value = Boolean(result.savableLogin);
      props.onKeep?.(Boolean(result.savableLogin));
      capture('browser_handoff_action', {
        action: 'done',
      });
      returned.value = true;
      stopInput();
      closed.value = true;
    } catch (reason) {
      props.onKeep?.(false);
      error.value = errorMessage(reason);
    } finally {
      returning.value = false;
    }
  }
  async function saveLogin() {
    if (saving.value) return;
    saving.value = true;
    saveError.value = '';
    try {
      await post('/api/browser-handoff/save-login', {
        turnId: props.turnId,
      });
      saved.value = true;
    } catch (reason) {
      saveError.value = errorMessage(reason);
    } finally {
      saving.value = false;
    }
  }
  async function resize(value: boolean) {
    if (returning.value || loading.value) return;
    const capture = analyticsForCurrentSession();
    loading.value = 'resize';
    try {
      await flush();
      live.value = false;
      shown.value = false;
      const previous = expanded.value;
      expanded.value = value;
      if (value !== previous)
        capture('browser_handoff_action', {
          action: value ? 'expand' : 'collapse',
        });
    } catch (reason) {
      error.value = errorMessage(reason);
    } finally {
      loading.value = null;
    }
  }
  onChanges(
    () => [props.turnId, attempt.value, closed.value, expanded.value, unavailable.value],
    () => {
      if (closed.value || unavailable.value) return;
      const controller = new AbortController();
      const viewId = crypto.randomUUID();
      let activeSignal: AbortSignal | undefined = controller.signal;
      let current = '';
      const release = () => {
        if (imageLoad.value?.url === current) imageLoad.value = null;
        if (current) URL.revokeObjectURL(current);
        current = '';
      };
      live.value = false;
      shown.value = false;
      frame.value = '';
      void apiStream(
        `/api/browser-handoff/stream?turnId=${encodeURIComponent(props.turnId)}&view=${viewId}`,
        {
          signal: controller.signal,
        },
        (body, signal) => {
          activeSignal = signal;
          return browserFrames(body, async (bytes) => {
            await new Promise<void>((resolve, reject) => {
              signal?.throwIfAborted();
              const url = URL.createObjectURL(
                new Blob([bytes], {
                  type: 'image/jpeg',
                }),
              );
              release();
              current = url;
              const finish = (error?: unknown) => {
                window.clearTimeout(timeout);
                signal?.removeEventListener('abort', abort);
                if (imageLoad.value?.url === url) imageLoad.value = null;
                if (error) reject(error);
                else resolve();
              };
              const abort = () => finish(signal?.reason);
              const timeout = window.setTimeout(
                () => finish(new Error(browserText.theBrowserFrameDidNotLoad)),
                10_000,
              );
              imageLoad.value = {
                url,
                resolve: () => finish(),
                reject: finish,
              };
              signal?.addEventListener('abort', abort, {
                once: true,
              });
              frame.value = url;
            });
            const acknowledged = await post<{
              origin?: string;
            }>(
              '/api/browser-handoff/frame-ack',
              {
                turnId: props.turnId,
                view: viewId,
              },
              signal,
            );
            if (!signal?.aborted) origin.value = acknowledged.origin;
          });
        },
      )
        .catch((reason) => {
          if (controller.signal.aborted) return;
          live.value = false;
          if (
            activeSignal?.aborted ||
            (reason instanceof DOMException && reason.name === 'AbortError') ||
            (reason instanceof ApiError && reason.status === 423)
          ) {
            stopInput();
            closed.value = true;
            return;
          }
          setFailures((value) => value + 1);
        })
        .finally(release);
      return () => {
        controller.abort();
        release();
      };
    },
  );
  onChanges(
    () => [shown.value, props.turnId],
    () => {
      const element = dialog.value;
      if (!shown.value || !element || revealed.has(props.turnId)) return;
      const reveal = () => {
        if (revealed.has(props.turnId) || !element.getClientRects().length) return;
        revealed.add(props.turnId);
        observer?.disconnect();
        element.scrollIntoView({
          block: 'nearest',
          behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches
            ? 'instant'
            : 'smooth',
        });
      };
      const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(reveal);
      observer?.observe(element);
      reveal();
      return () => observer?.disconnect();
    },
  );
  onChanges(
    () => [attempt.value, closed.value, live.value, failures.value],
    () => {
      if (closed.value || live.value || failures.value >= 3) return;
      const timer = window.setTimeout(() => setFailures((value) => value + 1), 15_000);
      return () => window.clearTimeout(timer);
    },
  );
  onChanges(
    () => [closed.value, failures.value],
    () => {
      if (closed.value || !failures.value || failures.value >= 3) return;
      const timer = window.setTimeout(() => setAttempt((value) => value + 1), 1000);
      return () => window.clearTimeout(timer);
    },
  );
  onChanges(
    () => [
      closed.value,
      live.value,
      expanded.value,
      loading.value,
      returning.value,
      naturalSize.value,
    ],
    () => {
      const element = screen.value;
      if (!element || closed.value) return;
      const wheel = (event: WheelEvent) => {
        event.preventDefault();
        const scale = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? 800 : 1;
        queue({
          type: 'wheel',
          deltaX: Math.round(event.deltaX * scale),
          deltaY: Math.round(event.deltaY * scale),
        });
      };
      const touchStart = (event: TouchEvent) => {
        const [finger] = event.touches;
        drag.value = null;
        if (event.touches.length !== 1 || !(event.target instanceof HTMLImageElement)) return;
        drag.value = {
          x: finger.clientX,
          y: finger.clientY,
        };
      };
      const touchMove = (event: TouchEvent) => {
        const from = drag.value;
        const [finger] = event.touches;
        if (!from || event.touches.length !== 1 || !(event.target instanceof HTMLImageElement))
          return;
        const shown = zoom(event.target);
        if (!shown) return;
        const deltaX = Math.round((from.x - finger.clientX) / shown.scale);
        const deltaY = Math.round((from.y - finger.clientY) / shown.scale);
        if (!deltaX && !deltaY) return;
        const at = point(event.target, finger.clientX, finger.clientY);
        if (at)
          queue({
            type: 'mouse',
            event: 'move',
            ...at,
          });
        queue({
          type: 'wheel',
          deltaX,
          deltaY,
        });
        drag.value = {
          x: from.x - deltaX * shown.scale,
          y: from.y - deltaY * shown.scale,
        };
      };
      const touchEnd = () => {
        drag.value = null;
      };
      const erase = (event: InputEvent) => {
        const field = keyboard.value;
        if (!field || event.target !== field || field.value) return;
        if (event.inputType.startsWith('delete'))
          queue({
            type: 'key',
            key: 'Backspace',
          });
      };
      element.addEventListener('wheel', wheel, {
        passive: false,
      });
      element.addEventListener('touchstart', touchStart, {
        passive: true,
      });
      element.addEventListener('touchmove', touchMove, {
        passive: true,
      });
      element.addEventListener('touchend', touchEnd);
      element.addEventListener('touchcancel', touchEnd);
      element.addEventListener('beforeinput', erase);
      return () => {
        element.removeEventListener('wheel', wheel);
        element.removeEventListener('touchstart', touchStart);
        element.removeEventListener('touchmove', touchMove);
        element.removeEventListener('touchend', touchEnd);
        element.removeEventListener('touchcancel', touchEnd);
        element.removeEventListener('beforeinput', erase);
      };
    },
  );
  onChanges(
    () => [closed.value, live.value, loading.value, returning.value],
    () => {
      if (closed.value) return;
      const onPaste = (event: ClipboardEvent) => {
        const element = screen.value;
        if (!element || document.activeElement !== element) return;
        if (event.defaultPrevented) return;
        paste(event);
      };
      document.addEventListener('paste', onPaste);
      return () => document.removeEventListener('paste', onPaste);
    },
  );
  onChanges(
    () => [expanded.value, closed.value, loading.value, returning.value],
    () => {
      if (!expanded.value || closed.value) return;
      screen.value?.focus();
      const keydown = (event: KeyboardEvent) => {
        if (
          event.key === 'Escape' &&
          !event.defaultPrevented &&
          !event.isComposing &&
          !event.altKey &&
          !event.ctrlKey &&
          !event.metaKey &&
          !event.shiftKey &&
          !screen.value?.contains(event.target as Node)
        )
          void resize(false);
      };
      window.addEventListener('keydown', keydown);
      return () => window.removeEventListener('keydown', keydown);
    },
  );
  return () => {
    const activeImageLoad = imageLoad.value;
    if (closed.value)
      return (
        <div class="browser-handoff-feedback">
          <p role="status">
            {returned.value
              ? browserText.controlReturnedToNodItWillCheck
              : browserText.thisBrowserHandoffHasEndedContinueIn}
          </p>
          {returned.value &&
            savable.value &&
            (saved.value ? (
              <p role="status">{browserText.savedToVault}</p>
            ) : (
              <Button
                variant="ghost"
                size="sm"
                disabled={saving.value}
                onClick={() => void saveLogin()}
              >
                {browserText.saveLoginToVault}
              </Button>
            ))}
          {saveError.value && <p role="alert">{saveError.value}</p>}
        </div>
      );
    const busy = returning.value || loading.value !== null;
    const status = returning.value
      ? browserText.returningControl
      : unavailable.value
        ? browserText.disconnected
        : live.value
          ? browserText.youHaveControl
          : failures.value
            ? browserText.reconnecting
            : browserText.openingBrowser;
    const sizeToggle = (
      <Button
        variant="ghost"
        size="icon"
        onClick={() => void resize(!expanded.value)}
        disabled={busy}
        aria-label={expanded.value ? browserText.shrinkBrowser : browserText.enlargeBrowser}
        title={expanded.value ? browserText.shrinkBrowser : browserText.enlargeBrowser}
      >
        {expanded.value ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
      </Button>
    );
    const panel = (
      <div
        ref={dialog}
        class={`browser-handoff${expanded.value ? ' browser-handoff-expanded' : ''}`}
        role={expanded.value ? 'dialog' : undefined}
        aria-modal={expanded.value || undefined}
        aria-label={expanded.value ? browserText.nodsBrowser : undefined}
        style={
          expanded.value && naturalSize.value.width
            ? {
                width: `min(${naturalSize.value.width + 2}px, calc(100vw - 48px))`,
              }
            : undefined
        }
      >
        <div class="browser-handoff-header">
          <BrandMark small />
          <span class="browser-handoff-title">
            {origin.value?.startsWith('https:') && <LockKeyhole size={14} aria-hidden="true" />}
            <span>{origin.value ? new URL(origin.value).host : browserText.browser}</span>
          </span>
          <span class="browser-handoff-state" role="status" aria-live="polite">
            {status}
          </span>
          {sizeToggle}
        </div>
        <div
          class="browser-handoff-screen"
          ref={screen}
          tabindex={0}
          role="application"
          aria-disabled={!live.value || busy}
          aria-label={browserText.nodsBrowserClickAndTypeToUse}
          onKeydown={key}
          onPaste={paste}
        >
          {touch.value && (
            <textarea
              ref={keyboard}
              class="browser-handoff-keyboard"
              aria-label={browserText.typeInNodsBrowser}
              tabindex={-1}
              autocapitalize="off"
              autocomplete="off"
              autocorrect="off"
              spellcheck={false}
              onInput={typing}
              onKeydown={typingKey}
            />
          )}
          {!unavailable.value && (
            <img
              key={attempt.value}
              src={frame.value || undefined}
              alt={browserText.nodsBrowser}
              draggable={false}
              hidden={!shown.value}
              onLoad={(event) => {
                if (activeImageLoad?.url !== (event.currentTarget as HTMLImageElement).src) return;
                live.value = true;
                shown.value = true;
                setFailures(0);
                const { naturalWidth: width, naturalHeight: height } =
                  event.currentTarget as HTMLImageElement;
                setNaturalSize((size) =>
                  size.width === width && size.height === height
                    ? size
                    : {
                        width,
                        height,
                      },
                );
                activeImageLoad.resolve();
              }}
              onError={(event) => {
                if (activeImageLoad?.url !== (event.currentTarget as HTMLImageElement).src) return;
                activeImageLoad?.reject(new Error(browserText.theBrowserFrameCouldNotLoad));
              }}
              onMousemove={(event) => mouse(event, 'move')}
              onMousedown={(event) => mouse(event, 'down')}
              onMouseup={(event) => mouse(event, 'up')}
              onMouseleave={release}
              onContextmenu={(event) => event.preventDefault()}
            />
          )}
          {unavailable.value ? (
            <div class="browser-handoff-recovery">
              <strong>{browserText.theBrowserViewCouldNotConnect}</strong>
              <p>{browserText.yourTaskIsWaitingTryToReconnect}</p>
              <Button
                variant="outline"
                onClick={() => {
                  setFailures(0);
                  shown.value = false;
                  error.value = '';
                  setAttempt((value) => value + 1);
                }}
              >
                {browserText.reconnectView}
              </Button>
            </div>
          ) : !shown.value ? (
            <Loading label={browserText.openingNodsBrowser} />
          ) : null}
        </div>
        {error.value && (
          <p class="browser-handoff-feedback" role="alert">
            {error.value}
          </p>
        )}
        <div class="browser-handoff-bar">
          <div class="browser-handoff-actions">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void navigate('back')}
              disabled={!live.value || busy}
              aria-label={commonText.back}
              title={commonText.back}
            >
              <ArrowLeft size={16} />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              onClick={() => void navigate('reload')}
              disabled={!live.value || busy}
              aria-label={loading.value === 'reload' ? browserText.reloading : commonText.reload}
              title={commonText.reload}
            >
              <RotateCw size={16} className={loading.value ? 'spin' : undefined} />
            </Button>
            {touch.value && (
              <Button
                variant="ghost"
                size="icon"
                onClick={showKeyboard}
                disabled={!live.value || busy}
                aria-label={browserText.keyboard}
                title={browserText.keyboard}
              >
                <Keyboard size={16} />
              </Button>
            )}
          </div>
          <span>
            {paused.value
              ? browserText.replyInChatToContinueThisTask
              : browserText.nodIsPausedWhileYouUseThis}
          </span>
          <div class="browser-handoff-actions">
            <Button
              onClick={() => void done()}
              disabled={busy || paused.value}
              title={paused.value ? browserText.pausedAtTheSpendingLimit : undefined}
            >
              {returning.value ? browserText.returning : browserText.returnToNod}
            </Button>
          </div>
        </div>
      </div>
    );
    if (!expanded.value) return panel;
    return (
      <>
        <div class="browser-handoff browser-handoff-placeholder">
          <span>{browserText.nodsBrowserIsOpenInALarger}</span>
          {sizeToggle}
        </div>
        {teleport(
          <>
            <div class="browser-handoff-overlay" onClick={() => void resize(false)} />
            {panel}
          </>,
          document.body,
        )}
      </>
    );
  };
});
