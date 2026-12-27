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
* Reports hold slips: a figure in thousands of what it should be, a year's figure dated as its last
  quarter. The reader mends the ones that show in the document itself.
* A company that moved under a new holding company gets a new number, and its earlier reports stay
  under the old one (``SEC_PREDECESSORS``).
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import date, timedelta
from typing import Any, Literal, NamedTuple

__all__ = [
    "SEC_CALCULATED",
    "SEC_METRICS",
    "SEC_PREDECESSORS",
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
            ("us-gaap", "RegulatedAndUnregulatedOperatingRevenue"),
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
            ("us-gaap", "NetIncomeLossAvailableToCommonStockholdersBasic"),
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
            ("us-gaap", "IncomeLossFromContinuingOperationsPerDilutedShare"),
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
            ("us-gaap", "PaymentsToAcquireOilAndGasPropertyAndEquipment"),
            ("us-gaap", "PaymentsToAcquireOtherPropertyPlantAndEquipment"),
            ("us-gaap", "PaymentsForCapitalImprovements"),
            ("us-gaap", "PaymentsToAcquireOtherProductiveAssets"),
            ("us-gaap", "PaymentsForProceedsFromProductiveAssets"),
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
            (
                "us-gaap",
                "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"
                "IncludingDisposalGroupAndDiscontinuedOperations",
            ),
            ("us-gaap", "Cash"),
            ("ifrs-full", "CashAndCashEquivalents"),
        ),
    ),
    "long_term_debt": SecMetric(
        "balance",
        (
            ("us-gaap", "LongTermDebtNoncurrent"),
            ("us-gaap", "LongTermDebtAndCapitalLeaseObligations"),
            ("us-gaap", "LongTermNotesPayable"),
            ("us-gaap", "LongTermDebt"),
            ("us-gaap", "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities"),
            ("us-gaap", "UnsecuredLongTermDebt"),
            ("us-gaap", "SeniorLongTermNotes"),
            ("us-gaap", "ConvertibleDebtNoncurrent"),
            ("us-gaap", "ConvertibleLongTermNotesPayable"),
            ("ifrs-full", "LongtermBorrowings"),
        ),
    ),
}
"""Metric -> XBRL concepts, as in ``schemas/sec/concepts.json``. The first concept that has a
period wins it. Revenue has had several names for the same thing, so there the latest report
wins, and the order counts within a report."""

SEC_PREDECESSORS: dict[str, str] = {
    "0001958086": "0001000229",
    "0001984060": "0001910950",
    "0001993004": "0000073088",
    "0001996862": "0001144519",
    "0002011641": "0001832433",
    "0002013745": "0001340122",
    "0002024218": "0001549922",
    "0002081043": "0001840904",
    "0002115436": "0000034088",
    "0002119322": "0001438231",
    "0002152623": "0001593538",
}
"""Companies under a new number -> the number that their earlier reports are under, as in
``schemas/sec/predecessors.json``."""

SEC_SOURCE = "sec-edgar"
"""``source`` of rows a report states as they are."""
SEC_CALCULATED = "sec-edgar-calculated"
"""``source`` of rows calculated from figures of the reports."""

