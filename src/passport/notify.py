"""Сообщения в Telegram о публикации: TELEGRAM_BOT_TOKEN и TELEGRAM_CHAT_ID из .env."""

from __future__ import annotations

import json
import os
import urllib.request
from typing import Any

API = "https://api.telegram.org/bot{token}/sendMessage"


def send(text: str) -> bool:
    """True - отправлено; False - Telegram не настроен. Ошибка сети - исключение."""
    token, chat = os.getenv("TELEGRAM_BOT_TOKEN"), os.getenv("TELEGRAM_CHAT_ID")
    if not token or not chat:
        return False
    body = json.dumps({"chat_id": chat, "text": text}).encode("utf-8")
    request = urllib.request.Request(
        API.format(token=token), data=body, headers={"Content-Type": "application/json"}
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        return json.load(response).get("ok") is True


def summary(index: dict[str, Any], site_url: str | None) -> str:
    """Итог публикации из index.json: срез, число паспортов, главный вердикт по кодам."""
    counts: dict[str, int] = {}
    for headline, _ in index["skus"].values():
        counts[headline] = counts.get(headline, 0) + 1
    lines = [
        f"Паспорт цены: опубликован срез {index['snapshot']}, паспортов {len(index['skus'])}",
        *(f"{index['codes'].get(code, code)}: {n}" for code, n in sorted(counts.items())),
    ]
    if site_url:
        lines.append(site_url)
    return "\n".join(lines)
