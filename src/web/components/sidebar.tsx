import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { drawerQuery, isEditingTarget, navigationShortcut, primeChatList } from '../lib/navigation';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
import { useSwipe } from '../hooks/use-swipe';
import { PanelLeftOpen } from './icons';

const defaultWidth = 260;
const minimumWidth = 240;
const maximumWidth = 420;
const collapseWidth = 190;
const railWidth = 86;

const clampWidth = (value: number) =>
  Math.round(Math.min(Math.max(value, minimumWidth), maximumWidth));

function savedWidth() {
  const value = Number(readUiPreference('nod.sidebar-width'));
  return value ? clampWidth(value) : defaultWidth;
}

export function Sidebar({
  nav,
  panelHidden = false,
  drawer,
  attention,
  onDrawer,
  onToggle,
  onNavigate,
}: {
  nav: React.ReactNode;
  panelHidden?: boolean;
  drawer: boolean;
  attention: boolean;
  onDrawer(open: boolean): void;
  onToggle(): void;
  onNavigate(path: string): void;
}) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  const navigate = useRef(onNavigate);
  navigate.current = onNavigate;
  const toggle = useRef(onToggle);
  toggle.current = onToggle;
  const aside = useRef<HTMLElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const scrim = useRef<HTMLDivElement>(null);
  const closeDrawer = () => {
    if (aside.current?.contains(document.activeElement)) opener.current?.focus();
    onDrawer(false);
  };
  const close = useEffectEvent(closeDrawer);
  useSwipe({
    panel: aside,
    scrim,
    side: 'left',
    overlay: drawerQuery,
    open: drawer,
    onClose: closeDrawer,
  });
  useEffect(() => {
    const narrow = window.matchMedia(drawerQuery);
    const change = () => (narrow.matches ? primeChatList() : close());
    primeChatList();
    narrow.addEventListener('change', change);
    return () => narrow.removeEventListener('change', change);
  }, []);
  const [width, setWidth] = useState(savedWidth);
  const [preview, setPreview] = useState<boolean>();
  const rail = preview ?? panelHidden;
  function saveWidth(next: number) {
    setWidth(next);
    writeUiPreference('nod.sidebar-width', String(next));
  }
  function resize(event: ReactPointerEvent<HTMLDivElement>) {
    const left = aside.current?.getBoundingClientRect().left;
    if (left === undefined || event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const start = width;
    let latest = width;
    let collapse = panelHidden;
    document.documentElement.classList.add('is-resizing-sidebar');
    const follow = (move: PointerEvent) => {
      const raw = move.clientX - left;
      collapse = raw < collapseWidth;
      setPreview(collapse);
      if (!collapse) {
        latest = clampWidth(raw);
        setWidth(latest);
      }
    };
    const stop = () => {
      document.documentElement.classList.remove('is-resizing-sidebar');
      handle.removeEventListener('pointermove', follow);
      setPreview(undefined);
      if (collapse) setWidth(start);
      else saveWidth(latest);
      if (collapse !== panelHidden) toggle.current();
    };
    handle.addEventListener('pointermove', follow);
    handle.addEventListener('pointerup', stop, { once: true });
    handle.addEventListener('pointercancel', stop, { once: true });
  }
  useEffect(() => {
    let focusFrame: number | undefined;
    const down = (event: KeyboardEvent) => {
      const action = navigationShortcut(event, mac);
      if (!action || event.defaultPrevented) return;
      const composer =
        action.type === 'navigate' &&
        event.target instanceof Element &&
        event.target.closest('.composer .composer-editor[contenteditable="true"]') ===
          document.activeElement;
      if (
        (event.composedPath().some(isEditingTarget) || isEditingTarget(document.activeElement)) &&
        !composer
      )
        return;
      if (
        event
          .composedPath()
          .some(
            (target) =>
              target instanceof Element &&
              Boolean(target.closest('[role="dialog"],[role="alertdialog"]')),
          )
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (action.type === 'sidebar') {
        if (window.innerWidth > 760) toggle.current();
        return;
      }
      navigate.current(action.path);
      if (focusFrame !== undefined) window.cancelAnimationFrame(focusFrame);
      focusFrame = window.requestAnimationFrame(() => {
        focusFrame = undefined;
        const target =
          action.path === '/'
            ? document.querySelector<HTMLElement>('.composer-editor[contenteditable="true"]')
            : document.getElementById('workspace');
        target?.focus();
      });
    };
    window.addEventListener('keydown', down);
    return () => {
      if (focusFrame !== undefined) window.cancelAnimationFrame(focusFrame);
      window.removeEventListener('keydown', down);
    };
  }, [mac]);
  useEffect(() => {
    if (!drawer) return;
    aside.current?.querySelector<HTMLElement>('[aria-current="page"], a')?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) close();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [drawer]);
  return (
    <>
      <aside
        ref={aside}
        id="sidebar"
        className={`sidebar${rail ? ' sidebar-rail' : ''}${drawer ? ' sidebar-open' : ''}`}
        aria-label="Sidebar"
        style={{ ['--sidebar-width' as string]: `${width}px` }}
      >
        {nav}
      </aside>
      <div
        className="sidebar-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize sidebar"
        aria-valuemin={railWidth}
        aria-valuemax={maximumWidth}
        aria-valuenow={rail ? railWidth : width}
        tabIndex={0}
        onPointerDown={resize}
        onDoubleClick={() => {
          saveWidth(defaultWidth);
          if (panelHidden) toggle.current();
        }}
        onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
          event.preventDefault();
          const grow = event.key === 'ArrowRight';
          if (panelHidden) {
            if (grow) toggle.current();
            return;
          }
          if (!grow && width <= minimumWidth) {
            toggle.current();
            return;
          }
          saveWidth(clampWidth(width + (grow ? 24 : -24)));
        }}
      />
      <div ref={scrim} className="sidebar-scrim" aria-hidden="true" onClick={closeDrawer} />
      <button
        ref={opener}
        type="button"
        className="drawer-toggle"
        aria-label={attention ? 'Open chats, new activity' : 'Open chats'}
        aria-expanded={drawer}
        aria-controls="sidebar"
        onClick={() => onDrawer(true)}
      >
        <PanelLeftOpen size={18} aria-hidden="true" />
        {attention && <span className="drawer-toggle-dot" aria-hidden="true" />}
      </button>
    </>
  );
}
