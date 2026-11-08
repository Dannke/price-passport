"""Inter для PNG-рендера: woff-подмножества @fontsource/inter -> один TTF на начертание.

resvg читает TTF/OTF, но не woff2. Источник - уже установленный пакет svg-composer
(только чтение). Запуск: python scripts/build_fonts.py [путь к @fontsource/inter].
"""

from __future__ import annotations

import sys
import tempfile
from pathlib import Path

from fontTools.merge import Merger
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_SRC = ROOT.parent / "SVG-composer" / "node_modules" / "@fontsource" / "inter"
# latin-ext нужен ради знака рубля U+20BD.
SUBSETS = ("latin", "latin-ext", "cyrillic")
WEIGHTS = (400, 600)


def build(src: Path, out: Path) -> None:
    out.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        for weight in WEIGHTS:
            parts = []
            for subset in SUBSETS:
                font = TTFont(src / "files" / f"inter-{subset}-{weight}-normal.woff")
                font.flavor = None
                path = Path(tmp) / f"{subset}-{weight}.ttf"
                font.save(path)
                parts.append(str(path))
            merged = Merger().merge(parts)
            # Подмножества 600 названы семейством «Inter SemiBold»: resvg по «Inter» + 600
            # взял бы Regular. Одно семейство «Inter», начертание - по usWeightClass.
            style = "Regular" if weight == 400 else "SemiBold"
            names = merged["name"]
            names.setName("Inter", 1, 3, 1, 0x409)
            names.setName("Regular", 2, 3, 1, 0x409)
            names.setName("Inter", 16, 3, 1, 0x409)
            names.setName(style, 17, 3, 1, 0x409)
            names.setName(f"Inter {style}", 4, 3, 1, 0x409)
            target = out / f"Inter-{weight}.ttf"
            merged.save(target)
            cmap = TTFont(target).getBestCmap()
            assert all(code in cmap for code in (0x20BD, 0x2212, 0x0416, 0x0451, 0x00A0))
            print(target.relative_to(ROOT), target.stat().st_size, "байт,", len(cmap), "символов")
    (out / "OFL.txt").write_text((src / "LICENSE").read_text(encoding="utf-8"), encoding="utf-8")


if __name__ == "__main__":
    build(Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SRC, ROOT / "worker" / "fonts")
