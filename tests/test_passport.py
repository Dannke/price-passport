"""Паспорт: схема, детерминизм, тексты из конфига, контекст категории."""

from __future__ import annotations

import copy
import datetime as dt
import re
from pathlib import Path

import jsonschema
import pytest

from passport import config, schema
from passport.engine.context import gap_percentiles
from passport.engine.passport import build_all, fmt_pct, plural
from tests_support import FLAT, series

ROOT = Path(__file__).resolve().parents[1]
CFG = config.load()
WORDS = CFG.texts.words


def passports() -> list[dict]:
    panel = [
        series(FLAT, "1"),
        series([(100, 150)] * 7 + [(85, 210)], "2"),
        series([(100, 150)] * 3 + ["not_found"], "3"),
        series([(100, 100)] * 4, "4"),
        series([(100 + 10 * i, 150 + 15 * i) for i in range(8)], "5"),
        series([(100, 100)] * 5 + [(100, 103)] * 3, "6"),
    ]
    as_of = max(s.days[-1].date for s in panel)
    return build_all(panel, as_of, "-365341", CFG)


def test_passports_match_schema():
    for passport in passports():
        schema.validate(passport)


def test_extra_field_is_rejected():
    passport = passports()[0]
    for path in ([], ["window"], ["features"], ["series", 0], ["findings", 0]):
        broken = copy.deepcopy(passport)
        target = broken
        for key in path:
            target = target[key]
        target["raw_payload"] = "x"
        with pytest.raises(jsonschema.ValidationError):
            schema.validate(broken)


def test_output_is_deterministic():
    assert [schema.dumps(p) for p in passports()] == [schema.dumps(p) for p in passports()]


def test_every_code_text_formats_and_carries_caption():
    by_sku = {p["sku"]: p for p in passports()}
    assert by_sku["2"]["headline"] == "BASIC_RAISED"
    assert by_sku["2"]["findings"][0]["text"].startswith("Зачёркнутая цена выросла на 40")
    assert by_sku["3"]["findings"][0]["text"] == "Товар недоступен с 16.10.2026"
    assert by_sku["4"]["findings"][0]["text"] == "Мало данных: 4 из 8 дней"
    caption = by_sku["1"]["caption"]
    assert caption == (
        "по наблюдениям 13.10.2026–20.10.2026, 8 из 8 дней, панель WB, регион -365341"
        " · не оценка продавца"
    )


def test_templates_cover_all_codes_and_caption_has_facts():
    from passport.engine.rules import CODES

    assert set(CFG.texts.findings) == set(CODES)
    for part in (
        "{observed_days} из {of_days}",
        "{date_from}–{date_to}",
        "панель WB",
        "не оценка продавца",
    ):
        assert part in CFG.texts.caption


def test_gap_percentile_within_category():
    gaps = {"a": ("x", 0.1), "b": ("x", 0.5), "c": ("x", None), "d": ("y", 0.9)}
    assert gap_percentiles(gaps) == {"a": 50, "b": 100, "c": None, "d": 100}


def test_plural_and_percent_format():
    assert [plural(n, WORDS["day"]) for n in (1, 2, 5, 11, 21, 22)] == [
        "день",
        "дня",
        "дней",
        "дней",
        "день",
        "дня",
    ]
    assert fmt_pct(0.125) == "13 %"
    assert fmt_pct(-0.03, signed=True) == "−3 %"
    assert fmt_pct(0.0, signed=True) == "0 %"


def test_config_hash_ignores_line_endings(tmp_path):
    for name in config.FILES:
        text = (config.CONFIG_DIR / name).read_bytes().replace(b"\r\n", b"\n")
        (tmp_path / name).write_bytes(text.replace(b"\n", b"\r\n"))
    assert config.config_hash(tmp_path) == CFG.hash


# Слова собраны из кодов символов, чтобы их не было в тексте самого теста.
BANNED = [
    "".join(map(chr, codes))
    for codes in (
        (1092, 1077, 1081, 1082),
        (1086, 1073, 1084, 1072, 1085),
        (1085, 1072, 1082, 1088, 1091, 1090, 1082),
    )
]
ALLOWED = {ROOT / ".claude" / "CLAUDE.md", ROOT / "docs" / "SPEC.md"}


def test_banned_words_absent():
    pattern = re.compile("|".join(BANNED), re.IGNORECASE)
    skip_dirs = {
        ".git",
        ".venv",
        "out",
        "exploration",
        ".pytest_cache",
        ".ruff_cache",
        "node_modules",
        "site",
        ".wrangler",
    }
    for path in ROOT.rglob("*"):
        if not path.is_file() or skip_dirs & set(path.relative_to(ROOT).parts):
            continue
        if path in ALLOWED or path.parent.name == "agents":
            continue
        if path.suffix not in {
            ".py",
            ".md",
            ".yaml",
            ".json",
            ".sql",
            ".toml",
            ".ts",
            ".svg",
            ".js",
            ".html",
            ".css",
        }:
            continue
        assert not pattern.search(path.read_text(encoding="utf-8")), path


def test_window_dates_in_passport():
    p = passports()[0]
    assert p["window"]["to"] == p["data_version"]["snapshot"] == dt.date(2026, 10, 20).isoformat()


def test_card_fixtures_are_current():
    import card_fixtures

    for name, passport in card_fixtures.fixtures().items():
        path = card_fixtures.FIXTURES / f"{name}.json"
        assert path.read_text(encoding="utf-8") == schema.dumps(passport), (
            f"{path} устарел: python tests/card_fixtures.py"
        )
