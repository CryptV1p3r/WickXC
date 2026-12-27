/** The song that plays on this computer, in the top bar: its cover and title with back, play or pause, and skip. The title opens the rest. */

import { Check, EyeOff, Music2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useState } from 'react';

import { cn } from '../ui/cn.ts';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger, Tip } from '../ui/primitives.tsx';
import { command, listenToMusic, pickPlayer, showMusic, useMusic } from './client.ts';
import type { Player } from './players.ts';

export function MusicPlayer() {
  const { on, heard } = useMusic();
  const [open, setOpen] = useState(false);
  useEffect(() => (on ? listenToMusic() : undefined), [on]);
  if (!on || heard === null) return null;
  const { shown: player, music } = heard;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor data-testid="music" role="group" aria-label="Music" className="flex h-7 items-center">
        <Tip label={player === null ? 'Music' : [player.title, player.artist].filter(Boolean).join(', ') || player.app}>
          <PopoverTrigger asChild>
            <button
              type="button"
              data-testid="music-open"
              aria-label={player === null ? 'Music' : `Music: ${player.title || player.app}`}
              className="flex h-7 min-w-7 items-center justify-center gap-2 rounded-md px-1 text-[13px] font-medium text-ink hover:bg-white/10 aria-expanded:bg-white/10"
            >
              {player === null ? (
                <Music2 className="size-4 text-ink-muted" strokeWidth={1.75} />
              ) : (
                <>
                  <Cover player={player} className="size-[22px] rounded-[4px]" />
                  <span data-testid="music-title" className="max-w-[150px] truncate max-[1100px]:hidden">
                    {player.title || player.app}
                  </span>
                </>
              )}
            </button>
          </PopoverTrigger>
        </Tip>
        {player !== null && <Controls player={player} />}
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="w-[300px] p-0"
        data-testid="music-panel"
        onOpenAutoFocus={(e) => {
          // Not the first button in it: that one hides the player.
          e.preventDefault();
          if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
        }}
      >
        {player === null ? <Silence problem={music.problem} /> : <Song player={player} />}
        {music.players.length > 1 && (
          <div role="radiogroup" aria-label="Players" className="border-t border-panel-edge p-1">
            {music.players.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                data-testid="music-player"
                aria-checked={p.id === player?.id}
                className="flex h-8 w-full items-center gap-2 rounded px-2 text-left text-[13px] text-ink hover:bg-panel-hover"
                onClick={() => pickPlayer(p.id)}
              >
                <span className="shrink-0">{p.app}</span>
                <span className="min-w-0 flex-1 truncate text-ink-faint">{p.title}</span>
                {p.id === player?.id && <Check className="size-4 shrink-0" />}
              </button>
            ))}
          </div>
        )}
        <div className="border-t border-panel-edge p-1">
          <button
            type="button"
            data-testid="music-hide"
            className="flex h-8 w-full items-center gap-2.5 rounded px-2 text-left text-[13px] text-ink-muted hover:bg-panel-hover hover:text-ink"
            onClick={() => {
              setOpen(false);
              showMusic(false);
            }}
          >
            <EyeOff className="size-4" />
            Hide
            <span className="ml-auto text-[12px] text-ink-faint">Back in the ⋯ menu</span>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function Controls({ player }: { player: Player }) {
  const { id, playing, can } = player;
  return (
    <>
      <Control label="Previous" enabled={can.previous} onClick={() => void command(id, 'previous')}>
        <SkipBack className="size-3.5 fill-current" />
      </Control>
      <Control label={playing ? 'Pause' : 'Play'} enabled={can.toggle} onClick={() => void command(id, playing ? 'pause' : 'play')}>
        {playing ? <Pause className="size-4 fill-current" strokeWidth={0} /> : <Play className="size-4 fill-current" strokeWidth={0} />}
      </Control>
      <Control label="Next" enabled={can.next} onClick={() => void command(id, 'next')}>
        <SkipForward className="size-3.5 fill-current" />
      </Control>
    </>
  );
}

function Control({ label, enabled, onClick, children }: { label: string; enabled: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <Tip label={label}>
      <button
        type="button"
        data-testid={`music-${label === 'Previous' || label === 'Next' ? label.toLowerCase() : 'toggle'}`}
        aria-label={label}
        aria-disabled={!enabled}
        className={cn('grid size-7 place-items-center rounded-md text-ink', enabled ? 'hover:bg-white/10' : 'cursor-default opacity-35')}
        onClick={() => enabled && onClick()}
      >
        {children}
      </button>
    </Tip>
  );
}

function Song({ player }: { player: Player }) {
  return (
    <div className="flex items-center gap-3 p-3">
      <Cover player={player} className="size-16 rounded-md" />
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[14px] leading-snug font-semibold text-ink">{player.title || player.app}</p>
        {player.artist !== '' && <p className="truncate text-[13px] text-ink-muted">{player.artist}</p>}
        <p data-testid="music-app" className="truncate text-[12px] text-ink-faint">
          {player.app}
        </p>
      </div>
    </div>
  );
}

function Silence({ problem }: { problem: string | null }) {
  return (
    <div className="p-3">
      <p className="text-[14px] font-semibold text-ink">{problem === null ? 'Nothing is playing' : 'No connection to your players'}</p>
      <p data-testid="music-note" className="mt-1 text-[13px] leading-snug text-ink-muted">
        {problem === null ? 'Play a song in Spotify, YouTube Music or another player on this computer, and control it here.' : problem}
      </p>
    </div>
  );
}

/** A note stands in for a cover that is missing or does not load. */
function Cover({ player, className }: { player: Player; className: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  if (player.cover === null || player.cover === broken) {
    return (
      <span className={cn('grid shrink-0 place-items-center bg-edge-strong text-ink-muted', className)}>
        <Music2 className="size-1/2" strokeWidth={1.75} />
      </span>
    );
  }
  return <img src={player.cover} alt="" referrerPolicy="no-referrer" draggable={false} className={cn('shrink-0 object-cover', className)} onError={() => setBroken(player.cover)} />;
}
