import { useRef, useState } from "react";

/**
 * Drag to reorder a vertical list with pointer events (mouse, touch, pen).
 * The dragged row follows the pointer 1:1; rows it passes slide out of the way.
 * On drop, `onDrop(id, toIndex)` runs when the index changed.
 *
 * shortcut: no auto-scroll at the window edges, so a long drag on a long queue
 * stops at the screen edge. The row menu's "Move to position" covers that case.
 */
export function useReorder(ids: number[], onDrop: (id: number, toIndex: number) => void) {
  const rows = useRef(new Map<number, HTMLElement>());
  const [drag, setDrag] = useState<{ id: number; from: number; over: number; dy: number; step: number } | null>(null);
  const start = useRef<{ y: number; mids: number[]; center: number } | null>(null);

  const register = (id: number) => (el: HTMLElement | null) => {
    if (el) rows.current.set(id, el);
    else rows.current.delete(id);
  };

  const handleProps = (id: number) => ({
    onPointerDown(e: React.PointerEvent<HTMLElement>) {
      if (e.button !== 0) return;
      const from = ids.indexOf(id);
      const rects = ids.map((rowId) => rows.current.get(rowId)?.getBoundingClientRect());
      if (from < 0 || rects.some((r) => !r)) return;
      const rs = rects as DOMRect[];
      e.currentTarget.setPointerCapture(e.pointerId);
      e.preventDefault();
      const gap = rs.length > 1 ? rs[1].top - rs[0].bottom : 8;
      start.current = { y: e.clientY, mids: rs.map((r) => r.top + r.height / 2), center: rs[from].top + rs[from].height / 2 };
      setDrag({ id, from, over: from, dy: 0, step: rs[from].height + gap });
    },
    onPointerMove(e: React.PointerEvent<HTMLElement>) {
      const s = start.current;
      if (!s || !drag || drag.id !== id) return;
      const dy = e.clientY - s.y;
      const center = s.center + dy;
      let over = 0;
      s.mids.forEach((mid, i) => {
        if (i !== drag.from && mid < center) over++;
      });
      setDrag({ ...drag, dy, over });
    },
    onPointerUp() {
      if (drag && drag.id === id && drag.over !== drag.from) onDrop(id, drag.over);
      start.current = null;
      setDrag(null);
    },
    onPointerCancel() {
      start.current = null;
      setDrag(null);
    },
  });

  /** Inline style for a row while a drag is on. */
  const rowStyle = (id: number): React.CSSProperties | undefined => {
    if (!drag) return undefined;
    if (id === drag.id) return { transform: `translateY(${drag.dy}px)`, zIndex: 10, position: "relative" };
    const i = ids.indexOf(id);
    let shift = 0;
    if (drag.from < drag.over && i > drag.from && i <= drag.over) shift = -drag.step;
    if (drag.from > drag.over && i >= drag.over && i < drag.from) shift = drag.step;
    return { transform: `translateY(${shift}px)`, transition: "transform 200ms var(--ease-out-quint)" };
  };

  return { register, handleProps, rowStyle, draggingId: drag?.id ?? null };
}

/** Moves `id` to `toIndex` in a copy of `ids` (what the queue looks like before the server answers). */
export function reorder(ids: number[], id: number, toIndex: number): number[] {
  const rest = ids.filter((x) => x !== id);
  rest.splice(Math.max(0, Math.min(toIndex, rest.length)), 0, id);
  return rest;
}
