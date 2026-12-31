/** Keeping one failure from stopping work that has nothing to do with it, where no component is around to catch it. */

/** Reports an error that was caught as the browser reports one that nobody caught: in the console, while the page goes on. */
export function logError(error: unknown): void {
  if (typeof reportError === 'function') reportError(error);
  else console.error(error);
}

/** Does `work` for every one of `items`. One that fails is reported, and the rest still get their turn. */
export function forEachAlone<T>(items: Iterable<T>, work: (item: T) => void): void {
  for (const item of items) {
    try {
      work(item);
    } catch (error) {
      logError(error);
    }
  }
}

/** So many failures in a row are no accident. */
const FAILURES = 3;

/**
 * `work` for something that is painted again with every tick or frame. What fails once is made good by
 * the next one. What keeps failing goes to `stop`, or the old price would stand there as if it were the
 * newest.
 */
export function untilBroken<A extends readonly unknown[]>(work: (...args: A) => void, stop: (error: unknown) => void): (...args: A) => void {
  let failed = 0;
  return (...args) => {
    if (failed >= FAILURES) return;
    try {
      work(...args);
      failed = 0;
    } catch (error) {
      failed += 1;
      if (failed < FAILURES) logError(error);
      else stop(error);
    }
  };
}
