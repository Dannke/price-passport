"""analytics.sku_daily_wb на синтетике: статусы дней и пропуски без заполнения.

Время в UTC; день считается по Москве (UTC+3), 06:00 UTC = 09:00 МСК.
"""

from __future__ import annotations

import datetime as dt
from decimal import Decimal

import pytest
from psycopg2.extensions import connection

from passport.series.db import apply_views


def query(conn: connection, sql: str) -> list[dict]:
    """Строки запроса словарями {колонка: значение}."""
    with conn, conn.cursor() as cursor:
        cursor.execute(sql)
        assert cursor.description is not None
        names = [column[0] for column in cursor.description]
        return [dict(zip(names, row, strict=True)) for row in cursor.fetchall()]


SEED = """
INSERT INTO sku_panel (marketplace, sku, category, source, sampling_group, first_seen_at) VALUES
    ('wb', 'A', 'cases', 'search', 'top', '2026-10-12 06:00+00'),
    ('wb', 'B', 'cases', 'search', 'top', '2026-10-12 06:00+00'),
    ('wb', 'C', 'phones', 'search', 'tail_random', '2026-10-12 06:00+00'),
    ('wb', 'D', 'phones', 'search', 'tail_random', '2026-10-16 05:00+00'),
    ('ozon', 'OZ1', 'cases', 'search', 'top', '2026-10-12 06:00+00');

INSERT INTO products (marketplace, sku) VALUES
    ('wb', 'A'), ('wb', 'B'), ('wb', 'C'), ('wb', 'D'), ('ozon', 'OZ1');

INSERT INTO parse_runs (run_id, marketplace, kind, sku_source, status, started_at, total_sku) VALUES
    (1, 'wb', 'daily', 'panel', 'partial', '2026-10-13 06:00+00', 3),
    (2, 'wb', 'daily', 'panel', 'partial', '2026-10-14 06:00+00', 3),
    (3, 'wb', 'daily', 'panel', 'partial', '2026-10-16 06:00+00', 4),
    (4, 'wb', 'daily', 'panel', 'failed', '2026-10-16 10:00+00', 2),
    (5, 'wb', 'daily', 'panel', 'interrupted', '2026-10-17 06:00+00', 4),
    (6, 'ozon', 'daily', 'panel', 'success', '2026-10-18 06:00+00', 1);

INSERT INTO price_history
    (marketplace, run_id, sku, collected_at, price, old_price, list_price, is_available) VALUES
    -- 13.10: A дошёл до зачёркнутой (old_price пуст, list_price = price), B и C ниже.
    ('wb', 1, 'A', '2026-10-13 06:01+00', 100, NULL, 100, true),
    ('wb', 1, 'B', '2026-10-13 06:02+00', 50, 90, 90, true),
    ('wb', 1, 'C', '2026-10-13 06:03+00', 70, 80, 80, true),
    -- 14.10: B - not_found, C не собран.
    ('wb', 2, 'A', '2026-10-14 06:01+00', 95, 120, 120, true),
    -- 16.10: два прогона; поздняя ошибка A не перекрывает наблюдение.
    ('wb', 3, 'A', '2026-10-16 06:01+00', 90, 120, 120, true),
    ('wb', 3, 'C', '2026-10-16 06:03+00', 72, 80, 80, true),
    ('wb', 3, 'D', '2026-10-16 06:04+00', 10, 20, 20, true),
    -- 17.10: A без цены (нет в наличии).
    ('wb', 5, 'A', '2026-10-17 06:01+00', NULL, NULL, NULL, false),
    ('ozon', 6, 'OZ1', '2026-10-18 06:01+00', 300, 400, NULL, true);

INSERT INTO parse_errors (marketplace, run_id, sku, occurred_at, error_type) VALUES
    ('wb', 2, 'B', '2026-10-14 06:02+00', 'not_found'),
    ('wb', 4, 'A', '2026-10-16 10:01+00', 'fetch_error'),
    ('wb', 4, 'B', '2026-10-16 10:02+00', 'not_found');
"""


@pytest.fixture
def rows(db: connection) -> dict[tuple[str, str], dict]:
    with db, db.cursor() as cursor:
        cursor.execute(SEED)
    apply_views(db)
    found = query(db, "SELECT * FROM analytics.sku_daily_wb ORDER BY sku, day")
    return {(row["sku"], row["day"].isoformat()): row for row in found}


