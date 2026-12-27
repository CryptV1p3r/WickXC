import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readPlayer, readProperties } from '../../music/linux.ts';
import { fromOwnPage, MusicFeed, pictureType } from '../../music/server.ts';
import type { SourceEvents } from '../../music/source.ts';
import { findPowerShell, readLine } from '../../music/windows.ts';
import type { MusicAction, Player } from './players.ts';

const PNG = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');
const song: Player = { id: 'spotify', app: 'Spotify', title: 'Song', artist: 'Band', playing: true, can: { toggle: true, next: true, previous: true }, cover: null };

describe('the feed', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function open() {
    const opened: { events: SourceEvents; sent: [string, MusicAction][]; stopped: boolean }[] = [];
    const feed = new MusicFeed((events) => {
      const source = { events, sent: [] as [string, MusicAction][], stopped: false };
      opened.push(source);
      return {
        send: async (player, action) => void source.sent.push([player, action]),
        stop: () => void (source.stopped = true),
      };
    }, 1_000, 5_000);
    return { feed, opened };
  }

  it('asks the system only while a page listens, and not anew after a reload', () => {
    const { feed, opened } = open();
    expect(opened).toHaveLength(0);
    const [first, second]: [string[], string[]] = [[], []];
    const end = feed.listen((m) => first.push(m));
    opened[0]?.events.players([song]);
    opened[0]?.events.players([{ ...song }]);
    expect(first).toEqual([JSON.stringify({ players: [song], problem: null })]);
    end();
    vi.advanceTimersByTime(900);
    const again = feed.listen((m) => second.push(m));
    vi.advanceTimersByTime(5_000);
    expect(second).toEqual(first);
    expect(opened).toHaveLength(1);
    again();
    vi.advanceTimersByTime(1_000);
    expect(opened[0]?.stopped).toBe(true);
    feed.listen(() => undefined);
    expect(opened).toHaveLength(2);
  });

  it('says why nothing is known, and tries again', () => {
    const { feed, opened } = open();
    const said: string[] = [];
    feed.listen((m) => said.push(m));
    opened[0]?.events.failed('No bus');
    expect(said).toEqual([JSON.stringify({ players: [], problem: 'No bus' })]);
    vi.advanceTimersByTime(5_000);
    expect(opened).toHaveLength(2);
    opened[1]?.events.players([]);
    expect(said.at(-1)).toBe(JSON.stringify({ players: [], problem: null }));
  });

  it('sends commands to players that are open', async () => {
    const { feed, opened } = open();
    expect(await feed.send('spotify', 'next')).toBe(false);
    feed.listen(() => undefined);
    opened[0]?.events.players([song]);
    expect(await feed.send('spotify', 'next')).toBe(true);
    expect(await feed.send('closed', 'next')).toBe(false);
    expect(opened[0]?.sent).toEqual([['spotify', 'next']]);
  });

  it('keeps the last covers, and only pictures', () => {
    const { feed, opened } = open();
    feed.listen(() => undefined);
    const events = opened[0]?.events;
    expect(events?.cover('text', Buffer.from('BEGIN PRIVATE'))).toBeNull();
    for (let i = 0; i < 30; i += 1) expect(events?.cover(`c${i}`, PNG)).toBe(`/music/cover/c${i}`);
    expect([...feed.covers.keys()].slice(0, 1)).toEqual(['c6']);
    expect(feed.covers.size).toBe(24);
    expect([PNG, Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from('RIFF0000WEBP'), Buffer.from('<svg>'), Buffer.alloc(0)].map(pictureType)).toEqual(['image/png', 'image/jpeg', 'image/webp', null, null]);
  });
});

