"""SQLite, обработка команд и очередь подписок WB."""

from __future__ import annotations

import re
import sqlite3
import uuid
from collections.abc import Iterable, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

from passport.subscriptions.state import Fact, signal, transition

FRESH_SECONDS = 48 * 3600
LEASE_SECONDS = 120
MAX_ATTEMPTS = 3
DEFAULT_RETRY_SECONDS = 60
SKU = re.compile(r"[0-9]{4,12}")
AMOUNT = re.compile(r"[0-9]{1,9}(?:[.,][0-9]{1,2})?")
MSK = ZoneInfo("Europe/Moscow")

SCHEMA = """
CREATE TABLE IF NOT EXISTS progress (
    id INTEGER PRIMARY KEY CHECK (id = 1), day TEXT NOT NULL, closed_at REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS handled_updates (id INTEGER PRIMARY KEY);
CREATE TABLE IF NOT EXISTS catalog (
    sku TEXT NOT NULL, region TEXT NOT NULL, title TEXT NOT NULL,
    PRIMARY KEY (sku, region)
);
CREATE TABLE IF NOT EXISTS facts (
    sku TEXT NOT NULL, day TEXT NOT NULL, region TEXT NOT NULL, observation_id TEXT,
    price TEXT, available INTEGER, reason TEXT NOT NULL,
    PRIMARY KEY (sku, day, region)
);
CREATE TABLE IF NOT EXISTS subscriptions (
    id INTEGER PRIMARY KEY, owner INTEGER NOT NULL, sku TEXT NOT NULL, region TEXT NOT NULL,
    kind TEXT NOT NULL, threshold INTEGER, version INTEGER NOT NULL, active INTEGER NOT NULL,
    activated_day TEXT NOT NULL, state INTEGER,
    UNIQUE (owner, sku, region, kind)
);
CREATE TABLE IF NOT EXISTS outbox (
    id INTEGER PRIMARY KEY, subscription INTEGER NOT NULL REFERENCES subscriptions(id),
    version INTEGER NOT NULL, kind TEXT NOT NULL, day TEXT NOT NULL,
    observation_id TEXT NOT NULL, body TEXT NOT NULL, state TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0, due REAL NOT NULL, lease REAL, token TEXT,
    UNIQUE (subscription, version, kind, day)
);
"""


@dataclass(frozen=True)
class Result:
    state: str
    retry_after: int = DEFAULT_RETRY_SECONDS


@dataclass(frozen=True)
class Delivery:
    id: int
    owner: int
    body: str
    token: str


def _fact(row: sqlite3.Row) -> Fact:
    return Fact(
        row["sku"],
        date.fromisoformat(row["day"]),
        row["observation_id"],
        row["region"],
        Decimal(row["price"]) if row["price"] is not None else None,
        bool(row["available"]) if row["available"] is not None else None,
        row["reason"],
    )


def _stamp(value: datetime) -> float:
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError("Часы среза и обработки должны содержать часовой пояс")
    return value.timestamp()


def _condition(kind: str, threshold: int | None) -> str:
    if kind == "below" and threshold is not None:
        return f"цена строго ниже {Decimal(threshold) / 100:.2f} ₽"
    return "снова в наличии с ценой"


