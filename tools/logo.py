"""Dessine le logo VisionGuide (web/src/brand) : python tools/logo.py <Montserrat-SemiBold> <Montserrat-Regular>

Le V est à la fois le champ de la caméra, le balayage de la canne et l'initiale. Le point est la pupille et
l'obstacle ; l'arc, la paupière et l'écho. Les traits effilés reprennent ceux du logo interCon.
"""
import math
import sys
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

DEST = Path(__file__).resolve().parents[1] / "web/src/brand"
JAUNE, SOMMET, BRAS, PAUPIERE = "#FFC400", (100.0, 188.0), 134.0, 172.0


def pt(r, deg):
    """Point à la distance r du sommet ; l'angle part de la verticale, vers la droite."""
    a = math.radians(deg)
    return f"{SOMMET[0] + r * math.sin(a):.2f} {SOMMET[1] - r * math.cos(a):.2f}"


def bras(dehors, dedans, ventre):
    """Trait effilé : pointe au sommet, bout coupé parallèlement à l'arc, bord intérieur légèrement ventru."""
    sens = 1 if dehors > dedans else 0
    return f"M{pt(0, 0)}L{pt(BRAS, dehors)}A{BRAS:g} {BRAS:g} 0 0 {1 - sens} {pt(BRAS, dedans)}Q{pt(BRAS * .56, dedans + ventre)} {pt(0, 0)}z"


def marque(point):
    arc = f"M{pt(PAUPIERE, -35)}A{PAUPIERE:g} {PAUPIERE:g} 0 0 1 {pt(PAUPIERE, 36)}C{pt(161, 21)} {pt(160, -3)} {pt(PAUPIERE, -35)}z"
    return f'<path d="{bras(32, 18, -2.5)}{bras(-32, -21.5, 2)}{arc}"/><circle cx="{SOMMET[0] - 1:g}" cy="{SOMMET[1] - 101:g}" r="21.5" fill="{point}"/>'


def texte(police, mots, x, y, taille, approche=0.0):
    f = TTFont(police); g, c, k = f.getGlyphSet(), f.getBestCmap(), taille / f["head"].unitsPerEm; d = ""
    for ch in mots:
        n = c[ord(ch)]; p = SVGPathPen(g, ntos=lambda v: f"{v:.1f}".rstrip("0").rstrip(".")); g[n].draw(TransformPen(p, (k, 0, 0, -k, x, y))); d += p.getCommands(); x += g[n].width * k + approche * taille
    return d, x - approche * taille


def svg(boite, corps, nom):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{boite}" role="img" aria-label="{nom}"><g fill="currentColor">{corps}</g></svg>\n'


def main(gras, maigre):
    nom, fin = texte(gras, "visionGuide", 226, 142, 124, -.004)
    lema, fin2 = texte(maigre, "VOIR PAR LE SON ET LE TOUCHER", 0, 0, 27.5, .2)
    approche = .2 + (fin - 232 - fin2) / (28 * 27.5); lema, _ = texte(maigre, "VOIR PAR LE SON ET LE TOUCHER", 230, 187, 27.5, approche)
    L = f"{fin + 6:.0f}"
    (DEST / "visionguide-mark.svg").write_text(svg("0 0 200 200", marque(JAUNE), "VisionGuide"), encoding="utf-8", newline="\n")
    (DEST / "visionguide.svg").write_text(svg(f"0 10 {L} 182", f'{marque(JAUNE)}<path d="{nom}"/>', "VisionGuide"), encoding="utf-8", newline="\n")
    (DEST / "visionguide-full.svg").write_text(svg(f"0 10 {L} 184", f'{marque(JAUNE)}<path d="{nom}"/><path d="{lema}"/>', "VisionGuide, voir par le son et le toucher"), encoding="utf-8", newline="\n")
    fond = f'<rect width="200" height="200" rx="44" fill="{JAUNE}"/><g transform="translate(15 13) scale(.85)">{marque("#0b0c12")}</g>'
    (DEST.parents[1] / "public").mkdir(exist_ok=True); (DEST.parents[1] / "public/icon.svg").write_text(svg("0 0 200 200", fond, "VisionGuide").replace("currentColor", "#0b0c12"), encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main(*sys.argv[1:3])
