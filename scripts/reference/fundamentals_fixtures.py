# /// script
# requires-python = ">=3.12"
# dependencies = []
# ///
"""Generates the fundamentals fixture: SEC ``companyfacts`` documents of four made-up companies,
with the figures their books really hold.

Each company starts as a ledger of quarters. From it come the reports such a company files, with
what each report leaves out, and the rows a reader should find. The rows are taken from the
ledger, never from the documents, so a reader that subtracts the wrong reports or misses a split
does not reproduce them.

* ``LNTN``, calendar years: income for the quarter and the year so far, cash flows for the year
  so far only, no fourth quarter anywhere. Renames its revenue concept in 2023, states gross
  profit only from 2024, corrects the net income of 2022 in a 10-K/A, sells a business and
  recasts two years of revenue in the 10-K of 2023, splits four for one in 2024, never gives its
  liabilities, and mixes in facts a reader must leave alone (an 8-K, twelve months in a 10-Q).
* ``KTCR``, 52 or 53 weeks in quarters of 12, 12, 12 and 16 or 17 weeks, some years ending in
  January: two classes of shares, so its first page has no total count (one of years ago is left)
  and its balance sheet counts one class. Turns eight shares into one in 2023 and gives the
  fourth quarter of 2021 in its annual report. What it spends on its offices is there under the
  usual concept of capital expenditure, and with its shops under another.
* ``NRDV``, a foreign company: IFRS concepts in kroner on Form 20-F, once a year, with the newest
  year also in dollars, and its average shares in millions. Until 2022 its bonds are in what it
  borrowed, from 2023 they stand apart.
* ``QBAY``, a bank that moved under a new holding company in 2024: its earlier reports are in a
  second document, which goes on afterwards with figures of its own. It gives no total revenue, only
  net interest, other income and the fees in it, and what its buildings cost to run as a cost of
  revenue. Several classes of shares, so no averages: its split of three for one in 2024 shows in
  the earnings per share alone, and the year 2024 has them under another concept than its
  quarters. Its reports hold three slips: the net income of 2023 is there a second time as that of
  the fourth quarter, the cash flow of 2024 only as that, and one quarter's net income is a
  thousand times too large in a later report.

Money is in whole units, per share in hundredths; arithmetic is ``decimal.Decimal``.

Output: ``fixtures/fundamentals/companies.json``: per company the document, the currency, the
splits, the newest report, the rows ``[metric, period, period_end, value, unit, form, filed,
calculated]`` and, for ``QBAY``, the ``earlier`` document; then a ``company_tickers_exchange.json``
with the companies in it. Regenerate with:

    uv run scripts/reference/fundamentals_fixtures.py
"""

from __future__ import annotations

import json
import random
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Any

OUT = Path(__file__).resolve().parents[2] / "fixtures" / "fundamentals" / "companies.json"
DAY = timedelta(days=1)
CENT = Decimal("0.01")
Row = list[Any]


@dataclass
class Quarter:
    """What the books hold for a quarter: flows of the three months, balances of its last day."""

    start: date
    end: date
    flows: dict[str, int]
    balances: dict[str, int]
    average_shares: int
    """In the shares of the time."""


@dataclass
class Filing:
    form: str
    filed: date
    accession: str
    facts: list[tuple[str, str, str, date | None, date, Decimal]] = field(default_factory=list)

    def add(
        self, concept: str, unit: str, start: date | None, end: date, value: int | Decimal
    ) -> None:
        taxonomy, name = concept.split(":")
        self.facts.append((taxonomy, name, unit, start, end, Decimal(value)))


def plain(value: Decimal) -> int | float:
    return int(value) if value == value.to_integral_value() else float(value)


def document(cik: int, name: str, filings: list[Filing]) -> dict[str, Any]:
    """The filings the way EDGAR lists them: by concept and unit, ordered by period."""
    facts: dict[str, dict[str, Any]] = {}
    for filing in filings:
        for taxonomy, concept, unit, start, end, value in filing.facts:
            entry: dict[str, Any] = {} if start is None else {"start": start.isoformat()}
            entry |= {
                "end": end.isoformat(),
                "val": plain(value),
                "accn": filing.accession,
                "form": filing.form,
                "filed": filing.filed.isoformat(),
            }
            units = facts.setdefault(taxonomy, {}).setdefault(concept, {"units": {}})["units"]
            units.setdefault(unit, []).append(entry)
    for concepts in facts.values():
        for concept_ in concepts.values():
            for entries in concept_["units"].values():
                entries.sort(key=lambda e: (e["end"], e.get("start", "")))
    return {"cik": cik, "entityName": name, "facts": facts}


def per_share(net: int, shares: int) -> Decimal:
    return (Decimal(net) / Decimal(shares)).quantize(CENT, ROUND_HALF_UP)


