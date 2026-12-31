import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { layerOpen } from '../shell/useShortcuts.ts';
import { cn } from '../ui/cn.ts';
import { CopyLine } from '../ui/CopyLine.tsx';
import { untilBroken } from '../ui/isolate.ts';
import { useStop } from '../ui/useStop.ts';
import { cardOf, has, placeCard, STEPS, TASKS, type Box, type CardPlace, type TourCardText, type TourFacts } from './steps.ts';
import type { Tour } from './useTour.ts';

/** From the control to the ring around it. */
const RING = 4;

interface Ring extends Box {
  /** How round the control is. */
  radius: number;
}

interface Look {
  /** The control to mark. */
  ring: Ring | null;
  /** `null` while a window or a menu is open: the user is at work there, and the card would lie over it. */
  card: CardPlace | null;
}

/** Where a control is on screen, or `null` if it cannot be seen or pressed. */
function ringOf(id: string, within: ParentNode = document): Ring | null {
  const el = within.querySelector(`[data-testid="${id}"]`);
  if (el === null || (el instanceof HTMLButtonElement && el.disabled)) return null;
  const { x, y, width, height, right, bottom } = el.getBoundingClientRect();
  const { clientWidth, clientHeight } = document.documentElement;
  if (width === 0 || height === 0 || x < 0 || y < 0 || right > clientWidth + 1 || bottom > clientHeight + 1) return null;
  const style = getComputedStyle(el);
  return style.visibility === 'hidden' ? null : { x, y, width, height, radius: Math.min(Number.parseFloat(style.borderTopLeftRadius) || 0, height / 2) };
}

function look(text: TourCardText, card: HTMLElement): Look {
  if (layerOpen()) {
    const sheet = document.querySelector('[data-testid="tools-sheet"]');
    return { ring: sheet === null || text.inSheet === undefined ? null : ringOf(text.inSheet, sheet), card: null };
  }
  let ring: Ring | null = null;
  for (const id of text.at) ring ??= ringOf(id);
  const { clientWidth: width, clientHeight: height } = document.documentElement;
  return { ring, card: placeCard(ring, { width: card.offsetWidth, height: card.offsetHeight }, { width, height }) };
}

const same = (a: Look | null, b: Look): boolean => JSON.stringify(a) === JSON.stringify(b);

const BUTTON = 'h-8 rounded-md px-3 text-[14px] font-medium phone:h-10 phone:px-4 phone:text-[15px]';
const PRIMARY = cn(BUTTON, 'bg-accent text-canvas hover:bg-accent-strong');
const QUIET = cn(BUTTON, 'bg-panel-raised text-ink hover:bg-panel-hover');

interface TourCardProps {
  tour: Tour;
  facts: TourFacts;
  onChart: () => void;
  onHelp: () => void;
}

/**
 * The step of the tour that runs: a light card beside the control it is about, with a ring around
 * that control. It blocks nothing. The user does the step on the app itself, and the card goes out
 * of the way of every window and menu that opens.
 */
export function TourCard({ tour, facts, onChart, onHelp }: TourCardProps) {
  const card = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState<Look | null>(null);
  const step = tour.step ?? 'end';
  const text = cardOf(step, facts, tour.traded);
  const latest = useRef(text);
  latest.current = text;
  const stop = useStop();
  // Controls move without a word: panels are dragged, tabs grow with their price, sheets slide in.
  useEffect(() => {
    const read = untilBroken(() => {
      if (card.current === null) return;
      const now = look(latest.current, card.current);
      setSeen((before) => (same(before, now) ? before : now));
    }, stop);
    let frame = 0;
    const paint = () => {
      read();
      frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [stop]);
  const place = seen?.card ?? null;
  // The keyboard goes on from the card, not from the button that started the tour. Only once: later the user is at work elsewhere.
  const met = useRef(false);
  useEffect(() => {
    if (place === null || met.current) return;
    met.current = true;
    card.current?.focus({ preventScroll: true });
  }, [place]);
  const ring = seen?.ring ?? null;
  const number = STEPS.indexOf(step) + 1;
  /** A page hides what the card is about: the control, or the trade that is on the chart now. */
  const away = facts.page !== null && (step === 'end' ? tour.traded : ring === null);
  return (
    <>
      {ring !== null && (
        <div
          key={step}
          data-testid="tour-ring"
          aria-hidden="true"
          className={cn('pointer-events-none fixed animate-tour-ring ring-2 ring-ink', place === null ? 'z-[56]' : 'z-[45]')}
          style={{ left: ring.x - RING, top: ring.y - RING, width: ring.width + 2 * RING, height: ring.height + 2 * RING, borderRadius: ring.radius + RING }}
        />
      )}
      <div
        ref={card}
        data-testid="tour"
        data-step={step}
        data-side={place?.side ?? 'hidden'}
        // The one light thing on a dark page: nobody takes it for one of its panels.
        data-light=""
        role="region"
        aria-label="Tour"
        tabIndex={-1}
        className={cn('fixed z-[45] w-[min(328px,calc(100vw-16px))] rounded-xl bg-canvas p-4 text-ink shadow-[0_12px_40px_rgba(0,0,0,0.6)] outline-none', place === null && 'invisible')}
        style={{ left: place?.x ?? 0, top: place?.y ?? 0 }}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.stopPropagation();
          tour.end();
        }}
      >
        {place !== null && place.side !== 'docked' && (
          <span aria-hidden="true" className={cn('absolute size-3 -translate-x-1/2 rotate-45 bg-canvas', place.side === 'below' ? '-top-1' : '-bottom-1')} style={{ left: place.point }} />
        )}
        <button type="button" data-testid="tour-close" aria-label="End the tour" className="absolute top-2.5 right-2.5 grid size-7 place-items-center rounded-md text-ink-muted hover:bg-panel-raised hover:text-ink phone:top-1.5 phone:right-1.5 phone:size-10" onClick={tour.end}>
          <X className="size-4 phone:size-5" strokeWidth={1.75} />
        </button>
        <div aria-live="polite">
          <h2 className="pr-8 text-[16px] font-semibold phone:text-[17px]">{text.title}</h2>
          <p className="mt-1.5 text-[14px] leading-normal text-ink-muted phone:text-[15px]">{text.text}</p>
        </div>
        {text.command !== undefined && <CopyLine command={text.command} className="mt-2.5" />}
        <div className="mt-3.5 flex items-center justify-end gap-2">
          {step !== 'end' && (
            <span data-testid="tour-count" className="tnum mr-auto text-[13px] text-ink-muted">
              {number} of {TASKS}
            </span>
          )}
          {away && (
            <button type="button" data-testid="tour-chart" className={QUIET} onClick={onChart}>
              Show the chart
            </button>
          )}
          {step === 'end' ? (
            <>
              {!away && (
                <button type="button" data-testid="tour-help" className={QUIET} onClick={onHelp}>
                  Open help
                </button>
              )}
              <button type="button" data-testid="tour-done" className={PRIMARY} onClick={tour.end}>
                Done
              </button>
            </>
          ) : has(step, facts) ? (
            <button type="button" data-testid="tour-next" className={PRIMARY} onClick={tour.next}>
              Next
            </button>
          ) : (
            <button type="button" data-testid="tour-next" className={QUIET} onClick={tour.next}>
              Skip
            </button>
          )}
        </div>
      </div>
    </>
  );
}
