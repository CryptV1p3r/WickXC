"""The daily loss limit, the largest order size and the stop of an account."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import httpx
import pytest
import websockets
from helpers import bracket_order
from test_api import AUTH, BOOK, BRACKET, TOKEN, make_engine, served
from test_api import settle as settle_api
from test_engine import FAST, SPEC, Clock, Flaky, Market, book, paper_venue, running, settle

from quantterminal import BracketOrder
from quantterminal_oms.api import create_app
from quantterminal_oms.domain import (
    BracketPolicy,
    CancelRequested,
    EntryMoveRequested,
    InstrumentSpec,
    OrderFilled,
    StopMoveRequested,
)
from quantterminal_oms.engine import Engine
from quantterminal_oms.identity import Identity
from quantterminal_oms.machine import InvalidRequestError
from quantterminal_oms.reverse import reverse
from quantterminal_oms.safeguards import DAY_MS, SafeguardError
from quantterminal_oms.store import Store
from quantterminal_oms.venues.base import Venue
from quantterminal_oms.venues.paper import PaperConfig, PaperVenue

pytestmark = pytest.mark.anyio

NO_FEES = {"maker_fee": 0.0, "taker_fee": 0.0}
MIDNIGHT = (1_765_000_000_000 // DAY_MS + 1) * DAY_MS


def market_order(order_id: str = "b1", **changes: Any) -> BracketOrder:
    return bracket_order(
        order_id=order_id, oco_group_id=order_id, entry_type="MARKET", entry_price=100.0, **changes
    )


def short_order(order_id: str, **changes: Any) -> BracketOrder:
    return market_order(
        order_id,
        side="SELL",
        take_profit_legs=[],
        stop_loss_leg={"stop_price": 120.0, "trigger_type": "MARKET", "status": "PENDING"},
        **changes,
    )


async def desk(tmp_path: Path) -> tuple[Engine, PaperVenue, Market, Clock]:
    """An engine on a paper venue without fees, whose book is 99.5 to 100."""
    clock = Clock()
    paper = paper_venue(clock, tmp_path, **NO_FEES)
    engine = await running(tmp_path, paper, clock)
    market = Market(paper, clock)
    await market.quote(99.5, 100.0)
    return engine, paper, market, clock


async def restarted(engine: Engine, tmp_path: Path, clock: Clock) -> tuple[Engine, PaperVenue]:
    await engine.stop()
    engine.store.close()
    paper = paper_venue(clock, tmp_path, **NO_FEES)
    return await running(tmp_path, paper, clock), paper


async def sizes(engine: Engine) -> list[float]:
    return [p.net_qty for p in await engine.positions("acct") if p.net_qty]


# -- the stop -------------------------------------------------------------------------------------


async def test_a_stop_closes_everything_and_refuses_orders_until_resumed(tmp_path: Path) -> None:
    engine, paper, _, _ = await desk(tmp_path)
    await engine.submit(market_order("held"), BracketPolicy())
    await engine.submit(bracket_order(order_id="waits", entry_price=98.0), BracketPolicy())
    await engine.submit(market_order("other", account_id="someone-else"), BracketPolicy())
    await settle(engine, paper)
    assert await sizes(engine) == [1.0]

    view = await engine.stop_account("acct")
    assert view.stopped is not None
    assert (view.stopped.by, view.stopped.until, view.stopped.close_positions) == (
        "user",
        None,
        True,
    )
    await settle(engine, paper)
    assert await sizes(engine) == []
    assert (engine.get("held").state, engine.get("held").progress.close_reason) == (
        "CLOSED",
        "flattened",
    )
    assert engine.get("waits").state == "CLOSED"
    assert engine.is_active("other")  # another account goes on

    for order in (market_order("next"), bracket_order(order_id="next")):
        with pytest.raises(SafeguardError, match="trading on this account is stopped"):
            await engine.submit(order, BracketPolicy())
    with pytest.raises(KeyError):
        engine.get("next")

    assert engine.resume_account("acct").stopped is None
    await engine.submit(market_order("next"), BracketPolicy())
    await settle(engine, paper)
    assert await sizes(engine) == [1.0]
    with pytest.raises(SafeguardError, match="is not stopped"):
        engine.resume_account("acct")
    await engine.stop()


async def test_a_stop_can_leave_positions_to_their_exits(tmp_path: Path) -> None:
    engine, paper, market, clock = await desk(tmp_path)
    await engine.submit(market_order("held"), BracketPolicy())
    await engine.submit(bracket_order(order_id="waits", entry_price=98.0), BracketPolicy())
    await settle(engine, paper)

    await engine.stop_account("acct", close_positions=False)
    await settle(engine, paper)
    held = engine.get("held")
    assert held.state == "BRACKETS_ACTIVE"
    assert sorted(o.slot for o in held.working_orders()) == ["STOP", "TP:tp1", "TP:tp2"]
    assert engine.get("waits").state == "CLOSED"
    # The position can still be protected better, and its stop still works.
    await engine.request(StopMoveRequested(ts=clock(), order_id="held", stop_price=97.0))
    await settle(engine, paper)
    await market.quote(96.5, 97.0)
    await market.trade(96.5)
    await settle(engine, paper)
    assert engine.get("held").progress.close_reason == "stopped out"

    # Stopped again with the positions closed, they stay to be closed.
    await engine.stop_account("acct")
    view = await engine.stop_account("acct", close_positions=False)
    assert view.stopped is not None
    assert view.stopped.close_positions
    await engine.stop()


async def test_a_stop_survives_a_restart_and_finishes_what_it_began(tmp_path: Path) -> None:
    engine, paper, _, clock = await desk(tmp_path)
    await engine.submit(market_order("held"), BracketPolicy())
    await settle(engine, paper)
    engine.safeguards.stop("acct", close_positions=True)  # and the server dies right there
    engine, paper = await restarted(engine, tmp_path, clock)
    await paper.on_book("BTC-USDT", book(99.0, 99.5))
    await settle(engine, paper)
    assert engine.get("held").state == "CLOSED"
    assert await sizes(engine) == []
    with pytest.raises(SafeguardError, match="stopped"):
        await engine.submit(market_order("next"), BracketPolicy())
    await engine.stop()


async def test_an_order_on_its_way_does_not_slip_past_a_stop(tmp_path: Path) -> None:
    clock = Clock()

    class Slow(Flaky):
        async def instrument(self, symbol: str) -> InstrumentSpec:
            await self.gate.wait()
            return await super().instrument(symbol)

    venue = Slow(paper_venue(clock, tmp_path))
    engine = await running(tmp_path, venue, clock)
    submitted = asyncio.create_task(engine.submit(market_order(), BracketPolicy()))
    await asyncio.sleep(0.01)
    await engine.stop_account("acct")
    venue.gate.set()
    with pytest.raises(SafeguardError):
        await submitted
    assert engine.active() == []
    assert venue.places == 0
    await engine.stop()


async def test_a_fill_that_comes_after_the_stop_is_closed(tmp_path: Path) -> None:
    engine, paper, _, clock = await desk(tmp_path)
    await engine.submit(bracket_order(entry_price=98.0), BracketPolicy())
    await settle(engine, paper)
    entry = engine.get("b1").slot_order("ENTRY")
    assert entry is not None
    await engine.request(CancelRequested(ts=clock(), order_id="b1"))
    await settle(engine, paper)
    assert not engine.is_active("b1")
    await engine.stop_account("acct")

    late = OrderFilled(ts=clock(), client_id=entry.client_id, trade_id="late", qty=1.0, price=98.0)
    await engine._on_venue_event("paper", late)
    assert engine.get("b1").progress.flattening
    # The stop and the targets of a position to be kept went on with the fill and come off again.
    exits = [o for o in engine.get("b1").working_orders() if o.role != "FLATTEN"]
    assert {o.status for o in exits} <= {"CANCEL_REQUESTED"}
    await engine.stop()


async def test_only_an_account_that_a_venue_trades_can_be_stopped(tmp_path: Path) -> None:
    clock = Clock()

    class Mine(Flaky):
        def holds(self, account_id: str) -> bool:
            return account_id == "acct"

    engine = await running(tmp_path, Mine(paper_venue(clock, tmp_path)), clock)
    with pytest.raises(Exception, match="no venue trades account nobody"):
        await engine.stop_account("nobody")
    await engine.stop()


# -- the daily loss limit -------------------------------------------------------------------------


async def test_the_daily_loss_limit_closes_everything_until_the_next_day(tmp_path: Path) -> None:
    engine, paper, market, clock = await desk(tmp_path)
    told: list[Any] = []
    engine.listen_safeguards(told.append)
    engine.limit_account("acct", daily_loss_limit=3.0, max_order_value=None)
    await engine.submit(market_order("held"), BracketPolicy())
    await engine.submit(bracket_order(order_id="waits", entry_price=96.5), BracketPolicy())
    await settle(engine, paper)

    await market.quote(97.0, 97.5)
    await market.trade(97.1)
    await settle(engine, paper)
    view = engine.account_safeguards("acct")
    assert view.pnl == 0.0
    assert view.simulated_pnl == pytest.approx(-2.9)
    assert view.stopped is None

    # A price that changes nothing else about the bracket is enough.
    await market.trade(97.0)
    await settle(engine, paper)
    assert engine.get("held").progress.close_reason == "flattened"
    assert engine.get("waits").state == "CLOSED"
    view = engine.account_safeguards("acct")
    assert view.stopped is not None
    assert (view.stopped.by, view.stopped.until, view.day_ends_at) == (
        "daily_loss",
        MIDNIGHT,
        MIDNIGHT,
    )
    assert view.stopped.pnl == pytest.approx(-3.0)
    assert [v.stopped.by if v.stopped else None for v in told] == [None, "daily_loss"]

    with pytest.raises(SafeguardError, match="daily loss limit is reached"):
        await engine.submit(market_order("next"), BracketPolicy())
    with pytest.raises(SafeguardError, match="daily loss limit is reached"):
        engine.resume_account("acct")
    # Neither a higher limit nor none brings the day back.
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=None)
    with pytest.raises(SafeguardError, match="daily loss limit is reached"):
        await engine.submit(market_order("next"), BracketPolicy())
    engine.limit_account("acct", daily_loss_limit=3.0, max_order_value=None)

    clock.now = MIDNIGHT
    await engine.submit(market_order("next"), BracketPolicy())
    view = engine.account_safeguards("acct")
    assert (view.stopped, view.simulated_pnl, view.day_ends_at) == (None, 0.0, MIDNIGHT + DAY_MS)
    assert told[-1].stopped is None
    await engine.stop()


async def test_the_stop_of_the_owner_outlasts_the_day(tmp_path: Path) -> None:
    engine, paper, market, clock = await desk(tmp_path)
    engine.limit_account("acct", daily_loss_limit=1.0, max_order_value=None)
    await engine.submit(market_order(), BracketPolicy())
    await settle(engine, paper)
    await market.trade(98.0)
    await engine.stop_account("acct", close_positions=False)
    view = engine.account_safeguards("acct")
    assert view.stopped is not None
    assert view.stopped.by == "user"
    assert view.stopped.close_positions  # the loss limit closes them all the same
    # Resuming ends only the owner's own stop.
    after = engine.resume_account("acct")
    assert after.stopped is not None
    assert after.stopped.by == "daily_loss"

    await engine.stop_account("acct")
    clock.now = MIDNIGHT
    assert engine.account_safeguards("acct").stopped is not None
    with pytest.raises(SafeguardError, match="resume it"):
        await engine.submit(market_order("next"), BracketPolicy())
    await engine.stop()


async def test_fees_and_closed_trades_count(tmp_path: Path) -> None:
    clock = Clock()
    paper = paper_venue(clock, tmp_path, maker_fee=0.0, taker_fee=0.01)
    engine = await running(tmp_path, paper, clock)
    market = Market(paper, clock)
    await market.quote(99.5, 100.0)
    engine.limit_account("acct", daily_loss_limit=4.9, max_order_value=None)
    await engine.submit(market_order("first"), BracketPolicy())
    await settle(engine, paper)
    await engine.stop_account("acct")
    await settle(engine, paper)
    # Half a dollar lost between ask and bid, and fees of 1 and 0.995.
    assert engine.account_safeguards("acct").simulated_pnl == pytest.approx(-2.495)
    engine.resume_account("acct")

    # The next entry's fee and spread are not a loss of 4.9 yet, its exit's fee makes it one.
    await engine.submit(market_order("second"), BracketPolicy())
    await settle(engine, paper)
    assert engine.account_safeguards("acct").stopped is None
    await market.trade(98.5)
    await settle(engine, paper)
    view = engine.account_safeguards("acct")
    assert view.stopped is not None
    assert view.stopped.pnl == pytest.approx(-4.995)
    await engine.stop()


async def test_a_long_and_a_short_are_valued_at_one_price(tmp_path: Path) -> None:
    engine, paper, market, _ = await desk(tmp_path)
    engine.limit_account("acct", daily_loss_limit=2.0, max_order_value=None)
    await engine.submit(
        market_order("long", take_profit_legs=[], stop_loss_leg=_stop(80.0)), BracketPolicy()
    )
    await engine.submit(short_order("short"), BracketPolicy())
    await settle(engine, paper)
    for price in (99.0, 90.0, 85.0, 95.0, 110.0, 115.0):
        await market.trade(price)
        await settle(engine, paper)
        view = engine.account_safeguards("acct")
        assert view.stopped is None
        assert view.simulated_pnl == pytest.approx(-0.5)  # the spread, whatever the price
    await engine.stop()


def _stop(price: float) -> dict[str, Any]:
    return {"stop_price": price, "trigger_type": "MARKET", "status": "PENDING"}


async def test_a_new_position_is_not_valued_at_a_price_from_before_it(tmp_path: Path) -> None:
    engine, paper, market, clock = await desk(tmp_path)
    await engine.submit(
        bracket_order(order_id="old", entry_price=70.0, stop_loss_leg=_stop(60.0)), BracketPolicy()
    )
    await settle(engine, paper)
    await market.trade(80.0)
    await engine.request(CancelRequested(ts=clock(), order_id="old"))
    await settle(engine, paper)

    engine.limit_account("acct", daily_loss_limit=5.0, max_order_value=None)
    await engine.submit(market_order("new"), BracketPolicy())
    await settle(engine, paper)
    view = engine.account_safeguards("acct")
    assert (view.stopped, view.simulated_pnl) == (None, 0.0)
    await engine.stop()


async def test_each_day_starts_at_nothing(tmp_path: Path) -> None:
    engine, paper, market, clock = await desk(tmp_path)
    await engine.submit(market_order("held"), BracketPolicy())
    await engine.submit(
        market_order("sold", take_profit_legs=[], stop_loss_leg=_stop(98.0)), BracketPolicy()
    )
    await settle(engine, paper)
    await market.quote(97.5, 98.0)
    await market.trade(97.5)
    await settle(engine, paper)
    assert engine.get("sold").state == "CLOSED"
    assert engine.account_safeguards("acct").simulated_pnl == pytest.approx(-5.0)

    clock.now = MIDNIGHT
    assert engine.account_safeguards("acct").simulated_pnl == 0.0
    engine.limit_account("acct", daily_loss_limit=2.0, max_order_value=None)
    await market.trade(96.0)  # 4 below the entry, 1.5 of it today
    await settle(engine, paper)
    view = engine.account_safeguards("acct")
    assert view.stopped is None
    assert view.simulated_pnl == pytest.approx(-1.5)

    # A restart keeps what the day began at, and what has been lost since.
    engine, paper = await restarted(engine, tmp_path, clock)
    assert engine.account_safeguards("acct").simulated_pnl == pytest.approx(-1.5)
    await engine.submit(market_order("today"), BracketPolicy())
    await paper.on_book("BTC-USDT", book(96.0, 96.0))
    await settle(engine, paper)
    await engine.stop_account("acct")
    await settle(engine, paper)
    engine, paper = await restarted(engine, tmp_path, clock)
    assert engine.active() == []
    assert engine.account_safeguards("acct").simulated_pnl == pytest.approx(-1.5)
    await engine.stop()


async def test_a_day_that_began_while_the_server_was_off(tmp_path: Path) -> None:
    engine, paper, market, clock = await desk(tmp_path)
    await engine.submit(market_order("held"), BracketPolicy())
    await settle(engine, paper)
    await market.trade(97.0)
    await engine.stop()
    engine.store.close()

    clock.now = MIDNIGHT + 60_000
    paper = paper_venue(clock, tmp_path, **NO_FEES)
    engine = await running(tmp_path, paper, clock)
    assert engine.account_safeguards("acct").simulated_pnl == 0.0
    await Market(paper, clock).trade(96.0)
    await settle(engine, paper)
    assert engine.account_safeguards("acct").simulated_pnl == pytest.approx(-1.0)
    await engine.stop()


async def test_a_bracket_a_late_fill_brings_back_counts_once(tmp_path: Path) -> None:
    engine, paper, _, clock = await desk(tmp_path)
    await engine.submit(bracket_order(entry_price=98.0), BracketPolicy())
    await settle(engine, paper)
    entry = engine.get("b1").slot_order("ENTRY")
    assert entry is not None
    clock.now = MIDNIGHT - 10_000
    await engine.request(CancelRequested(ts=clock(), order_id="b1"))
    await settle(engine, paper)

    clock.now = MIDNIGHT + 10_000
    late = OrderFilled(
        ts=clock(), client_id=entry.client_id, trade_id="late", qty=1.0, price=98.0, fee=0.25
    )
    await engine._on_venue_event("paper", late)
    assert engine.is_active("b1")
    assert engine.account_safeguards("acct").simulated_pnl == pytest.approx(-0.25)
    await engine.stop()


async def test_a_gain_on_paper_does_not_hide_a_real_loss(tmp_path: Path) -> None:
    clock = Clock()
    paper = paper_venue(clock, tmp_path, **NO_FEES)
    real = PaperVenue(
        {"BTC-USDT": SPEC},
        name="real",
        config=PaperConfig(latency_ms=0, maker_fee=0.0, taker_fee=0.0),
        clock=clock,
    )
    real.simulated = False
    venues: dict[str, Venue] = {"paper": paper, "real": real}
    engine = Engine(Store(tmp_path / "oms.sqlite"), venues, clock=clock, retry=FAST)
    await engine.start()
    for venue in (paper, real):
        await venue.on_book("BTC-USDT", book(100.0, 100.0))
    engine.limit_account("acct", daily_loss_limit=2.0, max_order_value=None)
    await engine.submit(short_order("gains"), BracketPolicy())
    await engine.submit(market_order("loses", venue="real"), BracketPolicy())
    await settle(engine, paper)
    await settle(engine, real)
    await paper.on_trade("BTC-USDT", 90.0, 1.0, "SELL", clock())
    await real.on_trade("BTC-USDT", 98.0, 1.0, "SELL", clock())
    await settle(engine, paper)
    await settle(engine, real)
    view = engine.account_safeguards("acct")
    assert view.stopped is not None
    assert view.stopped.pnl == pytest.approx(-2.0)
    assert view.simulated_pnl == pytest.approx(0.0)  # closed at the ask of 100
    assert engine.active() == []
    await engine.stop()


async def test_a_limit_below_the_loss_of_today_is_refused(tmp_path: Path) -> None:
    engine, paper, market, _ = await desk(tmp_path)
    await engine.submit(market_order(), BracketPolicy())
    await settle(engine, paper)
    await market.trade(96.0)
    with pytest.raises(InvalidRequestError, match=r"today's loss is \$4\.00 already"):
        engine.limit_account("acct", daily_loss_limit=4.0, max_order_value=None)
    assert engine.is_active("b1")
    engine.limit_account("acct", daily_loss_limit=4.5, max_order_value=None)
    await engine.stop()


# -- the largest order ----------------------------------------------------------------------------


async def test_the_largest_order_is_measured_at_what_it_can_pay(tmp_path: Path) -> None:
    engine, paper, market, _ = await desk(tmp_path)
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=150.0)

    async def refused(order: BracketOrder, value: str, policy: BracketPolicy | None = None) -> None:
        with pytest.raises(SafeguardError, match=rf"worth \${value}, more than .*\$150\.00"):
            await engine.submit(order, policy or BracketPolicy())
        assert not engine.active()

    await refused(bracket_order(qty=1.6), r"160\.00")
    # What the sender says a market order costs does not count: the book does.
    cheap = market_order(qty=2.0).model_copy(
        update={
            "entry_price": 10.0,
            "take_profit_legs": [],
            "stop_loss_leg": bracket_order(stop_loss_leg=_stop(5.0)).stop_loss_leg,
        }
    )
    await refused(cheap, r"200\.00")
    # A sell below the market gets the market's price.
    low = short_order("low", qty=2.0).model_copy(
        update={"entry_type": "LIMIT", "entry_price": 10.0}
    )
    await refused(low, r"199\.50")
    # A stop entry can pay up to its limit.
    stop = bracket_order(
        entry_type="STOP_LIMIT",
        entry_price=105.0,
        qty=1.0,
        take_profit_legs=[],
        stop_loss_leg=_stop(95.0),
    )
    await refused(stop, r"160\.00", BracketPolicy(entry_limit_price=160.0))

    await engine.submit(stop, BracketPolicy(entry_limit_price=150.0))
    await engine.submit(market_order("b2", qty=1.5), BracketPolicy())
    await settle(engine, paper)
    assert await sizes(engine) == [1.5]
    # Closing is never held back, whatever the position is worth by now.
    await market.quote(300.0, 301.0)
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=10.0)
    await engine.stop_account("acct")
    await settle(engine, paper)
    assert await sizes(engine) == []
    await engine.stop()


async def test_an_order_without_a_price_to_measure_it_is_refused(tmp_path: Path) -> None:
    clock = Clock()
    paper = paper_venue(clock, tmp_path)
    engine = await running(tmp_path, paper, clock)
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=1_000.0)
    with pytest.raises(SafeguardError, match="BTC-USDT has no price right now"):
        await engine.submit(market_order(), BracketPolicy())
    # A buy with a limit needs none, and the last price does where there is no book.
    await engine.submit(bracket_order(), BracketPolicy())
    await settle(engine, paper)
    await Market(paper, clock).trade(101.0)
    await engine.submit(market_order("b2"), BracketPolicy())
    clock.now += 61_000
    with pytest.raises(SafeguardError, match="no price"):
        await engine.submit(market_order("b3"), BracketPolicy())
    await engine.stop()


async def test_a_waiting_entry_cannot_be_moved_past_the_limit(tmp_path: Path) -> None:
    engine, paper, _, clock = await desk(tmp_path)
    await engine.submit(bracket_order(entry_price=98.0, qty=2.0), BracketPolicy())
    await settle(engine, paper)
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=197.0)

    async def move(price: float) -> float:
        event = EntryMoveRequested(ts=clock(), order_id="b1", entry_price=price, shift_exits=True)
        return (await engine.request(event)).order.entry_price

    assert await move(98.5) == 98.5
    with pytest.raises(SafeguardError, match=r"worth \$198\.00"):
        await move(99.0)
    # An order that is over a new limit already can still be made smaller.
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=150.0)
    assert await move(97.0) == 97.0
    await engine.stop()


async def test_a_contract_counts_with_its_size_and_only_in_dollars(tmp_path: Path) -> None:
    clock = Clock()
    specs: dict[str, dict[str, Any]] = {
        "ES-2026-03": {"multiplier": 50.0, "currency": "USD"},
        "FDAX-2026-03": {"multiplier": 25.0, "currency": "EUR"},
        "ETH-BTC": {},
        "AAPL": {},
    }
    paper = PaperVenue(
        {
            name: InstrumentSpec(symbol=name, tick_size=0.25, lot_size=1.0, min_qty=1.0, **rules)
            for name, rules in specs.items()
        },
        config=PaperConfig(latency_ms=0, maker_fee=0.0, taker_fee=0.0),
        clock=clock,
    )
    engine = await running(tmp_path, paper, clock)
    engine.limit_account("acct", daily_loss_limit=300.0, max_order_value=6_000.0)
    for name, says in (
        ("FDAX-2026-03", "is priced in EUR"),
        ("ETH-BTC", "is priced in BTC"),
        ("AAPL", "names no currency"),
    ):
        with pytest.raises(SafeguardError, match=says):
            await engine.submit(market_order(symbol=name), BracketPolicy())
    for name in specs:
        await paper.on_book(name, book(100.0, 100.0))
    with pytest.raises(SafeguardError, match=r"worth \$10,000\.00"):
        await engine.submit(market_order(symbol="ES-2026-03", qty=2.0), BracketPolicy())
    await engine.submit(market_order(symbol="ES-2026-03"), BracketPolicy())
    await settle(engine, paper)
    await paper.on_trade("ES-2026-03", 96.0, 1.0, "SELL", clock())
    await settle(engine, paper)
    assert engine.account_safeguards("acct").simulated_pnl == pytest.approx(-200.0)
    await paper.on_trade("ES-2026-03", 95.5, 1.0, "SELL", clock())
    await settle(engine, paper)
    assert engine.account_safeguards("acct").stopped is None

    # Without limits everything trades, and what is not counted is named.
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=None)
    await engine.submit(market_order("b2", symbol="ETH-BTC"), BracketPolicy())
    assert engine.account_safeguards("acct").not_counted == ["ETH-BTC"]
    await engine.stop()


async def test_a_position_is_not_turned_around_past_a_limit(tmp_path: Path) -> None:
    engine, paper, _, _ = await desk(tmp_path)
    await engine.submit(market_order(qty=2.0), BracketPolicy())
    await settle(engine, paper)
    engine.limit_account("acct", daily_loss_limit=None, max_order_value=150.0)
    with pytest.raises(SafeguardError, match=r"worth \$199\.50"):
        await reverse(engine, "b1")
    assert await sizes(engine) == [2.0]  # nothing was closed

    await engine.stop_account("acct", close_positions=False)
    with pytest.raises(SafeguardError, match="stopped"):
        await reverse(engine, "b1")
    await settle(engine, paper)
    assert await sizes(engine) == [2.0]
    await engine.stop()


# -- the API --------------------------------------------------------------------------------------


async def test_the_limits_and_the_stop_over_http(tmp_path: Path) -> None:
    engine, paper = make_engine(tmp_path)
    await engine.start()
    identity = Identity(tmp_path / "oms.sqlite")
    user = identity.create("Ana", ["acct"], engine.clock())
    stranger = identity.create("Rui", ["elsewhere"], engine.clock())
    app = create_app(engine, token=TOKEN, manage_engine=False, identity=identity)
    url = "/v1/accounts/acct"
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://oms"
    ) as http:
        mine = {"Authorization": f"Bearer {user[1]}"}
        other = {"Authorization": f"Bearer {stranger[1]}"}
        view = (await http.get(f"{url}/safeguards", headers=mine)).json()
        assert view == {
            "account_id": "acct",
            "daily_loss_limit": None,
            "max_order_value": None,
            "day_ends_at": MIDNIGHT,
            "pnl": 0.0,
            "simulated_pnl": 0.0,
            "not_counted": [],
            "stopped": None,
        }
        limits = {"daily_loss_limit": 500, "max_order_value": 150.5}
        for headers in (other, {}):
            answers = [
                await http.get(f"{url}/safeguards", headers=headers),
                await http.put(f"{url}/safeguards", headers=headers, json=limits),
                await http.post(f"{url}/stop", headers=headers, json={}),
                await http.post(f"{url}/resume", headers=headers),
            ]
            assert {a.status_code for a in answers} == {403 if headers else 401}

        saved = await http.put(f"{url}/safeguards", headers=mine, json=limits)
        assert saved.status_code == 200, saved.text
        assert (saved.json()["daily_loss_limit"], saved.json()["max_order_value"]) == (500, 150.5)
        for bad in (
            {"daily_loss_limit": 500},
            {"daily_loss_limit": 0, "max_order_value": None},
            {"daily_loss_limit": -5, "max_order_value": None},
            {"daily_loss_limit": 1e13, "max_order_value": None},
            {**limits, "per_week": 1},
        ):
            answer = await http.put(f"{url}/safeguards", headers=mine, json=bad)
            assert answer.status_code == 422, bad

        await http.post("/v1/venues/paper/market/BTC-USDT/book", json=BOOK, headers=AUTH)
        big = await http.post("/v1/brackets", json={**BRACKET, "qty": 2}, headers=mine)
        assert big.status_code == 422
        assert big.json()["detail"] == (
            "this order is worth $200.00, more than the largest one allowed ($150.50)"
        )
        assert (await http.post("/v1/brackets", json=BRACKET, headers=mine)).status_code == 201
        await settle_api(engine, paper)
        stopped = await http.post(f"{url}/stop", headers=mine, json={})
        assert stopped.json()["stopped"]["by"] == "user"
        await settle_api(engine, paper)
        assert engine.active() == []
        refused = await http.post("/v1/brackets", json={**BRACKET, "order_id": "b2"}, headers=mine)
        assert refused.status_code == 422
        assert "stopped" in refused.json()["detail"]
        assert (await http.post(f"{url}/resume", headers=mine)).json()["stopped"] is None
        assert (await http.post(f"{url}/resume", headers=mine)).status_code == 422
    await engine.stop()


async def test_the_stream_tells_of_a_stop(tmp_path: Path) -> None:
    engine, _ = make_engine(tmp_path)
    async with (
        served(create_app(engine, token=TOKEN)) as port,
        websockets.connect(f"ws://127.0.0.1:{port}/v1/stream?token={TOKEN}", proxy=None) as socket,
        httpx.AsyncClient(
            base_url=f"http://127.0.0.1:{port}", headers=AUTH, trust_env=False
        ) as http,
    ):
        await http.post("/v1/accounts/acct/stop", json={"close_positions": False})
        message = json.loads(await asyncio.wait_for(socket.recv(), 5))
        assert message["type"] == "safeguards"
        assert (message["data"]["account_id"], message["data"]["stopped"]["by"]) == ("acct", "user")
