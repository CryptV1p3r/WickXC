import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { nextStep, reached, readStep, type TourFacts, type TourStep } from './steps.ts';

/** The step a tour is at, so that it goes on after a reload, or `over` once it has ended. */
const KEY = 'qt.tour';
const OVER = 'over';

export interface Tour {
  /** The step on screen, `null` while no tour runs. */
  step: TourStep | null;
  /** The user placed an order on this tour. */
  traded: boolean;
  /** Nobody has taken or closed the tour in this browser: an empty chart offers it. */
  offered: boolean;
  start: () => void;
  next: () => void;
  end: () => void;
}

function stored(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Runs the tour: `facts` is what is on screen now, and a step ends by itself once the user has done it. */
export function useTour(facts: TourFacts): Tour {
  const [kept, setKept] = useState(stored);
  const [traded, setTraded] = useState(false);
  const step = readStep(kept);
  const go = useCallback((to: string) => {
    setKept(to);
    try {
      window.localStorage.setItem(KEY, to);
    } catch {
      // Storage unavailable: the tour lasts for this page.
    }
  }, []);

  const last = useRef(facts);
  const begun = useRef({ step, facts });
  useEffect(() => {
    const before = last.current;
    last.current = facts;
    if (begun.current.step !== step) begun.current = { step, facts };
    if (step === null || !reached(step, begun.current.facts, before, facts)) return;
    if (step === 'trade') setTraded(true);
    go(nextStep(step));
  }, [facts, step, go]);

  const start = useCallback(() => {
    setTraded(false);
    go('symbol');
  }, [go]);
  const next = useCallback(() => step !== null && go(nextStep(step)), [step, go]);
  const end = useCallback(() => go(OVER), [go]);
  return useMemo(() => ({ step, traded, offered: kept === null, start, next, end }), [step, traded, kept, start, next, end]);
}
