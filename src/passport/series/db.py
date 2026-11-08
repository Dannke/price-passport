"""Доступ к базе price_panel: единственное место проекта с SQL."""

from __future__ import annotations

from pathlib import Path

import psycopg2
from psycopg2.extensions import connection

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
