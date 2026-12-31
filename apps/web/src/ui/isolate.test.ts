import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { forEachAlone, untilBroken } from './isolate.ts';

const logged = vi.fn();
beforeEach(() => vi.stubGlobal('reportError', logged));
afterEach(() => {
  vi.unstubAllGlobals();
  logged.mockReset();
});

const failure = new Error('test');
const fail = () => {
  throw failure;
};

it('gives every item its turn when one fails, and reports it', () => {
  const done: number[] = [];
  forEachAlone(new Set([1, 2, 3]), (n) => (n === 2 ? fail() : done.push(n)));
  expect(done).toEqual([1, 3]);
  expect(logged.mock.calls).toEqual([[failure]]);
});

describe('something painted again and again', () => {
  it('goes on after a failure or two', () => {
    const stop = vi.fn();
    const works = [true, false, false, true, false, false, true];
    const painted: number[] = [];
    const paint = untilBroken((i: number) => (works[i] === true ? painted.push(i) : fail()), stop);
    for (const i of works.keys()) paint(i);
    expect(painted).toEqual([0, 3, 6]);
    expect(stop).not.toHaveBeenCalled();
    expect(logged).toHaveBeenCalledTimes(4);
  });

  it('stops at the third in a row, once', () => {
    const stop = vi.fn();
    const work = vi.fn(fail);
    const paint = untilBroken(work, stop);
    for (let i = 0; i < 6; i += 1) paint();
    expect(work).toHaveBeenCalledTimes(3);
    expect(stop.mock.calls).toEqual([[failure]]);
  });
});