# What was sold cost this much: gross profit for companies that do not state it themselves.
_COST_OF_REVENUE: tuple[Concept, ...] = (
    ("us-gaap", "CostOfRevenue"),
    ("us-gaap", "CostOfGoodsAndServicesSold"),
)
# Lines of businesses whose cost of goods is only a part of what their sales cost (care that a
# health plan pays for, gas that a utility buys): revenue less that part is no gross profit.
_OTHER_COSTS: tuple[Concept, ...] = (
    ("us-gaap", "PolicyholderBenefitsAndClaimsIncurredNet"),
    ("us-gaap", "RegulatoryAssetsNoncurrent"),
    ("us-gaap", "RealEstateInvestmentPropertyNet"),
    ("us-gaap", "RealEstateInvestments"),
    ("us-gaap", "DirectCostsOfLeasedAndRentedPropertyOrEquipment"),
    ("us-gaap", "ExplorationExpense"),
)
# What a landlord spends on the buildings it has. What it pays for more of them, many times that, is
# no upkeep.
_IMPROVEMENTS = "PaymentsForCapitalImprovements"
# Lines of utilities and oil producers. They put several percent of their assets into networks and
# wells every year.
_BUILDERS: tuple[Concept, ...] = (
    ("us-gaap", "PublicUtilitiesPropertyPlantAndEquipmentNet"),
    ("us-gaap", "RegulatoryAssetsNoncurrent"),
    ("us-gaap", "ExplorationExpense"),
    ("us-gaap", "ResultsOfOperationsRevenueFromOilAndGasProducingActivities"),
)
# A concept that usually holds less than this part of a builder's assets is not what it builds, but
# what it buys besides.
_LEAST_BUILT = 0.01
# A concept that usually holds less than this part of another is a small part of what that one
# counts.
_SMALL_PART = 0.1
# Bonds, which some companies count apart from what they borrow.
_BONDS: Concept = ("ifrs-full", "NoncurrentPortionOfNoncurrentBondsIssued")
# What a bank earns on interest, and everything else: revenue for banks that give no total.
_NET_INTEREST: Concept = ("us-gaap", "InterestIncomeExpenseNet")
_OTHER_INCOME: Concept = ("us-gaap", "NoninterestIncome")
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
# Days before the end of a year in which its first three quarters end.
_EARLIER_QUARTERS = (60, 300)
# Two share counts this close are the same one, rounded.
_SAME = 0.005
# What an entry must be off by to be a figure in thousands, millions or billions of what it should
# be, or the reverse.
_SCALES = (1e3, 1e6, 1e9, 1e-3, 1e-6, 1e-9)
# Counted shares may be this far from the average of the period, or they are of one class only.
_SHARE_BAND = (0.5, 2.0)
# An average below is one in millions of shares.
_FEWEST_SHARES = 10_000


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


def _is_report(form: object) -> bool:
    return form in _ANNUAL or form in _QUARTERLY


def _misscaled(a: float, b: float) -> bool:
    return a != b and b != 0 and any(abs(a / (b * s) - 1) <= _SAME for s in _SCALES)


