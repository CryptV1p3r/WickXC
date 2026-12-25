"""Company fundamentals from the SEC's EDGAR ``companyfacts``: every figure a company has tagged
in its reports since about 2009. The TypeScript SDK (``packages/sdk-ts/src/market/sec.ts``) reads
it the same way; ``fixtures/fundamentals`` pins the two readers.

What the document leaves to the reader:

* No report covers a fourth quarter, and cash flows are given for the year so far. Such a quarter
  is the difference of two reports ("the year minus its first nine months") and its row says so
  (``SEC_CALCULATED``).
* A period is reported again a year later, sometimes with other figures. The latest report wins,
  but a difference takes both figures as they were first reported, or it would mix the two.
* A stock split changes every earlier figure per share. It shows as the same period's share count
  reported again as a multiple; what was filed before that is converted to today's shares.
"""

from __future__ import annotations

import math
import re
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from typing import Any, Literal, NamedTuple

__all__ = [
    "SEC_CALCULATED",
    "SEC_METRICS",
    "SEC_SOURCE",
    "SecMetric",
    "SecSplit",
    "parse_sec_companyfacts",
    "sec_currency",
    "sec_splits",
]

Row = dict[str, Any]
Concept = tuple[str, str]
Period = Literal["FY", "Q"]


class SecMetric(NamedTuple):
    """How a metric counts, and the XBRL concepts that hold it."""

    kind: Literal["flow", "per_share", "balance"]
    concepts: tuple[Concept, ...]


