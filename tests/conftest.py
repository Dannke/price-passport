"""Фикстуры тестовой базы для SQL-представлений.

Тесты с базой идут только при TEST_PG_DSN, имя базы которого содержит "test":
фикстура пересоздаёт схемы public и analytics. На боевую ozon не пойдёт.
Схема public собирается миграциями price_panel (только чтение файлов соседнего
репозитория, PRICE_PANEL_DIR, по умолчанию ../ozon-parser).
"""

from __future__ import annotations

import os
import urllib.parse
from collections.abc import Iterator
from pathlib import Path

import pytest
from dotenv import load_dotenv
from psycopg2.extensions import connection

from passport.series.db import connect

ROOT = Path(__file__).resolve().parents[1]
load_dotenv(ROOT / ".env")


def _migrations_dir() -> Path:
    panel = Path(os.getenv("PRICE_PANEL_DIR") or ROOT.parent / "ozon-parser")
    return panel / "price_panel" / "infra" / "migrations"


@pytest.fixture
def db() -> Iterator[connection]:
    """Пустая схема price_panel на тестовой базе; seed - вызывающему, потом apply_views."""
    dsn = os.getenv("TEST_PG_DSN", "")
    if not dsn:
        pytest.skip("TEST_PG_DSN не задан")
    if "test" not in urllib.parse.urlsplit(dsn).path:
        pytest.skip("TEST_PG_DSN должен указывать на тестовую базу (имя содержит 'test')")
    migrations = sorted(_migrations_dir().glob("*.sql"))
    if not migrations:
        pytest.skip(f"миграции price_panel не найдены: {_migrations_dir()}")
    conn = connect(dsn)
    with conn, conn.cursor() as cursor:
        cursor.execute(
            "DROP SCHEMA IF EXISTS analytics CASCADE; DROP SCHEMA public CASCADE;"
            " CREATE SCHEMA public; CREATE SCHEMA analytics"
        )
        for path in migrations:
            cursor.execute(path.read_text(encoding="utf-8"))
    yield conn
    conn.close()
