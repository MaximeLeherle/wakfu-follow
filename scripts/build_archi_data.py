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


# Archimonstre -> zones de l'onglet QE où il apparaît (pour l'indice « QE finie depuis 1 min 30 »).
QE_ZONES = {
    "bouchtrou-lesseule": ["astrub-tainela", "astrub-plaines-d-astrub"],
    "griffu-lacere": ["astrub-champs-d-astrub"],
    "lartifice-explosive": ["astrub-egouts-d-astrub"],
    "abribus-le-protecteur": ["astrub-foret-d-astrub"],
    "pewpew-lartilleur": ["astrub-montagne-d-astrub"],
    "craqnoix-le-geneur": ["amakna-foret-d-emelka", "amakna-mines-galeries"],
    "moumoute-la-postiche": ["amakna-champs-qui-chantent"],
    "rosee-la-matinale": ["amakna-champs-qui-chantent"],
    "bouflaquette-le-chevelu": ["domaine-sauvage"],
    "cwalbinos-le-blafard": ["sufokia-dune-kane"],
    "kokoblong-le-vertical": ["sufokia-dune-kane"],
    "kraken": ["zinit-plage-sauvage"],
    "requinoa": ["zinit-plage-sauvage"],
    "abrakne-kadabrakne-la-magicienne": ["royaume-sadida"],
    "boorboopoopoo": ["bonta-mines-galeries"],
    "muligane-le-defausse": ["royaume-sadida"],
    "orrokimarou-le-rampant": ["kelba-pics-de-kelba"],
    "ratafia-le-titubant": ["ile-aux-moines"],
    "sangria-le-fruite": ["bonta-plaines-de-cania"],
    "smisse-tigri": ["kelba"],
    "truduk-le-rondouillard": ["bonta-kara"],
    "alf-iguem": ["ile-aux-moines"],
    "chaferime-le-depasse": ["brakmar-mines-galeries", "brakmar-landes-de-sidimote"],
    "glaglaviot-le-racle": ["ile-sberg-banquise"],
    "la-dame-blanche": ["katrepat"],
    "scaramel-le-fondant": ["brakmar-champs-pabong"],
    "slek-sy": ["grotte-slek"],
    "chapoto-l-amical": ["amakna-plaine-des-riktus"],
    "chuchoteur-chachatophile": ["royaume-chuchoku"],
    "fhenris-le-mulmouth-solitaire": ["village-enseveli-enseveli"],
    "prince-gelu": ["bilbyza"],
    "flacflic-le-ponctuel": ["sufokia-montagne-des-flaqueux"],
    "image-du-comte-harebourg": ["ile-sberg-chateau-de-harebourg"],
    "keskon-smare": ["bas-flanc-smares"],
    "mihmosa-le-fleuri": ["shukrute"],
    "pichakote-le-degoutant": ["sufokia-mines-galeries"],
    "troolgrodyte": ["saharach"],
    "abrasif-le-decapant": ["bonta-fourre-de-tonkult"],
    "cepomwe-l-innocent": ["fungopee"],
    "gris-xiii": ["bas-flanc-phorreurs"],
    "blopale-le-scintillant": ["brakmar-macheville"],
    "disciple-de-raval": ["srambad"],
    "sir-urh-le-renferme": ["enutrosor"],
    "zarbi-linhabituel": ["pandalousie-marais-sale"],
    "capuchino-lenergisant": ["bonta-mines-trefonds"],
    "loiseau-du-temps": ["xelorium-present"],
    "papapoutre-le-rigide": ["brakmar-mines-trefonds"],
    "riberi-le-routourneur": ["xelorium-passe"],
    "rictus-lexpressif": ["amakna-mines-trefonds"],
    "rouflaket-le-gentleman": ["sufokia-mines-trefonds"],
    "soeur-soudeuse-la-fondue": ["haut-flanc-kali"],
    "pandemik-le-malade": ["pandalousie-village-des-pandissidants"],
    "pic-a-choux-lelectrique": ["royaume-sadida-galeries-des-gerbouilles"],
    "archibourg-larchimonstre-hibourg": ["royaume-sadida-foret-deforestee"],
    "fleomerique-le-poete": ["pandalousie-foret-calcinee"],
    "fleorripilant-le-fantome-fleopard": ["pandalousie-cimetiere"],
    "freonctueux-le-gaz-pas-chaud": ["sommet-ethernels"],
    "minibuliette": ["sommet-dragoeufs"],
    "sarhoumane-le-pretre-de-la-flamme": ["grotte-du-dor-mor"],
    "uhu-le-mielleux": ["haut-flanc-blerox"],
}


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
            "qeZones": QE_ZONES.get(slug(a["nom"]), []),
        })
    out.sort(key=lambda a: (a["lvl"], a["name"]))
    missing = [a["id"] for a in out if not a["qeZones"]]
    if missing:
        print("Sans zone QE :", missing)
    data = {"source": src.get("source", ""), "remark": src.get("remarque", ""), "archis": out}
    OUT.write_text(
        "// Fichier généré par scripts/build_archi_data.py – ne pas modifier à la main.\n"
        "window.ARCHI_DATA = " + json.dumps(data, ensure_ascii=False) + ";\n",
        encoding="utf-8",
    )
    print(f"{len(out)} archimonstres -> {OUT}")


if __name__ == "__main__":
    main()