def quarters_of(ends: list[date], first: date, rng: random.Random, scale: int) -> list[Quarter]:
    """Books with a trend and a season, so that no two quarters look alike."""
    out: list[Quarter] = []
    start = first
    for i, end in enumerate(ends):
        season = (100, 96, 104, 121)[i % 4]
        revenue = scale * season * (100 + 2 * i) // 100 + rng.randrange(scale)
        cost = revenue * rng.randrange(550, 600) // 1000
        operating = (revenue - cost) * rng.randrange(420, 480) // 1000
        net = operating * rng.randrange(740, 800) // 1000
        assets = scale * (900 + 12 * i) + rng.randrange(scale)
        equity = assets * rng.randrange(380, 420) // 1000
        minority, redeemable = scale * 7 + rng.randrange(scale), scale * 3 + rng.randrange(scale)
        out.append(
            Quarter(
                start,
                end,
                {
                    "revenue": revenue,
                    "cost": cost,
                    "gross_profit": revenue - cost,
                    "operating_income": operating,
                    "net_income": net,
                    "operating_cash_flow": net * rng.randrange(1050, 1250) // 1000,
                    "capex": revenue * rng.randrange(40, 70) // 1000,
                },
                {
                    "total_assets": assets,
                    "equity": equity,
                    "minority": minority,
                    "redeemable": redeemable,
                    "total_liabilities": assets - equity - minority - redeemable,
                    "cash": assets * rng.randrange(80, 120) // 1000,
                    "long_term_debt": assets * rng.randrange(180, 220) // 1000,
                },
                0,
            )
        )
        start = end + DAY
    return out


@dataclass
class Books:
    quarters: list[Quarter]
    """Four per year, except the year under way."""

    def year(self, index: int) -> list[Quarter]:
        return self.quarters[4 * index : 4 * index + 4]

    @staticmethod
    def flow(parts: list[Quarter], name: str) -> int:
        return sum(q.flows[name] for q in parts)

    @staticmethod
    def average(parts: list[Quarter]) -> int:
        return sum(q.average_shares for q in parts) // len(parts)


