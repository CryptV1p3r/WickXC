/** Media players on Windows, also when the app runs in WSL: a PowerShell script (`windows.ps1`) asks Windows for its media sessions. */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { release } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline';

import { programName, type MusicAction, type Player } from '../src/music/players.ts';
import type { Source, SourceEvents } from './source.ts';

/** Windows PowerShell, which every Windows has; PowerShell 7 cannot talk to the parts of Windows this needs. */
const POWERSHELL = 'System32/WindowsPowerShell/v1.0/powershell.exe';

/** Where Windows PowerShell is, or `null` on a computer without Windows. */
export function findPowerShell(platform: string, env: NodeJS.ProcessEnv, kernel = release(), exists = existsSync): string | null {
  if (platform === 'win32') return join(env.SystemRoot ?? 'C:\\Windows', POWERSHELL);
  if (platform !== 'linux' || !/microsoft/i.test(kernel)) return null;
  // Windows' own folders are on the path in WSL; its drive may be mounted elsewhere than usual.
  const places = [`/mnt/c/Windows/${POWERSHELL}`, ...(env.PATH ?? '').split(delimiter).map((folder) => join(folder, 'powershell.exe'))];
  return places.find((place) => exists(place)) ?? null;
}

interface Told {
  id: string;
  program: string;
  /** From the start menu; empty for a program that is not in it. */
  name: string;
  /** The one Windows would control. */
  current: boolean;
  title: string;
  artist: string;
  playing: boolean;
  cover: string | null;
  toggle: boolean;
  next: boolean;
  previous: boolean;
}

type Line = { players: Told[] } | { cover: string; bytes: string };

/** A line of the script, handed on: the covers of a list come before it. */
export function readLine(line: string, covers: Map<string, string | null>, events: Pick<SourceEvents, 'players' | 'cover'>): void {
  const said = JSON.parse(line) as Line;
  if ('bytes' in said) {
    covers.set(said.cover, events.cover(said.cover, Buffer.from(said.bytes, 'base64')));
    return;
  }
  const list = [...said.players].sort((a, b) => Number(b.current) - Number(a.current));
  events.players(
    list.map(
      ({ id, program, name, title, artist, playing, cover, toggle, next, previous }): Player => ({
        id,
        app: name || programName(program),
        title: title.trim(),
        artist: artist.trim(),
        playing,
        can: { toggle, next, previous },
        cover: cover === null ? null : (covers.get(cover) ?? null),
      }),
    ),
  );
}

export class WindowsPlayers implements Source {
  private readonly shell: ChildProcess;
  private readonly covers = new Map<string, string | null>();
  private stopped = false;

  constructor(
    powershell: string,
    private readonly events: SourceEvents,
  ) {
    const script = readFileSync(new URL('./windows.ps1', import.meta.url), 'utf8');
    this.shell = spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-InputFormat', 'None', '-Command', script], {
      cwd: dirname(powershell),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let complaint = '';
    this.shell.stderr?.on('data', (chunk: Buffer) => (complaint = `${complaint}${chunk.toString()}`.slice(0, 500)));
    if (this.shell.stdout !== null) {
      createInterface({ input: this.shell.stdout }).on('line', (line) => {
        if (this.stopped) return;
        try {
          readLine(line, this.covers, this.events);
        } catch {
          this.fail('Windows said something unexpected');
        }
      });
    }
    this.shell.stdin?.on('error', () => undefined);
    this.shell.on('error', (error) => this.fail(error.message));
    this.shell.on('exit', () => this.fail(complaint.trim().split(/\r?\n/)[0] ?? ''));
  }

  async send(player: string, action: MusicAction): Promise<void> {
    this.shell.stdin?.write(`${JSON.stringify({ player, action })}\n`);
  }

  stop(): void {
    this.stopped = true;
    // The script ends with its input. In WSL a signal would only reach the stand-in for the Windows process.
    this.shell.stdin?.end();
  }

  private fail(reason: string): void {
    if (this.stopped) return;
    this.stop();
    this.events.failed(reason || 'PowerShell stopped');
  }
}
