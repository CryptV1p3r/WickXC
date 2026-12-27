/**
 * Checks the music player's server against a real player: Chrome plays a tone on a page that names a song and takes commands, as
 * YouTube Music and Spotify's web player do. On Windows it goes through Windows' media sessions, on Linux through a D-Bus of its own.
 *
 *   pnpm --filter @quantterminal/web music:check
 */

import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';

import { chromium } from '@playwright/test';

import { LinuxPlayers } from '../music/linux.ts';
import { MusicFeed, musicSource, serveMusic, type OpenSource } from '../music/server.ts';
import type { Music, Player } from '../src/music/players.ts';

const SONG = { title: 'Só mais uma “nota”', artist: 'Os Testes' };
/** Longer than a player's first answer on a busy machine. */
const PATIENCE_MS = 30_000;

let bus: ChildProcess | null = null;
let source: OpenSource | null;
if (process.platform === 'linux') {
  bus = spawn('dbus-daemon', ['--session', '--nofork', '--print-address=1'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const [address] = (await once(bus.stdout!, 'data')) as [Buffer];
  process.env.DBUS_SESSION_BUS_ADDRESS = address.toString().trim();
  source = (events) => new LinuxPlayers(events);
} else {
  source = musicSource();
}
assert(source !== null, 'this computer does not say what it plays');

const feed = new MusicFeed(source);
const music = serveMusic(feed);
const server = createServer((req, res) => {
  if (req.url?.startsWith('/music/') === true) {
    req.url = req.url.slice('/music'.length);
    music(req, res, () => undefined);
    return;
  }
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.end('<!doctype html><title>Player</title><audio loop></audio>');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const host = `127.0.0.1:${(server.address() as AddressInfo).port}`;

const browser = await chromium.launch({
  channel: process.env.PLAYWRIGHT_CHANNEL ?? 'chrome',
  headless: process.platform === 'linux',
  args: ['--autoplay-policy=no-user-gesture-required'],
  ignoreDefaultArgs: ['--mute-audio'],
});

let heard: Music = { players: [], problem: null };
/** Waits until the player says what `test` wants. */
async function until(what: string, test: (player: Player) => boolean): Promise<Player> {
  const start = Date.now();
  while (Date.now() - start < PATIENCE_MS) {
    const player = heard.players.find(test);
    if (player !== undefined) {
      console.log(`✓ ${what} (${Date.now() - start} ms)`);
      return player;
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error(`Not seen: ${what}. The server says ${JSON.stringify(heard)}`);
}
const post = (body: unknown, headers: Record<string, string> = { Origin: `http://${host}` }) =>
  fetch(`http://${host}/music/command`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }).then((r) => r.status);

try {
  const page = await browser.newPage();
  await page.goto(`http://${host}/`);
  await page.evaluate((song) => {
    const audio = document.querySelector('audio')!;
    const [rate, seconds] = [8_000, 60];
    const wav = new DataView(new ArrayBuffer(44 + rate * seconds * 2));
    const write = (at: number, text: string) => [...text].forEach((c, i) => wav.setUint8(at + i, c.charCodeAt(0)));
    write(0, 'RIFF');
    wav.setUint32(4, wav.byteLength - 8, true);
    write(8, 'WAVEfmt ');
    [16, 0x1_0001, rate, rate * 2, 0x10_0002].forEach((value, i) => wav.setUint32(16 + i * 4, value, true));
    write(36, 'data');
    wav.setUint32(40, rate * seconds * 2, true);
    for (let i = 0; i < rate * seconds; i += 1) wav.setInt16(44 + i * 2, Math.sin(i / 4) * 3_000, true);
    audio.src = URL.createObjectURL(new Blob([wav.buffer], { type: 'audio/wav' }));
    const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
    canvas.getContext('2d')!.fillRect(0, 0, 128, 256);
    const artwork = [{ src: canvas.toDataURL('image/png'), sizes: '256x256', type: 'image/png' }];
    let track = 1;
    const name = () => (navigator.mediaSession.metadata = new MediaMetadata({ ...song, title: `${song.title} ${track}`, artwork }));
    const skip = (by: number) => () => {
      track += by;
      name();
    };
    name();
    navigator.mediaSession.setActionHandler('nexttrack', skip(1));
    navigator.mediaSession.setActionHandler('previoustrack', skip(-1));
    return audio.play();
  }, SONG);

  // What the app's page does, with its headers.
  const events = request(`http://${host}/music/events`, { headers: { 'Sec-Fetch-Site': 'same-origin' } }, (res) => {
    let text = '';
    res.setEncoding('utf8').on('data', (chunk: string) => {
      const messages = `${text}${chunk}`.split('\n\n');
      text = messages.pop() ?? '';
      for (const message of messages) if (message.startsWith('data: ')) heard = JSON.parse(message.slice(6)) as Music;
      if (heard.problem !== null) console.log(`The source stopped: ${heard.problem}`);
    });
  });
  events.on('error', () => undefined).end();

  const named = (track: number) => (p: Player) => p.title === `${SONG.title} ${track}`;
  const first = await until('the song that plays', (p) => named(1)(p) && p.playing && p.artist === SONG.artist);
  console.log(`  ${JSON.stringify(first)}`);
  assert.deepEqual(first.can, { toggle: true, next: true, previous: true });
  assert.match(first.app, /chrom/i);
  const { cover } = await until('its cover', (p) => named(1)(p) && p.cover !== null);
  const picture = await fetch(`http://${host}${cover}`);
  assert.equal(picture.status, 200);
  assert.match(picture.headers.get('content-type') ?? '', /^image\//);

  const { id } = first;
  assert.equal(await post({ player: id, action: 'next' }), 204);
  await until('the next song', named(2));
  assert.equal(await post({ player: id, action: 'previous' }), 204);
  await until('the song before', named(1));
  assert.equal(await post({ player: id, action: 'pause' }), 204);
  await until('the pause', (p) => !p.playing);
  assert.equal(await page.evaluate(() => document.querySelector('audio')!.paused), true);
  assert.equal(await post({ player: id, action: 'play' }), 204);
  await until('the song going on', (p) => p.playing);
  assert.equal(await page.evaluate(() => document.querySelector('audio')!.paused), false);

  assert.equal(await post({ player: id, action: 'pause' }, { Origin: 'https://example.com' }), 403);
  assert.equal(await post({ player: id, action: 'pause' }, {}), 403);
  assert.equal(await post({ player: id, action: 'eject' }), 400);
  assert.equal(await post({ player: 'another', action: 'pause' }), 404);
  console.log('✓ other sites and unknown commands are turned away');
  events.destroy();
} finally {
  await browser.close();
  feed.close();
  server.close();
  server.closeAllConnections();
  bus?.kill();
}
console.log('The music player works with a real player');
