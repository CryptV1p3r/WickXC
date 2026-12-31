import { expect, it } from 'vitest';

import { initialWorkspace } from './state.ts';
import { BrokenBars, shownBars, tryShownBars } from './shown.ts';

it('keeps a pane whose bars cannot be worked out to itself', () => {
  const pane = initialWorkspace().panes[0];
  if (pane === undefined) throw new Error('no pane');
  expect(tryShownBars(pane, [], 'k')).toEqual(shownBars(pane, [], 'k'));
  const broken = tryShownBars({ ...pane, chartType: 'renko' }, [null as never], 'k');
  expect(broken).toBeInstanceOf(BrokenBars);
  expect((broken as BrokenBars).error).toBeInstanceOf(TypeError);
});
