"""Типы движка: дневной ряд SKU и прочитанный конфиг. Без ввода-вывода."""

from __future__ import annotations

import datetime as dt
from dataclasses import dataclass

OBSERVED = "observed"
NOT_FOUND = "not_found"
# Дни, когда SKU не обрабатывался: о нём ничего не известно.
UNPROCESSED = frozenset({"no_run", "not_collected"})


@dataclass(frozen=True)
class Day:
    date: dt.date
    status: str
    price: float | None
    basic: float | None  # list_price: зачёркнутая цена с сайта


@dataclass(frozen=True)
class SkuSeries:
    sku: str
    category: str
    title: str | None
    days: tuple[Day, ...]  # по возрастанию даты, без повторов


@dataclass(frozen=True)
class Thresholds:
    version: int
    window_days: int
    min_days: int
    near_ratio: float
    near_share_min: float
    follow_corr_min: float
    constant_pct_tolerance: float
    basic_raise_min: float
    basic_raise_days: int
    price_share_max: float
    below_median_min: float
    max_extra_findings: int


@dataclass(frozen=True)
class Texts:
    caption: str
    findings: dict[str, str]
    words: dict[str, list[str]]
    categories: dict[str, str]
    codes: dict[str, str]


@dataclass(frozen=True)
class Config:
    thresholds: Thresholds
    texts: Texts
    hash: str
