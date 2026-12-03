"""Входы локального процесса подписок. Telegram включается только явно."""

from __future__ import annotations

import argparse
import json
import os
import urllib.error
import urllib.request
from contextlib import closing
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from urllib.parse import urlsplit

from passport.series.db import connect, subscription_source
from passport.subscriptions.state import Fact
from passport.subscriptions.store import Delivery, Result, Store

SITE_ROOT = Path(__file__).resolve().parents[3] / "worker"


class Telegram:
    def __init__(self) -> None:
        token = os.environ.get("PASSPORT_SUBSCRIPTIONS_BOT_TOKEN")
        if not token:
            raise ValueError("Задайте собственный токен подписок PASSPORT_SUBSCRIPTIONS_BOT_TOKEN")
        if token == os.getenv("TELEGRAM_BOT_TOKEN"):
            raise ValueError("Подпискам нужен отдельный бот")
        self.base = f"https://api.telegram.org/bot{token}/"

    def request(self, method: str, payload: dict, timeout: int) -> dict:
        req = urllib.request.Request(
            self.base + method,
            data=json.dumps(payload).encode(),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as response:
                data = json.load(response)
                if isinstance(data, dict):
                    return data
                raise ValueError("Ответ Telegram не подтверждён")
        except urllib.error.HTTPError as error:
            with error:
                response = json.load(error)
                if isinstance(response, dict) and response.get("ok") is False:
                    return response
            raise ValueError("Ответ Telegram не подтверждён") from None

    def send(self, owner: int, body: str) -> Result:
        try:
            response = self.request("sendMessage", {"chat_id": owner, "text": body}, 15)
        except (OSError, ValueError):
            return Result("delivery_unknown")
        if response.get("ok") is True:
            return Result("sent")
        if response.get("error_code") == 429:
            retry = response.get("parameters", {}).get("retry_after", 60)
            return Result("temporary", retry if isinstance(retry, int) else 60)
        if response.get("ok") is False and response.get("error_code") in (400, 401, 403, 404):
            return Result("permanent")
        return Result("delivery_unknown")

    def get_updates(self, offset: int | None) -> list[dict]:
        payload = {"timeout": 25, "allowed_updates": ["message"]}
        if offset is not None:
            payload["offset"] = offset
        try:
            response = self.request("getUpdates", payload, 35)
        except (OSError, ValueError):
            raise ValueError("Не получены обновления Telegram") from None
        if response.get("ok") is not True:
            raise ValueError("Telegram отклонил запрос обновлений")
        return response["result"]


def _fixture_fact(row: dict) -> Fact:
    return Fact(
        row["sku"],
        date.fromisoformat(row["day"]),
        row.get("observation_id"),
        row["region"],
        Decimal(str(row["price"])) if row.get("price") is not None else None,
        row.get("available"),
        row["reason"],
    )


def _path(raw: Path) -> Path:
    path = raw.resolve()
    if path.is_relative_to(SITE_ROOT):
        raise ValueError("Хранилище и журнал подписок должны быть вне worker")
    return path


def _send_file(path: Path, delivery: Delivery) -> Result:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as output:
        output.write(
            json.dumps(
                {"id": delivery.id, "recipient": delivery.owner, "text": delivery.body},
                ensure_ascii=False,
            )
            + "\n"
        )
        output.flush()
        os.fsync(output.fileno())
    return Result("sent")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db", type=Path, required=True)
    parser.add_argument("--url", required=True, help="Адрес опубликованного или тестового паспорта")
    parser.add_argument("--now", type=datetime.fromisoformat, help="Часы для сценария на фикстуре")
    commands = parser.add_subparsers(dest="command", required=True)
    close = commands.add_parser("close-day")
    close.add_argument("--as-of", type=date.fromisoformat, required=True)
    src = close.add_mutually_exclusive_group(required=True)
    src.add_argument("--fixture", type=Path)
    src.add_argument("--region", help="Код WB для чтения PostgreSQL; задайте --region=-365341")
    update = commands.add_parser("local-update")
    update.add_argument("fixture", type=Path)
    send = commands.add_parser("dispatch")
    transport = send.add_mutually_exclusive_group(required=True)
    transport.add_argument("--local", type=Path)
    transport.add_argument("--telegram", action="store_true")
    poll = commands.add_parser("poll")
    poll.add_argument("--once", action="store_true")
    commands.add_parser("status")
    args = parser.parse_args(argv)
    try:
        now = args.now or datetime.now(UTC)
        if now.tzinfo is None or now.utcoffset() is None:
            raise ValueError("Укажите часовой пояс в --now")
        if args.now and (args.command == "poll" or getattr(args, "telegram", False)):
            raise ValueError("Подмена часов доступна только локальному транспорту")
        target = urlsplit(args.url)
        if (
            target.scheme not in ("http", "https")
            or not target.netloc
            or target.query
            or target.fragment
        ):
            raise ValueError("Укажите адрес сайта без параметров запроса")
        store = Store(_path(args.db), args.url)
        if args.command == "close-day":
            if args.fixture:
                content = json.loads(args.fixture.read_text(encoding="utf-8-sig"))
                closed_at = datetime.fromisoformat(content["closed_at"])
                facts = [_fixture_fact(row) for row in content["facts"]]
                products = [tuple(row) for row in content["catalog"]]
            else:
                dsn = os.environ.get("PASSPORT_SUBSCRIPTIONS_DSN")
                if not dsn:
                    raise ValueError("Задайте PASSPORT_SUBSCRIPTIONS_DSN для чтения ряда")
                with closing(connect(dsn)) as connection:
                    connection.set_session(readonly=True, isolation_level="REPEATABLE READ")
                    closed_at, products, rows = subscription_source(
                        connection, args.as_of, args.region
                    )
                facts = [Fact(*row) for row in rows]
            print(f"Событий: {store.close_day(args.as_of, closed_at, now, products, facts)}")
        elif args.command == "local-update":
            response = store.handle(json.loads(args.fixture.read_text(encoding="utf-8-sig")), now)
            if response:
                print(response)
        elif args.command == "dispatch":
            telegram = Telegram() if args.telegram else None
            output = _path(args.local) if args.local else None
            while delivery := store.claim(args.now or datetime.now(UTC)):
                if not store.begin(delivery, args.now or datetime.now(UTC)):
                    continue
                try:
                    if telegram:
                        result = telegram.send(delivery.owner, delivery.body)
                    else:
                        assert output is not None
                        result = _send_file(output, delivery)
                except OSError:
                    result = Result("delivery_unknown")
                store.finish(delivery, result, args.now or datetime.now(UTC))
            print(json.dumps(store.status(), sort_keys=True))
        elif args.command == "status":
            print(json.dumps(store.status(), sort_keys=True))
        else:
            api = Telegram()
            while True:
                updates = api.get_updates(store.offset())
                for item in sorted(updates, key=lambda value: value["update_id"]):
                    if response := store.handle(item, datetime.now(UTC)):
                        api.send(item["message"]["chat"]["id"], response)
                if args.once:
                    break
    except (ValueError, KeyError, OSError) as exc:
        parser.exit(2, f"{exc}\n")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