class Store:
    def __init__(self, path: Path, url: str) -> None:
        self.path = path
        self.url = url.rstrip("/")
        path.parent.mkdir(parents=True, exist_ok=True)
        with self.transaction(write=False) as con:
            con.executescript(SCHEMA)

    @contextmanager
    def transaction(self, *, write: bool = True) -> Iterator[sqlite3.Connection]:
        con = sqlite3.connect(self.path, timeout=15)
        con.row_factory = sqlite3.Row
        try:
            with con:
                if write:
                    con.execute("BEGIN IMMEDIATE")
                yield con
        finally:
            con.close()

    def offset(self) -> int | None:
        with self.transaction(write=False) as con:
            return con.execute("SELECT max(id) + 1 FROM handled_updates").fetchone()[0]

    def handle(self, update: dict, now: datetime) -> str | None:
        with self.transaction() as con:
            inserted = con.execute(
                "INSERT OR IGNORE INTO handled_updates VALUES (?)", (int(update["update_id"]),)
            )
            if not inserted.rowcount:
                return None
            message = update.get("message", {})
            chat = message.get("chat", {})
            if chat.get("type") != "private" or not isinstance(message.get("text"), str):
                return None
            owner = int(chat["id"])
            tokens = message["text"].split()
            if not tokens:
                return None
            return self._command(con, owner, tokens, now.astimezone(MSK).date())

    def _command(self, con: sqlite3.Connection, owner: int, tokens: list[str], today: date) -> str:
        command, *args = tokens
        if command == "/list":
            rows = con.execute(
                """
                SELECT * FROM subscriptions WHERE owner = ? AND active = 1 ORDER BY id
            """,
                (owner,),
            ).fetchall()
            return (
                "\n".join(
                    f"{r['id']}. WB {r['sku']} · {r['region']} · "
                    f"{_condition(r['kind'], r['threshold'])}"
                    for r in rows
                )
                or "Подписок нет."
            )
        if command == "/off" and len(args) == 1 and re.fullmatch(r"[0-9]{1,18}", args[0]):
            sub_id = int(args[0])
            changed = con.execute(
                """
                UPDATE subscriptions SET active = 0 WHERE id = ? AND owner = ? AND active = 1
            """,
                (sub_id, owner),
            )
            if not changed.rowcount:
                return "Подписка не найдена."
            self._cancel(con, sub_id)
            return "Подписка выключена."

        preview = command == "/start" and len(args) == 1
        if preview and not args[0].startswith("wb_"):
            return "Подписки доступны для товаров WB из панели."
        if not preview and not (
            (command == "/below" and len(args) == 2) or (command == "/restock" and len(args) == 1)
        ):
            return "Откройте ссылку из паспорта WB. Команды: /list, /off ID."
        sku = args[0][3:] if preview else args[0]
        if not SKU.fullmatch(sku):
            return "Некорректный артикул WB."
        catalog = con.execute("SELECT * FROM catalog WHERE sku = ?", (sku,)).fetchall()
        if len(catalog) != 1:
            return "Товар неизвестен или регион наблюдения неоднозначен."
        product = catalog[0]
        region = product["region"]
        facts = con.execute(
            """
            SELECT * FROM facts WHERE sku = ? AND region = ? AND observation_id IS NOT NULL
            ORDER BY day DESC
        """,
            (sku, region),
        ).fetchall()
        last = next(
            (_fact(row) for row in facts if row["reason"] in ("observed", "unavailable")), None
        )
        last_text = (
            f"{last.price:.2f} ₽" if last and last.price is not None else "цена пока неизвестна"
        )
        date_text = f"{last.day} · {last_text}" if last else "наблюдений пока нет"
        title = f"WB {sku} · {product['title']} · регион {region}\n{date_text}"
        if preview:
            return f"{title}\n/below {sku} 1000 — указать порог\n/restock {sku} — ждать возврата"

        kind = "below" if command == "/below" else "restock"
        threshold = None
        if kind == "below":
            if not AMOUNT.fullmatch(args[1]):
                return "Введите положительную сумму в рублях, например 1000 или 1000,50."
            threshold = int(Decimal(args[1].replace(",", ".")) * 100)
            if threshold <= 0:
                return "Укажите сумму больше нуля."
        base = next(
            (value for row in facts if (value := signal(kind, threshold, _fact(row))) is not None),
            None,
        )
        existing = con.execute(
            """
            SELECT id, active, threshold FROM subscriptions
            WHERE owner = ? AND sku = ? AND region = ? AND kind = ?
        """,
            (owner, sku, region, kind),
        ).fetchone()
        if existing and existing["active"] and existing["threshold"] == threshold:
            return f"{title}\nПодписка {existing['id']} активна."
        if existing:
            self._cancel(con, existing["id"])
        current = con.execute(
            """
            INSERT INTO subscriptions (owner, sku, region, kind, threshold, version, active,
                                       activated_day, state)
            VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)
            ON CONFLICT(owner, sku, region, kind) DO UPDATE SET
                threshold = excluded.threshold, version = subscriptions.version + 1,
                active = 1, activated_day = excluded.activated_day, state = excluded.state
            RETURNING id
        """,
            (owner, sku, region, kind, threshold, today.isoformat(), base),
        ).fetchone()
        initial = {
            None: "пока нет достоверной базы",
            True: "уже выполнено",
            False: "пока не выполнено",
        }
        return f"{title}\nПодписка {current[0]}. {_condition(kind, threshold)} · {initial[base]}."

    @staticmethod
    def _cancel(con: sqlite3.Connection, sub_id: int) -> None:
        con.execute(
            """
            UPDATE outbox SET state = 'cancelled'
            WHERE subscription = ? AND state IN ('pending', 'claimed')
        """,
            (sub_id,),
        )

    def close_day(
        self,
        as_of: date,
        closed_at: datetime,
        now: datetime,
        catalog: Iterable[tuple[str, str, str]],
        facts: Iterable[Fact],
    ) -> int:
        closed, clock = _stamp(closed_at), _stamp(now)
        if closed > clock or closed_at.astimezone(MSK).date() < as_of:
            raise ValueError("Срез ещё не закрыт")
        with self.transaction() as con:
            progress = con.execute("SELECT day FROM progress WHERE id = 1").fetchone()
            previous_day = date.fromisoformat(progress[0]) if progress else date.min
            if as_of <= previous_day:
                return 0
            con.execute("DELETE FROM catalog")
            con.executemany("INSERT INTO catalog VALUES (?, ?, ?)", catalog)
            created = 0
            for fact in sorted(facts, key=lambda row: (row.day, row.sku, row.region)):
                if fact.day > as_of:
                    raise ValueError("Дневной факт выходит за границу среза")
                if fact.day <= previous_day:
                    continue
                con.execute(
                    """
                    INSERT INTO facts VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                    (
                        fact.sku,
                        fact.day.isoformat(),
                        fact.region,
                        fact.observation_id,
                        str(fact.price) if fact.price is not None else None,
                        fact.available,
                        fact.reason,
                    ),
                )
                active = con.execute(
                    """
                    SELECT s.*, c.title
                    FROM subscriptions AS s JOIN catalog AS c USING (sku, region)
                    WHERE s.sku = ? AND s.region = ? AND active = 1 AND activated_day < ?
                """,
                    (fact.sku, fact.region, fact.day.isoformat()),
                ).fetchall()
                for sub in active:
                    prior = bool(sub["state"]) if sub["state"] is not None else None
                    state, crossed = transition(prior, signal(sub["kind"], sub["threshold"], fact))
                    con.execute(
                        "UPDATE subscriptions SET state = ? WHERE id = ?", (state, sub["id"])
                    )
                    if crossed:
                        created += self._enqueue(con, sub, fact, as_of, closed, clock)
            con.execute(
                """
                INSERT INTO progress VALUES (1, ?, ?) ON CONFLICT (id) DO UPDATE
                SET day = excluded.day, closed_at = excluded.closed_at
            """,
                (as_of.isoformat(), closed),
            )
            return created

    def _enqueue(self, con, sub, fact, as_of, closed, clock) -> int:
        condition = _condition(sub["kind"], sub["threshold"])
        previous = "Ранее наблюдалось отсутствие. " if sub["kind"] == "restock" else ""
        body = (
            f"{sub['title']} · WB {fact.sku}\n{condition}. {previous}"
            f"Наблюдаемая цена {fact.price:.2f} ₽, {fact.day}, регион {fact.region}.\n"
            f"{self.url}/?sku={fact.sku}"
        )
        status = "pending" if fact.day == as_of and clock - closed <= FRESH_SECONDS else "history"
        return con.execute(
            """
            INSERT OR IGNORE INTO outbox
                (subscription, version, kind, day, observation_id, body, state, due)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
            (
                sub["id"],
                sub["version"],
                sub["kind"],
                fact.day.isoformat(),
                fact.observation_id,
                body,
                status,
                clock,
            ),
        ).rowcount

    def claim(self, now: datetime) -> Delivery | None:
        stamp = _stamp(now)
        with self.transaction() as con:
            con.execute(
                """
                UPDATE outbox SET state = 'delivery_unknown'
                WHERE state = 'sending' AND lease <= ?
            """,
                (stamp,),
            )
            con.execute(
                """
                UPDATE outbox SET state = 'pending', lease = NULL, token = NULL
                WHERE state = 'claimed' AND lease <= ?
            """,
                (stamp,),
            )
            con.execute(
                """
                UPDATE outbox SET state = 'history'
                WHERE state IN ('pending', 'claimed') AND NOT EXISTS (
                    SELECT 1 FROM progress WHERE progress.day = outbox.day AND ? <= closed_at + ?
                )
            """,
                (stamp, FRESH_SECONDS),
            )
            item = con.execute(
                """
                SELECT o.id, s.owner, o.body FROM outbox o JOIN subscriptions s
                    ON s.id = o.subscription AND s.version = o.version
                WHERE o.state = 'pending' AND o.due <= ? AND s.active = 1
                ORDER BY o.id LIMIT 1
            """,
                (stamp,),
            ).fetchone()
            if item is None:
                return None
            token = uuid.uuid4().hex
            con.execute(
                """
                UPDATE outbox SET state = 'claimed', lease = ?, token = ? WHERE id = ?
            """,
                (stamp + LEASE_SECONDS, token, item["id"]),
            )
            return Delivery(item["id"], item["owner"], item["body"], token)

    def begin(self, message: Delivery, now: datetime) -> bool:
        stamp = _stamp(now)
        with self.transaction() as con:
            return bool(
                con.execute(
                    """
                UPDATE outbox SET state = 'sending', attempts = attempts + 1, lease = ?
                WHERE id = ? AND token = ? AND state = 'claimed' AND lease > ?
                    AND EXISTS (
                        SELECT 1 FROM progress
                        WHERE progress.day = outbox.day AND ? <= closed_at + ?
                    )
            """,
                    (stamp + LEASE_SECONDS, message.id, message.token, stamp, stamp, FRESH_SECONDS),
                ).rowcount
            )

    def finish(self, message: Delivery, result: Result, now: datetime) -> None:
        if result.state not in {"sent", "temporary", "permanent", "delivery_unknown"}:
            raise ValueError("Неизвестный результат доставки")
        stamp = _stamp(now)
        with self.transaction() as con:
            con.execute(
                """
                UPDATE outbox SET state = CASE
                    WHEN ? <> 'temporary' THEN ?
                    WHEN attempts >= ? THEN 'retry_exhausted'
                    WHEN NOT EXISTS (SELECT 1 FROM subscriptions AS s
                                     WHERE s.id = subscription AND s.active = 1
                                     AND s.version = outbox.version) THEN 'cancelled'
                    ELSE 'pending' END,
                    due = ?, lease = NULL, token = NULL
                WHERE id = ? AND token = ? AND state = 'sending'
            """,
                (
                    result.state,
                    result.state,
                    MAX_ATTEMPTS,
                    stamp + max(result.retry_after, 1),
                    message.id,
                    message.token,
                ),
            )

    def status(self) -> dict[str, int]:
        with self.transaction(write=False) as con:
            return dict(con.execute("SELECT state, count(*) FROM outbox GROUP BY state"))
