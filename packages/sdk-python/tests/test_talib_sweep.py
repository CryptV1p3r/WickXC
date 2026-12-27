"""The TA-Lib family of the Rust engine next to TA-Lib itself, over many settings and markets.

The fixtures pin a few settings of each indicator on one series. Here TA-Lib runs beside the
engine, so nothing is stored: every indicator of the family gets 39 settings on five markets
(a stock, an index, a coin that costs a fraction of a cent, a spread that crosses zero and a
market that stands still for long stretches) and on 120 short pieces of them.

An indicator is known by its TA-Lib name, which is its id in capitals unless ``NAMES`` says
otherwise. One that joins the family is therefore checked without a change here, or fails.
"""

from __future__ import annotations

import math
from collections.abc import Callable, Iterator
from functools import cache
from typing import Any

import numpy as np
import numpy.typing as npt
import pyarrow as pa
import pytest
from talib import abstract

from quantterminal import indicators

Floats = npt.NDArray[np.float64]
Market = dict[str, Floats]
Lines = dict[str, Floats]

FAMILY = [spec["id"] for spec in indicators.catalog() if spec["reference"] == "talib"]
NAMES = {"highest": "MAX", "lowest": "MIN"}
SLOPES = {"linearreg_slope", "linearreg_angle"}
# Our parameter names in TA-Lib's words; one that is missing here keeps its name.
WORDS = {
    "period": "timeperiod",
    "fast_period": "fastperiod",
    "slow_period": "slowperiod",
    "signal_period": "signalperiod",
    "period_1": "timeperiod1",
    "period_2": "timeperiod2",
    "period_3": "timeperiod3",
    "v_factor": "vfactor",
    "ma_type": "matype",
    "k_period": "fastk_period",
    "k_smoothing": "slowk_period",
    "d_period": "slowd_period",
}
# TA-Lib's outputs under our names, for the indicators with more than one line.
BANDS = {"upperband": "upper", "middleband": "middle", "lowerband": "lower"}
LINES = {
    "bbands": BANDS,
    "accbands": BANDS,
    "macd": {"macd": "macd", "macdsignal": "signal", "macdhist": "histogram"},
    "stoch": {"slowk": "k", "slowd": "d"},
    "aroon": {"aroonup": "up", "aroondown": "down"},
}


def market(seed: int, bars: int, start: float, tick: float, step: float, still: float) -> Market:
    """Seeded bars on a price grid. ``still`` is the share of bars that lie in pauses, where the
    price does not move at all; one bar in eight trades nothing."""
    rng = np.random.default_rng(seed)
    pause = np.zeros(bars, dtype=bool)
    while pause.mean() < still:
        at = int(rng.integers(bars))
        pause[at : at + int(rng.integers(1, 90))] = True
    moves = np.where(pause, 0.0, rng.normal(0.0, step, bars))
    close = np.round((start + np.cumsum(moves)) / tick) * tick
    before = np.concatenate([[close[0]], close[:-1]])
    jump = np.where(rng.random(bars) < 0.25, rng.normal(0.0, step / 2, bars), 0.0)
    opens = np.where(pause, before, np.round((before + jump) / tick) * tick)
    close = np.where(pause, opens, close)
    wicks = np.where(pause, 0.0, np.round(rng.exponential(step / 2, (2, bars)) / tick) * tick)
    volume = np.where(rng.random(bars) < 0.125, 0.0, np.round(rng.lognormal(5.0, 1.0, bars), 3))
    return {
        "open": opens,
        "high": np.maximum(opens, close) + wicks[0],
        "low": np.minimum(opens, close) - wicks[1],
        "close": close,
        "volume": volume,
    }


MARKETS = {
    "stock": market(1, 1500, 180.0, 0.01, 1.1, 0.02),
    "index": market(2, 1500, 21_000.0, 0.25, 60.0, 0.02),
    "small coin": market(3, 1500, 4.2e-6, 1e-10, 2.5e-8, 0.05),
    "spread": market(4, 1500, 0.0, 0.01, 0.6, 0.02),
    "standing still": market(5, 1500, 52.0, 0.01, 0.4, 0.45),
}