def _middle(values: Iterable[float]) -> float:
    ordered = sorted(values)
    return ordered[len(ordered) // 2]


def _units(facts: Mapping[str, Any], concept: Concept) -> Mapping[str, Any]:
    taxonomy, name = concept
    return _map(_map(_map(facts.get(taxonomy)).get(name)).get("units"))


def _read(facts: Mapping[str, Any], concept: Concept, unit: str) -> list[_Fact]:
    entries = _units(facts, concept).get(unit)
    out: list[_Fact] = []
    for raw in entries if isinstance(entries, list) else ():
        fact = _map(raw)
        start, end, filed = _day(fact.get("start")), _day(fact.get("end")), _day(fact.get("filed"))
        value, form = fact.get("val"), fact.get("form")
        if end is None or filed is None or ("start" in fact and start is None):
            continue
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            continue
        if _is_report(form) and math.isfinite(value):
            out.append(_Fact(start, end, float(value), str(form), filed))
    return out


def _first_report(facts: Mapping[str, Any]) -> date:
    first = date.max
    for concepts in facts.values():
        for concept in _map(concepts).values():
            for entries in _map(_map(concept).get("units")).values():
                for raw in entries if isinstance(entries, list) else ():
                    fact = _map(raw)
                    filed = _day(fact.get("filed")) if _is_report(fact.get("form")) else None
                    if filed is not None and filed < first:
                        first = filed
    return first


class _Facts:
    def __init__(self, payload: Mapping[str, Any], earlier: Mapping[str, Any] | None) -> None:
        self._facts = _map(payload.get("facts"))
        self._earlier = _map(earlier.get("facts")) if earlier is not None else None
        # Reports of a predecessor count up to the first of the company's own.
        self._own = _first_report(self._facts) if earlier is not None else date.min

    def units(self, concept: Concept) -> list[str]:
        return list(
            dict.fromkeys((*_units(self._facts, concept), *_units(_map(self._earlier), concept)))
        )

    def of(self, concept: Concept, unit: str) -> list[_Fact]:
        """The figures of a concept in annual and quarterly reports, in the order they were
        filed."""
        out = _read(self._facts, concept, unit)
        if self._earlier is not None:
            before = _read(self._earlier, concept, unit)
            out = [f for f in before if f.filed < self._own] + out
        return _rescaled(sorted(out, key=lambda f: f.filed))


def _rescaled(facts: list[_Fact]) -> list[_Fact]:
    """Where two reports give a figure a thousand times apart, the one of the concept's usual size
    is right."""
    right: dict[tuple[date | None, date], float] = {}
    usual: float | None = None
    for fact in facts:
        key = (fact.start, fact.end)
        known = right.setdefault(key, fact.value)
        if not _misscaled(known, fact.value):
            continue
        if usual is None:
            usual = math.log10(_middle(abs(f.value) for f in facts if f.value != 0))
        if abs(math.log10(abs(fact.value)) - usual) < abs(math.log10(abs(known)) - usual):
            right[key] = fact.value
    if usual is None:
        return facts
    return [
        replace(f, value=value) if _misscaled(value := right[(f.start, f.end)], f.value) else f
        for f in facts
    ]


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


def sec_currency(payload: Mapping[str, Any], earlier: Mapping[str, Any] | None = None) -> str:
    """The currency a company reports in: ``USD`` for nearly all."""
    return _currency(_Facts(payload, earlier))


# -- splits ----------------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class SecSplit:
    """A stock split. ``ratio`` is the number of new shares for each old one (10 for ten for one,
    0.125 when eight became one), ``filed`` the day of the first report in new shares."""

    ratio: float
    filed: date


_FRACTIONS = (3 / 2, 4 / 3, 5 / 4)
_MAX_SPLIT = 100
# Averages that were restated by less say that there was no split.
_NO_SPLIT = 0.1


def _split_of(factor: float) -> float | None:
    """The split that multiplies shares by about ``factor``; ``None`` when no usual one does."""
    if factor <= 0:
        return None
    up = factor if factor >= 1 else 1 / factor
    for ratio in (float(math.floor(up + 0.5)), *_FRACTIONS):
        # Among large numbers every factor is near a whole one, so there it has to be nearer.
        if 1 < ratio <= _MAX_SPLIT and abs(up / ratio - 1) <= min(_SAME, 0.1 / ratio):
            return ratio if factor >= 1 else 1 / ratio
    return None


class _Restated(NamedTuple):
    """Between two reports, the shares of every period that both give were multiplied by
    ``factor``. ``start`` and ``to`` are the places of the two among all reports that count; the
    split is in one of those after ``start``, up to ``to``."""

    start: int
    to: int
    factor: float

    def covers(self, at: int) -> bool:
        return self.start < at <= self.to


_Pair = tuple[date, date]


def _factors(
    facts: _Facts,
    concepts: Iterable[Concept],
    unit: str,
    factor_of: Callable[[float, float], float | None],
) -> dict[_Pair, list[float]]:
    """By two reports, the factors between their figures for the same periods."""
    out: dict[_Pair, list[float]] = {}
    for concept in concepts:
        before: dict[tuple[date | None, date], _Fact] = {}
        for fact in facts.of(concept, unit):
            known = before.get((fact.start, fact.end))
            before[(fact.start, fact.end)] = fact
            if known is None or known.filed == fact.filed:
                continue
            factor = factor_of(fact.value, known.value)
            if factor is not None:
                out.setdefault((known.filed, fact.filed), []).append(factor)
    return out


def _more_shares(now: float, then: float) -> float | None:
    if now <= 0 or then <= 0:
        return None
    # Averages in millions of shares, and exact ones a year later.
    factor = now / then
    while factor > _MAX_SPLIT:
        factor /= 1e3
    while factor < 1 / _MAX_SPLIT:
        factor *= 1e3
    return factor


def _restatements(facts: _Facts, currency: str) -> tuple[list[date], list[_Restated]]:
    pairs = _factors(facts, _AVERAGE_SHARES, "shares", _more_shares)
    # Companies with several classes of shares give the averages per class only, which the SEC
    # leaves out. Then the earnings per share tell, where there are two; cents are too coarse for
    # small ones.
    earned = _factors(
        facts,
        SEC_METRICS["eps_diluted"].concepts,
        f"{currency}/shares",
        lambda now, then: then / now if min(now, then) >= 1 else None,
    )
    for pair, factors in earned.items():
        if len(factors) > 1:
            pairs.setdefault(pair, factors)
    days = sorted({day for pair in pairs for day in pair})
    place = {day: i for i, day in enumerate(days)}
    restated: list[_Restated] = []
    for (start, to), factors in pairs.items():
        factor = _middle(factors)
        # A split changes every period alike.
        if sum(abs(f / factor - 1) <= _SAME for f in factors) * 2 > len(factors):
            restated.append(_Restated(place[start], place[to], factor))
    # The shortest way first: it holds the fewest splits.
    return days, sorted(restated, key=lambda r: (r.to - r.start, r.to))


def _splits(facts: _Facts, currency: str) -> list[SecSplit]:
    days, restated = _restatements(facts, currency)
    unchanged = [r for r in restated if abs(r.factor - 1) < _NO_SPLIT]
    found: list[tuple[int, float]] = []
    for one in restated:
        # What the splits found so far do not explain.
        rest = one.factor
        for at, known in found:
            if one.covers(at):
                rest /= known
        ratio = _split_of(rest)
        if ratio is None:
            continue
        # The first report in new shares is one that no unchanged count spans. Of several, it is
        # the one that explains most, then the latest.
        best = (0, -1)
        for at in range(one.start + 1, one.to + 1):
            if not any(r.covers(at) for r in unchanged):
                alike = (abs(r.factor / one.factor - 1) <= _SAME for r in restated if r.covers(at))
                best = max(best, (sum(alike), at))
        if best[1] >= 0:
            found.append((best[1], ratio))
    return [SecSplit(ratio, days[at]) for at, ratio in sorted(found, key=lambda s: s[0])]


def sec_splits(
    payload: Mapping[str, Any], earlier: Mapping[str, Any] | None = None
) -> list[SecSplit]:
    """The stock splits a company's reports show, oldest first."""
    facts = _Facts(payload, earlier)
    return _splits(facts, _currency(facts))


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


_Spans = dict[tuple[date, date], list[_Fact]]


def _nine_months(spans: _Spans, until: date) -> float | None:
    """What the nine months before a day add up to."""
    for (start, end), versions in spans.items():
        if _between((until - end).days, (0, _START_SLACK)) and _between(
            (end - start).days, (_NINE_MONTHS_DAYS - 60, _NINE_MONTHS_DAYS)
        ):
            return versions[-1].value
    return None


def _periods(facts: Iterable[_Fact], *, sums: bool) -> _Figures:
    """The years and quarters of a concept that counts over a period; ``sums`` says that a long
    period is the sum of its parts."""
    # Every version of a period, in the order they were filed.
    spans: _Spans = {}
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

    years = {
        end: {v.value for v in versions}
        for (start, end), versions in spans.items()
        if sums and _between((end - start).days, _YEAR_DAYS)
    }
    for (start, end), versions in spans.items():
        latest = versions[-1]
        days = (end - start).days
        if _between(days, _YEAR_DAYS):
            put(("FY", end), _figure(latest))
        if _between(days, _QUARTER_DAYS):
            # Now and then a report dates the year's figure as the last quarter's, beside the right
            # one or in its place.
            year = years.get(end)
            before = (
                _nine_months(spans, start)
                if year is None and sums and latest.form in _ANNUAL
                else None
            )
            if before and latest.value / before > 1:
                put(("FY", end), _figure(latest))
                rest = replace(_figure(latest), value=latest.value - before, calculated=True)
                put(("Q", end), rest)
            elif latest.value == 0 or latest.value not in (year or ()):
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


def _is_small_part(years: Mapping[date, float], others: Iterable[Mapping[date, float]]) -> bool:
    """Whether another concept usually holds many times as much in the same years."""
    for other in others:
        less = [value < other[end] * _SMALL_PART for end, value in years.items() if end in other]
        if sum(less) * 2 > len(less):
            return True
    return False


def _last_quarters(figures: _Figures) -> None:
    """The last quarter of years that are there under another concept than their first nine months:
    the year less its other quarters."""
    for (period, end), year in list(figures.items()):
        if period != "FY" or ("Q", end) in figures:
            continue
        others = [
            f
            for (p, e), f in figures.items()
            if p == "Q" and _between((end - e).days, _EARLIER_QUARTERS)
        ]
        if len(others) == 3:
            rest = year.value
            for other in others:
                rest -= other.value
            figures[("Q", end)] = _combined(rest, (year, *others))


def _balances(facts: _Facts, concepts: Iterable[Concept], unit: str) -> dict[date, _Figure]:
    """The first concept with a balance for each day, as the latest report gives it."""
    out: dict[date, _Figure] = {}
    for concept in concepts:
        found = {f.end: _figure(f) for f in facts.of(concept, unit) if f.start is None}
        for end, value in found.items():
            out.setdefault(end, value)
    return out


def _combined(value: float, parts: Sequence[_Figure]) -> _Figure:
    """Calculated from several figures: of the first one's day, and as new as the newest of them."""
    newest = max(parts, key=lambda p: p.filed)
    return replace(newest, end=parts[0].end, value=value, calculated=True)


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
            # Some give the average in thousands or millions of shares.
            and not any(
                _between(count.value / (average.value * scale), _SHARE_BAND)
                for scale in (1, 1e3, 1e6)
            )
        ):
            continue
        return {
            ("FY" if value.form in _ANNUAL else "Q", end): value
            for end, value in counted.items()
            if value.value > 0
        }
    if average is None or average.end < newest or average.value < _FEWEST_SHARES:
        return {}
    return {key: replace(value, calculated=True) for key, value in averages.items()}