SEC_METRICS: dict[str, SecMetric] = {
    "revenue": SecMetric(
        "flow",
        (
            ("us-gaap", "RevenuesNetOfInterestExpense"),
            ("us-gaap", "Revenues"),
            ("us-gaap", "RevenueFromContractWithCustomerExcludingAssessedTax"),
            ("us-gaap", "SalesRevenueNet"),
            ("us-gaap", "RevenueFromContractWithCustomerIncludingAssessedTax"),
            ("ifrs-full", "Revenue"),
            ("ifrs-full", "RevenueFromContractsWithCustomers"),
        ),
    ),
    "gross_profit": SecMetric("flow", (("us-gaap", "GrossProfit"), ("ifrs-full", "GrossProfit"))),
    "operating_income": SecMetric(
        "flow",
        (
            ("us-gaap", "OperatingIncomeLoss"),
            ("ifrs-full", "ProfitLossFromOperatingActivities"),
        ),
    ),
    "net_income": SecMetric(
        "flow",
        (
            ("us-gaap", "NetIncomeLoss"),
            ("us-gaap", "ProfitLoss"),
            ("ifrs-full", "ProfitLossAttributableToOwnersOfParent"),
            ("ifrs-full", "ProfitLoss"),
        ),
    ),
    "eps_diluted": SecMetric(
        "per_share",
        (
            ("us-gaap", "EarningsPerShareDiluted"),
            ("us-gaap", "EarningsPerShareBasicAndDiluted"),
            ("ifrs-full", "DilutedEarningsLossPerShare"),
        ),
    ),
    "operating_cash_flow": SecMetric(
        "flow",
        (
            ("us-gaap", "NetCashProvidedByUsedInOperatingActivities"),
            ("us-gaap", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"),
            ("ifrs-full", "CashFlowsFromUsedInOperatingActivities"),
        ),
    ),
    "capex": SecMetric(
        "flow",
        (
            ("us-gaap", "PaymentsToAcquirePropertyPlantAndEquipment"),
            ("us-gaap", "PaymentsToAcquireProductiveAssets"),
            ("ifrs-full", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"),
        ),
    ),
    "total_assets": SecMetric("balance", (("us-gaap", "Assets"), ("ifrs-full", "Assets"))),
    "total_liabilities": SecMetric(
        "balance", (("us-gaap", "Liabilities"), ("ifrs-full", "Liabilities"))
    ),
    "equity": SecMetric(
        "balance",
        (
            ("us-gaap", "StockholdersEquity"),
            (
                "us-gaap",
                "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
            ),
            ("ifrs-full", "EquityAttributableToOwnersOfParent"),
            ("ifrs-full", "Equity"),
        ),
    ),
    "cash": SecMetric(
        "balance",
        (
            ("us-gaap", "CashAndCashEquivalentsAtCarryingValue"),
            ("us-gaap", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"),
            ("ifrs-full", "CashAndCashEquivalents"),
        ),
    ),
    "long_term_debt": SecMetric(
        "balance",
        (
            ("us-gaap", "LongTermDebtNoncurrent"),
            ("us-gaap", "LongTermDebt"),
            ("ifrs-full", "LongtermBorrowings"),
        ),
    ),
}
"""Metric -> XBRL concepts, as in ``schemas/sec/concepts.json``. The first concept that has a
period wins it. Revenue has had several names for the same thing, so there the latest report
wins, and the order counts within a report."""

SEC_SOURCE = "sec-edgar"
"""``source`` of rows a report states as they are."""
SEC_CALCULATED = "sec-edgar-calculated"
"""``source`` of rows calculated from figures of the reports."""

# What was sold cost this much: gross profit for companies that do not state it themselves.
_COST_OF_REVENUE: tuple[Concept, ...] = (
    ("us-gaap", "CostOfRevenue"),
    ("us-gaap", "CostOfGoodsAndServicesSold"),
)
# Liabilities, equity of every kind and what lies between the two: liabilities for companies that
# give no total.
_BALANCE_TOTAL: Concept = ("us-gaap", "LiabilitiesAndStockholdersEquity")
_ALL_EQUITY: tuple[Concept, ...] = (
    ("us-gaap", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"),
    ("us-gaap", "StockholdersEquity"),
)
_BETWEEN: tuple[Concept, ...] = (
    ("us-gaap", "TemporaryEquityCarryingAmountAttributableToParent"),
    ("us-gaap", "RedeemableNoncontrollingInterestEquityCarryingAmount"),
)
# Averages over a period, reported again after a split.
_AVERAGE_SHARES: tuple[Concept, ...] = (
    ("us-gaap", "WeightedAverageNumberOfSharesOutstandingBasic"),
    ("us-gaap", "WeightedAverageNumberOfDilutedSharesOutstanding"),
    ("us-gaap", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"),
    ("ifrs-full", "WeightedAverageShares"),
    ("ifrs-full", "AdjustedWeightedAverageShares"),
)
# The count on a report's first page, then the balance sheet's. Companies with several classes of
# shares often give the first per class only, which the SEC leaves out.
_COUNTED_SHARES: tuple[Concept, ...] = (
    ("dei", "EntityCommonStockSharesOutstanding"),
    ("us-gaap", "CommonStockSharesOutstanding"),
)

_ANNUAL = frozenset(
    ("10-K", "10-K/A", "10-KT", "10-KT/A", "20-F", "20-F/A", "40-F", "40-F/A"),
)
_QUARTERLY = frozenset(("10-Q", "10-Q/A", "10-QT", "10-QT/A"))

_YEAR_DAYS = (350, 380)
# Some companies divide a year into quarters of 12 and 16 weeks.
_QUARTER_DAYS = (75, 125)
# Half a year to a year: periods that contain earlier ones.
_LONG_DAYS = (150, 380)
# Longer than any nine months.
_NINE_MONTHS_DAYS = 300
# Reports filed later than this after the end of a period give it to compare the next one with.
_FIRST_REPORTS_DAYS = 380
# Two reports may date the start of a year a few days apart.
_START_SLACK = 4
# Counted shares may be this far from the average of the period, or they are of one class only.
_SHARE_BAND = (0.5, 2.0)


def _between(number: float, band: tuple[float, float]) -> bool:
    return band[0] <= number <= band[1]


@dataclass(frozen=True, slots=True)
class _Fact:
    """One figure of a report."""

    start: date | None
    end: date
    value: float
    form: str
    filed: date


@dataclass(frozen=True, slots=True)
class _Figure:
    """A figure for a period, and where it comes from."""

    end: date
    value: float
    form: str
    filed: date
    calculated: bool = False


_Figures = dict[tuple[Period, date], _Figure]


def _day(text: object) -> date | None:
    if not isinstance(text, str) or re.fullmatch(r"\d{4}-\d{2}-\d{2}", text) is None:
        return None
    try:
        return date.fromisoformat(text)
    except ValueError:
        return None


def _map(value: object) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


class _Facts:
    def __init__(self, facts: object) -> None:
        self._facts = _map(facts)

    def _units(self, concept: Concept) -> Mapping[str, Any]:
        taxonomy, name = concept
        return _map(_map(_map(self._facts.get(taxonomy)).get(name)).get("units"))

    def units(self, concept: Concept) -> list[str]:
        return list(self._units(concept))

    def of(self, concept: Concept, unit: str) -> list[_Fact]:
        """The figures of a concept in annual and quarterly reports, in the order they were
        filed."""
        entries = self._units(concept).get(unit)
        out: list[_Fact] = []
        for raw in entries if isinstance(entries, list) else ():
            fact = _map(raw)
            start, end, filed = _day(fact.get("start")), _day(fact.get("end")), fact.get("filed")
            value, form, day = fact.get("val"), fact.get("form"), _day(filed)
            if end is None or day is None or ("start" in fact and start is None):
                continue
            if isinstance(value, bool) or not isinstance(value, (int, float)):
                continue
            if form not in _ANNUAL and form not in _QUARTERLY:
                continue
            if math.isfinite(value):
                out.append(_Fact(start, end, float(value), str(form), day))
        return sorted(out, key=lambda f: f.filed)


def _currency(facts: _Facts) -> str:
    """The currency of the newest report. One that adds a translation into dollars gives fewer
    figures in them."""
    newest = date.min
    counts: dict[str, int] = {}
    for metric in ("net_income", "total_assets", "revenue"):
        for concept in SEC_METRICS[metric].concepts:
            for unit in facts.units(concept):
                if re.fullmatch(r"[A-Z]{3}", unit) is None:
                    continue
                for fact in facts.of(concept, unit):
                    if fact.filed > newest:
                        newest, counts = fact.filed, {}
                    if fact.filed == newest:
                        counts[unit] = counts.get(unit, 0) + 1
    return min(counts, key=lambda unit: (-counts[unit], unit), default="USD")


def sec_currency(payload: Mapping[str, Any]) -> str:
    """The currency a company reports in: ``USD`` for nearly all."""
    return _currency(_Facts(payload.get("facts")))


# -- splits ----------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class SecSplit:
    """A stock split. ``ratio`` is the number of new shares for each old one (10 for ten for one,
    0.125 when eight became one), ``filed`` the day of the first report in new shares."""

    ratio: float
    filed: date


_SPLIT_TOLERANCE = 0.005
_FRACTIONS = (3 / 2, 4 / 3, 5 / 4)
_MAX_SPLIT = 100


def _split_of(factor: float) -> float | None:
    """The split that multiplies shares by about ``factor``; ``None`` when no usual one does."""
    if factor <= 0:
        return None
    up = factor if factor >= 1 else 1 / factor
    for ratio in (float(math.floor(up + 0.5)), *_FRACTIONS):
        if 1 < ratio <= _MAX_SPLIT and abs(up / ratio - 1) <= _SPLIT_TOLERANCE:
            return ratio if factor >= 1 else 1 / ratio
    return None


def _splits(facts: _Facts) -> list[SecSplit]:
    again: list[tuple[date, date, float]] = []
    for concept in _AVERAGE_SHARES:
        before: dict[tuple[date | None, date], _Fact] = {}
        for fact in facts.of(concept, "shares"):
            known = before.get((fact.start, fact.end))
            if known is not None and known.filed < fact.filed and known.value > 0:
                again.append((fact.filed, known.filed, fact.value / known.value))
            before[(fact.start, fact.end)] = fact
    # By the later report, and there the shortest way back first: it holds the fewest splits.
    again.sort(key=lambda pair: (pair[0], -pair[1].toordinal()))
    splits: list[SecSplit] = []
    for to, start, factor in again:
        # What the splits found so far do not explain.
        for split in splits:
            if start < split.filed <= to:
                factor /= split.ratio
        ratio = _split_of(factor)
        if ratio is not None:
            splits.append(SecSplit(ratio, to))
    return splits


def sec_splits(payload: Mapping[str, Any]) -> list[SecSplit]:
    """The stock splits a company's reports show, oldest first."""
    return _splits(_Facts(payload.get("facts")))


def _shares_since(splits: Sequence[SecSplit], filed: date) -> float:
    """Shares of today for one of the time a report was filed."""
    factor = 1.0
    for split in splits:
        if split.filed > filed:
            factor *= split.ratio
    return factor


# -- periods ---------------------------------------------------------------------------------------


def _figure(fact: _Fact) -> _Figure:
    return _Figure(fact.end, fact.value, fact.form, fact.filed)


def _supersedes(a: _Figure, b: _Figure) -> bool:
    """A figure a report states goes before a calculated one. Of two stated ones the later
    report's counts, of two calculated ones the first's."""
    if a.calculated != b.calculated:
        return b.calculated
    return a.filed < b.filed if a.calculated else a.filed > b.filed


def _periods(facts: Iterable[_Fact], *, sums: bool) -> _Figures:
    """The years and quarters of a concept that counts over a period; ``sums`` says that a long
    period is the sum of its parts."""
    # Every version of a period, in the order they were filed.
    spans: dict[tuple[date, date], list[_Fact]] = {}
    for fact in facts:
        if fact.start is None:
            continue
        # Some companies also give the last twelve months in every quarterly report; a year is
        # what an annual one covers.
        if (fact.end - fact.start).days >= _NINE_MONTHS_DAYS and fact.form not in _ANNUAL:
            continue
        spans.setdefault((fact.start, fact.end), []).append(fact)
    out: _Figures = {}

    def put(key: tuple[Period, date], found: _Figure) -> None:
        known = out.get(key)
        if known is None or not _supersedes(known, found):
            out[key] = found

    for (start, end), versions in spans.items():
        latest = versions[-1]
        days = (end - start).days
        if _between(days, _YEAR_DAYS):
            put(("FY", end), _figure(latest))
        if _between(days, _QUARTER_DAYS):
            put(("Q", end), _figure(latest))
        if not sums or not _between(days, _LONG_DAYS):
            continue
        # The last quarter of a longer period: that period less the same one a quarter earlier.
        first = [v for v in versions if (v.filed - end).days <= _FIRST_REPORTS_DAYS]
        whole = first[-1] if first else versions[0]
        part: tuple[int, float] | None = None
        for (other_start, other_end), shorter in spans.items():
            off = abs((other_start - start).days)
            if off > _START_SLACK or not _between((end - other_end).days, _QUARTER_DAYS):
                continue
            if part is not None and part[0] <= off:
                continue
            then = [v for v in shorter if v.filed <= whole.filed]
            if then:
                part = (off, then[-1].value)
        if part is not None:
            rest = replace(_figure(whole), value=whole.value - part[1], calculated=True)
            put(("Q", end), rest)
    return out


def _fill(into: _Figures, more: _Figures, *, latest: bool = False) -> None:
    """Puts what ``more`` knows of periods ``into`` has none for; with ``latest``, also of those
    ``more`` has from a later report."""
    for key, value in more.items():
        known = into.get(key)
        if known is None or (latest and _supersedes(value, known)):
            into[key] = value


def _balances(facts: _Facts, concepts: Iterable[Concept], unit: str) -> dict[date, _Figure]:
    """The first concept with a balance for each day, as the latest report gives it."""
    out: dict[date, _Figure] = {}
    for concept in concepts:
        found = {f.end: _figure(f) for f in facts.of(concept, unit) if f.start is None}
        for end, value in found.items():
            out.setdefault(end, value)
    return out


def _combined(value: float, parts: Sequence[_Figure]) -> _Figure:
    """Calculated from several figures: as new as the newest of them."""
    newest = max(parts, key=lambda p: p.filed)
    return replace(newest, value=value, calculated=True)


# -- a company -------------------------------------------------------------------------------------


def _fiscal_year(end: date) -> int:
    """52 weeks that end closest to New Year's Eve can end in the first days of January."""
    return (end - timedelta(days=7)).year


def _shares(facts: _Facts, splits: Sequence[SecSplit], newest: date) -> _Figures:
    """How many shares there are, by day: the first count that is as new as the figures and fits
    the average of the period."""

    def today(concept: Concept) -> list[_Fact]:
        return [
            replace(f, value=f.value * _shares_since(splits, f.filed))
            for f in facts.of(concept, "shares")
        ]

    averages: _Figures = {}
    for concept in _AVERAGE_SHARES:
        _fill(averages, _periods(today(concept), sums=False))
    average = max(averages.values(), key=lambda f: f.end, default=None)
    for concept in _COUNTED_SHARES:
        counted = {f.end: _figure(f) for f in today(concept) if f.start is None}
        if not counted or max(counted) < newest:
            continue
        count = counted[max(counted)]
        if (
            average is not None
            and average.value > 0
            and not _between(count.value / average.value, _SHARE_BAND)
        ):
            continue
        return {
            ("FY" if value.form in _ANNUAL else "Q", end): value
            for end, value in counted.items()
            if value.value > 0
        }
    if average is None or average.end < newest:
        return {}
    return {key: replace(value, calculated=True) for key, value in averages.items()}


def parse_sec_companyfacts(payload: Mapping[str, Any], symbol: str) -> list[Row]:
    """Fundamentals rows from an EDGAR ``companyfacts`` document: the years (``FY``) and quarters
    (``Q``) of annual and quarterly reports, in the currency the company reports in and in today's
    shares. ``fiscal_year`` is the calendar year in which the period ends."""
    cik = f"{int(payload['cik']):010d}"
    facts = _Facts(payload.get("facts"))
    currency = _currency(facts)
    splits = _splits(facts)
    found: dict[str, _Figures] = {}

    def flows(
        concepts: Iterable[Concept], unit: str, *, per_share: bool = False, latest: bool = False
    ) -> _Figures:
        out: _Figures = {}
        for concept in concepts:
            reported = facts.of(concept, unit)
            if per_share:
                reported = [
                    replace(f, value=f.value / _shares_since(splits, f.filed)) for f in reported
                ]
            _fill(out, _periods(reported, sums=True), latest=latest)
        if per_share:
            # Four decimals, halves up, in both SDKs.
            return {
                key: replace(f, value=math.floor(f.value * 1e4 + 0.5) / 1e4)
                for key, f in out.items()
            }
        return out

    for metric, (kind, concepts) in SEC_METRICS.items():
        if kind == "per_share":
            found[metric] = flows(concepts, f"{currency}/shares", per_share=True)
        elif kind == "flow":
            found[metric] = flows(concepts, currency, latest=metric == "revenue")
    for key, cost in flows(_COST_OF_REVENUE, currency).items():
        sales = found["revenue"].get(key)
        if sales is not None and key not in found["gross_profit"]:
            found["gross_profit"][key] = _combined(sales.value - cost.value, (sales, cost))

    # A balance belongs to the year or quarter that ends on its day. A quarter ends with every
    # year.
    quarters = {end for figures in found.values() for _, end in figures}
    years = {end for figures in found.values() for period, end in figures if period == "FY"}
    total = _balances(facts, (_BALANCE_TOTAL,), currency)
    equity = _balances(facts, _ALL_EQUITY, currency)
    others = [_balances(facts, (concept,), currency) for concept in _BETWEEN]
    for metric, (kind, concepts) in SEC_METRICS.items():
        if kind != "balance":
            continue
        by_day = _balances(facts, concepts, currency)
        if metric == "total_liabilities":
            for end, whole in total.items():
                own = equity.get(end)
                if own is None or end in by_day:
                    continue
                parts = [whole, own, *(o[end] for o in others if end in o)]
                rest = whole.value
                for part in parts[1:]:
                    rest -= part.value
                by_day[end] = _combined(rest, parts)
        figures: _Figures = {}
        for end, value in by_day.items():
            if end in years:
                figures[("FY", end)] = value
            if end in quarters:
                figures[("Q", end)] = value
            if not quarters:
                figures[("FY" if value.form in _ANNUAL else "Q", end)] = value
        found[metric] = figures
    found["shares_outstanding"] = _shares(facts, splits, max(quarters, default=date.min))

    units = {"shares_outstanding": "shares", "eps_diluted": f"{currency}/shares"}
    return [
        {
            "symbol": symbol.upper(),
            "cik": cik,
            "metric": metric,
            "fiscal_year": _fiscal_year(figure.end),
            "fiscal_period": period,
            "period_end": figure.end,
            "value": figure.value,
            "unit": units.get(metric, currency),
            "form": figure.form,
            "filed": figure.filed,
            "source": SEC_CALCULATED if figure.calculated else SEC_SOURCE,
        }
        for metric in sorted(found)
        for (period, _), figure in sorted(found[metric].items(), key=lambda item: item[0])
    ]
