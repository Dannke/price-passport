from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from pathlib import Path

from passport.subscriptions.__main__ import main
from passport.subscriptions.state import Fact
from passport.subscriptions.store import Result, Store

SKU = "409934662"
REGION = "-365341"
DAY = date(2026, 11, 22)
AT = datetime(2026, 11, 22, 7, tzinfo=UTC)
URL = "https://passport.example"


def update(n, text, actor=101):
    return {"update_id": n, "message": {"chat": {"type": "private", "id": actor}, "text": text}}


def fact(offset, price=None, available: bool | None = True, outcome="observed"):
    return Fact(
        SKU,
        DAY + timedelta(days=offset),
        str(offset),
        REGION,
        Decimal(price) if price is not None else None,
        available,
        outcome,
    )


def process(store, offset, observation, now=None):
    stamp = AT + timedelta(days=offset)
    return store.close_day(
        DAY + timedelta(days=offset),
        stamp,
        now or stamp,
        [(SKU, REGION, "Учебный смартфон")],
        [observation] if observation else [],
    )


def test_update_transition_redelivery_restart_and_isolation(tmp_path: Path):
    path = tmp_path / "sub.db"
    store = Store(path, URL)
    process(store, 0, fact(0, "1050"))
    assert "1050.00" in (store.handle(update(1, f"/start wb_{SKU}"), AT) or "")
    assert "1000.00" in (store.handle(update(2, f"/below {SKU} 1000"), AT) or "")
    assert store.handle(update(2, f"/below {SKU} 1000"), AT) is None
    assert "нет" in (store.handle(update(3, "/list", 202), AT) or "").lower()
    assert "не найдена" in (store.handle(update(4, "/off 1", 202), AT) or "").lower()
    assert process(store, 1, fact(1, "1000")) == 0
    assert process(store, 2, fact(2, "990")) == 1
    assert process(store, 2, fact(2, "980")) == 0
    store = Store(path, URL)
    delivery = store.claim(AT + timedelta(days=2))
    assert (
        delivery
        and delivery.owner == 101
        and "990.00" in delivery.body
        and str(SKU) in delivery.body
    )
    assert store.begin(delivery, AT + timedelta(days=2))
    assert store.claim(AT + timedelta(days=2)) is None
    store.finish(delivery, Result("sent"), AT + timedelta(days=2))
    assert process(store, 3, fact(3, "970")) == 0
    assert process(store, 4, fact(4, "1010")) == 0
    assert process(store, 5, fact(5, "980")) == 1
    response = store.handle(update(5, "/off 1"), AT + timedelta(days=5))
    assert response and "выключена" in response.lower()
    assert store.claim(AT + timedelta(days=5)) is None


def test_restock_unknown_delivery_after_restart_and_concurrent_claim(tmp_path: Path):
    path = tmp_path / "sub.db"
    store = Store(path, URL)
    process(store, 0, fact(0, available=False, outcome="unavailable"))
    store.handle(update(10, f"/restock {SKU}"), AT)
    assert process(store, 1, fact(1, available=None, outcome="not_found")) == 0
    assert process(store, 2, None) == 0
    assert process(store, 3, fact(3, "990"), AT + timedelta(days=5)) == 1
    check_time = AT + timedelta(days=5)
    with ThreadPoolExecutor(2) as racers:
        claimed = list(racers.map(lambda _: Store(path, URL).claim(check_time), range(2)))
    message = next(item for item in claimed if item is not None)
    assert claimed.count(None) == 1 and "в наличии" in message.body
    assert store.begin(message, check_time)
    assert Store(path, URL).claim(check_time + timedelta(minutes=5)) is None
    assert Store(path, URL).status() == {"delivery_unknown": 1}


def test_catchup_uses_last_slice_and_keeps_history(tmp_path: Path):
    store = Store(tmp_path / "sub.db", URL)
    process(store, 0, fact(0, "1050"))
    store.handle(update(20, f"/below {SKU} 1000"), AT)
    assert (
        store.close_day(
            DAY + timedelta(days=4),
            AT + timedelta(days=4),
            AT + timedelta(days=4),
            [(SKU, REGION, "Учебный смартфон")],
            [fact(1, "990"), fact(2, "1100"), fact(4, "950")],
        )
        == 2
    )
    assert store.status() == {"history": 1, "pending": 1}


