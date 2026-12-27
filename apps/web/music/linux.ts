/** Media players on Linux: every one of them, browsers included, answers on the session's D-Bus (MPRIS). `busctl`, which comes with systemd, asks them. */

import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

import { programName, type MusicAction, type Player } from '../src/music/players.ts';
import { MAX_COVER, type Source, type SourceEvents } from './source.ts';

const PREFIX = 'org.mpris.MediaPlayer2.';
const OBJECT = '/org/mpris/MediaPlayer2';
/** Hands on what other players say, so each would show twice. */
const PROXY = `${PREFIX}playerctld`;
const SIGNALS = [
  `type='signal',path='${OBJECT}',interface='org.freedesktop.DBus.Properties'`,
  `type='signal',sender='org.freedesktop.DBus',member='NameOwnerChanged',arg0namespace='org.mpris.MediaPlayer2'`,
];
/** A song that starts is several signals. */
const SETTLE_MS = 40;
const TIMEOUT_MS = 3_000;
const METHODS: Record<MusicAction, string> = { play: 'Play', pause: 'Pause', next: 'Next', previous: 'Previous' };

/** A value as `busctl --json` writes it: with its type, inside containers too. */
type Told = { type: string; data: unknown };
const told = (value: unknown): unknown => (typeof value === 'object' && value !== null && 'data' in value ? (value as Told).data : value);

export type Properties = Record<string, unknown>;

/** The properties in an answer to `GetAll`. */
export function readProperties(answer: string): Properties {
  const [all] = (JSON.parse(answer) as { data: [Record<string, Told>] }).data;
  return Object.fromEntries(Object.entries(all).map(([key, value]) => [key, told(value)]));
}

/** A player from its properties, with its cover's address as it gave it; `null` when nothing is loaded in it. */
export function readPlayer(name: string, self: Properties, player: Properties): Player | null {
  const song = (player['Metadata'] ?? {}) as Properties;
  const text = (key: string) => {
    const value = told(song[key]);
    return (Array.isArray(value) ? value.filter((v) => typeof v === 'string' && v !== '').join(', ') : typeof value === 'string' ? value : '').trim();
  };
  const app = [self['Identity'], self['DesktopEntry']].find((n): n is string => typeof n === 'string' && n !== '') ?? name.slice(PREFIX.length).replace(/\.instance.*$/, '');
  const playing = player['PlaybackStatus'] === 'Playing';
  const title = text('xesam:title');
  if (title === '' && !playing) return null;
  const may = (key: string) => player['CanControl'] !== false && player[key] === true;
  return {
    id: name,
    app: self['Identity'] === app ? app : programName(app),
    title,
    artist: text('xesam:artist'),
    playing,
    can: { toggle: may(playing ? 'CanPause' : 'CanPlay'), next: may('CanGoNext'), previous: may('CanGoPrevious') },
    cover: text('mpris:artUrl') || null,
  };
}

function busctl(...args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('busctl', ['--user', '--json=short', ...args], { timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024 }, (error, stdout, stderr) =>
      error === null ? resolve(stdout) : reject(new Error(stderr.trim() || error.message)),
    );
  });
}

const call = (name: string, object: string, method: readonly [string, string], ...args: string[]) => busctl('call', name, object, ...method, ...args);
const allOf = async (name: string, of: string) => readProperties(await call(name, OBJECT, ['org.freedesktop.DBus.Properties', 'GetAll'], 's', of));

export const hasSessionBus = (env: NodeJS.ProcessEnv): boolean =>
  (env.DBUS_SESSION_BUS_ADDRESS ?? '') !== '' || existsSync(`${env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.() ?? 0}`}/bus`);

export class LinuxPlayers implements Source {
  private readonly monitor: ChildProcess;
  private timer: NodeJS.Timeout | null = null;
  private reading = false;
  private again = false;
  private stopped = false;

  constructor(private readonly events: SourceEvents) {
    this.monitor = spawn('busctl', ['--user', '--json=short', ...SIGNALS.map((s) => `--match=${s}`), 'monitor'], { stdio: ['ignore', 'pipe', 'pipe'] });
    let complaint = '';
    this.monitor.stderr?.on('data', (chunk: Buffer) => (complaint = `${complaint}${chunk.toString()}`.slice(-500)));
    if (this.monitor.stdout !== null) createInterface({ input: this.monitor.stdout }).on('line', () => this.soon());
    this.monitor.on('error', (error: NodeJS.ErrnoException) => this.fail(error.code === 'ENOENT' ? 'Install systemd: its busctl asks your players what they play' : error.message));
    this.monitor.on('exit', () => this.fail(complaint.trim().split('\n').at(-1) ?? ''));
    this.soon();
  }

  async send(player: string, action: MusicAction): Promise<void> {
    await call(player, OBJECT, ['org.mpris.MediaPlayer2.Player', METHODS[action]]);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.monitor.kill();
  }

  private fail(reason: string): void {
    if (this.stopped) return;
    this.stop();
    this.events.failed(reason || 'busctl stopped');
  }

  private soon(): void {
    if (this.stopped || this.timer !== null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.read();
    }, SETTLE_MS);
  }

  private async read(): Promise<void> {
    if (this.reading) {
      this.again = true;
      return;
    }
    this.reading = true;
    try {
      const answer = await call('org.freedesktop.DBus', '/org/freedesktop/DBus', ['org.freedesktop.DBus', 'ListNames']);
      const names = (JSON.parse(answer) as { data: [string[]] }).data[0].filter((n) => n.startsWith(PREFIX) && n !== PROXY).sort();
      const players = await Promise.all(names.map((name) => this.player(name)));
      if (!this.stopped) this.events.players(players.filter((p) => p !== null));
    } catch (error) {
      this.fail(error instanceof Error ? error.message : String(error));
    } finally {
      this.reading = false;
      if (this.again) {
        this.again = false;
        this.soon();
      }
    }
  }

  /** `null` as well for one that is gone before it answered. */
  private async player(name: string): Promise<Player | null> {
    try {
      const [self, state] = await Promise.all([allOf(name, 'org.mpris.MediaPlayer2'), allOf(name, 'org.mpris.MediaPlayer2.Player')]);
      const player = readPlayer(name, self, state);
      return player === null ? null : { ...player, cover: await this.cover(player.cover) };
    } catch {
      return null;
    }
  }

  /** Players keep covers in files, which the page cannot read, or name an address on the web, which it can. */
  private async cover(address: string | null): Promise<string | null> {
    if (address === null || address.startsWith('https://')) return address;
    if (!address.startsWith('file://')) return null;
    try {
      const path = fileURLToPath(address);
      const file = await stat(path);
      if (!file.isFile() || file.size > MAX_COVER) return null;
      const bytes = await readFile(path);
      return this.events.cover(createHash('sha256').update(bytes).digest('hex'), bytes);
    } catch {
      return null;
    }
  }
}
