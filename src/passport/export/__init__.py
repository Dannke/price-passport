"""Выгрузка публичного сайта: паспорта SKU и индекс для страницы поиска.

Публикуются только производные данные (CLAUDE.md, правило 7). Названия товаров -
только с titles=True: вопрос о названиях открыт (решение 08.11.2026 - пока без них).
"""

from __future__ import annotations

import collections
import datetime as dt
import shutil
from pathlib import Path
from typing import Any

from passport import schema
from passport.engine.model import Config
from passport.engine.passport import SCHEMA_VERSION
from passport.engine.rules import CODES

# Примеры на главной - по одному SKU на код, в порядке приоритета (без «нет данных»).
EXAMPLE_CODES = ("BASIC_RAISED", "BASIC_FOLLOWS_PRICE", "PRICE_BELOW_NORMAL", "NEAR_BASIC")
NO_EXAMPLE = {"DELISTED", "INSUFFICIENT_DATA"}
EXAMPLES_PER_CATEGORY = 3


def _examples(items: list[dict[str, Any]]) -> list[str]:
    """Сначала SKU с выводом; если таких нет (например, мало данных у всех), - любые."""
    ranked = sorted(items, key=lambda p: p["headline"] in NO_EXAMPLE)
    return [p["sku"] for p in ranked[:EXAMPLES_PER_CATEGORY]]


def build_index(
    passports: list[dict[str, Any]], as_of: dt.date, region: str, cfg: Config
) -> dict[str, Any]:
    by_category: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for p in passports:
        by_category[p["category"]].append(p)
    first_by_code: dict[str, str] = {}
    for p in passports:
        first_by_code.setdefault(p["headline"], p["sku"])
    return {
        "schema_version": SCHEMA_VERSION,
        "snapshot": as_of.isoformat(),
        "config_hash": cfg.hash,
        "region": region,
        "codes": cfg.texts.codes,
        # index.json пишется с sort_keys: порядок приоритета кодов передаём списком.
        "code_order": list(CODES),
        "period": {
            "from": min((p["window"]["from"] for p in passports), default=as_of.isoformat()),
            "to": as_of.isoformat(),
        },
        "examples": [first_by_code[c] for c in EXAMPLE_CODES if c in first_by_code]
        or [p["sku"] for p in passports[:EXAMPLES_PER_CATEGORY]],
        "skus": {p["sku"]: [p["headline"], p["category"]] for p in passports},
        "categories": {
            category: {
                "label": cfg.texts.categories.get(category, category),
                "total": len(items),
                "counts": dict(sorted(collections.Counter(p["headline"] for p in items).items())),
                "examples": _examples(items),
            }
            for category, items in sorted(by_category.items())
        },
    }


def write_site(
    out: Path,
    passports: list[dict[str, Any]],
    as_of: dt.date,
    region: str,
    cfg: Config,
    titles: bool = False,
) -> dict[str, Any]:
    """Пишет out/p/<sku>.json и out/index.json; выбывшие SKU из прошлой выгрузки удаляются."""
    public = [p if titles else {**p, "title": None} for p in passports]
    for passport in public:
        schema.validate(passport)
    target = out / "p"
    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    for passport in public:
        (target / f"{passport['sku']}.json").write_text(
            schema.dumps(passport), encoding="utf-8", newline="\n"
        )
    index = build_index(public, as_of, region, cfg)
    (out / "index.json").write_text(schema.dumps(index), encoding="utf-8", newline="\n")
    return index
