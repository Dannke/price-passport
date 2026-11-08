"""Движок на синтетике: каждый код вердикта, приоритет, пропуски, границы порогов."""

from __future__ import annotations

import datetime as dt
import statistics
from collections.abc import Sequence

from passport.engine import features, rules
from passport.engine.model import Thresholds
from tests_support import FLAT, START, Point, series

# Отдельный набор порогов для тестов: правила проверяются относительно него,
# а не относительно подобранных значений config/thresholds.yaml.
T = Thresholds(
    version=0,
    window_days=14,
    min_days=7,
    near_ratio=0.95,
    near_share_min=0.5,
    follow_corr_min=0.9,
    constant_pct_tolerance=0.02,
    basic_raise_min=0.10,
    basic_raise_days=3,
    price_share_max=0.5,
    below_median_min=0.10,
    max_extra_findings=2,
)


def verdict(points: Sequence[Point], t: Thresholds = T) -> list[str]:
    s = series(points)
    return [f.code for f in rules.evaluate(features.compute(s, s.days[-1].date, t), t)]


def test_delisted_since_start_of_trailing_not_found():
    s = series(FLAT + ["not_found", "no_run", "not_found"])
    f = features.compute(s, s.days[-1].date, T)
    assert f.delisted_since == START + dt.timedelta(days=8)
    assert verdict(FLAT + ["not_found", "no_run", "not_found"]) == [rules.DELISTED]


def test_returned_sku_is_not_delisted():
    assert verdict(["not_found"] + FLAT) == [rules.NO_SIGNAL]


def test_insufficient_data():
    assert verdict([(100, 200)] * 6 + ["no_run"] * 3) == [rules.INSUFFICIENT_DATA]


def test_min_days_boundary_is_sufficient():
    assert verdict([(100, 200)] * 7) == [rules.NO_SIGNAL]


def test_basic_raised():
    points = [(100, 150)] * 6 + [(100, 180)] * 2
    assert verdict(points) == [rules.BASIC_RAISED]


def test_basic_raise_with_price_rising_too_is_not_raised():
    points = [(100, 150)] * 6 + [(115, 180)] * 2  # 15 % > 0.5 × 20 %
    assert rules.BASIC_RAISED not in verdict(points)


def test_basic_raise_longer_than_k_days_is_ignored():
    points = [(100, 150)] * 6 + ["no_run"] * 3 + [(100, 180)] * 2
    assert rules.BASIC_RAISED not in verdict(points)


def test_basic_follows_price():
    points = [(100 + 10 * i, 150 + 15 * i) for i in range(8)]
    assert verdict(points)[0] == rules.BASIC_FOLLOWS_PRICE


def test_constant_percent_with_uncorrelated_basic():
    # Две цены, процент скидки держится в пределах допуска.
    points = [(100, 200), (100, 201), (120, 240), (120, 241)] * 2
    s = series(points)
    f = features.compute(s, s.days[-1].date, T)
    assert f.gap_spread is not None and f.gap_spread <= T.constant_pct_tolerance
    assert verdict(points)[0] == rules.BASIC_FOLLOWS_PRICE


def test_price_below_normal():
    assert verdict([(100, 200)] * 7 + [(85, 200)]) == [rules.PRICE_BELOW_NORMAL]


def test_below_median_boundary_fires():
    assert verdict([(100, 200)] * 7 + [(90, 200)]) == [rules.PRICE_BELOW_NORMAL]


def test_near_basic():
    assert verdict([(100, 100)] * 5 + [(100, 103)] * 3) == [rules.NEAR_BASIC]


def test_near_share_boundary_does_not_fire():
    assert verdict([(100, 200)] * 4 + [(100, 100)] * 4) == [rules.NO_SIGNAL]


def test_no_signal():
    assert verdict(FLAT) == [rules.NO_SIGNAL]


def test_priority_and_extra_findings():
    points = [(100, 150)] * 7 + [(85, 210)]
    assert verdict(points) == [rules.BASIC_RAISED, rules.PRICE_BELOW_NORMAL]


def test_exclusive_codes_take_priority():
    assert verdict([(100, 150)] * 3 + ["not_found"]) == [rules.DELISTED]
    assert verdict([(100, 100)] * 5) == [rules.INSUFFICIENT_DATA]


def test_extra_findings_are_capped():
    t = Thresholds(**{**T.__dict__, "max_extra_findings": 0})
    points = [(100, 150)] * 7 + [(85, 210)]
    assert verdict(points, t) == [rules.BASIC_RAISED]


def test_gaps_are_not_filled():
    points = [(100, 200), (110, 200), "no_run", "not_collected", (130, 200)]
    points = points + [(140, 200), "unavailable", (150, 200), (160, 200), (170, 200)]
    s = series(points)
    f = features.compute(s, s.days[-1].date, T)
    observed = [p[0] for p in points if not isinstance(p, str)]
    assert f.observed_days == len(observed) == 7
    assert f.of_days == len(points)
    assert f.median_price == statistics.median(observed)


def test_window_is_limited_to_window_days():
    s = series([(100, 200)] * 20)
    f = features.compute(s, s.days[-1].date, T)
    assert (f.of_days, f.observed_days) == (14, 14)
    assert f.date_from == START + dt.timedelta(days=6)


def test_days_after_last_run_count_as_no_run():
    s = series([(100, 200)] * 8)
    as_of = s.days[-1].date + dt.timedelta(days=2)
    days = features.window_days(s, as_of, T.window_days)
    assert [d.status for d in days[-2:]] == ["no_run", "no_run"]


def test_basic_raised_on_any_matching_span():
    # 6 -> 7: зачёркнутая +13 % при той же цене; 6 -> 8 рост больше, но и цена +40 %.
    points = [(100, 150)] * 6 + [(100, 170), (140, 220)]
    assert verdict(points)[0] == rules.BASIC_RAISED


def test_codes_follow_spec_priority():
    assert rules.CODES == (
        "DELISTED",
        "INSUFFICIENT_DATA",
        "BASIC_RAISED",
        "BASIC_FOLLOWS_PRICE",
        "PRICE_BELOW_NORMAL",
        "NEAR_BASIC",
        "NO_SIGNAL",
    )


def test_signal_priority_pairs():
    follows_and_below = [(100 + 10 * i, 150 + 15 * i) for i in range(7)] + [(100, 150)]
    assert verdict(follows_and_below)[:2] == [rules.BASIC_FOLLOWS_PRICE, rules.PRICE_BELOW_NORMAL]
    below_and_near = [(100, 100)] * 7 + [(85, 100)]
    assert verdict(below_and_near) == [rules.PRICE_BELOW_NORMAL, rules.NEAR_BASIC]


def test_basic_raise_prefers_shortest_span_on_equal_rise():
    s = series([(100, 150)] * 6 + [(100, 180)] * 2)
    f = features.compute(s, s.days[-1].date, T)
    assert f.basic_raise_from is not None and f.basic_raise_to is not None
    assert (f.basic_raise_to - f.basic_raise_from).days == 1
