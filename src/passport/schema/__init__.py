"""JSON-схема паспорта: контракт между расчётом и публикацией."""

from __future__ import annotations

import json
from functools import cache
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator

SCHEMA_PATH = Path(__file__).with_name("passport.schema.json")


@cache
def validator() -> Draft202012Validator:
    return Draft202012Validator(json.loads(SCHEMA_PATH.read_text(encoding="utf-8")))


def validate(passport: dict[str, Any]) -> None:
    """Бросает jsonschema.ValidationError, если паспорт не соответствует схеме."""
    validator().validate(passport)


def dumps(passport: dict[str, Any]) -> str:
    """Каноническая запись паспорта: одинаковый вход - побайтно одинаковый JSON."""
    return json.dumps(passport, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
