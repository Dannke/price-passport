"""Контекст категории: положение глубины разрыва товара среди SKU его категории."""

from __future__ import annotations

from collections import defaultdict


def gap_percentiles(gaps: dict[str, tuple[str, float | None]]) -> dict[str, int | None]:
    """{sku: (категория, глубина разрыва)} -> {sku: перцентиль 0-100 или None}.

    Перцентиль - доля SKU категории с глубиной не больше, чем у товара; SKU без
    глубины (мало данных) в сравнении не участвуют и получают None.
    """
    by_category: dict[str, list[float]] = defaultdict(list)
    for category, gap in gaps.values():
        if gap is not None:
            by_category[category].append(gap)
    result: dict[str, int | None] = {}
    for sku in sorted(gaps):
        category, gap = gaps[sku]
        if gap is None:
            result[sku] = None
            continue
        peers = by_category[category]
        result[sku] = round(100 * sum(1 for other in peers if other <= gap) / len(peers))
    return result
