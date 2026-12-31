/**
 * The top bar's OMS menu: the one place the workstation signs in to the OMS (address and token),
 * the connection state every server-backed panel shares (Connected, Paper, Offline), and a few
 * workstation-wide actions (command palette, full screen, keyboard shortcuts).
 */

import { ChevronDown, Command, Keyboard, LogOut, Maximize, Minimize, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

import { OmsSignInForm } from '../oms/SignInForm.tsx';
import { sessionLabel, useOms, useOnline } from '../oms/session.tsx';
import { cn } from '../ui/cn.ts';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/primitives.tsx';

const DOT: Record<ReturnType<typeof sessionLabel>['tone'], string> = {
  off: 'bg-ink-faint',
  busy: 'bg-accent animate-pulse',
  ok: 'bg-up',
  paper: 'bg-accent',
  down: 'bg-warn',
};

const ROW = 'flex h-8 w-full items-center gap-2.5 rounded px-2 text-left text-[14px] text-ink hover:bg-panel-hover [&_svg]:size-4 [&_svg]:text-ink-muted';

function useFullscreen(): [boolean, () => void] {
  const [on, setOn] = useState(() => typeof document !== 'undefined' && document.fullscreenElement !== null);
  useEffect(() => {
    const sync = () => setOn(document.fullscreenElement !== null);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  const toggle = () => {
    if (document.fullscreenElement !== null) void document.exitFullscreen().catch(() => undefined);
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  };
  return [on, toggle];
}

function Kbd({ children }: { children: string }) {
  return <kbd className="ml-auto font-sans text-[12px] whitespace-pre text-ink-faint">{children}</kbd>;
}

/** The connection to the OMS: who is signed in and what it trades, or the sign-in form. */
export function OmsConnection({ onSignedIn }: { onSignedIn?: () => void }) {
  const { session } = useOms();
  const label = sessionLabel(session, useOnline());
  const signedIn = session.me !== null && session.connection.token !== '';
  const venues = session.venues;
  return (
    <>
      <div className="mb-2 flex items-center gap-2">
        <h3 className="text-[14px] font-semibold text-ink">OMS connection</h3>
        <span className={cn('size-1.5 rounded-full', DOT[label.tone])} />
        <span className="text-[13px] text-ink-muted">{label.tone === 'off' ? 'Not signed in' : label.text}</span>
      </div>
      {signedIn ? (
        <div className="flex flex-col gap-2 text-[13px]">
          <p data-testid="oms-me" className="text-ink">
            Signed in as <span className="font-semibold">{session.me?.name}</span>
            {session.me?.admin === true && <span className="ml-1.5 rounded bg-panel-hover px-1 py-px text-[11px] text-ink-muted">admin</span>}
          </p>
          <dl className="grid grid-cols-[64px_1fr] gap-x-2 gap-y-1 text-ink-muted">
            <dt className="text-ink-faint">Address</dt>
            <dd className="truncate font-mono text-[12px]" title={session.connection.url}>
              {session.connection.url}
            </dd>
            <dt className="text-ink-faint">Venues</dt>
            <dd data-testid="oms-venues" className="truncate" title={venues?.all.join(', ') ?? ''}>
              {venues === null ? 'Not reported' : venues.all.length === 0 ? 'None' : venues.all.join(', ')}
            </dd>
            {session.me !== null && session.me.accounts.length > 0 && (
              <>
                <dt className="text-ink-faint">Accounts</dt>
                <dd className="truncate" title={session.me.accounts.join(', ')}>
                  {session.me.accounts.join(', ')}
                </dd>
              </>
            )}
          </dl>
          {session.error !== null && (
            <p data-testid="oms-error" role="alert" className="text-down">
              {session.error}
            </p>
          )}
          <div className="mt-1 flex gap-2">
            <button
              type="button"
              data-testid="oms-refresh"
              className="flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md bg-panel-raised text-ink hover:bg-panel-hover"
              onClick={() => void session.refresh()}
            >
              <RefreshCw className="size-3.5 text-ink-muted" />
              Check again
            </button>
            <button
              type="button"
              data-testid="oms-sign-out"
              className="flex h-7 flex-1 items-center justify-center gap-1.5 rounded-md bg-panel-raised text-ink hover:bg-panel-hover"
              onClick={session.signOut}
            >
              <LogOut className="size-3.5 text-ink-muted" />
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <OmsSignInForm {...(onSignedIn === undefined ? {} : { onSignedIn })} />
      )}
    </>
  );
}

export function AccountMenu({ open, onOpenChange, onPalette, onShortcuts }: { open: boolean; onOpenChange: (open: boolean) => void; onPalette: () => void; onShortcuts: () => void }) {
  const { session } = useOms();
  const online = useOnline();
  const label = sessionLabel(session, online);
  const [fullscreen, toggleFullscreen] = useFullscreen();

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid="oms-menu"
          data-status={session.status}
          aria-label={`OMS: ${label.text}`}
          className={cn(
            'flex h-7 items-center gap-1.5 rounded-md px-2 text-[13px] font-medium hover:bg-panel-hover aria-expanded:bg-panel-hover',
            label.tone === 'off' ? 'text-ink-muted' : 'text-ink',
          )}
        >
          <span className={cn('size-1.5 rounded-full', DOT[label.tone])} />
          <span data-testid="oms-state">{label.text}</span>
          <ChevronDown className="size-3 text-ink-faint" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[308px] p-0" data-testid="oms-panel">
        <div className="border-b border-panel-edge p-3">
          <OmsConnection onSignedIn={() => onOpenChange(false)} />
        </div>
        <div className="p-1">
          <button
            type="button"
            className={ROW}
            onClick={() => {
              onOpenChange(false);
              onPalette();
            }}
          >
            <Command />
            Command palette
            <Kbd>Ctrl K</Kbd>
          </button>
          <button type="button" data-testid="fullscreen" className={ROW} onClick={toggleFullscreen}>
            {fullscreen ? <Minimize /> : <Maximize />}
            {fullscreen ? 'Exit full screen' : 'Full screen'}
          </button>
          <button
            type="button"
            data-testid="shortcuts-open"
            className={ROW}
            onClick={() => {
              onOpenChange(false);
              onShortcuts();
            }}
          >
            <Keyboard />
            Keyboard shortcuts
            <Kbd>Ctrl /</Kbd>
          </button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