def statuses(rows: dict[tuple[str, str], dict], sku: str) -> list[str]:
    return [row["day_status"] for (s, _), row in sorted(rows.items()) if s == sku]


def test_one_row_per_panel_sku_and_day(rows):
    days = sorted({day for _, day in rows})
    assert days == [f"2026-10-1{n}" for n in range(3, 8)]
    assert {sku for sku, _ in rows} == {"A", "B", "C", "D"}
    assert len(rows) == 3 * 5 + 2


def test_subscription_price_prefers_later_manual_and_uses_stable_tie(db: connection):
    from passport.series.db import subscription_source

    with db, db.cursor() as cursor:
        cursor.execute(SEED)
        cursor.execute("""
            UPDATE parse_runs SET region = '-365341', finished_at = started_at + interval '10 min'
            WHERE marketplace = 'wb';
            INSERT INTO parse_runs
                (run_id, marketplace, kind, sku_source, status, started_at, finished_at,
                 total_sku, region)
            VALUES
                (7, 'wb', 'manual', 'panel', 'success', '2026-10-13 12:00+00',
                 '2026-10-13 12:10+00', 1, '-365341'),
                (8, 'wb', 'manual', 'panel', 'success', '2026-10-13 12:00+00',
                 '2026-10-13 12:10+00', 1, '-365341');
            INSERT INTO price_history
                (marketplace, run_id, sku, collected_at, price, old_price, list_price, is_available)
            VALUES
                ('wb', 7, 'A', '2026-10-13 12:05+00', 91, NULL, 101, true),
                ('wb', 8, 'A', '2026-10-13 12:05+00', 90, NULL, 101, true);
        """)
    apply_views(db)
    _, _, facts = subscription_source(db, dt.date(2026, 10, 13), "-365341")
    assert next(row[4] for row in facts if row[0] == "A") == Decimal("90.00")
    with db, db.cursor() as cursor:
        cursor.execute("UPDATE parse_runs SET region = '-1' WHERE run_id = 7")
    _, _, facts = subscription_source(db, dt.date(2026, 10, 13), "-365341")
    assert all(row[0] != "A" for row in facts)


def test_statuses_by_day(rows):
    assert statuses(rows, "A") == ["observed", "observed", "no_run", "observed", "unavailable"]
    assert statuses(rows, "B") == ["observed", "not_found", "no_run", "not_found", "not_collected"]
    assert statuses(rows, "C") == [
        "observed",
        "not_collected",
        "no_run",
        "observed",
        "not_collected",
    ]
    assert statuses(rows, "D") == ["observed", "not_collected"]


def test_gaps_are_not_filled(rows):
    for (_, _), row in rows.items():
        if row["day_status"] != "observed":
            assert row["price"] is None and row["list_price"] is None


def test_list_price_kept_when_price_reaches_it(rows):
    row = rows[("A", "2026-10-13")]
    assert row["price"] == row["list_price"] == Decimal("100.00")
    assert row["old_price"] is None


def test_run_reference_explains_gap(rows):
    observed_first_run = rows[("A", "2026-10-16")]
    assert (observed_first_run["run_id"], observed_first_run["run_status"]) == (3, "partial")
    error_later_run = rows[("B", "2026-10-16")]
    assert (error_later_run["run_id"], error_later_run["run_status"]) == (4, "failed")
    interrupted = rows[("C", "2026-10-17")]
    assert (interrupted["run_id"], interrupted["run_status"]) == (5, "interrupted")
    no_run = rows[("A", "2026-10-15")]
    assert (no_run["run_id"], no_run["run_status"]) == (None, None)
    assert rows[("A", "2026-10-16")]["collected_at"] == dt.datetime(
        2026, 10, 16, 6, 1, tzinfo=dt.UTC
    )


def test_load_series_reads_view_until_as_of(db: connection):
    from passport.series.db import load_series

    with db, db.cursor() as cursor:
        cursor.execute(SEED)
        cursor.execute("UPDATE parse_runs SET region = '-365341' WHERE marketplace = 'wb'")
    apply_views(db)
    panel, region = load_series(db, dt.date(2026, 10, 16))
    assert region == "-365341"
    assert [s.sku for s in panel] == ["A", "B", "C", "D"]
    a = panel[0]
    assert [d.date.isoformat() for d in a.days][-1] == "2026-10-16"
    assert [d.status for d in a.days] == ["observed", "observed", "no_run", "observed"]
    assert a.days[0].price == a.days[0].basic == 100.0