def settings(ident: str, n: int) -> dict[str, Any]:
    """Setting number ``n`` (2 to 40) of an indicator: ``n`` bars, and the rest in turns."""
    choices: dict[str, Any] = {
        "period": n,
        "source": ("close", "open", "high", "low")[n % 4],
        "v_factor": (n % 11) / 10,
        "multiplier": 0.5 + (n % 6) / 2,
        "acceleration": n / 400,
        "maximum": 0.1 + n / 100,
        "fast_period": n,
        "slow_period": n + 1 + n % 17,
        "signal_period": 1 + n % 12,
        "ma_type": ("sma", "ema")[n % 2],
        "k_period": n,
        "rsi_period": n,
        "stoch_period": 2 + (7 * n) % 31,
        "k_smoothing": 1 + n % 4,
        "d_period": 1 + n % 5,
        "period_1": n,
        "period_2": n + 3 + n % 7,
        "period_3": 2 * n + 9,
        "penetration": (n % 8) / 10,
    }
    spec = indicators.find(ident)
    assert spec is not None
    return {p["name"]: choices[p["name"]] for p in spec["params"]}


def run_talib(name: str, bars: Market, setting: dict[str, Any], **more: Any) -> Lines:
    """The lines of a TA-Lib function under TA-Lib's names, empty where it has no value yet."""
    function = abstract.Function(name)  # type: ignore[attr-defined]  # missing in its stubs
    words = {WORDS.get(k, k): v for k, v in setting.items() if k != "source"}
    if "matype" in words:
        words["matype"] = {"sma": 0, "ema": 1}[words["matype"]]
    if "source" in setting:
        more["price"] = setting["source"]
    result = function(bars, **words, **more)
    lines = result if isinstance(result, list) else [result]
    out = {}
    for key, line in zip(function.output_names, lines, strict=True):
        values = np.array(line, dtype=np.float64)
        if key == "integer":  # a pattern: 0 stands where the other functions leave a gap
            values[: function.lookback] = math.nan
        out[key] = values
    return out


def bands(bars: Market, setting: dict[str, Any]) -> Lines:
    width = setting["multiplier"]
    rest = {k: v for k, v in setting.items() if k != "multiplier"}
    return run_talib("BBANDS", bars, rest, nbdevup=width, nbdevdn=width)


def deviation(bars: Market, setting: dict[str, Any]) -> Lines:
    rest = {k: v for k, v in setting.items() if k != "multiplier"}
    return run_talib("STDDEV", bars, rest, nbdev=setting["multiplier"])


def stochastic_of_rsi(bars: Market, setting: dict[str, Any]) -> Lines:
    """TA-Lib's own STOCHRSI cannot smooth %K, so its STOCH runs over its RSI."""
    strength = run_talib(
        "RSI", bars, {"source": setting["source"], "period": setting["rsi_period"]}
    )["real"]
    known = strength[~np.isnan(strength)]
    empty = np.full(len(strength) - len(known), math.nan)
    if len(known) == 0:
        return {"slowk": empty, "slowd": empty}
    lines = run_talib(
        "STOCH",
        {"high": known, "low": known, "close": known},
        {
            "k_period": setting["stoch_period"],
            "k_smoothing": setting["k_smoothing"],
            "d_period": setting["d_period"],
        },
    )
    return {key: np.concatenate([empty, line]) for key, line in lines.items()}


def directional(bars: Market, setting: dict[str, Any]) -> Lines:
    names = ("PLUS_DI", "MINUS_DI", "ADX")
    return {name.lower(): run_talib(name, bars, setting)["real"] for name in names}


SPECIAL: dict[str, Callable[[Market, dict[str, Any]], Lines]] = {
    "bbands": bands,
    "stddev": deviation,
    "stochrsi": stochastic_of_rsi,
    "dmi": directional,
}


