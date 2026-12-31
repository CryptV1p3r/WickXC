import { useState } from 'react';

import { cn } from '../ui/cn.ts';
import { Dialog, DialogContent } from '../ui/primitives.tsx';
import { dollars, readDollars, utcTime, type SafeguardsRow } from './safeguards.ts';
import type { Orders } from './useOrders.ts';

const typed = (limit: number | null) => (limit === null ? '' : String(limit));

/** One limit: the amount as typed, and what it does once it is saved. */
function Limit({ id, name, text, onText, does }: { id: string; name: string; text: string; onText: (text: string) => void; does: (amount: string) => string }) {
  const amount = readDollars(text);
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-sm font-medium text-ink">{name}</span>
      <span className="relative">
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-2.5 grid place-items-center text-sm text-ink-faint">
          $
        </span>
        <input
          data-testid={id}
          inputMode="decimal"
          autoComplete="off"
          placeholder="No limit"
          aria-invalid={amount === undefined}
          className={cn('tnum h-9 w-full rounded-md bg-canvas pr-2.5 pl-6 text-sm placeholder:text-ink-faint', amount === undefined ? 'text-down' : 'text-ink')}
          value={text}
          onChange={(e) => onText(e.target.value)}
        />
      </span>
      <span data-testid={`${id}-note`} className="text-[13px] leading-snug text-ink-muted">
        {amount === undefined ? 'Enter an amount in dollars, or leave it empty for no limit.' : amount === null ? 'No limit.' : does(dollars(amount))}
      </span>
    </label>
  );
}

/** The daily loss limit and the largest order of an account. The OMS checks and keeps them. */
export function LimitsDialog({ row, save, onClose }: { row: SafeguardsRow; save: Orders['setLimits']; onClose: () => void }) {
  const [loss, setLoss] = useState(() => typed(row.daily_loss_limit));
  const [largest, setLargest] = useState(() => typed(row.max_order_value));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dailyLoss, largestOrder] = [readDollars(loss), readDollars(largest)];

  const submit = async () => {
    if (dailyLoss === undefined || largestOrder === undefined) return;
    setSaving(true);
    const refused = await save(dailyLoss, largestOrder);
    setSaving(false);
    if (refused === null) onClose();
    else setError(refused);
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent data-testid="limits-dialog" title="Limits" description={`Account ${row.account_id}`} className="w-[min(440px,calc(100vw-2rem))]">
        <form
          className="flex min-h-0 flex-col gap-4 overflow-y-auto px-4 pb-4 phone:px-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Limit
            id="limit-loss"
            name="Daily loss limit"
            text={loss}
            onText={setLoss}
            does={(amount) => `Once the account has lost ${amount} in a day, its orders are cancelled, its positions are closed at the market and new orders wait for the next day. Prices can jump, so the loss can end a little higher.`}
          />
          <Limit id="limit-order" name="Largest order" text={largest} onText={setLargest} does={(amount) => `Orders worth more than ${amount} are refused.`} />
          <p className="text-[13px] leading-snug text-ink-faint">
            A day starts at {utcTime(row.day_ends_at)}. Open positions and fees count. Only positions opened in WickXC are counted and closed. While a limit is set, markets that are not priced in dollars cannot be opened.
          </p>
          {row.stopped?.by === 'daily_loss' && <p className="text-[13px] leading-snug text-warn">A new limit does not end today&rsquo;s stop.</p>}
          {error !== null && (
            <p data-testid="limits-error" role="alert" className="text-[13px] leading-snug text-down">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className="h-8 rounded-md bg-panel-raised px-3 text-sm text-ink hover:bg-panel-hover phone:flex-1" onClick={onClose}>
              Cancel
            </button>
            <button
              type="submit"
              data-testid="limits-save"
              disabled={saving || dailyLoss === undefined || largestOrder === undefined}
              className="h-8 rounded-md bg-ink px-3 text-sm font-medium text-canvas hover:brightness-110 disabled:opacity-40 phone:flex-1"
            >
              Save limits
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
