import { workspaceText } from '../strings/workspace';
import { onChanges, defineView } from '../lib/view';
import { computed, shallowRef, type VNodeChild } from 'vue';
import { isEditingTarget, navigationShortcut } from '../lib/navigation';
import { readUiPreference, writeUiPreference } from '../lib/ui-preferences';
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
export const Sidebar = defineView(function Sidebar(props: {
  nav: VNodeChild;
  panelHidden?: boolean;
  onToggle(): void;
  onNavigate(path: string): void;
}) {
  const panelHidden = computed(() => props.panelHidden ?? false);
  const mac = computed(() => /Mac|iPhone|iPad/.test(navigator.platform));
  const navigate = shallowRef(props.onNavigate);
  const toggle = shallowRef(props.onToggle);
  const aside = shallowRef<HTMLElement | null>(null);
  const width = shallowRef(savedWidth());

  const preview = shallowRef<boolean>();

  const rail = computed(() => preview.value ?? panelHidden.value);
  function saveWidth(next: number) {
    width.value = next;
    writeUiPreference('nod.sidebar-width', String(next));
  }
  function resize(event: PointerEvent) {
    const left = aside.value?.getBoundingClientRect().left;
    if (left === undefined || event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget as HTMLDivElement;
    handle.setPointerCapture(event.pointerId);
    const start = width.value;
    let latest = width.value;
    let collapse = panelHidden.value;
    document.documentElement.classList.add('is-resizing-sidebar');
    const follow = (move: PointerEvent) => {
      const raw = move.clientX - left;
      collapse = raw < collapseWidth;
      preview.value = collapse;
      if (!collapse) {
        latest = clampWidth(raw);
        width.value = latest;
      }
    };
    const stop = () => {
      document.documentElement.classList.remove('is-resizing-sidebar');
      handle.removeEventListener('pointermove', follow);
      preview.value = undefined;
      if (collapse) width.value = start;
      else saveWidth(latest);
      if (collapse !== panelHidden.value) toggle.value();
    };
    handle.addEventListener('pointermove', follow);
    handle.addEventListener('pointerup', stop, {
      once: true,
    });
    handle.addEventListener('pointercancel', stop, {
      once: true,
    });
  }
  onChanges(
    () => [mac.value],
    () => {
      let focusFrame: number | undefined;
      const down = (event: KeyboardEvent) => {
        const action = navigationShortcut(event, mac.value);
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
          if (window.innerWidth > 760) toggle.value();
          return;
        }
        navigate.value(action.path);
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
    },
  );
  return () => {
    const activeWidth = width.value;
    navigate.value = props.onNavigate;
    toggle.value = props.onToggle;
    return (
      <>
        <aside
          ref={aside}
          class={`sidebar${rail.value ? ' sidebar-rail' : ''}`}
          aria-label={workspaceText.sidebar}
          style={{
            ['--sidebar-width' as string]: `${activeWidth}px`,
          }}
        >
          {props.nav}
        </aside>
        <div
          class="sidebar-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label={workspaceText.resizeSidebar}
          aria-valuemin={railWidth}
          aria-valuemax={maximumWidth}
          aria-valuenow={rail.value ? railWidth : activeWidth}
          tabindex={0}
          onPointerdown={resize}
          onDblclick={() => {
            saveWidth(defaultWidth);
            if (panelHidden.value) toggle.value();
          }}
          onKeydown={(event) => {
            if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
            event.preventDefault();
            const grow = event.key === 'ArrowRight';
            if (panelHidden.value) {
              if (grow) toggle.value();
              return;
            }
            if (!grow && activeWidth <= minimumWidth) {
              toggle.value();
              return;
            }
            saveWidth(clampWidth(activeWidth + (grow ? 24 : -24)));
          }}
        />
      </>
    );
  };
});