def parse_sec_companyfacts(
    payload: Mapping[str, Any], symbol: str, earlier: Mapping[str, Any] | None = None
) -> list[Row]:
    """Fundamentals rows from an EDGAR ``companyfacts`` document: the years (``FY``) and quarters
    (``Q``) of annual and quarterly reports, in the currency the company reports in and in today's
    shares. ``fiscal_year`` is the calendar year in which the period ends. ``earlier`` is the
    document of the company this one goes on from (``SEC_PREDECESSORS``)."""
    cik = f"{int(payload['cik']):010d}"
    facts = _Facts(payload, earlier)
    currency = _currency(facts)
    splits = _splits(facts, currency)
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
        _last_quarters(out)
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
        elif kind == "flow" and metric != "capex":
            found[metric] = flows(concepts, currency, latest=metric == "revenue")
    total = _balances(facts, (_BALANCE_TOTAL,), currency)
    builds = any(facts.of(concept, currency) for concept in _BUILDERS)
    spent: dict[Concept, dict[date, float]] = {}
    for concept in SEC_METRICS["capex"].concepts:
        by_year = {
            f.end: f.value
            for (period, _), f in flows((concept,), currency).items()
            if period == "FY"
        }
        of_assets = [
            value / total[end].value
            for end, value in by_year.items()
            if end in total and total[end].value > 0
        ]
        if not builds or not of_assets or _middle(of_assets) >= _LEAST_BUILT:
            spent[concept] = by_year
    # What holds only a company's offices, beside its wells or the machines it rents out, comes
    # last.
    small = [c for c in spent if c[1] != _IMPROVEMENTS and _is_small_part(spent[c], spent.values())]
    found["capex"] = flows([*(c for c in spent if c not in small), *small], currency)
    other = flows((_OTHER_INCOME,), currency)
    for key, interest in flows((_NET_INTEREST,), currency).items():
        if key not in other:
            continue
        sum_of_both = _combined(interest.value + other[key].value, (interest, other[key]))
        known = found["revenue"].get(key)
        # What a bank calls its contracts with customers is only its fees.
        if (0.0 if known is None else known.value) < sum_of_both.value * (1 - _SAME):
            found["revenue"][key] = sum_of_both
    partly = {f.end for concept in _OTHER_COSTS for f in facts.of(concept, currency)}
    for key, cost in flows(_COST_OF_REVENUE, currency).items():
        sales = found["revenue"].get(key)
        if sales is not None and key not in found["gross_profit"] and cost.end not in partly:
            found["gross_profit"][key] = _combined(sales.value - cost.value, (sales, cost))

    # A balance belongs to the year or quarter that ends on its day. A quarter ends with every
    # year.
    quarters = {end for figures in found.values() for _, end in figures}
    years = {end for figures in found.values() for period, end in figures if period == "FY"}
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
        if metric == "long_term_debt":
            for end, bonds in _balances(facts, (_BONDS,), currency).items():
                borrowed = by_day.get(end)
                if borrowed is None:
                    by_day[end] = bonds
                # Bonds in what was borrowed would not be more than that.
                elif bonds.value > borrowed.value:
                    by_day[end] = _combined(borrowed.value + bonds.value, (borrowed, bonds))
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
