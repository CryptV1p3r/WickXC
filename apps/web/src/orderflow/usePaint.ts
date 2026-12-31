import { useEffect, useRef, type RefObject } from 'react';

import { untilBroken } from '../ui/isolate.ts';
import { useStop } from '../ui/useStop.ts';

/**
 * Calls `paint` before every frame the browser draws, outside React: a book that changes a hundred
 * times a second is painted as often as the screen shows it and never re-renders a component.
 * `paint` returns early when nothing changed; hidden tabs get no frames and cost nothing. A book that
 * cannot be painted any more stops its panel.
 */
export function usePaint(paint: (nowMs: number) => void): void {
  const latest = useRef(paint);
  latest.current = paint;
  const stop = useStop();
  useEffect(() => {
    let frame = 0;
    const draw = untilBroken((now: number) => latest.current(now), stop);
    const loop = (now: number) => {
      draw(now);
      frame = requestAnimationFrame(loop);
    };
    frame = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(frame);
  }, [stop]);
}

/** Runs `onSize` when the element's box changes. */
export function useBox(ref: RefObject<HTMLElement | null>, onSize: (width: number, height: number) => void): void {
  const latest = useRef(onSize);
  latest.current = onSize;
  useEffect(() => {
    const element = ref.current;
    if (element === null) return undefined;
    const observer = new ResizeObserver(() => latest.current(element.clientWidth, element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
}
