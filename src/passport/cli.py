"""python -m passport build | export | notify - паспорта, публичный сайт, сообщение в Telegram.

build  --as-of YYYY-MM-DD --out DIR      паспорта всех SKU среза (с названиями, для разбора)
export [--as-of YYYY-MM-DD] --out SITE   сайт: SITE/p/<sku>.json и SITE/index.json
notify TEXT | --summary SITE/index.json  сообщение в Telegram (TELEGRAM_* из .env)
"""

from __future__ import annotations

import argparse
import collections
import datetime as dt
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from passport import config, export, notify, schema
from passport.engine.passport import build_all
from passport.series.db import connect, last_run_day, load_series

# Последний день настроечного среза (CLAUDE.md, правило 6): позже - только после тега.
TUNING_UNTIL = dt.date(2026, 10, 30)
FROZEN_TAG = "thresholds-frozen"
# Код возврата export, когда сегодняшнего прогона WB ещё нет: сайт не трогаем.
NO_RUN_TODAY = 3


def _frozen() -> bool:
    out = subprocess.run(
        ["git", "tag", "--list", FROZEN_TAG],
        capture_output=True,
        text=True,
        cwd=config.CONFIG_DIR.parent,
        check=False,
    )
    return out.stdout.strip() == FROZEN_TAG


def _passports(dsn: str, as_of: dt.date) -> tuple[list[dict[str, Any]], str, config.Config]:
    conn = connect(dsn)
    try:
        panel, region = load_series(conn, as_of)
    finally:
        conn.close()
    cfg = config.load()
    return build_all(panel, as_of, region, cfg), region, cfg


def _print_counts(passports: list[dict[str, Any]], as_of: dt.date, cfg: config.Config) -> None:
    counts = collections.Counter(p["headline"] for p in passports)
    print(f"паспортов: {len(passports)}, срез {as_of}, конфиг {cfg.hash}")
    for code, count in sorted(counts.items()):
        print(f"  {code}: {count}")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m passport")
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("build", help="паспорта всех SKU панели WB на дату среза")
    build.add_argument("--as-of", type=dt.date.fromisoformat, required=True)
    build.add_argument("--out", type=Path, required=True)
    exp = sub.add_parser("export", help="публичный сайт: паспорта и индекс")
    exp.add_argument("--as-of", type=dt.date.fromisoformat)
    exp.add_argument("--out", type=Path, required=True)
    exp.add_argument("--titles", action="store_true", help="публиковать названия товаров")
    ntf = sub.add_parser("notify", help="сообщение в Telegram")
    ntf.add_argument("text", nargs="?")
    ntf.add_argument("--summary", type=Path, help="итог по index.json выгрузки")
    args = parser.parse_args(argv)

    load_dotenv()
    if args.command == "notify":
        if args.summary:
            index = json.loads(args.summary.read_text(encoding="utf-8"))
            text = notify.summary(index, os.getenv("SITE_URL"))
        else:
            text = args.text or ""
        sent = notify.send(text)
        print("отправлено в Telegram" if sent else "Telegram не настроен (TELEGRAM_* в .env)")
        return 0

    dsn = os.getenv("PG_DSN")
    if not dsn:
        print("PG_DSN не задан (.env)", file=sys.stderr)
        return 2
    as_of = args.as_of
    if as_of is None:
        conn = connect(dsn)
        try:
            last, today = last_run_day(conn)
        finally:
            conn.close()
        if last != today:
            print(f"Сегодня ({today}) прогона WB ещё нет, последний - {last}.", file=sys.stderr)
            return NO_RUN_TODAY
        as_of = today
    if as_of > TUNING_UNTIL and not _frozen():
        print(
            f"Срез после {TUNING_UNTIL} - проверочный: сначала тег {FROZEN_TAG}.", file=sys.stderr
        )
        return 2

    passports, region, cfg = _passports(dsn, as_of)
    if args.command == "export":
        export.write_site(args.out, passports, as_of, region, cfg, titles=args.titles)
    else:
        args.out.mkdir(parents=True, exist_ok=True)
        for passport in passports:
            schema.validate(passport)
            (args.out / f"{passport['sku']}.json").write_text(
                schema.dumps(passport), encoding="utf-8", newline="\n"
            )
    _print_counts(passports, as_of, cfg)
    return 0
