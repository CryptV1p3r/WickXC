/** The page's line to the media players of this computer: it hears what they play while it is on screen, and sends them commands. */

import { useSyncExternalStore } from 'react';

import { desktopShell } from '../pwa.ts';
import { follow, readMusic, type Followed, type MusicAction } from './players.ts';

const SHOWN_KEY = 'qt.shell.music';
/** The app's server may restart. After this long without it, what it said last is no longer shown. */
const GONE_MS = 5_000;

export interface MusicState {
  /** Whether the user wants it in the top bar. */
  on: boolean;
  /** `null` until the computer says what it plays, and where nothing can (the desktop app, macOS, another computer's page). */
  heard: Followed | null;
}

function wanted(): boolean {
  try {
    return window.localStorage.getItem(SHOWN_KEY) !== 'off';
  } catch {
    return true;
  }
}

let state: MusicState = { on: typeof window === 'undefined' || wanted(), heard: null };
const listeners = new Set<() => void>();

function set(patch: Partial<MusicState>): void {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

export function useMusic(): MusicState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

export function showMusic(on: boolean): void {
  try {
    window.localStorage.setItem(SHOWN_KEY, on ? 'on' : 'off');
  } catch {
    // Storage unavailable: the choice lasts for this page.
  }
  set({ on });
}

/** Shows another of the players that are open. */
export function pickPlayer(id: string): void {
  const player = state.heard?.music.players.find((p) => p.id === id);
  if (state.heard !== null && player !== undefined) set({ heard: { ...state.heard, shown: player } });
}

export async function command(player: string, action: MusicAction): Promise<void> {
  try {
    await fetch('/music/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ player, action }) });
  } catch {
    // The server is gone, and with it, a moment later, the player on screen.
  }
}

/** Listens until the returned function is called. A page nobody sees holds no connection: a browser opens only six to one server. */
export function listenToMusic(): () => void {
  if (desktopShell()) return () => undefined;
  let source: EventSource | null = null;
  let gone = 0;
  // The browser tries again every few seconds, and each time it fails is another error: the first one counts.
  const lose = () => {
    if (gone === 0) gone = window.setTimeout(() => set({ heard: null }), GONE_MS);
  };
  const found = () => {
    window.clearTimeout(gone);
    gone = 0;
  };
  const close = () => {
    source?.close();
    source = null;
  };
  const turn = () => {
    if (document.visibilityState !== 'visible') {
      close();
      found();
      return;
    }
    if (source !== null) return;
    source = new EventSource('/music/events');
    source.onmessage = ({ data }) => {
      const music = readMusic(String(data));
      if (music === null) return;
      found();
      set({ heard: follow(state.heard, music) });
    };
    source.onerror = lose;
  };
  document.addEventListener('visibilitychange', turn);
  turn();
  return () => {
    document.removeEventListener('visibilitychange', turn);
    found();
    close();
  };
}
