"""Compare les prises du parcours : quand chaque alerte part, et combien de temps elle tient.

    python video/analyse.py [prise.json...]     sans argument, écrit aussi plans/choix.json pour la prise retenue (parcours.json)
"""
import json
import sys
from pathlib import Path

HERE, N = Path(__file__).resolve().parent, ["Libre", "Escalier", "Mur", "Personne", "AUTRE"]
SITES = [("personne", 3, 3.5, 8), ("cartons", 3, 11, 16), ("porte", 2, 31, 38), ("monter", 1, 46, 54), ("descendre", 1, 60, 73), ("couvert", 4, 73, 80)]


def runs(log: dict) -> list:
    r, out = log["reponses"], []
    for x in r:
        if not out or out[-1][2] != x[3]:
            out.append([x[0], x[0], x[3], []])
        out[-1][1] = x[0]
        out[-1][3].append(x[4])
    return out


if __name__ == "__main__":
    for f in sys.argv[1:] or [str(HERE / "plans/parcours.json")]:
        log = json.loads(Path(f).read_text(encoding="utf-8"))
        tot = sorted(x[7] for x in log["reponses"])
        print(Path(f).stem, "| p95", round(tot[int(len(tot) * 0.95)], 1), "ms |", [b[1] for b in log["bilan"]])
        for name, c, a, z in SITES:
            print(f"   {name:10s}", " ; ".join(f"{s:.2f} pendant {e - s:.2f} s (p max {max(p):.2f})" for s, e, k, p in runs(log) if k == c and a <= s <= z))
    if not sys.argv[1:]:
        when = {n: next(s for s, e, k, p in runs(log) if k == c and a <= s <= z) for n, c, a, z in SITES}
        t, stop = 0.0, None
        for p in log["pas"]:                      # l'arrêt devant l'escalier : c'est l'image qui voyage dans le film
            t += p[0]
            if stop is None and p[8] and p[8].startswith("ok,ok,ok,ok,todo"):
                stop = (t, p[6])
        (HERE / "plans/choix.json").write_text(json.dumps({"alertes": when, "arret": round(stop[0], 3), "distance": int(stop[1] * 127 / 400)}), encoding="utf-8")
        print((HERE / "plans/choix.json").read_text())
