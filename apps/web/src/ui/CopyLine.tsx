import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';

import { cn } from './cn.ts';

/** A command for the terminal with a button that copies it. */
export function CopyLine({ command, className }: { command: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = window.setTimeout(() => setCopied(false), 2_000);
    return () => window.clearTimeout(timer);
  }, [copied]);
  const Icon = copied ? Check : Copy;
  return (
    <div data-testid="copy-line" className={cn('flex items-center gap-1 rounded-md bg-panel-raised pr-1 pl-2.5', className)}>
      <code className="min-w-0 flex-1 py-1.5 font-mono text-[13px] break-all text-ink select-all">{command}</code>
      <button
        type="button"
        aria-label={copied ? 'Copied' : `Copy ${command}`}
        className="grid size-7 shrink-0 place-items-center rounded text-ink-muted hover:bg-edge-strong hover:text-ink phone:size-10"
        // Without the clipboard the line can still be selected: one click selects all of it.
        onClick={() => void navigator.clipboard?.writeText(command).then(() => setCopied(true), () => undefined)}
      >
        <Icon className="size-4" strokeWidth={1.75} />
      </button>
    </div>
  );
}