def test_first_fact_sets_base_and_stale_event_is_history(tmp_path: Path):
    store = Store(tmp_path / "sub.db", URL)
    process(store, 0, None)
    assert "пока нет" in (store.handle(update(1, f"/below {SKU} 1000"), AT) or "")
    assert process(store, 1, fact(1, "900")) == 0
    assert process(store, 2, fact(2, "1050")) == 0
    assert process(store, 3, fact(3, "980"), AT + timedelta(days=5, seconds=1)) == 1
    assert store.status() == {"history": 1}


def test_reclaim_before_send_and_retry_temporary(tmp_path: Path):
    store = Store(tmp_path / "sub.db", URL)
    process(store, 0, fact(0, "1050"))
    store.handle(update(1, f"/below {SKU} 1000"), AT)
    process(store, 1, fact(1, "990"))
    now = AT + timedelta(days=1)
    lost_claim = store.claim(now)
    assert lost_claim is not None
    recovered = now + timedelta(minutes=3)
    delivery = store.claim(recovered)
    assert delivery and delivery.id == lost_claim.id and delivery.token != lost_claim.token
    assert not store.begin(lost_claim, recovered)
    assert store.begin(delivery, recovered)
    store.finish(delivery, Result("temporary", 60), recovered)
    assert store.claim(recovered + timedelta(seconds=59)) is None
    retry = store.claim(recovered + timedelta(seconds=60))
    assert retry and retry.id == delivery.id
    assert store.begin(retry, recovered + timedelta(seconds=60))
    store.finish(retry, Result("permanent"), recovered + timedelta(seconds=60))
    assert store.status() == {"permanent": 1}


def test_threshold_edit_cancels_pending_and_reinitializes(tmp_path: Path):
    store = Store(tmp_path / "sub.db", URL)
    process(store, 0, fact(0, "1050"))
    store.handle(update(1, f"/below {SKU} 1000"), AT)
    assert process(store, 1, fact(1, "990")) == 1
    change_time = AT + timedelta(days=1)
    response = store.handle(update(2, f"/below {SKU} 995"), change_time)
    assert response and "уже выполнено" in response
    assert store.claim(change_time) is None
    assert process(store, 2, fact(2, "970")) == 0
    assert process(store, 3, fact(3, "995")) == 0
    assert process(store, 4, fact(4, "990")) == 1
    assert store.status() == {"cancelled": 1, "pending": 1}


def test_cli_stock_price_and_local_transport(tmp_path: Path, capsys):
    payload = tmp_path / "input.json"
    outbound = tmp_path / "messages.jsonl"

    def run(now, *args):
        assert (
            main(["--db", str(tmp_path / "sub.db"), "--url", URL, "--now", now.isoformat(), *args])
            == 0
        )

    def close(offset, price):
        now = AT + timedelta(days=offset)
        day = DAY + timedelta(days=offset)
        payload.write_text(
            json.dumps(
                {
                    "closed_at": now.isoformat(),
                    "catalog": [[SKU, REGION, "Учебный смартфон"]],
                    "facts": [
                        {
                            "sku": SKU,
                            "day": day.isoformat(),
                            "observation_id": str(offset),
                            "region": REGION,
                            "price": price,
                            "available": True,
                            "reason": "observed",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        run(now, "close-day", "--as-of", day.isoformat(), "--fixture", str(payload))

    close(0, "1050")
    for update_id, text in enumerate((f"/start wb_{SKU}", f"/below {SKU} 1000"), start=1):
        payload.write_text(json.dumps(update(update_id, text)), encoding="utf-8")
        run(AT, "local-update", str(payload))
    assert "1050.00" in capsys.readouterr().out
    close(1, "990")
    run(AT + timedelta(days=1), "dispatch", "--local", str(outbound))
    run(AT + timedelta(days=1), "dispatch", "--local", str(outbound))
    messages = [json.loads(line) for line in outbound.read_text(encoding="utf-8").splitlines()]
    assert [row["recipient"] for row in messages] == [101]
    assert "990.00" in messages[0]["text"] and "2026-11-23" in messages[0]["text"]
