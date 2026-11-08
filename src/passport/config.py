"""Чтение config/thresholds.yaml и config/texts.yaml и хэш конфига."""

from __future__ import annotations

import hashlib
from pathlib import Path

import yaml

from passport.engine.model import Config, Texts, Thresholds

CONFIG_DIR = Path(__file__).resolve().parents[2] / "config"
FILES = ("thresholds.yaml", "texts.yaml")


def config_hash(directory: Path = CONFIG_DIR) -> str:
    """sha256 обоих файлов; переводы строк приводятся к LF, чтобы хэш не зависел от checkout."""
    digest = hashlib.sha256()
    for name in FILES:
        digest.update((directory / name).read_bytes().replace(b"\r\n", b"\n"))
    return digest.hexdigest()[:16]


def load(directory: Path = CONFIG_DIR) -> Config:
    thresholds = yaml.safe_load((directory / "thresholds.yaml").read_text(encoding="utf-8"))
    texts = yaml.safe_load((directory / "texts.yaml").read_text(encoding="utf-8"))
    return Config(
        thresholds=Thresholds(**thresholds),
        texts=Texts(**texts),
        hash=config_hash(directory),
    )
