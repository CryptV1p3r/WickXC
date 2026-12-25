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


@pytest.mark.parametrize("company", FIXTURE["companies"], ids=lambda c: c["symbol"])
def test_reads_what_the_books_hold(company: dict[str, Any]) -> None:
    rows = parse_sec_companyfacts(company["document"], company["symbol"].lower())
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
    assert {r["cik"] for r in rows} == {f"{company['document']['cik']:010d}"}
    assert sec_currency(company["document"]) == company["currency"]
    assert [
        {"ratio": s.ratio, "filed": s.filed.isoformat()} for s in sec_splits(company["document"])
    ] == company["splits"]


def test_a_year_that_ends_in_january_is_the_year_before() -> None:
    kettle = next(c for c in FIXTURE["companies"] if c["symbol"] == "KTCR")
    rows = parse_sec_companyfacts(kettle["document"], "KTCR")
    years = {r["period_end"].isoformat(): r["fiscal_year"] for r in rows}
    assert years["2022-01-01"] == 2021
    assert years["2022-12-31"] == 2022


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
