"""Convertit le tableau de suivi Methodwakfu (CSV) en data/qe-data.js.

Usage :  python scripts/build_qe_data.py
Source : data/source/methodwakfu-qe.csv
  (export CSV de https://docs.google.com/spreadsheets/d/18JniHYZpKyjgW0YD9wjzW4CoSuvdDGeuxytc3iu9vDk)

Les archimonstres sont volontairement exclus. Sortie : liste des zones + QE possibles (info).
"""
import csv
import json
import re
import unicodedata
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "source" / "methodwakfu-qe.csv"
OUT = ROOT / "data" / "qe-data.js"

ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII", "XIII"]

TYPES = {
    "Solo": "solo",
    "Course": "course",
    "Compétitif": "competitif",
    "Collaboratif": "collaboratif",
    "Collaboratif : Troupeaux": "troupeaux",
    "Collaboratif : Invasion": "invasion",
}

# Noms d'exploits uniformisés (la source mélange les majuscules).
EXPLOIT_FAMILIES = [
    (r"^hordes furieuses", "Hordes furieuses"),
    (r"^c'est la course", "C'est la course"),
    (r"^c'est moi le plus fort", "C'est moi le plus fort"),
    (r"^invasions? en série", "Invasions en série"),
    (r"^les fous du clic", "Les fous du Clic"),
    (r"^main dans la main", "Main dans la main"),
    (r"^mission solo", "Mission solo"),
]

NATIONS = ["Amakna", "Bonta", "Brâkmar", "Sufokia"]

ZONE_FIX = {
    "Zinit : Plage sauvage": "Zinit - Plage sauvage",
}

TRANCHE_MIN = [6, 21, 36, 51, 66, 81, 96, 111, 126, 141, 156, 171, 186]

EXTRA_ZONES = [
    ("Amakna - Champs qui Chantent", "III"),
    ("Pandalousie - Marais salé", "X"),
    ("Royaume Sadida - Galeries des Gerbouilles", "XII"),
    ("Pandalousie - Village des Pandissidants", "XII"),
    ("Royaume Sadida - Forêt déforestée", "XIII"),
    ("Pandalousie - Cimetière", "XIII"),
    ("Pandalousie - Forêt calcinée", "XIII"),
]

# Lignes « multi-zones » de la source -> vraies zones du jeu, selon la tranche.
ZONE_EXPAND = {
    ("Astrub", "I"): ["Astrub - Tainéla", "Astrub - Plaines d'Astrub", "Astrub - Champs d'Astrub", "Astrub - Egouts d'Astrub"],
    ("Astrub", "II"): ["Astrub - Montagne d'Astrub", "Astrub - Forêt d'Astrub", "Astrub - Cimetière d'Astrub"],
    ("Srambad, Enutrosor", "X"): ["Srambad", "Enutrosor"],
    ("Xélorium", "XI"): ["Xélorium passé", "Xélorium présent"],
}


def slug(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def norm_exploit(raw: str):
    raw = raw.strip()
    for pat, name in EXPLOIT_FAMILIES:
        m = re.match(pat + r"(.*)$", raw, re.I)
        if m:
            return name + m.group(1), name, "tranche"
    for n in NATIONS:
        if raw.endswith(n):
            return raw, n, "nation"
    return raw, raw, "autre"


def main():
    rows = list(csv.DictReader(SRC.open(encoding="utf-8")))
    quests, seen = [], set()
    for order, r in enumerate(rows):
        name = r["Nom"].strip()
        if not name or r["Type"] == "Archimonstre" or r["Exploit"].lower().startswith("archi"):
            continue
        m = re.match(r"([A-M]) \[(\d+) - (\d+)\]", r["Tranche"])
        idx = ord(m.group(1)) - ord("A")
        zone = ZONE_FIX.get(r["Zone"].strip(), r["Zone"].strip())
        exploit, family, group = norm_exploit(r["Exploit"])
        qtype = TYPES[r["Type"]]
        tranche = ROMAN[idx]
        # Une même QE (nom + type + zone + tranche) peut valider plusieurs exploits :
        # elles partagent la même clé de complétion.
        key = slug(f"{name}|{qtype}|{zone}|{tranche}")
        qid = slug(f"{exploit}|{key}")
        if qid in seen:
            continue
        seen.add(qid)
        quests.append({
            "id": qid,
            "key": key,
            "name": name,
            "type": qtype,
            "zone": zone,
            "zoneId": slug(zone),
            "tranche": tranche,
            "min": int(m.group(2)),
            "max": int(m.group(3)),
            "exploit": exploit,
            "family": family,
            "group": group,
            "order": order,
        })

    # Regroupement par zone : le site ne suit que les minuteurs de zone.
    zones = {}
    for q in quests:
      for zname in ZONE_EXPAND.get((q["zone"], q["tranche"]), [q["zone"]]):
        zid = slug(zname)
        z = zones.setdefault(zid, {
            "id": zid, "name": zname, "tranche": q["tranche"],
            "min": q["min"], "max": q["max"], "order": q["order"], "quests": {},
        })
        if q["min"] < z["min"]:
            z.update(tranche=q["tranche"], min=q["min"], max=q["max"])
        z["order"] = min(z["order"], q["order"])
        z["quests"].setdefault(q["name"], set()).add(q["type"])
        z.setdefault("tranches", set()).add(q["tranche"])
    # Zones qui ont des QE mais aucune liée à un exploit (donc absentes du tableau source).
    # Tranches d'après l'article Methodwakfu et le niveau des archimonstres de la zone.
    for zname, tr in EXTRA_ZONES:
        zid = slug(zname)
        if zid in zones:
            continue
        i = ROMAN.index(tr)
        zones[zid] = {"id": zid, "name": zname, "tranche": tr, "min": TRANCHE_MIN[i], "max": TRANCHE_MIN[i] + 14,
                      "order": 10_000, "quests": {}, "tranches": {tr}}
    out = []
    for z in sorted(zones.values(), key=lambda z: (z["min"], z["order"])):
        out.append({
            "id": z["id"], "name": z["name"], "tranche": z["tranche"], "min": z["min"], "max": z["max"],
            "tranches": sorted(z["tranches"], key=ROMAN.index),
            "quests": [{"name": n, "types": sorted(t)} for n, t in sorted(z["quests"].items())],
        })

    data = {
        "source": "Methodwakfu – tableau de suivi des quêtes environnementales (Wakfu 1.66)",
        "zones": out,
    }
    OUT.write_text(
        "// Fichier généré par scripts/build_qe_data.py – ne pas modifier à la main.\n"
        "window.QE_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    print(f"{len(out)} zones, {sum(len(z['quests']) for z in out)} QE -> {OUT}")


if __name__ == "__main__":
    main()
