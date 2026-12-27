/**
 * The music player's side on the app's own server. Whatever plays on the computer, the Spotify app or YouTube Music in a browser, tells
 * the system what it plays and takes commands from it, as it does from the media keys. The page asks for that here, so no player needs an
 * account, a key or the internet. Nothing runs while no page looks.
 */

import type { IncomingMessage, ServerResponse } from 'node:http';

import type { Connect } from 'vite';

import { MUSIC_ACTIONS, type Music, type MusicAction } from '../src/music/players.ts';
import { hasSessionBus, LinuxPlayers } from './linux.ts';
import type { Source, SourceEvents } from './source.ts';
import { findPowerShell, WindowsPlayers } from './windows.ts';

export type OpenSource = (events: SourceEvents) => Source;

/** What tells what this computer plays; `null` where nothing does (macOS keeps it to Apple's own programs). */
export function musicSource(): OpenSource | null {
  const powershell = findPowerShell(process.platform, process.env);
  if (powershell !== null) return (events) => new WindowsPlayers(powershell, events);
  if (process.platform === 'linux' && hasSessionBus(process.env)) return (events) => new LinuxPlayers(events);
  return null;
}

/** Pages come and go with every reload; the source outlives a short absence. */
const LINGER_MS = 20_000;
const RETRY_MS = 10_000;
const MAX_COVERS = 24;

interface Cover {
  type: string;
  bytes: Buffer;
}

/** The kind of a picture by its first bytes: what a player hands over is served only when it is one. */
export function pictureType(bytes: Buffer): string | null {
  const starts = (at: number, text: string) => bytes.toString('latin1', at, at + text.length) === text;
  if (starts(0, '\x89PNG\r\n')) return 'image/png';
  if (starts(0, '\xff\xd8\xff')) return 'image/jpeg';
  if (starts(0, 'GIF8')) return 'image/gif';
  if (starts(0, 'RIFF') && starts(8, 'WEBP')) return 'image/webp';
  if (starts(0, 'BM')) return 'image/bmp';
  return null;
}

export class MusicFeed {
  private source: Source | null = null;
  private music: Music | null = null;
  private said = '';
  private timer: NodeJS.Timeout | null = null;
  private readonly listeners = new Set<(message: string) => void>();
  readonly covers = new Map<string, Cover>();

  constructor(
    private readonly openSource: OpenSource,
    private readonly lingerMs = LINGER_MS,
    private readonly retryMs = RETRY_MS,
  ) {}

  /** Tells `listener` what plays now and on every change, until the returned function is called. */
  listen(listener: (message: string) => void): () => void {
    this.listeners.add(listener);
    if (this.source === null) this.open();
    else this.later(null);
    if (this.said !== '') listener(this.said);
    return () => {
      if (this.listeners.delete(listener) && this.listeners.size === 0) this.later(() => this.close(), this.lingerMs);
    };
  }

  async send(player: string, action: MusicAction): Promise<boolean> {
    if (this.source === null || this.music?.players.some((p) => p.id === player) !== true) return false;
    await this.source.send(player, action);
    return true;
  }

  close(): void {
    this.later(null);
    this.source?.stop();
    this.source = null;
    this.music = null;
    this.said = '';
  }

  private open(): void {
    this.later(null);
    this.source = this.openSource({
      players: (players) => this.say({ players, problem: null }),
      cover: (id, bytes) => {
        const type = pictureType(bytes);
        if (type === null) return null;
        this.covers.delete(id);
        this.covers.set(id, { type, bytes });
        const oldest = this.covers.keys().next().value;
        if (this.covers.size > MAX_COVERS && oldest !== undefined) this.covers.delete(oldest);
        return `/music/cover/${id}`;
      },
      failed: (problem) => {
        this.source = null;
        this.say({ players: [], problem });
        if (this.listeners.size > 0) this.later(() => this.open(), this.retryMs);
      },
    });
  }

  private say(music: Music): void {
    const message = JSON.stringify(music);
    this.music = music;
    if (message === this.said) return;
    this.said = message;
    for (const listener of this.listeners) listener(message);
  }

  /** One thing waits at a time: closing, or opening again. */
  private later(turn: (() => void) | null, ms = 0): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = turn === null ? null : setTimeout(turn, ms);
    this.timer?.unref();
  }
}

/**
 * Whether the app's own page asks, on this computer. Other sites reach a local server too, and so may other computers when it listens for
 * them: neither may see what plays here or stop it.
 */
export function fromOwnPage(req: Pick<IncomingMessage, 'headers' | 'method'> & { socket: Pick<IncomingMessage['socket'], 'remoteAddress'> }): boolean {
  const { host = '', origin, 'sec-fetch-site': site } = req.headers;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host)) return false;
  if (!/^(::1|(::ffff:)?127\.\d+\.\d+\.\d+)$/.test(req.socket.remoteAddress ?? '')) return false;
  if (site !== undefined && site !== 'same-origin') return false;
  return origin === undefined ? req.method === 'GET' : /^https?:\/\/(.+)$/.exec(origin)?.[1] === host;
}

const HEARTBEAT_MS = 25_000;
const MAX_COMMAND = 2_000;

async function readCommand(req: IncomingMessage): Promise<{ player: string; action: MusicAction } | null> {
  let body = '';
  for await (const chunk of req) {
    body += String(chunk);
    if (body.length > MAX_COMMAND) return null;
  }
  try {
    const { player, action } = JSON.parse(body) as Record<string, unknown>;
    return typeof player === 'string' && MUSIC_ACTIONS.includes(action as MusicAction) ? { player, action: action as MusicAction } : null;
  } catch {
    return null;
  }
}

function answer(res: ServerResponse, status: number, body = ''): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(body);
}

/** Answers `/events` (what plays, as server-sent events), `/cover/<hash>` and commands posted to `/command`. */
export function serveMusic(feed: MusicFeed | null): Connect.NextHandleFunction {
  return (req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!fromOwnPage(req)) return answer(res, 403, 'Only for the app on this computer');
    if (feed === null) return answer(res, 404, 'This computer does not say what it plays');
    if (path === '/events' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.flushHeaders();
      const end = feed.listen((message) => res.write(`data: ${message}\n\n`));
      const beat = setInterval(() => res.write(':\n\n'), HEARTBEAT_MS);
      res.on('close', () => {
        clearInterval(beat);
        end();
      });
      return;
    }
    const cover = feed.covers.get(/^\/cover\/([0-9a-f]{64})$/.exec(path)?.[1] ?? '');
    if (cover !== undefined && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': cover.type, 'Cache-Control': 'private, max-age=86400, immutable', 'X-Content-Type-Options': 'nosniff' });
      res.end(cover.bytes);
      return;
    }
    if (path === '/command' && req.method === 'POST') {
      void readCommand(req).then(async (command) => {
        if (command === null) return answer(res, 400, 'No such command');
        try {
          return (await feed.send(command.player, command.action)) ? answer(res, 204) : answer(res, 404, 'That player is closed');
        } catch (error) {
          return answer(res, 502, error instanceof Error ? error.message : 'The player did not answer');
        }
      });
      return;
    }
    answer(res, 404);
  };
}
