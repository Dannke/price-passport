"""Синтетические паспорта для снимочных тестов карточки (worker/test/fixtures).

Паспорта строит движок, поэтому фикстуры всегда соответствуют схеме и текстам.
Обновить после изменения движка или config/: python tests/card_fixtures.py
"""

from __future__ import annotations

import datetime as dt
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
FIXTURES = ROOT / "worker" / "test" / "fixtures"
sys.path.insert(0, str(Path(__file__).parent))

from passport import config, schema  # noqa: E402
from passport.engine.passport import build_all  # noqa: E402
from tests_support import Point, series  # noqa: E402

GAPS: list[Point] = ["no_run", "no_run", "no_run"]

# Имя фикстуры -> ряд (13.10.2026 и дальше). Цены порядка реальных на WB.
SERIES: dict[str, list[Point]] = {
    "no_signal": [(1490.0, 2990.0)] * 14,
    "insufficient_data": [(1490.0, 2990.0)] * 4 + ["not_collected"] + GAPS + ["no_run"] * 6,
    "delisted": [(5290.0, 8990.0)] * 8 + ["not_found"] * 6,
    "basic_raised": [(1290.0, 2490.0)] * 7 + [(1290.0, 2990.0)] * 2 + GAPS + [(1190.0, 3190.0)] * 2,
    "basic_follows_price": [(18990.0 + 500 * i, 37980.0 + 1000 * i) for i in range(10)]
    + ["no_run", "not_collected", (24990.0, 49980.0), (23990.0, 47980.0)],
    "price_below_normal": [(890.0, 1990.0)] * 9 + GAPS + [(890.0, 1990.0), (690.0, 1990.0)],
    "near_basic": [(349.0, 349.0)] * 8 + ["unavailable", (349.0, 359.0)] + [(349.0, 349.0)] * 4,
}


def fixtures() -> dict[str, dict[str, Any]]:
    panel = [series(points, sku=str(100000 + i)) for i, points in enumerate(SERIES.values())]
    as_of = dt.date(2026, 10, 13) + dt.timedelta(days=13)
    built = build_all(panel, as_of, "-365341", config.load())
    by_sku = {p["sku"]: p for p in built}
    return {name: by_sku[s.sku] for name, s in zip(SERIES, panel, strict=True)}


def main() -> None:
    FIXTURES.mkdir(parents=True, exist_ok=True)
    for name, passport in fixtures().items():
        schema.validate(passport)
        (FIXTURES / f"{name}.json").write_text(
            schema.dumps(passport), encoding="utf-8", newline="\n"
        )
        print(name, passport["headline"])


if __name__ == "__main__":
    main()
