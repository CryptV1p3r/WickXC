/** What the computer's media players play, as the app's own server (`music/`) tells the page, and which of them the top bar shows. */

export type MusicAction = 'play' | 'pause' | 'next' | 'previous';
export const MUSIC_ACTIONS: readonly MusicAction[] = ['play', 'pause', 'next', 'previous'];

export interface Player {
  /** Names the player in a command. */
  id: string;
  /** The program's name: Spotify, Google Chrome. */
  app: string;
  title: string;
  artist: string;
  playing: boolean;
  /** What the player takes now: Spotify skips nothing during an advert. */
  can: Record<'toggle' | 'next' | 'previous', boolean>;
  /** The address of its cover. */
  cover: string | null;
}

export interface Music {
  /** The one the system would control first is the first. */
  players: readonly Player[];
  /** Why the computer does not say what it plays. */
  problem: string | null;
}

/** Reads a message of the server; `null` when it is something else. */
export function readMusic(text: string): Music | null {
  try {
    const { players, problem } = JSON.parse(text) as Partial<Music>;
    return Array.isArray(players) ? { players: players as Player[], problem: problem ?? null } : null;
  } catch {
    return null;
  }
}

export interface Followed {
  music: Music;
  /** The player in the top bar. */
  shown: Player | null;
}

/**
 * Keeps to the player that is shown, chosen or not, until it is gone or it rests while another one starts:
 * a song paused from the top bar can be played again there, whatever else is open.
 */
export function follow(before: Followed | null, music: Music): Followed {
  const { players } = music;
  const same = players.find((p) => p.id === before?.shown?.id);
  const started = players.find((p) => p.playing && before?.music.players.find((b) => b.id === p.id)?.playing !== true);
  if (same !== undefined && (same.playing || started === undefined)) return { music, shown: same };
  return { music, shown: started ?? players.find((p) => p.playing) ?? players[0] ?? null };
}

/** Programs that report a name nobody would know them by, by how it starts. */
const NAMES: readonly (readonly [string, string])[] = [
  ['spotify', 'Spotify'],
  // Installed from the browser: the number is the site's.
  ['chrome._crx_cinhimbnkkaeohfgghhklpknlkffjgod', 'YouTube Music'],
  ['msedge._crx_cinhimbnkkaeohfgghhklpknlkffjgod', 'YouTube Music'],
  ['chrome', 'Google Chrome'],
  ['msedge', 'Microsoft Edge'],
  ['microsoftedge', 'Microsoft Edge'],
  ['firefox', 'Firefox'],
  ['308046b0af4a39cb', 'Firefox'],
  ['brave', 'Brave'],
  ['opera', 'Opera'],
  ['vivaldi', 'Vivaldi'],
  ['chromium', 'Chromium'],
  ['appleinc.applemusic', 'Apple Music'],
  ['appleinc.itunes', 'iTunes'],
  ['microsoft.zunemusic', 'Media Player'],
  ['vlc', 'VLC'],
];

/** A program's name from the one it goes by in the system: `Spotify.exe`, `SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify`. */
export function programName(id: string): string {
  const known = NAMES.find(([start]) => id.toLowerCase().startsWith(start));
  if (known !== undefined) return known[1];
  // A packaged app: publisher.name_key!entry. A program: a path, perhaps, and a file.
  const name = id.includes('!') ? (id.split('_')[0] ?? id).split('.').slice(1).join(' ') : (id.split(/[\\/]/).at(-1) ?? id).replace(/\.exe$/i, '');
  return name.trim() || id;
}
