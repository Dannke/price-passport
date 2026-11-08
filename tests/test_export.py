"""Экспорт сайта и сообщение в Telegram: без базы и сети."""

from __future__ import annotations

import datetime as dt
import json

import pytest

import card_fixtures
from passport import cli, config, export, notify

CFG = config.load()
AS_OF = dt.date(2026, 10, 26)


def site(tmp_path, titles=False):
    passports = [{**p, "title": "Название"} for p in card_fixtures.fixtures().values()]
    return export.write_site(tmp_path, passports, AS_OF, "-365341", CFG, titles=titles)


def test_site_files_and_index(tmp_path):
    index = site(tmp_path)
    files = sorted(p.name for p in (tmp_path / "p").iterdir())
    assert files == sorted(f"{sku}.json" for sku in index["skus"])
    assert json.loads((tmp_path / "index.json").read_text(encoding="utf-8")) == index
    assert index["snapshot"] == "2026-10-26" and index["config_hash"] == CFG.hash
    assert index["categories"]["cases"]["total"] == len(index["skus"])
    assert [index["skus"][sku][0] for sku in index["examples"]] == list(export.EXAMPLE_CODES)
    assert index["code_order"][0] == "DELISTED" and len(index["code_order"]) == 7
    assert index["period"] == {"from": "2026-10-13", "to": "2026-10-26"}


def test_titles_are_not_published_by_default(tmp_path):
    site(tmp_path)
    for path in (tmp_path / "p").iterdir():
        assert json.loads(path.read_text(encoding="utf-8"))["title"] is None
    site(tmp_path, titles=True)
    path = next((tmp_path / "p").iterdir())
    assert json.loads(path.read_text(encoding="utf-8"))["title"] == "Название"


def test_stale_skus_are_removed(tmp_path):
    (tmp_path / "p").mkdir()
    (tmp_path / "p" / "999.json").write_text("{}", encoding="utf-8")
    site(tmp_path)
    assert not (tmp_path / "p" / "999.json").exists()


def test_export_stops_without_todays_run(monkeypatch, tmp_path):
    monkeypatch.setenv("PG_DSN", "postgresql://unused")
    monkeypatch.setattr(cli, "connect", lambda dsn: type("C", (), {"close": lambda self: None})())
    monkeypatch.setattr(cli, "last_run_day", lambda conn: (AS_OF, AS_OF + dt.timedelta(days=1)))
    assert cli.main(["export", "--out", str(tmp_path)]) == cli.NO_RUN_TODAY
    assert not (tmp_path / "index.json").exists()


def test_notify_without_token_sends_nothing(monkeypatch):
    monkeypatch.delenv("TELEGRAM_BOT_TOKEN", raising=False)
    monkeypatch.delenv("TELEGRAM_CHAT_ID", raising=False)

    def no_network(*args, **kwargs):
        raise AssertionError("сеть не должна вызываться")

    monkeypatch.setattr(notify.urllib.request, "urlopen", no_network)
    assert notify.send("x") is False


@pytest.mark.parametrize("url", [None, "https://example.test"])
def test_summary_text(tmp_path, url):
    text = notify.summary(site(tmp_path), url)
    assert text.startswith("Паспорт цены: опубликован срез 2026-10-26, паспортов 7")
    assert ("https://example.test" in text) == bool(url)


def test_examples_fall_back_when_no_signals(tmp_path):
    only_missing = [
        p for p in card_fixtures.fixtures().values() if p["headline"] in export.NO_EXAMPLE
    ]
    index = export.write_site(tmp_path, only_missing, AS_OF, "-365341", CFG)
    assert index["examples"] and index["categories"]["cases"]["examples"]
