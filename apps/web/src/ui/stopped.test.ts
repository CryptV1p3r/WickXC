import { describe, expect, it } from 'vitest';

import { reportOf, sameKeys } from './stopped.ts';

describe('what a part that stopped says', () => {
  it('names the error in one line and passes on the part, the error and the place', () => {
    const report = reportOf('Risk cockpit', new TypeError('x is not a function'), '\n    at RiskPanel\n    at App\n');
    expect(report.message).toBe('x is not a function');
    expect(report.text).toMatch(/^WickXC: Risk cockpit stopped working\n\nTypeError: x is not a function\n/);
    expect(report.text).toMatch(/On the page:\n {4}at RiskPanel\n {4}at App$/);
    expect(report.text.match(/x is not a function/g)).toHaveLength(1);
  });

  it('puts the message before a stack without one, as Firefox and Safari write it', () => {
    const error = Object.assign(new Error('gone'), { stack: 'draw@app.js:1:2\n' });
    expect(reportOf('A', error, null).text).toBe('WickXC: A stopped working\n\ngone\ndraw@app.js:1:2');
  });

  it('has a word for whatever was thrown', () => {
    expect(reportOf('A', 'plain text', null)).toEqual({ message: 'plain text', text: 'WickXC: A stopped working\n\nplain text' });
    expect(reportOf('A', new RangeError(''), undefined).message).toBe('RangeError');
    expect(reportOf('A', '', '').message).toBe('An error without a text');
    expect(reportOf('A', undefined, null).message).toBe('undefined');
  });
});

it('compares what a part shows one by one', () => {
  const pane = {};
  expect(sameKeys([pane, Number.NaN], [pane, Number.NaN])).toBe(true);
  expect(sameKeys([pane], [{}])).toBe(false);
  expect(sameKeys([1], [1, 2])).toBe(false);
  expect(sameKeys([], [])).toBe(true);
});
