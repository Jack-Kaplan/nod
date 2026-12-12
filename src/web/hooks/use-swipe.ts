import { useEffect, useEffectEvent, type RefObject } from 'react';

const edge = 24;

export function scrollsAcross(node: Element) {
  return (
    node.scrollWidth > node.clientWidth && /auto|scroll/.test(getComputedStyle(node).overflowX)
  );
}

function claimed(target: EventTarget | null, panel: Element | null, open: boolean) {
  for (let node = target instanceof Element ? target : null; node; node = node.parentElement) {
    if (node === panel) return false;
    if (node.matches('input, textarea, select, [contenteditable="true"]') || scrollsAcross(node))
      return true;
    if (!open && getComputedStyle(node).position === 'fixed') return true;
  }
  return false;
}

export function useSwipe({
  panel,
  scrim,
  side,
  overlay,
  open,
  onPeek,
  onOpen,
  onClose,
}: {
  panel: RefObject<HTMLElement | null>;
  scrim?: RefObject<HTMLElement | null>;
  side: 'left' | 'right';
  overlay: string;
  open: boolean;
  onPeek?(): void;
  onOpen?(): void;
  onClose(): void;
}) {
  const commit = useEffectEvent(() => (open ? onClose() : onOpen?.()));
  const peek = useEffectEvent(() => onPeek?.());
  const opens = Boolean(onOpen);
  useEffect(() => {
    if (!(open || opens)) return;
    const narrow = window.matchMedia(overlay);
    const shade = scrim?.current;
    const forward = (side === 'left' ? -1 : 1) * (open ? 1 : -1);
    let start: { x: number; y: number } | undefined;
    let dragging = false;
    let width = 0;
    let moved = 0;
    let speed = 0;
    let time = 0;
    const reset = () => {
      for (const node of [panel.current, shade])
        if (node)
          node.style.transition =
            node.style.transform =
            node.style.visibility =
            node.style.opacity =
              '';
    };
    const down = (event: TouchEvent) => {
      start = undefined;
      const touch = event.touches[0];
      const element = panel.current;
      if (event.touches.length !== 1 || !narrow.matches || (open && !element)) return;
      const inside =
        event.target instanceof Node &&
        (Boolean(element?.contains(event.target)) || Boolean(shade?.contains(event.target)));
      const fromEdge = (side === 'left' ? touch.clientX : innerWidth - touch.clientX) <= edge;
      if ((open ? !inside : !fromEdge) || claimed(event.target, element, open)) return;
      start = { x: touch.clientX, y: touch.clientY };
      dragging = false;
      width = moved = speed = time = 0;
    };
    const move = (event: TouchEvent) => {
      if (!start) return;
      const touch = event.touches[0];
      const dx = touch.clientX - start.x;
      if (!dragging) {
        const dy = touch.clientY - start.y;
        if (Math.hypot(dx, dy) < 10) return;
        if (Math.abs(dx) < Math.abs(dy) * 1.2 || Math.sign(dx) !== forward) {
          start = undefined;
          return;
        }
        dragging = true;
        if (!open) peek();
      }
      const element = panel.current;
      if (!element) return;
      width ||= element.offsetWidth;
      const next = Math.min(Math.max(dx * forward, 0), width);
      speed = time ? (next - moved) / Math.max(event.timeStamp - time, 1) : 0;
      moved = next;
      time = event.timeStamp;
      const hidden = open ? moved : width - moved;
      element.style.transition = 'none';
      element.style.visibility = 'visible';
      element.style.opacity = '1';
      element.style.transform = `translateX(${(side === 'left' ? -1 : 1) * hidden}px)`;
      if (shade) {
        shade.style.transition = 'none';
        shade.style.opacity = String(1 - hidden / width);
      }
    };
    const up = (event: TouchEvent) => {
      if (!start) return;
      start = undefined;
      if (!dragging) return;
      dragging = false;
      reset();
      if (
        event.type === 'touchend' &&
        width &&
        (speed > 0.3 || (speed > -0.3 && moved > width / 3))
      )
        commit();
    };
    const passive = { passive: true };
    document.addEventListener('touchstart', down, passive);
    document.addEventListener('touchmove', move, passive);
    document.addEventListener('touchend', up, passive);
    document.addEventListener('touchcancel', up, passive);
    return () => {
      document.removeEventListener('touchstart', down);
      document.removeEventListener('touchmove', move);
      document.removeEventListener('touchend', up);
      document.removeEventListener('touchcancel', up);
      if (dragging) reset();
    };
  }, [panel, scrim, side, overlay, open, opens]);
}
