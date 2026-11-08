"""Сборка паспорта SKU: ряд окна, признаки, вердикт, тексты из конфига."""

from __future__ import annotations

import dataclasses
import datetime as dt
from decimal import ROUND_HALF_UP, Decimal
from typing import Any

from passport.engine import features as feat
from passport.engine import rules
from passport.engine.context import gap_percentiles
from passport.engine.model import Config, SkuSeries, Texts

SCHEMA_VERSION = "1"
NBSP = " "
MINUS = "−"


def plural(n: int, forms: list[str]) -> str:
    """Русское согласование: forms = [1, 2-4, 5+], например [день, дня, дней]."""
    tail = n % 100
    if 11 <= tail <= 14:
        return forms[2]
    if n % 10 == 1:
        return forms[0]
    if 2 <= n % 10 <= 4:
        return forms[1]
    return forms[2]


def fmt_date(value: dt.date) -> str:
    return value.strftime("%d.%m.%Y")


def fmt_pct(share: float, signed: bool = False) -> str:
    """0.123 -> "12 %"; signed: "+12 %", "−12 %", "0 %"."""
    value = int((Decimal(str(share)) * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
    sign = ""
    if signed and value > 0:
        sign = "+"
    elif value < 0:
        sign = MINUS
    return f"{sign}{abs(value)}{NBSP}%"


def _text_values(f: feat.Features, region: str, texts: Texts, cfg: Config) -> dict[str, str]:
    words = texts.words
    values = {
        "date_from": fmt_date(f.date_from),
        "date_to": fmt_date(f.date_to),
        "observed_days": str(f.observed_days),
        "observed_days_word": plural(f.observed_days, words["day"]),
        "observed_days_of_word": plural(f.observed_days, words["day_of"]),
        "of_days": str(f.of_days),
        "of_days_word": plural(f.of_days, words["day_of"]),
        "region": region,
        "near_ratio_pct": fmt_pct(cfg.thresholds.near_ratio),
    }
    if f.delisted_since:
        values["since"] = fmt_date(f.delisted_since)
    if f.near_days is not None:
        values["near_days"] = str(f.near_days)
    if f.gap_depth is not None:
        values["gap_pct"] = fmt_pct(f.gap_depth)
    if f.below_median is not None:
        values["below_pct"] = fmt_pct(f.below_median)
    if f.basic_raise_pct is not None and f.basic_raise_from and f.basic_raise_to:
        days = (f.basic_raise_to - f.basic_raise_from).days
        values["basic_pct"] = fmt_pct(f.basic_raise_pct)
        values["raise_days"] = str(days)
        values["raise_days_word"] = plural(days, words["day"])
    if f.price_change_pct is not None:
        values["price_pct"] = fmt_pct(f.price_change_pct, signed=True)
    return values


def _features_json(f: feat.Features) -> dict[str, Any]:
    out: dict[str, Any] = {}
    for field in dataclasses.fields(f):
        value = getattr(f, field.name)
        out[field.name] = value.isoformat() if isinstance(value, dt.date) else value
    return out


def _price(value: float | None) -> float | None:
    return round(value, 2) if value is not None else None


def build(
    series: SkuSeries,
    as_of: dt.date,
    region: str,
    cfg: Config,
    percentile: int | None,
    f: feat.Features | None = None,
) -> dict[str, Any]:
    t = cfg.thresholds
    if f is None:
        f = feat.compute(series, as_of, t)
    findings = rules.evaluate(f, t)
    values = _text_values(f, region, cfg.texts, cfg)
    return {
        "schema_version": SCHEMA_VERSION,
        "marketplace": "wb",
        "sku": series.sku,
        "title": series.title,
        "category": series.category,
        "source": {"panel": "WB", "region": region},
        "window": {
            "from": f.date_from.isoformat(),
            "to": f.date_to.isoformat(),
            "observed_days": f.observed_days,
            "of_days": f.of_days,
        },
        "series": [
            {
                "date": day.date.isoformat(),
                "status": day.status,
                "price": _price(day.price),
                "basic": _price(day.basic),
            }
            for day in feat.window_days(series, as_of, t.window_days)
        ],
        "headline": findings[0].code,
        "findings": [
            {
                "code": finding.code,
                "text": cfg.texts.findings[finding.code].format(**values),
                "evidence": finding.evidence,
            }
            for finding in findings
        ],
        "caption": cfg.texts.caption.format(**values),
        "features": _features_json(f),
        "context": {"gap_percentile_in_category": percentile},
        "data_version": {"snapshot": as_of.isoformat(), "config_hash": cfg.hash},
    }


def build_all(
    panel: list[SkuSeries], as_of: dt.date, region: str, cfg: Config
) -> list[dict[str, Any]]:
    """Паспорта всех SKU среза, по возрастанию артикула. Перцентиль - среди SKU с данными."""
    t = cfg.thresholds
    computed = {s.sku: feat.compute(s, as_of, t) for s in panel}
    gaps = {
        s.sku: (
            s.category,
            computed[s.sku].gap_depth if computed[s.sku].observed_days >= t.min_days else None,
        )
        for s in panel
    }
    percentiles = gap_percentiles(gaps)
    return [
        build(s, as_of, region, cfg, percentiles[s.sku], computed[s.sku])
        for s in sorted(panel, key=lambda s: s.sku)
    ]
