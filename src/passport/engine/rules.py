"""Коды вердиктов в порядке приоритета. Все числа - из Thresholds."""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from passport.engine.features import Features
from passport.engine.model import Thresholds

DELISTED = "DELISTED"
INSUFFICIENT_DATA = "INSUFFICIENT_DATA"
BASIC_RAISED = "BASIC_RAISED"
BASIC_FOLLOWS_PRICE = "BASIC_FOLLOWS_PRICE"
PRICE_BELOW_NORMAL = "PRICE_BELOW_NORMAL"
NEAR_BASIC = "NEAR_BASIC"
NO_SIGNAL = "NO_SIGNAL"

Evidence = dict[str, Any]


@dataclass(frozen=True)
class Finding:
    code: str
    evidence: Evidence


def _delisted(f: Features, t: Thresholds) -> Evidence | None:
    if f.delisted_since is None:
        return None
    return {"delisted_since": f.delisted_since.isoformat()}


def _insufficient(f: Features, t: Thresholds) -> Evidence | None:
    if f.observed_days >= t.min_days:
        return None
    return {"observed_days": f.observed_days, "min_days": t.min_days}


def _basic_raised(f: Features, t: Thresholds) -> Evidence | None:
    if f.basic_raise_pct is None or f.price_change_pct is None:
        return None
    if f.basic_raise_pct < t.basic_raise_min:
        return None
    if abs(f.price_change_pct) > t.price_share_max * f.basic_raise_pct:
        return None
    return {
        "basic_raise_pct": f.basic_raise_pct,
        "price_change_pct": f.price_change_pct,
        "basic_raise_min": t.basic_raise_min,
        "price_share_max": t.price_share_max,
        "basic_raise_days": t.basic_raise_days,
    }


def _follows(f: Features, t: Thresholds) -> Evidence | None:
    by_corr = f.follow_corr is not None and f.follow_corr >= t.follow_corr_min
    constant = (
        f.gap_spread is not None
        and f.price_levels >= 2
        and f.gap_spread <= t.constant_pct_tolerance
    )
    if not (by_corr or constant):
        return None
    return {
        "follow_corr": f.follow_corr,
        "follow_corr_min": t.follow_corr_min,
        "gap_spread": f.gap_spread,
        "constant_pct_tolerance": t.constant_pct_tolerance,
    }


def _below_normal(f: Features, t: Thresholds) -> Evidence | None:
    if f.below_median is None or f.below_median < t.below_median_min:
        return None
    return {"below_median": f.below_median, "below_median_min": t.below_median_min}


def _near_basic(f: Features, t: Thresholds) -> Evidence | None:
    if f.near_share is None or f.near_share <= t.near_share_min:
        return None
    return {
        "near_share": f.near_share,
        "near_share_min": t.near_share_min,
        "near_ratio": t.near_ratio,
    }


Rule = Callable[[Features, Thresholds], Evidence | None]

# Порядок = приоритет. Первые два исключают остальные: о товаре без данных выводов нет.
EXCLUSIVE: tuple[tuple[str, Rule], ...] = (
    (DELISTED, _delisted),
    (INSUFFICIENT_DATA, _insufficient),
)
SIGNALS: tuple[tuple[str, Rule], ...] = (
    (BASIC_RAISED, _basic_raised),
    (BASIC_FOLLOWS_PRICE, _follows),
    (PRICE_BELOW_NORMAL, _below_normal),
    (NEAR_BASIC, _near_basic),
)
CODES = tuple(code for code, _ in EXCLUSIVE + SIGNALS) + (NO_SIGNAL,)


def evaluate(f: Features, t: Thresholds) -> list[Finding]:
    """Сработавшие коды: первый - главный вердикт, дальше до max_extra_findings фактов."""
    for code, rule in EXCLUSIVE:
        evidence = rule(f, t)
        if evidence is not None:
            return [Finding(code, evidence)]
    fired = [Finding(code, ev) for code, rule in SIGNALS if (ev := rule(f, t)) is not None]
    if not fired:
        return [Finding(NO_SIGNAL, {})]
    return fired[: 1 + t.max_extra_findings]