describe('who may ask', () => {
  const ask = (headers: Record<string, string>, method = 'GET', remoteAddress = '127.0.0.1') => fromOwnPage({ headers, method, socket: { remoteAddress } });
  const host = 'localhost:4173';

  it('the app’s own page on this computer', () => {
    expect(ask({ host, 'sec-fetch-site': 'same-origin' })).toBe(true);
    expect(ask({ host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' }, 'POST', '::ffff:127.0.0.1')).toBe(true);
    expect(ask({ host: '[::1]:4173', origin: 'http://[::1]:4173' }, 'POST', '::1')).toBe(true);
  });

  it('no other site, no other computer, no other name for this one', () => {
    expect(ask({ host, 'sec-fetch-site': 'cross-site' })).toBe(false);
    expect(ask({ host, 'sec-fetch-site': 'same-site' })).toBe(false);
    expect(ask({ host, origin: 'http://localhost:3000' }, 'POST')).toBe(false);
    expect(ask({ host, origin: 'null' }, 'POST')).toBe(false);
    expect(ask({ host }, 'POST')).toBe(false);
    expect(ask({ host: 'evil.example:4173' })).toBe(false);
    expect(ask({ host: 'localhost.evil.example' })).toBe(false);
    expect(ask({ host }, 'GET', '192.168.1.20')).toBe(false);
    expect(ask({ host: '192.168.1.10:4173' })).toBe(false);
  });
});

describe('Linux', () => {
  // As busctl 255 writes them.
  const self = readProperties('{"type":"a{sv}","data":[{"DesktopEntry":{"type":"s","data":"spotify"},"Identity":{"type":"s","data":"Spotify"}}]}');
  const playing = (extra: string) =>
    readProperties(
      `{"type":"a{sv}","data":[{"CanControl":{"type":"b","data":true},"CanGoNext":{"type":"b","data":true},"CanGoPrevious":{"type":"b","data":false},"CanPause":{"type":"b","data":true},"CanPlay":{"type":"b","data":false},"Metadata":{"type":"a{sv}","data":{${extra}}},"PlaybackStatus":{"type":"s","data":"Playing"}}]}`,
    );

  it('reads what a player plays and what it can do', () => {
    const metadata = '"mpris:artUrl":{"type":"s","data":"https://i.scdn.co/image/ab"},"xesam:artist":{"type":"as","data":["M83","","Zola Jesus"]},"xesam:title":{"type":"s","data":" Midnight City "}';
    expect(readPlayer('org.mpris.MediaPlayer2.spotify', self, playing(metadata))).toEqual({
      id: 'org.mpris.MediaPlayer2.spotify',
      app: 'Spotify',
      title: 'Midnight City',
      artist: 'M83, Zola Jesus',
      playing: true,
      can: { toggle: true, next: true, previous: false },
      cover: 'https://i.scdn.co/image/ab',
    });
  });

  it('leaves out a player with nothing in it and names one that does not say its name', () => {
    expect(readPlayer('org.mpris.MediaPlayer2.vlc', self, { PlaybackStatus: 'Stopped' })).toBeNull();
    const browser = readPlayer('org.mpris.MediaPlayer2.chromium.instance42', { Identity: '', DesktopEntry: 'chromium-browser' }, playing(''));
    expect(browser).toMatchObject({ app: 'Chromium', title: '', artist: '', cover: null });
    expect(readPlayer('org.mpris.MediaPlayer2.firefox.instance_1_9', {}, playing(''))?.app).toBe('Firefox');
  });
});

describe('Windows', () => {
  it('finds PowerShell on Windows and from WSL, and nowhere else', () => {
    expect(findPowerShell('win32', { SystemRoot: 'D:\\Windows' })).toContain('powershell.exe');
    const shell = '/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe';
    expect(findPowerShell('linux', {}, '6.6.87.2-microsoft-standard-WSL2', (p) => p === shell)).toBe(shell);
    expect(findPowerShell('linux', { PATH: '/usr/bin:/win/c/ps' }, '4.4.0-19041-Microsoft', (p) => p === '/win/c/ps/powershell.exe')).toBe('/win/c/ps/powershell.exe');
    expect(findPowerShell('linux', { PATH: '/usr/bin' }, '6.6.87.2-microsoft-standard-WSL2', () => false)).toBeNull();
    expect(findPowerShell('linux', {}, '6.18.0-generic', () => true)).toBeNull();
    expect(findPowerShell('darwin', {}, '25.0.0', () => true)).toBeNull();
  });

  it('hands on the script’s lines: the one Windows would control first, with the covers sent before', () => {
    const lists: (readonly Player[])[] = [];
    const covers = new Map<string, string | null>();
    const events = { players: (list: readonly Player[]) => void lists.push(list), cover: (id: string, bytes: Buffer) => (bytes.equals(PNG) ? `/music/cover/${id}` : null) };
    const told = { title: 'Song', artist: 'Band', playing: false, cover: null, toggle: true, next: true, previous: true };
    readLine(JSON.stringify({ cover: 'ab', bytes: PNG.toString('base64') }), covers, events);
    readLine(
      JSON.stringify({
        players: [
          { ...told, id: 'Chrome#1', program: 'Chrome', name: '', current: false },
          { ...told, id: 'Spotify.exe#1', program: 'Spotify.exe', name: 'Spotify', current: true, cover: 'ab' },
        ],
      }),
      covers,
      events,
    );
    readLine('{"players":[]}', covers, events);
    expect(lists.map((list) => list.map((p) => [p.app, p.cover]))).toEqual([[['Spotify', '/music/cover/ab'], ['Google Chrome', null]], []]);
  });

  it('has a script that survives the way into Windows', async () => {
    const { readFileSync } = await import('node:fs');
    const script = readFileSync(new URL('../../music/windows.ps1', import.meta.url), 'utf8');
    // It travels as one argument of at most 32,767 characters. A double quote in it would need a second escaping there.
    expect(script).not.toContain('"');
    expect(script.length).toBeLessThan(16_000);
    // Windows PowerShell reads nothing but ASCII the same way everywhere.
    expect(/^[\r\n\x20-\x7e]*$/.test(script)).toBe(true);
  });
});
