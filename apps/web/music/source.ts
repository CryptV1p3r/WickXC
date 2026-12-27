/** Where the system says what its media players play. */

import type { MusicAction, Player } from '../src/music/players.ts';

export interface SourceEvents {
  /** Every player with something loaded, whenever anything about them changes. */
  players(list: readonly Player[]): void;
  /** Keeps a cover and says at which address the page finds it; `null` when it is no picture. `id` is the hash of its bytes. */
  cover(id: string, bytes: Buffer): string | null;
  /** The source is over; nothing follows. */
  failed(reason: string): void;
}

export interface Source {
  send(player: string, action: MusicAction): Promise<void>;
  stop(): void;
}

export const MAX_COVER = 4 * 1024 * 1024;
