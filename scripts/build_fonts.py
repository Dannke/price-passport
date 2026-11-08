"""Onest для карточки и страницы: woff-подмножества @fontsource/onest -> один TTF на начертание.

resvg читает TTF/OTF, но не woff2. Источник - распакованный пакет npm (только чтение):
    npm pack @fontsource/onest@5.3.1 --ignore-scripts; tar -xzf fontsource-onest-5.3.1.tgz
    python scripts/build_fonts.py <путь к package>
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

from fontTools.merge import Merger
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
FAMILY = "Onest"
# latin-ext - знак рубля U+20BD, symbols - стрелка U+2192 в текстах страницы.
SUBSETS = ("latin", "latin-ext", "cyrillic", "symbols")
WEIGHTS = (400, 600, 800)
STYLES = {400: "Regular", 600: "SemiBold", 800: "ExtraBold"}
# ₽, минус, Ж, ё, неразрывный пробел, стрелка, многоточие
REQUIRED = (0x20BD, 0x2212, 0x0416, 0x0451, 0x00A0, 0x2192, 0x2026)


def build(src: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for weight in WEIGHTS:
            parts = []
            for subset in SUBSETS:
                font = TTFont(src / "files" / f"onest-{subset}-{weight}-normal.woff")
                font.flavor = None
                path = Path(tmp) / f"{subset}-{weight}.ttf"
                font.save(path)
                parts.append(str(path))
            merged = Merger().merge(parts)
            # Начертания названы семействами вида «Onest SemiBold»: resvg по «Onest» + 600
            # взял бы Regular. Одно семейство «Onest», начертание - по usWeightClass.
            style = STYLES[weight]
            names = merged["name"]
            names.setName(FAMILY, 1, 3, 1, 0x409)
            names.setName("Regular", 2, 3, 1, 0x409)
            names.setName(FAMILY, 16, 3, 1, 0x409)
            names.setName(style, 17, 3, 1, 0x409)
            names.setName(f"{FAMILY} {style}", 4, 3, 1, 0x409)
            target = out / f"{FAMILY}-{weight}.ttf"
            merged.save(target)
            cmap = TTFont(target).getBestCmap() or {}
            missing = [hex(c) for c in REQUIRED if c not in cmap]
            assert not missing, f"{target.name}: нет символов {missing}"
            print(target.relative_to(ROOT), target.stat().st_size, "байт,", len(cmap), "символов")
    (out / "OFL.txt").write_text((src / "LICENSE").read_text(encoding="utf-8"), encoding="utf-8")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("укажите путь к распакованному @fontsource/onest (папка package)")
    build(Path(sys.argv[1]), ROOT / "worker" / "fonts")
