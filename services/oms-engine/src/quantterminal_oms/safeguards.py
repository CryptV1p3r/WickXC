"""What keeps an account from losing more than its owner allows: a daily loss limit, a largest
order size and a stop.

They belong to an account and hold for everything that sends orders for it (the app, armed alerts,
copied strategies, orders queued offline, programs), because the engine asks here before it accepts
a bracket. Whatever closes or protects a position always goes through.

* **Daily loss limit.** The result of a day is what the account's brackets made or lost since
  00:00 UTC, open positions at the last price included, after fees. When the loss reaches the limit,
  every order is cancelled, every position is closed at the market and new orders are refused until
  the next day. Prices can jump and closing has a cost, so the loss can end above the limit.
* **Largest order.** The most one new order may be worth: its quantity at the highest price it can
  pay or, where nothing bounds that price, at the market's own.
* **Stop.** Cancels every order and refuses new ones until the account is resumed. It closes the
  open positions too, or leaves them to their stops and targets.

Both limits are in dollars, and the coins that follow the dollar count one for one. A market priced
in anything else cannot be counted, so an account with a limit opens nothing there. Results on real
and on simulated venues are kept apart: a gain on paper never hides a loss of real money.

:class:`Safeguards` decides and remembers; the engine cancels, closes and refuses. Everything is
stored before it takes effect, with what each bracket had made when the day began, so a restart
changes nothing.
"""

from __future__ import annotations

import logging
import sqlite3
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from .domain import CancelRequested, EntryMoveRequested, FlattenRequested, InstrumentSpec
from .machine import InvalidRequestError, ManagedBracket
from .store import Store

log = logging.getLogger("quantterminal_oms.safeguards")

DAY_MS = 86_400_000
MAX_LIMIT = 1e12
MARK_MS = 60_000
"""How old the last price of a market may be to value an order when the venue gives none."""


class SafeguardError(InvalidRequestError):
    """A new or moved order that a limit or a stop of its account refuses."""


