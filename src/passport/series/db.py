"""Доступ к базе price_panel: единственное место проекта с SQL."""

from __future__ import annotations

import datetime as dt
import itertools
from decimal import Decimal
from pathlib import Path

import psycopg2
from psycopg2.extensions import connection

from passport.engine.model import Day, SkuSeries

# sql/ лежит в корне репозитория: src/passport/series/db.py -> parents[3].
SQL_DIR = Path(__file__).resolve().parents[3] / "sql"


def connect(dsn: str) -> connection:
    return psycopg2.connect(dsn)


def apply_views(conn: connection) -> list[str]:
    """Создаёт или обновляет представления схемы analytics из sql/*.sql одной транзакцией."""
    files = sorted(SQL_DIR.glob("*.sql"))
    with conn, conn.cursor() as cursor:
        for path in files:
            cursor.execute(path.read_text(encoding="utf-8"))
    return [path.name for path in files]


SERIES_SQL = """
SELECT d.sku, d.category, p.title, d.day, d.day_status, d.price, d.list_price
FROM analytics.sku_daily_wb d
LEFT JOIN public.products p ON p.marketplace = 'wb' AND p.sku = d.sku
WHERE d.day <= %s
ORDER BY d.sku, d.day
"""

REGION_SQL = """
SELECT region FROM public.parse_runs
WHERE marketplace = 'wb' AND (started_at AT TIME ZONE 'Europe/Moscow')::date <= %s
ORDER BY started_at DESC
LIMIT 1
"""


def _num(value: Decimal | None) -> float | None:
    return float(value) if value is not None else None


def load_series(conn: connection, as_of: dt.date) -> tuple[list[SkuSeries], str]:
    """Дневные ряды SKU панели WB по as_of включительно и регион последнего прогона."""
    with conn, conn.cursor() as cursor:
        cursor.execute(SERIES_SQL, (as_of,))
        rows = cursor.fetchall()
        cursor.execute(REGION_SQL, (as_of,))
        region_row = cursor.fetchone()
    panel = []
    for sku, group in itertools.groupby(rows, key=lambda row: row[0]):
        group = list(group)
        days = tuple(Day(row[3], row[4], _num(row[5]), _num(row[6])) for row in group)
        panel.append(SkuSeries(sku, group[0][1], group[0][2], days))
    return panel, (region_row[0] or "") if region_row else ""


LAST_RUN_SQL = """
SELECT max((started_at AT TIME ZONE 'Europe/Moscow')::date),
       (now() AT TIME ZONE 'Europe/Moscow')::date
FROM public.parse_runs
-- Идущий прогон не считаем: публикация в это время взяла бы недособранный день.
WHERE marketplace = 'wb' AND status <> 'running'
"""


def last_run_day(conn: connection) -> tuple[dt.date | None, dt.date]:
    """День последнего завершённого прогона WB и сегодняшний день, оба по Москве (часы базы)."""
    with conn, conn.cursor() as cursor:
        cursor.execute(LAST_RUN_SQL)
        row = cursor.fetchone()
    assert row is not None  # агрегат без GROUP BY всегда возвращает строку
    return row[0], row[1]


def subscription_source(
    conn: connection, as_of: dt.date, region: str
) -> tuple[dt.datetime, list, list]:
    """Закрытый срез из ряда паспорта, обычная цена остаётся NUMERIC."""
    with conn, conn.cursor() as cursor:
        cursor.execute(
            """
            SELECT max(finished_at) FILTER (WHERE region = %s), bool_or(status = 'running')
            FROM public.parse_runs
            WHERE marketplace = 'wb' AND (started_at AT TIME ZONE 'Europe/Moscow')::date = %s
        """,
            (region, as_of),
        )
        head = cursor.fetchone()
        if head is None or head[0] is None or head[1]:
            raise ValueError("Для даты и региона нужен завершённый срез WB")
        cursor.execute(
            """
            SELECT panel.sku, %s, coalesce(p.title, 'Артикул ' || panel.sku)
            FROM public.sku_panel AS panel
            LEFT JOIN public.products AS p USING (marketplace, sku)
            WHERE panel.marketplace = 'wb'
                AND (panel.first_seen_at AT TIME ZONE 'Europe/Moscow')::date <= %s
                AND (panel.deactivated_at IS NULL
                     OR (panel.deactivated_at AT TIME ZONE 'Europe/Moscow')::date > %s)
            ORDER BY panel.sku
        """,
            (region, as_of, as_of),
        )
        catalog = cursor.fetchall()
        cursor.execute(
            """
            SELECT sku, day, observation_id::text, %s, price, is_available, day_status
            FROM analytics.sku_daily_wb
            WHERE day <= %s AND (region_status = 'known' AND region = %s OR observation_id IS NULL)
            ORDER BY day, sku
        """,
            (region, as_of, region),
        )
        return head[0], catalog, cursor.fetchall()
