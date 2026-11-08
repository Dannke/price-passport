"""python -m passport.series apply - применить sql/*.sql к базе из PG_DSN (.env)."""

from __future__ import annotations

import os
import sys

from dotenv import load_dotenv

from passport.series.db import apply_views, connect


def main(argv: list[str]) -> int:
    if argv != ["apply"]:
        print("Использование: python -m passport.series apply", file=sys.stderr)
        return 2
    load_dotenv()
    dsn = os.getenv("PG_DSN")
    if not dsn:
        print("PG_DSN не задан (.env)", file=sys.stderr)
        return 2
    conn = connect(dsn)
    try:
        for name in apply_views(conn):
            print("применён", name)
    finally:
        conn.close()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
