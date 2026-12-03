"""Переходы по подтверждённым фактам дневного ряда."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date
from decimal import Decimal


@dataclass(frozen=True)
class Fact:
    sku: str
    day: date
    observation_id: str | None
    region: str
    price: Decimal | None
    available: bool | None
    reason: str


def signal(kind: str, threshold: int | None, fact: Fact) -> bool | None:
    if fact.observation_id is None or fact.reason not in {"observed", "unavailable"}:
        return None
    price = (
        fact.price if fact.price is not None and fact.price.is_finite() and fact.price > 0 else None
    )
    if kind == "below":
        return price * 100 < threshold if price is not None and threshold is not None else None
    if fact.available is False:
        return False
    return True if fact.available is True and price is not None else None


def transition(previous: bool | None, current: bool | None) -> tuple[bool | None, bool]:
    if current is None:
        return previous, False
    return current, previous is False and current is True