class _Model(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid", frozen=True, allow_inf_nan=False)


class OwnStop(_Model):
    """The account's owner stopped it. It ends when they resume it."""

    at: int
    close_positions: bool


class LossStop(_Model):
    """The daily loss limit was reached. It ends with the day."""

    at: int
    until: int
    limit: float
    pnl: float
    """The day's result as the limit was reached."""


class AccountSafeguards(_Model):
    account_id: str
    daily_loss_limit: float | None = Field(default=None, gt=0, le=MAX_LIMIT)
    max_order_value: float | None = Field(default=None, gt=0, le=MAX_LIMIT)
    own_stop: OwnStop | None = None
    loss_stop: LossStop | None = None


class Stopped(_Model):
    by: Literal["user", "daily_loss"]
    at: int
    until: int | None = None
    """When it ends by itself; ``None``: when the account is resumed."""
    close_positions: bool
    pnl: float | None = None


class SafeguardsView(_Model):
    """The limits of an account and where it stands."""

    account_id: str
    daily_loss_limit: float | None
    max_order_value: float | None
    day_ends_at: int
    pnl: float
    """Today's result on real venues, in dollars."""
    simulated_pnl: float
    """Today's result on simulated venues."""
    not_counted: list[str]
    """Markets with an open bracket that are not priced in dollars."""
    stopped: Stopped | None


@dataclass(frozen=True)
class _Ended:
    account_id: str
    simulated: bool
    pnl: float


def result(b: ManagedBracket, price: float | None = None) -> float:
    """What a bracket has made in dollars, its open position valued at ``price`` (default: the last
    price it saw). ``0`` for a market that is not priced in dollars."""
    if not b.spec.in_dollars:
        return 0.0
    p = b.progress
    points = p.realized_pnl + p.fees + b.open_pnl_at(p.last_price if price is None else price)
    return points * b.spec.multiplier - p.fees


def highest_price(b: ManagedBracket) -> float | None:
    """The price an entry can pay at most, ``None`` if only the market bounds it."""
    o = b.order
    if o.entry_type == "MARKET" or (o.entry_type == "LIMIT" and o.side == "SELL"):
        return None
    if o.entry_type == "STOP_LIMIT" and o.side == "BUY":
        return max(o.entry_price, b.policy.entry_limit_price or o.entry_price)
    return o.entry_price


def dollars(amount: float) -> str:
    return f"{'-' if amount < 0 else ''}${abs(amount):,.2f}"


class Safeguards:
    def __init__(
        self, store: Store, clock: Callable[[], int], simulated: Callable[[str], bool]
    ) -> None:
        self._store = store
        self._clock = clock
        self._simulated = simulated
        saved = [AccountSafeguards.model_validate_json(doc) for doc in store.safeguards()]
        self._accounts = {account.account_id: account for account in saved}
        self._prices: dict[tuple[str, str], tuple[float, int]] = {}
        self._day = clock() // DAY_MS
        self._starts = store.day_starts(self._day)
        """What brackets from earlier days had made when this one began. One that is not here is
        from today and began at nothing."""
        self._ended: dict[str, _Ended] = {}
        """What the brackets that ended today made today."""
        self._catch_up()

    def _catch_up(self) -> None:
        """Works out where the day stands from the stored brackets. One that was open when the day
        began while the server was off counts from the last that is known of it."""
        began = self._day * DAY_MS
        active, ended = self._store.active(), self._store.ended_since(began)
        missing = {
            b.order_id: result(b)
            for b in (*active, *ended)
            if b.order.created_at < began and b.order_id not in self._starts
        }
        if missing:
            self._store.save_day_starts(self._day, missing)
            self._starts |= missing
        for b in ended:
            self.finished(b)

    # -- limits and stops -------------------------------------------------------------------------

    def of(self, account_id: str) -> AccountSafeguards:
        return self._accounts.get(account_id) or AccountSafeguards(account_id=account_id)

    def _save(self, account: AccountSafeguards) -> None:
        self._store.save_safeguards(account.account_id, account.model_dump_json())
        self._accounts[account.account_id] = account

    def _lost_the_day(self, account: AccountSafeguards) -> bool:
        return account.loss_stop is not None and self._clock() < account.loss_stop.until

    def stopped(self, account_id: str) -> Stopped | None:
        """What keeps the account from opening anything now."""
        account = self.of(account_id)
        own, loss = account.own_stop, account.loss_stop
        if not self._lost_the_day(account):
            loss = None
        if own is not None:
            return Stopped(
                by="user", at=own.at, close_positions=own.close_positions or loss is not None
            )
        if loss is not None:
            return Stopped(
                by="daily_loss", at=loss.at, until=loss.until, close_positions=True, pnl=loss.pnl
            )
        return None

    def stopped_accounts(self) -> list[str]:
        return [name for name in self._accounts if self.stopped(name) is not None]

    def watches(self, account_id: str) -> bool:
        """Whether something may have to be cancelled or closed for the account."""
        account = self._accounts.get(account_id)
        return account is not None and (
            account.daily_loss_limit is not None or self.stopped(account_id) is not None
        )

    def set_limits(
        self,
        account_id: str,
        *,
        daily_loss_limit: float | None,
        max_order_value: float | None,
        active: Iterable[ManagedBracket],
    ) -> None:
        """Replaces both limits; ``None`` takes one away. Neither ends a stop that is on."""
        if daily_loss_limit is not None and not self._lost_the_day(self.of(account_id)):
            lost = -min(self.results(account_id, active))
            if lost >= daily_loss_limit:
                raise InvalidRequestError(
                    f"today's loss is {dollars(lost)} already, so a limit of"
                    f" {dollars(daily_loss_limit)} would close everything now"
                )
        self._save(
            self.of(account_id).model_copy(
                update={"daily_loss_limit": daily_loss_limit, "max_order_value": max_order_value}
            )
        )

    def stop(self, account_id: str, *, close_positions: bool) -> None:
        account = self.of(account_id)
        # Stopped twice: positions that were to be closed stay so.
        closing = account.own_stop is not None and account.own_stop.close_positions
        stop = OwnStop(at=self._clock(), close_positions=close_positions or closing)
        self._save(account.model_copy(update={"own_stop": stop}))

    def resume(self, account_id: str) -> None:
        account = self.of(account_id)
        if account.own_stop is None:
            stopped = self.stopped(account_id)
            raise SafeguardError(
                f"account {account_id} is not stopped" if stopped is None else self._says(stopped)
            )
        self._save(account.model_copy(update={"own_stop": None}))

    # -- the day ----------------------------------------------------------------------------------

    def new_day(self, active: Iterable[ManagedBracket]) -> list[str]:
        """Starts the day if it has changed. Returns the accounts whose daily limit had stopped
        them until now."""
        day = self._clock() // DAY_MS
        if day <= self._day:
            return []
        self._day = day
        self._ended.clear()
        self._starts = {b.order_id: result(b, self._price(b)) for b in active}
        over = [name for name, account in self._accounts.items() if account.loss_stop is not None]
        for name in over:
            self._accounts[name] = self._accounts[name].model_copy(update={"loss_stop": None})
        try:
            self._store.save_day_starts(day, self._starts)
            for name in over:
                self._save(self._accounts[name])
        except sqlite3.Error:
            # Prices and fills still have to be taken in. Only a restart today would miss this.
            log.exception("the start of the day was not stored")
        return over

    @property
    def day_ends_at(self) -> int:
        return (self._day + 1) * DAY_MS

    def saw(self, venue: str, symbol: str, price: float) -> None:
        self._prices[(venue, symbol)] = (price, self._clock())

    def _price(self, b: ManagedBracket) -> float | None:
        """One price for every bracket of a market, so that a long and a short in it never count
        at different ones. A bracket that has seen no price yet has none here either: the last one
        may be from long before it."""
        if b.progress.last_price is None:
            return None
        seen = self._prices.get((b.order.venue, b.order.symbol))
        return seen[0] if seen is not None else None

    def last_price(self, venue: str, symbol: str) -> float | None:
        """The market's last price, if it is recent enough to value an order at."""
        price, at = self._prices.get((venue, symbol), (0.0, 0))
        return price if at and self._clock() - at <= MARK_MS else None

    def finished(self, b: ManagedBracket) -> None:
        """A bracket has no work left: what it made today counts until the day ends."""
        self._ended[b.order_id] = _Ended(
            account_id=b.order.account_id,
            simulated=self._simulated(b.order.venue),
            pnl=result(b) - self._starts.get(b.order_id, 0.0),
        )

    def reopened(self, before: ManagedBracket) -> None:
        """A late fill brought back a bracket that had ended as ``before``."""
        if self._ended.pop(before.order_id, None) is None:  # it ended before today
            self._starts[before.order_id] = result(before)
            self._store.save_day_starts(self._day, {before.order_id: result(before)})

    def results(self, account_id: str, active: Iterable[ManagedBracket]) -> tuple[float, float]:
        """What the account made today, on real venues and on simulated ones."""
        real = simulated = 0.0
        for ended in self._ended.values():
            if ended.account_id == account_id:
                if ended.simulated:
                    simulated += ended.pnl
                else:
                    real += ended.pnl
        for b in active:
            if b.order.account_id == account_id:
                made = result(b, self._price(b)) - self._starts.get(b.order_id, 0.0)
                if self._simulated(b.order.venue):
                    simulated += made
                else:
                    real += made
        return real, simulated

    def check_loss(self, account_id: str, active: Iterable[ManagedBracket]) -> bool:
        """Stops the account for the day if its loss has just reached the limit."""
        account = self.of(account_id)
        limit = account.daily_loss_limit
        if limit is None or self._lost_the_day(account):
            return False
        worst = min(self.results(account_id, active))
        if worst > -limit:
            return False
        stop = LossStop(at=self._clock(), until=self.day_ends_at, limit=limit, pnl=worst)
        self._save(account.model_copy(update={"loss_stop": stop}))
        return True

    # -- orders -----------------------------------------------------------------------------------

    def ending(self, b: ManagedBracket) -> CancelRequested | FlattenRequested | None:
        """What a stopped account still has to ask of one of its brackets."""
        stopped = self.stopped(b.order.account_id)
        p = b.progress
        if stopped is None or p.flattening or b.state in ("CLOSED", "REJECTED"):
            return None
        if stopped.close_positions:
            return FlattenRequested(ts=self._clock(), order_id=b.order_id)
        if p.cancel_requested or p.entry_done:
            return None
        return CancelRequested(ts=self._clock(), order_id=b.order_id)

    @staticmethod
    def _says(stopped: Stopped) -> str:
        if stopped.by == "user":
            return "trading on this account is stopped: resume it to send new orders"
        return "the daily loss limit is reached: new orders are taken again from 00:00 UTC"

    def require_open(self, account_id: str) -> None:
        stopped = self.stopped(account_id)
        if stopped is not None:
            raise SafeguardError(self._says(stopped))

    def needs_price(self, account_id: str) -> bool:
        return self.of(account_id).max_order_value is not None

    def require(
        self, account_id: str, spec: InstrumentSpec, qty: float, price: float | None
    ) -> None:
        """Raises unless the account may open ``qty`` at ``price`` (at most) now."""
        self.require_open(account_id)
        account = self.of(account_id)
        if account.daily_loss_limit is None and account.max_order_value is None:
            return
        if not spec.in_dollars:
            priced = f"is priced in {spec.priced_in}" if spec.priced_in else "names no currency"
            raise SafeguardError(
                f"{spec.symbol} {priced}, so the dollar limits of this account cannot count it"
            )
        if account.max_order_value is None:
            return
        if price is None:
            raise SafeguardError(
                f"{spec.symbol} has no price right now, so the size of the order cannot be checked"
                " against the largest one allowed: try again in a moment"
            )
        value = _value(spec, qty, price)
        if value > account.max_order_value:
            raise SafeguardError(_too_big(value, account.max_order_value))

    def require_move(self, b: ManagedBracket, event: EntryMoveRequested) -> None:
        """Raises if a waiting entry would be worth more than the largest order at its new price."""
        self.require_open(b.order.account_id)
        limit = self.of(b.order.account_id).max_order_value
        if limit is None or not b.spec.in_dollars:
            return
        moved = event.entry_price - b.order.entry_price
        before = highest_price(b) or b.order.entry_price
        after = before + moved
        if b.order.side == "SELL" and b.order.entry_type == "LIMIT":
            # Below the market it trades at once, at the market's price.
            after = max(after, self._price(b) or after, key=abs)
        value = _value(b.spec, b.order.qty, after)
        if value > limit and value > _value(b.spec, b.order.qty, before):
            raise SafeguardError(_too_big(value, limit))

    # -- what people see --------------------------------------------------------------------------

    def view(self, account_id: str, active: Iterable[ManagedBracket]) -> SafeguardsView:
        account = self.of(account_id)
        brackets = [b for b in active if b.order.account_id == account_id]
        real, simulated = self.results(account_id, brackets)
        return SafeguardsView(
            account_id=account_id,
            daily_loss_limit=account.daily_loss_limit,
            max_order_value=account.max_order_value,
            day_ends_at=self.day_ends_at,
            pnl=real,
            simulated_pnl=simulated,
            not_counted=sorted({b.order.symbol for b in brackets if not b.spec.in_dollars}),
            stopped=self.stopped(account_id),
        )


def _value(spec: InstrumentSpec, qty: float, price: float) -> float:
    return qty * abs(price) * spec.multiplier


def _too_big(value: float, limit: float) -> str:
    return (
        f"this order is worth {dollars(value)}, more than the largest one allowed"
        f" ({dollars(limit)})"
    )


__all__ = [
    "DAY_MS",
    "AccountSafeguards",
    "SafeguardError",
    "Safeguards",
    "SafeguardsView",
    "Stopped",
]
