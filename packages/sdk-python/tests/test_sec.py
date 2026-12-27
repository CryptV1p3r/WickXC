"""The reader of SEC company reports against ledgers of made-up companies
(``scripts/reference/fundamentals_fixtures.py``), and what it does with damaged documents."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from quantterminal.sec import (
    SEC_CALCULATED,
    SEC_METRICS,
    SEC_PREDECESSORS,
    SEC_SOURCE,
    parse_sec_companyfacts,
    sec_currency,
    sec_splits,
)

ROOT = Path(__file__).resolve().parents[3]
FIXTURE = json.loads((ROOT / "fixtures" / "fundamentals" / "companies.json").read_text())


def test_concepts_equal_the_shared_table() -> None:
    table = json.loads((ROOT / "schemas" / "sec" / "concepts.json").read_text())["metrics"]
    ours = {
        metric: {"kind": spec.kind, "concepts": [list(c) for c in spec.concepts]}
        for metric, spec in SEC_METRICS.items()
    }
    assert ours == table
    assert list(ours) == list(table)
    pairs = json.loads((ROOT / "schemas" / "sec" / "predecessors.json").read_text())
    assert pairs["predecessors"] == SEC_PREDECESSORS


@pytest.mark.parametrize("company", FIXTURE["companies"], ids=lambda c: c["symbol"])
def test_reads_what_the_books_hold(company: dict[str, Any]) -> None:
    document, earlier = company["document"], company.get("earlier")
    rows = parse_sec_companyfacts(document, company["symbol"].lower(), earlier)
    assert [
        [
            r["metric"],
            r["fiscal_period"],
            r["period_end"].isoformat(),
            r["value"],
            r["unit"],
            r["form"],
            r["filed"].isoformat(),
            r["source"] == SEC_CALCULATED,
        ]
        for r in rows
    ] == company["rows"]
    assert {r["source"] for r in rows} <= {SEC_SOURCE, SEC_CALCULATED}
    assert {r["symbol"] for r in rows} == {company["symbol"]}
    assert {r["cik"] for r in rows} == {f"{document['cik']:010d}"}
    assert sec_currency(document, earlier) == company["currency"]
    assert [
        {"ratio": s.ratio, "filed": s.filed.isoformat()} for s in sec_splits(document, earlier)
    ] == company["splits"]


def test_a_year_that_ends_in_january_is_the_year_before() -> None:
    kettle = next(c for c in FIXTURE["companies"] if c["symbol"] == "KTCR")
    rows = parse_sec_companyfacts(kettle["document"], "KTCR")
    years = {r["period_end"].isoformat(): r["fiscal_year"] for r in rows}
    assert years["2022-01-01"] == 2021
    assert years["2022-12-31"] == 2022


@pytest.mark.parametrize(("factor", "ratios"), [(4, [4]), (0.1, [0.1]), (4.39, []), (96.4, [])])
def test_only_a_ratio_of_whole_numbers_is_a_split(factor: float, ratios: list[float]) -> None:
    """After a merger a company may restate its older share counts too, by any factor."""
    old = {"form": "10-K", "filed": "2024-02-10"}
    new = {"form": "10-K", "filed": "2025-02-10"}
    counts = {2021: 100_000_000, 2022: 104_000_000, 2023: 109_000_000}
    years = {y: {"start": f"{y}-01-01", "end": f"{y}-12-31"} for y in counts}
    facts = [{**old, **years[y], "val": counts[y]} for y in counts]
    facts += [{**new, **years[y], "val": round(counts[y] * factor)} for y in (2022, 2023)]
    concept = {"WeightedAverageNumberOfDilutedSharesOutstanding": {"units": {"shares": facts}}}
    splits = sec_splits({"cik": 1, "facts": {"us-gaap": concept}})
    assert [s.ratio for s in splits] == ratios


@pytest.mark.parametrize(
    ("spent", "capex"),
    [
        # A utility that gives the power plants it buys, and what it builds in no concept at all.
        ({"PaymentsToAcquireProductiveAssets": [155, 399, 3_453]}, None),
        # Another gives what it builds as improvements.
        (
            {
                "PaymentsToAcquireProductiveAssets": [155, 399, 3_453],
                "PaymentsForCapitalImprovements": [6_100, 6_500, 7_000],
            },
            7_000,
        ),
    ],
)
def test_what_a_utility_buys_is_not_what_it_builds(
    spent: dict[str, list[int]], capex: int | None
) -> None:
    def concept(unit_facts: list[dict[str, Any]]) -> dict[str, Any]:
        return {"units": {"USD": unit_facts}}

    years = (2023, 2024, 2025)
    report = {"form": "10-K", "filed": "2026-02-10"}
    balance = [{**report, "end": f"{y}-12-31", "val": 100_000} for y in years]
    facts = {
        "LiabilitiesAndStockholdersEquity": concept(balance),
        "RegulatoryAssetsNoncurrent": concept(balance),
    }
    for name, values in spent.items():
        facts[name] = concept(
            [
                {**report, "start": f"{y}-01-01", "end": f"{y}-12-31", "val": v}
                for y, v in zip(years, values, strict=True)
            ]
        )
    rows = parse_sec_companyfacts({"cik": 1, "facts": {"us-gaap": facts}}, "ONE")
    found = [r["value"] for r in rows if r["metric"] == "capex"]
    assert (found[-1] if found else None) == capex


def test_damaged_facts_are_left_out() -> None:
    good = {"start": "2024-01-01", "end": "2024-12-31", "form": "10-K", "filed": "2025-02-10"}
    facts = [
        {**good, "val": 5},
        {**good, "val": None},
        {**good, "val": True},
        {**good, "val": float("nan")},
        {**good, "val": 6, "end": "2024-13-31"},
        {**good, "val": 7, "start": None},
        {**good, "val": 8, "filed": "soon"},
        {**good, "val": 9, "form": "S-1"},
        "nonsense",
    ]
    document = {"cik": 1, "facts": {"us-gaap": {"Revenues": {"units": {"USD": facts}}}}}
    rows = parse_sec_companyfacts(document, "ONE")
    assert [(r["metric"], r["value"]) for r in rows] == [("revenue", 5.0)]
    assert parse_sec_companyfacts({"cik": 1, "facts": {"dei": None}}, "ONE") == []
