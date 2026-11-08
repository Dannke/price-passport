"""Синтетические ряды для тестов движка и паспорта."""

from __future__ import annotations

import datetime as dt
from collections.abc import Sequence

from passport.engine.model import Day, SkuSeries

START = dt.date(2026, 10, 13)

Point = tuple[float, float] | str  # (цена, зачёркнутая) или статус дня без цены


def series(points: Sequence[Point], sku: str = "1") -> SkuSeries:
    days = []
    for offset, point in enumerate(points):
        date = START + dt.timedelta(days=offset)
        if isinstance(point, str):
            days.append(Day(date, point, None, None))
        else:
            days.append(Day(date, "observed", point[0], point[1]))
    return SkuSeries(sku, "cases", None, tuple(days))


FLAT: list[Point] = [(100.0, 200.0)] * 8
