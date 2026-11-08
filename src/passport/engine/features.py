"""Признаки окна наблюдений: чистые функции над дневным рядом.

Считается только по дням со статусом observed; пропуски ничем не заполняются.
"""

from __future__ import annotations

import datetime as dt
import statistics
from dataclasses import dataclass

from passport.engine.model import NOT_FOUND, OBSERVED, UNPROCESSED, Day, SkuSeries, Thresholds

# Точность признаков: сравнение с порогом не зависит от шума плавающей точки.
DIGITS = 6


@dataclass(frozen=True)
class Features:
    date_from: dt.date
    date_to: dt.date
    observed_days: int
    of_days: int
    delisted_since: dt.date | None
    near_days: int | None
    near_share: float | None
    gap_depth: float | None
    gap_spread: float | None
    follow_corr: float | None
    price_levels: int
    basic_raise_pct: float | None
    basic_raise_from: dt.date | None
    basic_raise_to: dt.date | None
    price_change_pct: float | None
    last_price: float | None
    median_price: float | None
    below_median: float | None


def window_bounds(series: SkuSeries, as_of: dt.date, window_days: int) -> tuple[dt.date, dt.date]:
    """Окно - window_days календарных дней по as_of, но не раньше первого дня SKU в ряду."""
    start = as_of - dt.timedelta(days=window_days - 1)
    if series.days:
        start = max(start, series.days[0].date)
    return start, as_of


def window_days(series: SkuSeries, as_of: dt.date, window: int) -> list[Day]:
    """Все календарные дни окна; дня нет в ряду - он после последнего прогона, это no_run."""
    start, end = window_bounds(series, as_of, window)
    by_date = {day.date: day for day in series.days}
    count = (end - start).days + 1
    dates = [start + dt.timedelta(days=offset) for offset in range(count)]
    return [by_date.get(date, Day(date, "no_run", None, None)) for date in dates]


def delisted_since(series: SkuSeries, as_of: dt.date) -> dt.date | None:
    """Начало хвостовой серии not_found, если последний обработанный день - not_found."""
    processed = [d for d in series.days if d.date <= as_of and d.status not in UNPROCESSED]
    since = None
    for day in reversed(processed):
        if day.status != NOT_FOUND:
            break
        since = day.date
    return since


def _round(value: float) -> float:
    return round(value, DIGITS)


def _basic_raise(observed: list[Day], t: Thresholds) -> tuple[float, Day, Day] | None:
    """Отрезок не длиннее K дней с наибольшим ростом зачёркнутой.

    Сначала среди отрезков, где рост ≥ R, а цена изменилась не больше доли
    price_share_max от него (SPEC: подходит любой такой отрезок); нет таких -
    среди всех, чтобы признак был виден в «Как считали». При равном росте -
    самый короткий отрезок: «за 1 день» точнее, чем «за 3 дня» с тем же ростом.
    """

    def better(rise: float, first: Day, second: Day, best: tuple[float, Day, Day] | None) -> bool:
        if best is None or rise != best[0]:
            return best is None or rise > best[0]
        return (second.date - first.date) < (best[2].date - best[1].date)

    best = best_matching = None
    for i, first in enumerate(observed):
        for second in observed[i + 1 :]:
            if (second.date - first.date).days > t.basic_raise_days:
                break
            assert first.basic and second.basic and first.price and second.price
            rise = _round(second.basic / first.basic - 1)
            price_change = _round(second.price / first.price - 1)
            if better(rise, first, second, best):
                best = (rise, first, second)
            matches = rise >= t.basic_raise_min and abs(price_change) <= t.price_share_max * rise
            if matches and better(rise, first, second, best_matching):
                best_matching = (rise, first, second)
    return best_matching or best


def compute(series: SkuSeries, as_of: dt.date, t: Thresholds) -> Features:
    days = window_days(series, as_of, t.window_days)
    observed = [d for d in days if d.status == OBSERVED and d.price and d.basic]
    prices = [d.price for d in observed if d.price is not None]
    basics = [d.basic for d in observed if d.basic is not None]
    ratios = [p / b for p, b in zip(prices, basics, strict=True)]
    gaps = [1 - r for r in ratios]

    near_days = sum(1 for r in ratios if _round(r) >= t.near_ratio) if ratios else None
    follow = None
    if len(set(prices)) >= 2 and len(set(basics)) >= 2:
        follow = _round(statistics.correlation(prices, basics))
    raise_ = _basic_raise(observed, t)
    median_price = statistics.median(prices) if prices else None
    last_price = prices[-1] if prices else None

    return Features(
        date_from=days[0].date,
        date_to=days[-1].date,
        observed_days=len(observed),
        of_days=len(days),
        delisted_since=delisted_since(series, as_of),
        near_days=near_days,
        near_share=_round(near_days / len(ratios)) if near_days is not None else None,
        gap_depth=_round(statistics.median(gaps)) if gaps else None,
        gap_spread=_round(max(gaps) - min(gaps)) if gaps else None,
        follow_corr=follow,
        price_levels=len(set(prices)),
        basic_raise_pct=raise_[0] if raise_ else None,
        basic_raise_from=raise_[1].date if raise_ else None,
        basic_raise_to=raise_[2].date if raise_ else None,
        price_change_pct=(
            _round(raise_[2].price / raise_[1].price - 1)
            if raise_ and raise_[1].price and raise_[2].price
            else None
        ),
        last_price=last_price,
        median_price=median_price,
        below_median=(
            _round(1 - last_price / median_price) if last_price and median_price else None
        ),
    )
