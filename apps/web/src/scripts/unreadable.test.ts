import { expect, it } from 'vitest';

import { checkScript, nameOf } from './model.ts';

// The core is not loaded here, so the checker itself fails, as it would over a script that breaks it.
it('a script that breaks the checker has a mistake, and the page still opens', () => {
  const info = checkScript('indicator("Mine")\nplot(close)');
  expect(info.ok).toBe(false);
  expect(info.diagnostics).toHaveLength(1);
  expect(info.diagnostics[0]).toMatchObject({ severity: 'error', line: 1, message: expect.stringMatching(/^This script could not be checked: ./) as string });
  expect(nameOf('indicator("Mine")\nplot(close)', 'Mine')).toBe('Mine');
});
