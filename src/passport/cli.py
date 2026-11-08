"""python -m passport build --as-of YYYY-MM-DD --out DIR - паспорта всех SKU среза."""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import os
import subprocess
import sys
from pathlib import Path

from dotenv import load_dotenv

from passport import config, schema
from passport.engine.passport import build_all
from passport.series.db import connect, load_series

# Последний день настроечного среза (CLAUDE.md, правило 6): позже - только после тега.
TUNING_UNTIL = dt.date(2026, 10, 30)
FROZEN_TAG = "thresholds-frozen"


def _frozen() -> bool:
    out = subprocess.run(
        ["git", "tag", "--list", FROZEN_TAG],
        capture_output=True,
        text=True,
        cwd=config.CONFIG_DIR.parent,
        check=False,
    )
    return out.stdout.strip() == FROZEN_TAG


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m passport")
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("build", help="паспорта всех SKU панели WB на дату среза")
    build.add_argument("--as-of", type=dt.date.fromisoformat, required=True)
    build.add_argument("--out", type=Path, required=True)
    args = parser.parse_args(argv)

    if args.as_of > TUNING_UNTIL and not _frozen():
        print(
            f"Срез после {TUNING_UNTIL} - проверочный: сначала тег {FROZEN_TAG}.",
            file=sys.stderr,
        )
        return 2
    load_dotenv()
    dsn = os.getenv("PG_DSN")
    if not dsn:
        print("PG_DSN не задан (.env)", file=sys.stderr)
        return 2
    conn = connect(dsn)
    try:
        panel, region = load_series(conn, args.as_of)
    finally:
        conn.close()

    cfg = config.load()
    passports = build_all(panel, args.as_of, region, cfg)
    args.out.mkdir(parents=True, exist_ok=True)
    for passport in passports:
        schema.validate(passport)
        (args.out / "{}.json".format(passport["sku"])).write_text(
            schema.dumps(passport), encoding="utf-8", newline="\n"
        )
    counts = collections.Counter(p["headline"] for p in passports)
    print(f"паспортов: {len(passports)}, срез {args.as_of}, конфиг {cfg.hash}")
    for code, count in sorted(counts.items()):
        print(f"  {code}: {count}")
    return 0
