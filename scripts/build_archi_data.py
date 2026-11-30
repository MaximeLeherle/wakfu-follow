"""Construit data/archi-data.js à partir de data/source/wakforge-archimonstres.json.

Source : Wak'Forge (licence MIT) – https://github.com/wakforge/wakforge.github.io
         (web/data/data_archimonstre.json, lui-même tiré de Methodwakfu, WAKFU 1.92)
Seuls les archimonstres d'environnement (apparition sur minuteur) sont gardés.

Usage : python scripts/build_archi_data.py
"""
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "source" / "wakforge-archimonstres.json"
OUT = ROOT / "data" / "archi-data.js"


def slug(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def minutes(t):
    m = re.fullmatch(r"(?:(\d+)h)?(?:(\d+)m?)?", t.strip())
    return int(m.group(1) or 0) * 60 + int(m.group(2) or 0)


def clean(s):
    return s.replace("’", "'").replace(" – ", " - ").strip()


def main():
    src = json.loads(SRC.read_text(encoding="utf-8"))
    out = []
    for a in src["archimonstres"]:
        if a["apparition"] != "environnement" or not a.get("timer"):
            continue
        lv = [int(x) for x in re.findall(r"\d+", str(a["niveau"]))]
        out.append({
            "id": slug(a["nom"]),
            "name": clean(a["nom"]),
            "level": clean(str(a["niveau"])),
            "lvl": lv[0],
            "cd": minutes(a["timer"]),
            "zone": clean(a["zone"]),
        })
    out.sort(key=lambda a: (a["lvl"], a["name"]))
    data = {"source": src.get("source", ""), "remark": src.get("remarque", ""), "archis": out}
    OUT.write_text(
        "// Fichier généré par scripts/build_archi_data.py – ne pas modifier à la main.\n"
        "window.ARCHI_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    print(f"{len(out)} archimonstres -> {OUT}")


if __name__ == "__main__":
    main()
