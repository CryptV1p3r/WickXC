import { describe, expect, it } from 'vitest';

import { isPageModule } from '../shell/pages.ts';
import { shortcutsThat } from '../shell/QuickDialogs.tsx';
import { MODULES } from '../shell/RightDock.tsx';
import { findTopics, HELP, mentions, textOf, type Topic } from './topics.ts';

const TOPICS: readonly Topic[] = HELP.flatMap((g) => g.topics);
const found = (query: string, phone = false) => findTopics(query, phone).flatMap((g) => g.topics.map((t) => t.id));

describe('the help page', () => {
  it('has one place for each topic and text for both devices', () => {
    const ids = [...HELP.map((g) => g.id), ...TOPICS.map((t) => t.id)];
    expect(new Set(ids).size).toBe(ids.length);
    for (const t of TOPICS) {
      for (const text of [t.text, t.phone ?? t.text]) {
        // Keys and commands stand between two backticks.
        expect(text.split('`').length % 2, t.id).toBe(1);
        expect(text, t.id).toMatch(/\.$/);
        // The house style of the app's texts.
        expect(text, t.id).not.toMatch(/[—–]|\bopen source\b/i);
      }
    }
  });

  it('opens panels that exist', () => {
    for (const { id, action } of TOPICS) {
      if (typeof action?.run !== 'object') continue;
      if ('page' in action.run) expect(isPageModule(action.run.page), id).toBe(true);
      if ('panel' in action.run) expect(MODULES.map((m) => m.id), id).toContain(action.run.panel);
    }
  });

  it('speaks of no keyboard, mouse or toolbar on a phone', () => {
    for (const t of TOPICS) expect(textOf(t, true), t.id).not.toMatch(/`(Ctrl|Alt|Shift)|right-click|toolbar|⋯ menu/i);
  });
});

describe('the search', () => {
  it('finds a topic by its title, its text and what people call it', () => {
    expect(found('replay')[0]).toBe('replay');
    expect(found('Fibonacci')).toEqual(['drawings']);
    expect(found('spotify')).toEqual(['server']);
    expect(found('PLAY  money')).toContain('paper');
    expect(found('xyzzy')).toEqual([]);
  });

  it('keeps the groups and shows everything without a query', () => {
    expect(findTopics('  ', false)).toBe(HELP);
    const groups = findTopics('alert', false);
    expect(groups.map((g) => g.id)).toContain('alerts');
    expect(groups.every((g) => g.topics.length > 0)).toBe(true);
  });

  it('reads the text of the device it is on', () => {
    expect(found('pencil', true)).toEqual(['drawings']);
    expect(found('pencil', false)).toEqual([]);
  });

  it('finds keys by their name and by what they do', () => {
    expect(shortcutsThat((text) => mentions(text, 'ctrl+k'))).toBeGreaterThan(0);
    expect(shortcutsThat((text) => mentions(text, 'help'))).toBe(1);
    expect(shortcutsThat((text) => mentions(text, 'xyzzy'))).toBe(0);
  });
});
