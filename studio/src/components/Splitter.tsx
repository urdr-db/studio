// A splitter between two panels: drag it, or focus it and use the arrow
// keys, to resize the panel before it. A double-click puts the panel back to
// its first size (`onReset`, or `size.initial`). It sits in the 6 px gap between the panels.
//
// While it is dragged, a cover over the whole page shows the resize cursor
// and keeps the pointer from selecting text or lighting up what it passes.
// The cover is one element added and taken away: a mark on <body> that the
// styles follow instead made WebKit (the macOS app) restyle every element
// on the page, a quarter of a second with a long document in the preview,
// once as the drag started and again as it ended.
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import type { Size } from "../lib/layout";

export interface SplitterProps {
  /** "x" between panels side by side, "y" between panels one above the other. */
  axis: "x" | "y";
  label: string;
  value: number;
  size: Size;
  onChange(v: number): void;
  /** A double-click: back to the first size. Without it, `size.initial`. */
  onReset?(): void;
  /** The panel resized is after the splitter, so dragging toward it grows it. */
  after?: boolean;
}

const STEP = 16;

export function Splitter({ axis, label, value, size, onChange, onReset, after = false }: SplitterProps) {
  const drag = useRef<{ from: number; start: number; cover: HTMLElement } | undefined>(undefined);
  const sign = after ? -1 : 1;
  // A splitter that goes away mid-drag takes its cover with it.
  useEffect(() => () => drag.current?.cover.remove(), []);

  const down = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const cover = document.createElement("div");
    cover.className = `resize-cover ${axis}`;
    document.body.append(cover);
    e.currentTarget.classList.add("dragging");
    drag.current?.cover.remove();
    drag.current = { from: axis === "x" ? e.clientX : e.clientY, start: value, cover };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    onChange(d.start + sign * ((axis === "x" ? e.clientX : e.clientY) - d.from));
  };
  const up = (e: PointerEvent<HTMLDivElement>) => {
    drag.current?.cover.remove();
    drag.current = undefined;
    e.currentTarget.classList.remove("dragging");
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
  };
  const key = (e: KeyboardEvent<HTMLDivElement>) => {
    const grow = axis === "x" ? (after ? "ArrowLeft" : "ArrowRight") : after ? "ArrowUp" : "ArrowDown";
    const shrink = axis === "x" ? (after ? "ArrowRight" : "ArrowLeft") : after ? "ArrowDown" : "ArrowUp";
    const next =
      e.key === grow ? value + STEP : e.key === shrink ? value - STEP : e.key === "Home" ? size.min : e.key === "End" ? size.max : undefined;
    if (next === undefined) return;
    e.preventDefault();
    onChange(next);
  };

  return (
    <div
      className={`splitter ${axis}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-valuenow={value}
      aria-valuemin={size.min}
      aria-valuemax={size.max}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={up}
      onDoubleClick={() => (onReset ? onReset() : onChange(size.initial))}
      onKeyDown={key}
    />
  );
}
