import { describe, expect, it } from 'vitest';

import { follow, programName, readMusic, type Followed, type Player } from './players.ts';

const player = (id: string, playing: boolean): Player => ({ id, app: id, title: `${id} song`, artist: '', playing, can: { toggle: true, next: true, previous: true }, cover: null });
/** Follows what plays, step by step, and says which player each step shows. */
const steps = (...lists: Player[][]) => {
  let followed: Followed | null = null;
  return lists.map((players) => (followed = follow(followed, { players, problem: null })).shown?.id ?? null);
};

describe('the player in the top bar', () => {
  it('is the one that plays, or else the one the system would control', () => {
    expect(steps([player('browser', false), player('spotify', true)])).toEqual(['spotify']);
    expect(steps([player('browser', false), player('spotify', false)])).toEqual(['browser']);
    expect(steps([])).toEqual([null]);
  });

  it('stays after a pause, so that the song can go on', () => {
    expect(steps([player('browser', false), player('spotify', true)], [player('browser', false), player('spotify', false)])).toEqual(['spotify', 'spotify']);
  });

  it('stays while it plays, whatever else starts', () => {
    expect(steps([player('spotify', true)], [player('browser', true), player('spotify', true)])).toEqual(['spotify', 'spotify']);
  });

  it('changes when it rests and another one starts, and when it closes', () => {
    expect(steps([player('spotify', false), player('browser', false)], [player('spotify', false), player('browser', true)])).toEqual(['spotify', 'browser']);
    expect(steps([player('spotify', true), player('browser', false)], [player('browser', false)], [])).toEqual(['spotify', 'browser', null]);
  });

  it('is the one chosen, though another one plays', () => {
    const players = [player('spotify', true), player('browser', false)];
    const chosen = { music: { players, problem: null }, shown: players[1] ?? null };
    expect(follow(chosen, { players: [player('spotify', true), player('browser', false)], problem: null }).shown?.id).toBe('browser');
  });
});

it('knows programs by the names people use', () => {
  const names = {
    'Spotify.exe': 'Spotify',
    'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify': 'Spotify',
    Chrome: 'Google Chrome',
    'Chrome._crx_cinhimbnkkaeohfgghhklpknlkffjgod': 'YouTube Music',
    MSEdge: 'Microsoft Edge',
    '308046B0AF4A39CB': 'Firefox',
    'foobar2000.exe': 'foobar2000',
    'C:\\Program Files\\Winamp\\winamp.exe': 'winamp',
    '48914.Dopamine_abc!App': 'Dopamine',
  };
  expect(Object.fromEntries(Object.keys(names).map((id) => [id, programName(id)]))).toEqual(names);
});

it('ignores what is no message of the server', () => {
  expect(readMusic('<!doctype html>')).toBeNull();
  expect(readMusic('{}')).toBeNull();
  expect(readMusic('null')).toBeNull();
  expect(readMusic('{"players":[],"problem":null}')).toEqual({ players: [], problem: null });
});