def expected(ident: str, bars: Market, setting: dict[str, Any]) -> Lines:
    if ident in SPECIAL:
        lines = SPECIAL[ident](bars, setting)
    else:
        plain = "CDL" + ident[4:].replace("_", "") if ident.startswith("cdl_") else ident
        lines = run_talib(NAMES.get(ident, plain.upper()), bars, setting)
    if len(lines) == 1:
        return {"value": next(iter(lines.values()))}
    names = LINES["stoch"] if ident == "stochrsi" else LINES.get(ident, {})
    return {names.get(key, key): line for key, line in lines.items()}


def as_table(bars: Market) -> pa.Table:
    return pa.table({name: pa.array(bars[name]) for name in indicators.PRICE_COLUMNS})


def differences(ident: str, bars: Market, table: pa.Table, setting: dict[str, Any]) -> list[str]:
    """Where the engine and TA-Lib disagree by more than rounding."""
    theirs = expected(ident, bars, setting)
    ours = {
        line.name: line.values.to_numpy(zero_copy_only=False)
        for line in indicators.compute(ident, table, setting)
    }
    assert ours.keys() == theirs.keys(), ident
    # TA-Lib leaves the last digits of the prices where a line lies flat and its slope is 0.
    rounding = 1e-13 * np.abs(bars["close"]).max() if ident in SLOPES else 0.0
    found = []
    for name, want in theirs.items():
        got = ours[name]
        size = np.nanmean(np.abs(want)) if not np.isnan(want).all() else 0.0
        same = np.isnan(want) & np.isnan(got)
        close = np.abs(got - want) <= 1e-9 * (np.abs(want) + size) + rounding
        for at in np.flatnonzero(~(same | close))[:2]:
            found.append(f"{ident} {setting} {name}[{at}]: {got[at]!r}, TA-Lib {want[at]!r}")
    return found


@cache
def tables() -> dict[str, pa.Table]:
    return {name: as_table(bars) for name, bars in MARKETS.items()}


@pytest.mark.parametrize("ident", FAMILY)
def test_equals_talib_with_every_setting(ident: str) -> None:
    found = []
    for name, bars in MARKETS.items():
        tried: list[dict[str, Any]] = []
        for n in range(2, 41):
            setting = settings(ident, n)
            if setting in tried:
                continue
            tried.append(setting)
            found += [f"{name}: {x}" for x in differences(ident, bars, tables()[name], setting)]
    assert not found, f"{len(found)} differences, first " + "\n".join(found[:8])


def pieces() -> Iterator[tuple[int, str, Market]]:
    """Short stretches of the markets, from a single bar on, each with a setting number."""
    rng = np.random.default_rng(6)
    for turn in range(120):
        name = list(MARKETS)[turn % len(MARKETS)]
        start = int(rng.integers(0, 1300))
        length = int(rng.integers(1, 12 if turn % 3 == 0 else 200))
        piece = {key: column[start : start + length] for key, column in MARKETS[name].items()}
        yield int(rng.integers(2, 41)), f"{name} from {start}, {length} bars", piece


def test_equals_talib_on_short_series() -> None:
    found = []
    for n, name, bars in pieces():
        table = as_table(bars)
        for ident in FAMILY:
            found += [f"{name}: {x}" for x in differences(ident, bars, table, settings(ident, n))]
    assert not found, f"{len(found)} differences, first " + "\n".join(found[:8])


def test_the_markets_try_what_matters() -> None:
    """The checks above mean little if no pattern fires, nothing pauses or no price is negative."""
    for ident in (i for i in FAMILY if i.startswith("cdl_")):
        hits = sum(
            int(np.count_nonzero(np.nan_to_num(expected(ident, bars, settings(ident, 2))["value"])))
            for bars in MARKETS.values()
        )
        assert hits >= 5, ident
    still = MARKETS["standing still"]
    assert np.mean(still["high"] == still["low"]) > 0.4
    assert MARKETS["spread"]["close"].min() < 0 < MARKETS["spread"]["close"].max()
    for bars in MARKETS.values():
        assert (bars["low"] <= np.minimum(bars["open"], bars["close"])).all()
        assert (bars["high"] >= np.maximum(bars["open"], bars["close"])).all()
        assert (bars["volume"] == 0).any()