def month_end(year: int, month: int) -> date:
    return date(year + month // 12, month % 12 + 1, 1) - DAY


class Expected:
    """Rows in the order of the table."""

    def __init__(self) -> None:
        self.rows: list[Row] = []

    def add(
        self,
        metric: str,
        period: str,
        end: date,
        value: int | Decimal,
        unit: str,
        filing: Filing,
        *,
        calculated: bool = False,
    ) -> None:
        self.rows.append(
            [
                metric,
                period,
                end.isoformat(),
                plain(Decimal(value)),
                unit,
                filing.form,
                filing.filed.isoformat(),
                calculated,
            ]
        )

    def sorted(self) -> list[Row]:
        return sorted(self.rows, key=lambda r: (r[0], r[1], r[2]))


# -- LNTN ------------------------------------------------------------------------------------------

SPLIT = 4
INCOME = ("operating_income", "net_income")
INCOME_CONCEPTS = {
    "operating_income": "us-gaap:OperatingIncomeLoss",
    "net_income": "us-gaap:NetIncomeLoss",
}
CASH_CONCEPTS = {
    "operating_cash_flow": "us-gaap:NetCashProvidedByUsedInOperatingActivities",
    "capex": "us-gaap:PaymentsToAcquirePropertyPlantAndEquipment",
}
BALANCE_CONCEPTS = {
    "total_assets": "us-gaap:Assets",
    "equity": "us-gaap:StockholdersEquity",
    "cash": "us-gaap:CashAndCashEquivalentsAtCarryingValue",
    "long_term_debt": "us-gaap:LongTermDebtNoncurrent",
}


def lantern() -> dict[str, Any]:
    cik = 9990001
    ends = [month_end(y, m) for y in range(2021, 2026) for m in (3, 6, 9, 12)][:19]
    books = Books(quarters_of(ends, date(2021, 1, 1), random.Random(11), 1_000_000))
    for i, q in enumerate(books.quarters):
        q.average_shares = 50_000_000 + 125_000 * i
    split_from = date(2024, 8, 1)
    sold = {0: 21_000_000, 1: 24_000_000}  # revenue of the business sold, per year
    correction = -3_000_000  # the 10-K/A of 2022: a cost of the fourth quarter

    filings: list[Filing] = []
    said: dict[tuple[str, date, date | None], Filing] = {}  # who gave a period last
    first: dict[tuple[str, date, date | None], Filing] = {}  # the same, by the end of a year

    def file(form: str, filed: date) -> Filing:
        filing = Filing(form, filed, f"{cik:010d}-{filed:%y}-{len(filings) + 1:06d}")
        filings.append(filing)
        return filing

    def give(
        f: Filing, metric: str, concept: str, unit: str, parts: list[Quarter], value: int | Decimal
    ) -> None:
        start, end = parts[0].start, parts[-1].end
        f.add(concept, unit, start, end, value)
        said[metric, end, start] = f
        if (f.filed - end).days <= 366 or (metric, end, start) not in first:
            first[metric, end, start] = f

    def state(
        f: Filing, parts: list[Quarter], *, income: bool, cash: bool, recast: bool = False
    ) -> None:
        """One column of a report: the flows of some quarters."""
        year = books.quarters.index(parts[0]) // 4
        full = len(parts) == 4
        fix = correction if full and year == 1 and f.filed >= date(2023, 6, 1) else 0
        if income:
            revenue = books.flow(parts, "revenue") - (sold.get(year, 0) if recast else 0)
            old = f.filed < date(2023, 4, 1) or f.form == "10-K/A"
            concept = "Revenues" if old else "RevenueFromContractWithCustomerExcludingAssessedTax"
            give(f, "revenue", f"us-gaap:{concept}", "USD", parts, revenue)
            give(f, "cost", "us-gaap:CostOfRevenue", "USD", parts, books.flow(parts, "cost"))
            if f.filed >= date(2024, 4, 1):
                give(
                    f,
                    "gross_profit",
                    "us-gaap:GrossProfit",
                    "USD",
                    parts,
                    books.flow(parts, "gross_profit"),
                )
            for metric in INCOME:
                give(
                    f,
                    metric,
                    INCOME_CONCEPTS[metric],
                    "USD",
                    parts,
                    books.flow(parts, metric) + fix,
                )
            times = SPLIT if f.filed >= split_from else 1
            shares = books.average(parts) * times
            give(
                f,
                "average",
                "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding",
                "shares",
                parts,
                shares,
            )
            give(
                f,
                "average",
                "us-gaap:WeightedAverageNumberOfSharesOutstandingBasic",
                "shares",
                parts,
                shares - 40_000 * times,
            )
            give(
                f,
                "eps",
                "us-gaap:EarningsPerShareDiluted",
                "USD/shares",
                parts,
                per_share(books.flow(parts, "net_income") + fix, shares),
            )
        if cash:
            for metric, concept in CASH_CONCEPTS.items():
                give(f, metric, concept, "USD", parts, books.flow(parts, metric))

    def balance(f: Filing, q: Quarter) -> None:
        for metric, concept in BALANCE_CONCEPTS.items():
            f.add(concept, "USD", None, q.end, q.balances[metric])
            said[metric, q.end, None] = f
        b = q.balances
        f.add("us-gaap:LiabilitiesAndStockholdersEquity", "USD", None, q.end, b["total_assets"])
        f.add(
            "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
            "USD",
            None,
            q.end,
            b["equity"] + b["minority"],
        )
        f.add(
            "us-gaap:RedeemableNoncontrollingInterestEquityCarryingAmount",
            "USD",
            None,
            q.end,
            b["redeemable"],
        )

    counts: list[tuple[str, date, int, Filing]] = []

    def cover(f: Filing, q: Quarter) -> None:
        """The count of a report's first page, some days before it is filed."""
        day = f.filed - 6 * DAY
        now = q.average_shares + 60_000
        f.add(
            "dei:EntityCommonStockSharesOutstanding",
            "shares",
            None,
            day,
            now * (SPLIT if f.filed >= split_from else 1),
        )
        counts.append(("FY" if f.form.startswith("10-K") else "Q", day, now * SPLIT, f))

    for i, q in enumerate(books.quarters):
        year, number = divmod(i, 4)
        so_far = books.year(year)[: number + 1]
        if number < 3:
            f = file("10-Q", q.end + 36 * DAY)
            columns = [so_far] + ([books.year(year - 1)[: number + 1]] if year > 0 else [])
            for parts in columns:
                state(f, [parts[-1]], income=True, cash=False)
                state(f, parts, income=number > 0, cash=True)
            if number == 1 and year > 0:
                # Twelve months up to June, as utilities give them: no year of the company.
                f.add(
                    "us-gaap:NetIncomeLoss",
                    "USD",
                    books.quarters[i - 3].start,
                    q.end,
                    books.flow(books.quarters[i - 3 : i + 1], "net_income"),
                )
            balance(f, q)
            if year > 0:
                balance(f, books.quarters[4 * year - 1])
        else:
            f = file("10-K", q.end + 45 * DAY)
            for back in range(min(year, 2) + 1):
                state(f, books.year(year - back), income=True, cash=True, recast=year >= 2)
            balance(f, q)
            if year > 0:
                balance(f, books.quarters[i - 4])
        cover(f, q)
        if i == 4 * 1 + 3:
            f = file("10-K/A", date(2023, 6, 15))
            state(f, books.year(1), income=True, cash=False)
    wrong = file("8-K", date(2025, 7, 20))
    wrong.add("us-gaap:NetIncomeLoss", "USD", date(2025, 4, 1), date(2025, 6, 30), 1)
    filings.sort(key=lambda f: f.filed)

    out = Expected()

    def quarter(
        q: Quarter,
        metric: str,
        value: int | Decimal,
        unit: str = "USD",
        *,
        key: str = "",
        calculated: bool = False,
    ) -> None:
        """Read from a report, or for a quarter no report gives, what the last long one leaves."""
        key = key or metric
        stated = said.get((key, q.end, q.start))
        if stated is None:
            start = books.quarters[books.quarters.index(q) // 4 * 4].start
            out.add(metric, "Q", q.end, value, unit, first[key, q.end, start], calculated=True)
        else:
            out.add(metric, "Q", q.end, value, unit, stated, calculated=calculated)

    for i, q in enumerate(books.quarters):
        year, number = divmod(i, 4)
        so_far = books.year(year)[: number + 1]
        start = so_far[0].start
        whole = so_far if number == 3 else None
        before = so_far[:-1]
        fix = correction if number == 3 and year == 1 else 0

        quarter(q, "revenue", q.flows["revenue"])
        halves = [
            ("gross_profit", q.end, start),
            ("gross_profit", before[-1].end if before else q.end, start),
        ]
        gross_stated = ("gross_profit", q.end, q.start) in said or all(h in said for h in halves)
        quarter(
            q,
            "gross_profit",
            q.flows["gross_profit"],
            key="gross_profit" if gross_stated else "revenue",
            calculated=not gross_stated,
        )
        for metric in INCOME:
            quarter(q, metric, q.flows[metric] + fix)
        for metric in CASH_CONCEPTS:
            quarter(q, metric, q.flows[metric])
        # Per share of today, from the figure in cents its report gives.
        source = said.get(("eps", q.end, q.start)) or first["eps", q.end, start]
        times = SPLIT if source.filed >= split_from else 1
        if number == 3:
            year_eps = per_share(
                books.flow(so_far, "net_income") + fix, books.average(so_far) * times
            )
            nine = said_before(filings, before, source.filed)
            nine_times = SPLIT if nine.filed >= split_from else 1
            nine_eps = per_share(
                books.flow(before, "net_income"), books.average(before) * nine_times
            )
            value = year_eps * times / SPLIT - nine_eps * nine_times / SPLIT
        else:
            value = per_share(q.flows["net_income"], q.average_shares * times) * times / SPLIT
        quarter(
            q,
            "eps_diluted",
            value.quantize(Decimal("0.0001"), ROUND_HALF_UP),
            "USD/shares",
            key="eps",
        )

        if whole is not None:
            revenue_filing = said["revenue", q.end, start]
            revenue = books.flow(whole, "revenue") - sold.get(year, 0)
            out.add("revenue", "FY", q.end, revenue, "USD", revenue_filing)
            stated = said.get(("gross_profit", q.end, start))
            gross = books.flow(whole, "gross_profit") - (0 if stated else sold.get(year, 0))
            out.add(
                "gross_profit",
                "FY",
                q.end,
                gross,
                "USD",
                stated or revenue_filing,
                calculated=stated is None,
            )
            for metric in INCOME:
                out.add(
                    metric,
                    "FY",
                    q.end,
                    books.flow(whole, metric) + fix,
                    "USD",
                    said[metric, q.end, start],
                )
            for metric in CASH_CONCEPTS:
                out.add(
                    metric,
                    "FY",
                    q.end,
                    books.flow(whole, metric),
                    "USD",
                    said[metric, q.end, start],
                )
            f = said["eps", q.end, start]
            times = SPLIT if f.filed >= split_from else 1
            eps = (
                per_share(books.flow(whole, "net_income") + fix, books.average(whole) * times)
                * times
                / SPLIT
            )
            out.add(
                "eps_diluted",
                "FY",
                q.end,
                eps.quantize(Decimal("0.0001"), ROUND_HALF_UP),
                "USD/shares",
                f,
            )
        for period in ("FY", "Q") if whole else ("Q",):
            for metric in BALANCE_CONCEPTS:
                out.add(metric, period, q.end, q.balances[metric], "USD", said[metric, q.end, None])
            out.add(
                "total_liabilities",
                period,
                q.end,
                q.balances["total_liabilities"],
                "USD",
                said["equity", q.end, None],
                calculated=True,
            )
    for period, day, value, f in counts:
        out.add("shares_outstanding", period, day, value, "shares", f)

    last = [f for f in filings if f.form != "8-K"][-1]
    return {
        "symbol": "LNTN",
        "document": document(cik, "LANTERN HARBOR CORP", filings),
        "currency": "USD",
        "splits": [
            {
                "ratio": SPLIT,
                "filed": next(f for f in filings if f.filed >= split_from).filed.isoformat(),
            }
        ],
        "report": report(cik, last, books.quarters[-1].end),
        "rows": out.sorted(),
    }


def said_before(filings: list[Filing], parts: list[Quarter], day: date) -> Filing:
    """The last filing up to a day that gives the earnings per share of these quarters."""
    start, end = parts[0].start, parts[-1].end
    return [
        f
        for f in filings
        if f.filed <= day
        and any(
            c == "EarningsPerShareDiluted" and s == start and e == end
            for _, c, _, s, e, _ in f.facts
        )
    ][-1]


def report(cik: int, filing: Filing, end: date) -> dict[str, str]:
    folder = filing.accession.replace("-", "")
    return {
        "form": filing.form,
        "filed": filing.filed.isoformat(),
        "period_end": end.isoformat(),
        "url": f"https://www.sec.gov/Archives/edgar/data/{cik}/{folder}/",
    }


# -- KTCR ------------------------------------------------------------------------------------------


def kettle() -> dict[str, Any]:
    cik = 9990002
    weeks = [w for last in (16, 16, 17, 16) for w in (12, 12, 12, last)]
    first = date(2021, 1, 3)
    ends, day = [], first - DAY
    for w in weeks:
        day += 7 * w * DAY
        ends.append(day)
    books = Books(quarters_of(ends, first, random.Random(23), 400_000))
    for i, q in enumerate(books.quarters):
        q.average_shares = 96_000_000 + 160_000 * i  # before eight became one
    merged_from = date(2023, 6, 1)
    out = Expected()
    filings: list[Filing] = []
    given: dict[tuple[date, date], Filing] = {}

    def times(f: Filing) -> Decimal:
        return Decimal(1) / 8 if f.filed >= merged_from else Decimal(1)

    def column(f: Filing, parts: list[Quarter]) -> None:
        start, end = parts[0].start, parts[-1].end
        shares = int(books.average(parts) * times(f))
        f.add("us-gaap:Revenues", "USD", start, end, books.flow(parts, "revenue"))
        f.add("us-gaap:ProfitLoss", "USD", start, end, books.flow(parts, "net_income"))
        spent = books.flow(parts, "capex")
        f.add("us-gaap:PaymentsToAcquireProductiveAssets", "USD", start, end, spent)
        offices = spent // 25
        f.add("us-gaap:PaymentsToAcquirePropertyPlantAndEquipment", "USD", start, end, offices)
        f.add("us-gaap:WeightedAverageNumberOfSharesOutstandingBasic", "shares", start, end, shares)
        f.add(
            "us-gaap:EarningsPerShareBasicAndDiluted",
            "USD/shares",
            start,
            end,
            per_share(books.flow(parts, "net_income"), shares),
        )
        given[start, end] = f

    old = Filing("10-K", date(2019, 2, 20), f"{cik:010d}-19-000001")
    old.add("dei:EntityCommonStockSharesOutstanding", "shares", None, date(2019, 2, 11), 88_000_000)
    filings.append(old)
    for i, q in enumerate(books.quarters):
        year, number = divmod(i, 4)
        annual = number == 3
        filed = q.end + (52 if annual else 33) * DAY
        f = Filing("10-K" if annual else "10-Q", filed, f"{cik:010d}-{filed:%y}-{i + 2:06d}")
        filings.append(f)
        for back in (0, 1):
            if year < back:
                continue
            parts = books.year(year - back)[: number + 1]
            column(f, parts)
            if (not annual and number > 0) or (annual and year == 0 and back == 0):
                column(f, [parts[-1]])
        f.add("us-gaap:Assets", "USD", None, q.end, q.balances["total_assets"])
        f.add("us-gaap:Liabilities", "USD", None, q.end, q.balances["total_liabilities"])
        # One of the two classes.
        f.add(
            "us-gaap:CommonStockSharesOutstanding",
            "shares",
            None,
            q.end,
            int(q.average_shares * times(f) / 5),
        )
        for period in ("FY", "Q") if annual else ("Q",):
            out.add("total_assets", period, q.end, q.balances["total_assets"], "USD", f)
            out.add("total_liabilities", period, q.end, q.balances["total_liabilities"], "USD", f)

    def eps(parts: list[Quarter], f: Filing) -> Decimal:
        shares = int(books.average(parts) * times(f))
        return per_share(books.flow(parts, "net_income"), shares) * times(f) * 8

    for i, q in enumerate(books.quarters):
        year, number = divmod(i, 4)
        so_far = books.year(year)[: number + 1]
        start = so_far[0].start
        stated = given.get((q.start, q.end))
        f = stated or next(f for f in filings if f.form == "10-K" and f.filed > q.end)
        for metric in ("revenue", "net_income", "capex"):
            out.add(metric, "Q", q.end, q.flows[metric], "USD", f, calculated=stated is None)
        if stated is not None:
            value = eps([q], f)
            shares = int(q.average_shares * times(f)) / (times(f) * 8)
            out.add("shares_outstanding", "Q", q.end, shares, "shares", f, calculated=True)
        else:
            nine = next(g for g in reversed(filings) if g.filed <= f.filed and g.form == "10-Q")
            value = eps(so_far, f) - eps(so_far[:-1], nine)
        out.add(
            "eps_diluted",
            "Q",
            q.end,
            value.quantize(Decimal("0.0001"), ROUND_HALF_UP),
            "USD/shares",
            f,
            calculated=stated is None,
        )
        if number == 3:
            f = given[start, q.end]
            for metric in ("revenue", "net_income", "capex"):
                out.add(metric, "FY", q.end, books.flow(so_far, metric), "USD", f)
            out.add(
                "eps_diluted",
                "FY",
                q.end,
                eps(so_far, f).quantize(Decimal("0.0001"), ROUND_HALF_UP),
                "USD/shares",
                f,
            )
            shares = int(books.average(so_far) * times(f)) / (times(f) * 8)
            out.add("shares_outstanding", "FY", q.end, shares, "shares", f, calculated=True)
    return {
        "symbol": "KTCR",
        "document": document(cik, "Kettle & Crane Stores, Inc.", filings),
        "currency": "USD",
        "splits": [
            {
                "ratio": 0.125,
                "filed": next(f for f in filings if f.filed >= merged_from).filed.isoformat(),
            }
        ],
        "report": report(cik, filings[-1], books.quarters[-1].end),
        "rows": out.sorted(),
    }


# -- NRDV ------------------------------------------------------------------------------------------


def nordvik() -> dict[str, Any]:
    cik = 9990003
    ends = [month_end(y, m) for y in range(2021, 2025) for m in (3, 6, 9, 12)]
    books = Books(quarters_of(ends, date(2021, 1, 1), random.Random(37), 5_000_000))
    concepts = {
        "revenue": "ifrs-full:Revenue",
        "gross_profit": "ifrs-full:GrossProfit",
        "operating_income": "ifrs-full:ProfitLossFromOperatingActivities",
        "net_income": "ifrs-full:ProfitLossAttributableToOwnersOfParent",
        "operating_cash_flow": "ifrs-full:CashFlowsFromUsedInOperatingActivities",
        "capex": "ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities",
    }
    balances = {
        "total_assets": "ifrs-full:Assets",
        "total_liabilities": "ifrs-full:Liabilities",
        "equity": "ifrs-full:EquityAttributableToOwnersOfParent",
        "cash": "ifrs-full:CashAndCashEquivalents",
        "long_term_debt": "ifrs-full:LongtermBorrowings",
    }
    shares, bonds_apart = 310_000_000, date(2023, 1, 1)
    filings = [
        Filing("20-F", date(y + 1, 3, 14), f"{cik:010d}-{(y + 1) % 100:02d}-{y - 2020:06d}")
        for y in range(2021, 2025)
    ]
    out = Expected()
    for year, f in enumerate(filings):
        for back in range(min(year, 2) + 1):
            parts = books.year(year - back)
            start, end = parts[0].start, parts[-1].end
            for metric, concept in concepts.items():
                f.add(concept, "NOK", start, end, books.flow(parts, metric))
            f.add(
                "ifrs-full:DilutedEarningsLossPerShare",
                "NOK/shares",
                start,
                end,
                per_share(books.flow(parts, "net_income"), shares),
            )
            f.add("ifrs-full:AdjustedWeightedAverageShares", "shares", start, end, shares // 10**6)
            if back < 2:
                for metric, concept in balances.items():
                    value = parts[-1].balances[metric]
                    if metric == "long_term_debt":
                        bonds = value * 3 // 4
                        value -= bonds if end >= bonds_apart else 0
                        name = "ifrs-full:NoncurrentPortionOfNoncurrentBondsIssued"
                        f.add(name, "NOK", None, end, bonds)
                    f.add(concept, "NOK", None, end, value)
        end = books.year(year)[-1].end
        f.add("dei:EntityCommonStockSharesOutstanding", "shares", None, end, shares - 1_000_000)
        out.add("shares_outstanding", "FY", end, shares - 1_000_000, "shares", f)
    parts = books.year(3)
    for name in ("revenue", "net_income"):
        filings[-1].add(
            concepts[name], "USD", parts[0].start, parts[-1].end, books.flow(parts, name) // 11
        )
    for year in range(4):
        parts = books.year(year)
        end = parts[-1].end
        flows, day = filings[min(year + 2, 3)], filings[min(year + 1, 3)]
        for metric in concepts:
            out.add(metric, "FY", end, books.flow(parts, metric), "NOK", flows)
        out.add(
            "eps_diluted",
            "FY",
            end,
            per_share(books.flow(parts, "net_income"), shares),
            "NOK/shares",
            flows,
        )
        for metric in balances:
            for period in ("FY", "Q"):
                sum_ = metric == "long_term_debt" and end >= bonds_apart
                value = parts[-1].balances[metric]
                out.add(metric, period, end, value, "NOK", day, calculated=sum_)
    return {
        "symbol": "NRDV",
        "document": document(cik, "Nordvik Energi ASA", filings),
        "currency": "NOK",
        "splits": [],
        "report": report(cik, filings[-1], books.quarters[-1].end),
        "rows": out.sorted(),
    }


# -- QBAY ------------------------------------------------------------------------------------------


def quarry() -> dict[str, Any]:
    cik, old_cik = 9990004, 9990005
    ends = [month_end(y, m) for y in range(2022, 2026) for m in (3, 6, 9, 12)][:15]
    books = Books(quarters_of(ends, date(2022, 1, 1), random.Random(53), 40_000_000))
    for i, q in enumerate(books.quarters):
        q.average_shares = 700_000 + 1_000 * i  # before one became three
        q.flows["interest"] = q.flows["revenue"] * 7 // 10
        q.flows["other"] = q.flows["revenue"] - q.flows["interest"]
        q.flows["fees"] = q.flows["other"] * 6 // 10
    moved_from, split_from, times = date(2024, 7, 1), date(2024, 10, 1), 3
    income = {
        "interest": "us-gaap:InterestIncomeExpenseNet",
        "other": "us-gaap:NoninterestIncome",
        "fees": "us-gaap:RevenueFromContractWithCustomerExcludingAssessedTax",
        "cost": "us-gaap:CostOfRevenue",
        "net_income": "us-gaap:NetIncomeLoss",
    }
    cash = "us-gaap:NetCashProvidedByUsedInOperatingActivities"
    balances = {
        "total_assets": "us-gaap:Assets",
        "total_liabilities": "us-gaap:Liabilities",
        "long_term_debt": "us-gaap:LongTermDebtAndCapitalLeaseObligations",
    }
    filings: list[Filing] = []
    versions: dict[tuple[str, date, date], list[Filing]] = {}

    def give(
        f: Filing, metric: str, concept: str, parts: list[Quarter], value: int | Decimal
    ) -> None:
        start, end = parts[0].start, parts[-1].end
        f.add(concept, "USD/shares" if metric == "eps" else "USD", start, end, value)
        versions.setdefault((metric, start, end), []).append(f)

    def eps(parts: list[Quarter], f: Filing) -> Decimal:
        shares = books.average(parts) * (times if f.filed >= split_from else 1)
        return per_share(books.flow(parts, "net_income"), shares)

    for i, q in enumerate(books.quarters):
        year, number = divmod(i, 4)
        annual = number == 3
        filed = q.end + (45 if annual else 38) * DAY
        own = cik if filed >= moved_from else old_cik
        form = "10-K" if annual else "10-Q"
        f = Filing(form, filed, f"{own:010d}-{filed:%y}-{i + 1:06d}")
        filings.append(f)
        for back in range(min(year, 1) + 1):
            so_far = books.year(year - back)[: number + 1]
            for parts in [so_far] if annual or number == 0 else [[so_far[-1]], so_far]:
                for metric, concept in income.items():
                    slip = metric == "net_income" and i == 12 and back == 1
                    value = books.flow(parts, metric) * (1000 if slip else 1)
                    give(f, metric, concept, parts, value)
                if i == 11 and back == 0:
                    other = "us-gaap:IncomeLossFromContinuingOperationsPerDilutedShare"
                    f.add(other, "USD/shares", parts[0].start, parts[-1].end, eps(parts, f))
                else:
                    give(f, "eps", "us-gaap:EarningsPerShareDiluted", parts, eps(parts, f))
            if i == 11 and back == 0:
                # The year's cash flow, dated as the last quarter's.
                f.add(cash, "USD", q.start, q.end, books.flow(so_far, "operating_cash_flow"))
            else:
                flow = books.flow(so_far, "operating_cash_flow")
                give(f, "operating_cash_flow", cash, so_far, flow)
        if i == 7:
            year_income = books.flow(books.year(year), "net_income")
            f.add(income["net_income"], "USD", q.start, q.end, year_income)
        for metric, concept in balances.items():
            f.add(concept, "USD", None, q.end, q.balances[metric])
        property_ = q.balances["total_assets"] // 50
        f.add("us-gaap:RealEstateInvestmentPropertyNet", "USD", None, q.end, property_)
    # The old company goes on reporting for itself.
    last_day = books.quarters[9].end
    left = Filing("10-Q", date(2024, 8, 20), f"{old_cik:010d}-24-000090")
    left.add(income["net_income"], "USD", books.quarters[9].start, last_day, 1)
    left.add(balances["total_assets"], "USD", None, last_day, 2)

    out = Expected()
    today = Decimal("0.0001")

    def said(metric: str, parts: list[Quarter]) -> list[Filing]:
        return versions.get((metric, parts[0].start, parts[-1].end), [])

    def scaled(parts: list[Quarter], f: Filing) -> Decimal:
        return eps(parts, f) if f.filed >= split_from else eps(parts, f) / times

    for i, q in enumerate(books.quarters):
        year, number = divmod(i, 4)
        so_far = books.year(year)[: number + 1]
        report_ = filings[i]
        # What no report gives by the quarter is worked out from the figures as first reported.
        stated = said("net_income", [q])
        f = stated[-1] if stated else report_
        revenue = q.flows["interest"] + q.flows["other"]
        out.add("revenue", "Q", q.end, revenue, "USD", f, calculated=True)
        out.add("net_income", "Q", q.end, q.flows["net_income"], "USD", f, calculated=not stated)
        if stated:
            share = scaled([q], f)
        elif i == 11:
            # The year less what the latest reports say of its other quarters.
            parts = [(p, said("eps", [p])[-1]) for p in so_far[:-1]]
            share = scaled(so_far, report_) - sum(scaled([p], g) for p, g in parts)
            f = max((g for _, g in parts), key=lambda g: g.filed)
        else:
            share = scaled(so_far, report_) - scaled(so_far[:-1], filings[i - 1])
        share = share.quantize(today, ROUND_HALF_UP)
        out.add("eps_diluted", "Q", q.end, share, "USD/shares", f, calculated=not stated)
        flow = said("operating_cash_flow", [q])
        out.add(
            "operating_cash_flow",
            "Q",
            q.end,
            q.flows["operating_cash_flow"],
            "USD",
            flow[-1] if flow else report_,
            calculated=not flow,
        )
        if number == 3:
            f = said("net_income", so_far)[-1]
            revenue = books.flow(so_far, "interest") + books.flow(so_far, "other")
            out.add("revenue", "FY", q.end, revenue, "USD", f, calculated=True)
            out.add("net_income", "FY", q.end, books.flow(so_far, "net_income"), "USD", f)
            share = scaled(so_far, f).quantize(today, ROUND_HALF_UP)
            out.add("eps_diluted", "FY", q.end, share, "USD/shares", f)
            g = [report_, *said("operating_cash_flow", so_far)][-1]
            cash_flow = books.flow(so_far, "operating_cash_flow")
            out.add("operating_cash_flow", "FY", q.end, cash_flow, "USD", g)
        for period in ("FY", "Q") if number == 3 else ("Q",):
            for metric in balances:
                out.add(metric, period, q.end, q.balances[metric], "USD", report_)
    before = [f for f in filings if f.filed < moved_from]
    return {
        "symbol": "QBAY",
        "document": document(cik, "Quarry Bay Holdings Inc.", filings[len(before) :]),
        "earlier": document(old_cik, "Quarry Bay Bancorp", [*before, left]),
        "currency": "USD",
        "splits": [
            {
                "ratio": times,
                "filed": next(f for f in filings if f.filed >= split_from).filed.isoformat(),
            }
        ],
        "report": report(cik, filings[-1], books.quarters[-1].end),
        "rows": out.sorted(),
    }


def main() -> None:
    companies = [lantern(), kettle(), nordvik(), quarry()]
    listed = [
        [c["document"]["cik"], c["document"]["entityName"], c["symbol"], e]
        for c, e in zip(companies, ("Nasdaq", "NYSE", None, "NYSE"), strict=True)
    ]
    directory = {
        "fields": ["cik", "name", "ticker", "exchange"],
        # A second class of shares, and a line no reader can use.
        "data": [
            *listed[:2],
            [9990002, "Kettle & Crane Stores, Inc.", "KTCR-B", "NYSE"],
            [0, "", "", None],
            *listed[2:],
        ],
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    lines = ["{", f'"directory": {json.dumps(directory)},', '"companies": [']
    for n, company in enumerate(companies):
        rows = company.pop("rows")
        head = json.dumps(company, separators=(",", ":"))[:-1]
        lines.append(f'{head},"rows":[')
        lines += [json.dumps(r) + ("," if i < len(rows) - 1 else "") for i, r in enumerate(rows)]
        lines.append("]}" + ("," if n < len(companies) - 1 else ""))
    OUT.write_text("\n".join([*lines, "]}"]) + "\n")
    print(f"{OUT.relative_to(OUT.parents[2])}: {OUT.stat().st_size} bytes")


if __name__ == "__main__":
    main()
