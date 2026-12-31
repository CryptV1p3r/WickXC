import { OctagonX } from 'lucide-react';
import { useState } from 'react';

import { cn } from '../ui/cn.ts';
import { LimitsDialog } from './LimitsDialog.tsx';
import { dollars, holdsPositions, stoppedText } from './safeguards.ts';
import type { Orders } from './useOrders.ts';

const BUTTON = 'h-7 shrink-0 rounded-md bg-panel-raised px-2.5 text-[13px] text-ink hover:bg-panel-hover disabled:opacity-40';

function Figure({ name, id, tone, children }: { name: string; id: string; tone?: string | undefined; children: string }) {
  return (
    <div className="flex items-baseline gap-1.5 whitespace-nowrap phone:flex-col phone:gap-0.5">
      <dt className="text-ink-faint">{name}</dt>
      <dd data-testid={id} className={cn('tnum', tone ?? 'text-ink')}>
        {children}
      </dd>
    </div>
  );
}

const toneOf = (made: number) => (Math.round(made * 100) === 0 ? 'text-ink' : made > 0 ? 'text-up' : 'text-down');

/** What the account made today, its two limits and the button that stops trading, over the ticket. */
export function AccountGuard({ orders }: { orders: Pick<Orders, 'safeguards' | 'setLimits' | 'stopTrading' | 'closeAll' | 'resumeTrading' | 'stopping' | 'brackets'> }) {
  const { safeguards: row, stopping } = orders;
  const [editing, setEditing] = useState(false);
  if (row === null) return null;
  const { stopped, daily_loss_limit: loss, max_order_value: largest, not_counted: left } = row;
  // Real money first; what simulated venues made stands beside it only when both did something.
  const both = row.pnl !== 0 && row.simulated_pnl !== 0;
  const made = row.pnl !== 0 ? row.pnl : row.simulated_pnl;
  const keptOpen = stopped !== null && !stopped.close_positions && holdsPositions(orders.brackets);
  return (
    <section data-testid="account-guard" data-stopped={stopped?.by ?? 'no'} aria-label="Limits of the account" className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 border-b border-panel-edge px-3 py-1.5 text-[13px] phone:px-4 phone:py-3">
      <dl className="flex flex-wrap items-center gap-x-5 gap-y-1">
        <Figure name={both ? 'Today, real' : 'Today'} id="guard-today" tone={toneOf(made)}>
          {dollars(made, true)}
        </Figure>
        {both && (
          <Figure name="Simulated" id="guard-today-simulated" tone={toneOf(row.simulated_pnl)}>
            {dollars(row.simulated_pnl, true)}
          </Figure>
        )}
        <Figure name="Daily loss limit" id="guard-loss-limit" tone={loss === null ? 'text-ink-muted' : undefined}>
          {loss === null ? 'None' : dollars(loss)}
        </Figure>
        <Figure name="Largest order" id="guard-largest-order" tone={largest === null ? 'text-ink-muted' : undefined}>
          {largest === null ? 'None' : dollars(largest)}
        </Figure>
      </dl>
      <button type="button" data-testid="guard-limits" className={BUTTON} onClick={() => setEditing(true)}>
        {loss === null && largest === null ? 'Set limits' : 'Change limits'}
      </button>
      <div className="flex-1" />
      {stopped === null && (
        <button
          type="button"
          data-testid="guard-stop"
          disabled={stopping}
          title="Cancel every order, close every position and refuse new orders"
          className="flex h-7 shrink-0 items-center gap-1.5 rounded-md bg-down/15 px-2.5 text-[13px] font-medium text-down hover:bg-down/25 disabled:opacity-40 phone:flex-1 phone:justify-center"
          onClick={orders.stopTrading}
        >
          <OctagonX className="size-4" strokeWidth={1.8} />
          Stop trading
        </button>
      )}
      {stopped !== null && (
        <div role="status" className="flex basis-full flex-wrap items-center gap-x-3 gap-y-2 rounded-md bg-down/10 px-2.5 py-1.5">
          <OctagonX className="size-4 shrink-0 text-down" strokeWidth={1.8} />
          <p data-testid="guard-stopped" className="min-w-[14rem] flex-1 leading-snug text-ink">
            {stoppedText(row)}
          </p>
          {keptOpen && (
            <button type="button" data-testid="guard-close-all" disabled={stopping} className={cn(BUTTON, 'text-down')} onClick={orders.closeAll}>
              Close positions
            </button>
          )}
          {stopped.by === 'user' && (
            <button type="button" data-testid="guard-resume" disabled={stopping} className="h-7 shrink-0 rounded-md bg-ink px-2.5 text-[13px] font-medium text-canvas hover:brightness-110 disabled:opacity-40" onClick={orders.resumeTrading}>
              Resume trading
            </button>
          )}
        </div>
      )}
      {left.length > 0 && (
        <p data-testid="guard-not-counted" className="basis-full text-ink-muted">
          Today leaves out {left.join(', ')}: {left.length === 1 ? 'it is' : 'they are'} not priced in dollars.
        </p>
      )}
      {editing && <LimitsDialog row={row} save={orders.setLimits} onClose={() => setEditing(false)} />}
    </section>
  );
}
