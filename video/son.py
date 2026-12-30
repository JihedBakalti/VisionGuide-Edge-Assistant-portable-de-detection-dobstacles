"""La bande-son du film, faite avec les quatre notes que joue vraiment la carte.

    python video/son.py [--voix dossier]   ->  video/build/mix.wav   (après preparer.py, qui donne les temps et les motifs)

La voix : un fichier par phrase de temps.json, <dossier>/<nom>.wav (par défaut video/voix). Sans fichier, pas de voix.

Le buzzer du firmware joue 600, 900, 1500 et 2200 Hz : ré, la, fa dièse, do dièse. Ensemble, un accord de ré majeur 7.
Toute la musique est accordée sur lui (+20 cents). Piano, nappe et basse viennent du kit vidéo de Jihed (tools/sound/sound.py).
Chaque bruit a une cause visible à l'image. Ceux qui se répètent sont doux (attaque lente, peu d'aigus) et jamais deux fois identiques :
hauteur, force et place changent à chaque coup, et une rafale de petits bruits devient une seule phrase de quelques notes.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import butter, fftconvolve, resample_poly, sosfilt

HERE = Path(__file__).resolve().parent
D = json.loads((HERE / "build/donnees.js").read_text(encoding="utf-8").removeprefix("window.D = ").rstrip().rstrip(";"))
T, SR = D["temps"], 48000
DUR, DEC = float(T["duree"]), float(T["ouverture"])      # t = 0 au premier pas : l'ouverture interCon occupe les 5 s d'avant
N = int((DUR + DEC) * SR)
TT = np.arange(N) / SR - DEC
ACCORD = 0.20                                    # en demi-tons : la musique rejoint le buzzer, pas l'inverse
rng = np.random.default_rng(7)
BEAT = 0.625


class Piste:
    def __init__(self) -> None:
        self.x = np.zeros((N, 2))

    def add(self, sig: np.ndarray, at: float, pan: float = 0.0, gain: float = 1.0) -> None:
        i = int(max(0, at + DEC) * SR)
        if i < N:
            sig, a = sig[: N - i] * gain, np.pi / 4 * (1 + pan)
            self.x[i:i + len(sig), 0] += sig * np.cos(a)
            self.x[i:i + len(sig), 1] += sig * np.sin(a)


    def glisse(self, sig: np.ndarray, at: float, de: float, vers: float, gain: float) -> None:
        """Un son qui traverse l'image."""
        i = int(max(0, at + DEC) * SR)
        sig = sig[: N - i] * gain
        a = np.pi / 4 * (1 + np.linspace(de, vers, len(sig)))
        self.x[i:i + len(sig)] += np.stack([sig * np.cos(a), sig * np.sin(a)], 1)


def lp(x, f, o=2):
    return sosfilt(butter(o, f, "low", fs=SR, output="sos"), x, axis=0)


def hp(x, f, o=2):
    return sosfilt(butter(o, f, "high", fs=SR, output="sos"), x, axis=0)


def hz(m: float) -> float:
    return 440 * 2 ** ((m + ACCORD - 69) / 12)


def temps(sec: float) -> np.ndarray:
    return np.arange(int(sec * SR)) / SR


def piano(m, vel=0.5, dur=4.0, bright=1.0):
    f, t = hz(m), temps(dur)
    out, base = np.zeros_like(t), 0.55 + 0.9 * (f / 440) ** 0.6
    for k in range(1, 10):
        fk = f * k * np.sqrt(1 + 0.00035 * k * k)
        if fk > 7000 * bright:
            break
        out += (1 / k ** (1.9 - 0.5 * vel)) * (1 if k == 1 else 0.8) * np.sin(2 * np.pi * fk * t + rng.uniform(0, 6.28)) * np.exp(-t * base * k ** 0.7)
    x = lp((out * np.minimum(1, t / 0.006) + lp(rng.standard_normal(len(t)) * np.exp(-t * 180), 900) * 0.25) * vel, 1400 + 2600 * vel * bright)
    n = int(min(0.4, dur / 3) * SR)
    x[-n:] *= np.linspace(1, 0, n)
    return x * 0.32


def nappe(m, dur):
    t = temps(dur)
    return sum(np.sin(2 * np.pi * hz(m + d) * k * t + rng.uniform(0, 6.28)) / (k * k) for d in (-0.07, 0.0, 0.065) for k in (1, 3, 5))


def coup():
    t = temps(0.35)
    return np.sin(2 * np.pi * np.cumsum(46 + 70 * np.exp(-t * 28)) / SR) * np.exp(-t * 9)


def canne(f=1.0):
    """Le bout de la canne sur une nervure : un coup feutré, plus bois que plastique."""
    t = temps(0.3)
    corps = np.sin(2 * np.pi * 185 * f * t) * np.exp(-t * 24) + 0.3 * np.sin(2 * np.pi * 372 * f * t) * np.exp(-t * 42)
    return (corps * 0.6 + lp(rng.standard_normal(len(t)) * np.exp(-t * 75), 900) * 1.3) * np.minimum(1, t / 0.005)


def frotte(sec, bas=260, haut=1200):
    """Un frottement léger, sans début ni fin nets."""
    n = int(sec * SR)
    return lp(hp(rng.standard_normal(n), bas), haut) * np.hanning(n) ** 1.4


def touche():
    t = temps(0.09)
    return (lp(rng.standard_normal(len(t)) * np.exp(-t * 130), rng.uniform(1100, 1700)) * 1.3 + 0.4 * np.sin(2 * np.pi * rng.uniform(165, 215) * t) * np.exp(-t * 70)) * np.minimum(1, t / 0.003)


def goutte(m, sec=0.9):
    """Une note ronde et courte : remplace les grésillements."""
    t = temps(sec)
    return (np.sin(2 * np.pi * hz(m) * t) + 0.14 * np.sin(4 * np.pi * hz(m) * t) * np.exp(-t * 9)) * np.minimum(1, t / 0.012) * np.exp(-t * 5.5) * np.clip((sec - t) / 0.15, 0, 1)


def ping(m, sec=2.6):
    t = temps(sec)
    return sum(np.sin(2 * np.pi * hz(m) * k * t) * a * np.exp(-t * d) for k, a, d in ((1, 1, 2.2), (2, 0.16, 4.5), (3, 0.05, 8))) * np.minimum(1, t / 0.012)


def buzzer(c, sec, une_fois=False):
    """Le motif exact du firmware, à la vraie fréquence, adouci comme dans un petit boîtier. Et le moteur, plus grave.
    Il s'annonce puis s'efface : à force égale, un motif répété fatigue."""
    f, m = D["motifs"][c]
    t, per = temps(sec), sum(m) / 1000
    u, on = t % per, np.zeros_like(t)
    s = 0.0
    for j, d in enumerate(m):
        if j % 2 == 0:
            on[(u >= s) & (u < s + d / 1000)] = 1
        s += d / 1000
    k = np.hanning(int(0.022 * SR))
    env = np.convolve(on, k / k.sum(), "same")
    son = sum(np.sin(2 * np.pi * f * h * t) * a for h, a in ((1, 1.0), (2, 0.05), (3, 0.09)) if f * h < 5000) * (900 / max(f, 900)) ** 0.55      # l'oreille entend plus fort les aigus
    moteur = lp(np.sign(np.sin(2 * np.pi * 172 * t)) * 0.6 + np.sin(2 * np.pi * 86 * t), 420) * np.convolve(on, np.ones(int(0.03 * SR)) / int(0.03 * SR), "same")
    fin = np.clip((sec - t) / 0.3, 0, 1) * (0.32 + 0.68 * np.exp(-np.floor(t / per + 1e-6) * per / 0.8)) * (t < per if une_fois else 1)
    return lp(son, 3600) * env * fin, lp(moteur, 260) * fin * (c != 4)


def salle(x, sec=2.6, mix=0.3):
    n = int(sec * SR)
    out = np.empty_like(x)
    for c in (0, 1):
        ir = lp(np.random.default_rng(c + 1).standard_normal(n) * np.exp(-np.arange(n) / SR * 8.3 / sec), 5000)
        out[:, c] = x[:, c] * (1 - mix) + fftconvolve(x[:, c], ir / np.sqrt(np.sum(ir ** 2)))[:N] * mix * 1.2
    return out


CH = {"D": ([50, 57, 61, 64, 66], [62, 66, 69, 73, 76]), "Bm": ([47, 54, 57, 61, 62], [59, 62, 66, 69, 73]), "G": ([43, 50, 54, 57, 59], [55, 59, 62, 66, 69]),
      "A": ([45, 52, 57, 59, 62], [57, 59, 62, 64, 69]), "C#": ([49, 52, 57, 59, 64], [57, 61, 64, 66, 69])}
V = {n: t for n, t in T["voyages"]}
GRILLE = [(-4.9, "D"), (1.2, "G"), (6.5, "Bm"), (10, "D"), (T["logo"], "G"), (T["nom"], "D"), (T["labo"], "D"), (22.5, "Bm"), (25, "G"), (V["Monde"], "D"), (30, "Bm"), (32.5, "G"), (35, "C#"), (37.5, "A"),
          (V["Liaison"], "D"), (42.5, "Bm"), (45, "G"), (47.5, "A"), (V["Carte"], "D"), (52.5, "C#"), (55, "Bm"), (57.5, "G"), (60, "D"), (62.5, "Bm"), (65, "A"),
          (V["Modèle"], "G"), (70, "D"), (72.5, "Bm"), (75, "A"), (77.5, "Bm"), (T["alertes"], "D"), (V["Parcours"], "D"), (92.5, "Bm"), (95, "G"), (97.5, "D"), (100, "Bm"), (102.5, "A"),
          (T["six"], "D"), (V["Mesures"], "G"), (110, "D"), (112.5, "Bm"), (115, "A"), (T["honnete"], "Bm"), (119.5, "G"), (T["retour"], "D"), (125, "G"), (127, "A"), (T["fin"], "D")]


def film_de(prise: str, clip: float) -> float:
    """Instant du film où tombe un instant de la prise."""
    k = np.array(D["regie"][prise])
    return T[prise] + float(np.interp(clip, k[:, 1], k[:, 0]))


def voix(dossier: Path) -> tuple[np.ndarray, np.ndarray]:
    """Pose chaque phrase à son instant, au même niveau, et dit où l'on parle."""
    p, actif, noms = Piste(), np.zeros(N), T["voix"]
    for i, (nom, a, texte) in enumerate(noms):
        f = dossier / f"{nom}.wav"
        if not f.exists():
            print(f"  voix absente : {f.name}")
            continue
        x, sr = sf.read(f)
        x = x.mean(1) if x.ndim > 1 else x
        x = resample_poly(x, SR, sr) if sr != SR else x
        fort = np.nonzero(np.abs(x) > 0.02 * np.abs(x).max())[0]                          # sans les silences du début et de la fin
        x = hp(x[max(0, fort[0] - SR // 50):fort[-1] + SR // 8], 55)
        x[-SR // 25:] *= np.linspace(1, 0, len(x[-SR // 25:]))
        x = x + 0.35 * lp(hp(x, 80), 190)                                                  # un peu de corps
        env = np.sqrt(lp(x * x, 6).clip(1e-9))
        x = x * (env / np.percentile(env, 90)).clip(0.25, None) ** -0.3                      # égalise les mots faibles et forts
        x *= 10 ** ((-16 - lufs(np.stack([x, x], 1))) / 20)
        p.add(x * np.sqrt(2), a)
        actif[int((a + DEC) * SR):int((a + DEC) * SR) + len(x)] = 1
        fin, suite = a + len(x) / SR, noms[i + 1][1] if i + 1 < len(noms) else 99
        print(f"  {nom:9s} {a:6.2f} -> {fin:6.2f}  ({len(x) / SR:.2f} s){'   TROP LONG' if fin > suite - 0.15 else ''}  {texte}")
    return salle(p.x, 1.2, 0.07), actif


def main(dossier: Path, sortie: Path) -> None:
    mus, sec_, fx = Piste(), Piste(), Piste()
    # ---- nappe et accords
    pad = np.zeros(N)
    for i, (a, n) in enumerate(GRILLE):
        d = (GRILLE[i + 1][0] if i + 1 < len(GRILLE) else DUR) - a + 1.6
        t = temps(d)
        seg = (sum(nappe(x, d) for x in CH[n][0])[: len(t)] * np.minimum(1, t / 1.2) * np.clip((d - t) / 1.6, 0, 1))[: N - int((a + DEC) * SR)]
        pad[int((a + DEC) * SR):int((a + DEC) * SR) + len(seg)] += seg
    niveau = np.interp(TT, [-5, -2.5, 6.5, 9.9, 10.6, 13, 19, 20, 79.4, 80.4, 89.4, 90.2, 105, 107, 116.6, 118, 122, 128, 135], [0, 0.42, 0.42, 0.5, 1.0, 0.9, 1.0, 0.75, 0.75, 0.42, 0.42, 0.7, 1.0, 0.75, 0.75, 0.95, 1.0, 1.15, 1.1])
    pad = lp(pad, 900) * 0.05 * niveau
    mus.x += pad[:, None]
    # ---- pulsation : le pas du marcheur. Elle s'arrête quand on écoute les alertes et quand on parle des limites.
    acc = lambda s: next(n for a, n in reversed(GRILLE) if s >= a - 1e-6)  # noqa: E731
    for a, z, force in ((T["labo"], T["reponse"], 1.0), (T["parcours"], T["six"], 1.15), (V["Mesures"], T["honnete"] - 0.3, 0.9)):
        for b in range(int(round((z - a) / BEAT))):
            s = a + b * BEAT
            if b % 2 == 0:
                sec_.add(coup(), s, gain=0.17 * force)
            for h in (0, 1):
                x, q = CH[acc(s)][1][[0, 2, 1, 3, 2, 4, 3, 1][(2 * b + h) % 8]], s + h * BEAT / 2
                mus.add(piano(x, (0.30 + 0.08 * (b % 2 == 0 and h == 0) + rng.uniform(-0.03, 0.03)) * force, 1.6), q + rng.uniform(0, 0.008), -0.22 if h else 0.22, 0.8)
    for i, (a, n) in enumerate(GRILLE):
        if T["labo"] <= a < T["alertes"] or T["parcours"] <= a < T["honnete"]:
            d = GRILLE[i + 1][0] - a
            t = temps(d)
            sec_.add(lp(np.sin(2 * np.pi * hz(CH[n][0][0] - 12) * t) * np.minimum(1, t / 0.05) * np.clip((d - t) / 0.15, 0, 1), 140), a, gain=0.17)
            mus.add(piano(CH[n][0][0], 0.6, 3.5), a, gain=0.9)
        elif a >= 10:
            for j, x in enumerate(CH[n][0][1:]):
                mus.add(piano(x + 12, 0.3, 5.5), a + 0.02 + j * 0.075, -0.3 + j * 0.15)
    for a in (T["labo"], T["parcours"], T["retour"]):          # un piano à l'envers amène la reprise, au lieu d'un souffle
        sw = sum(piano(x, 0.45, 2.0) for x in CH["D"][1][:4])[::-1][-int(1.7 * SR):]
        mus.add(sw * np.linspace(0, 1, len(sw)) ** 1.6, a - 1.7, gain=0.8)
    signature = [74, 78, 81, 85]                                 # les quatre notes de la carte
    for a, g in ((T["nom"], 0.42), (T["six"], 0.62), (T["fin"] + 1.5, 0.46)):
        for j, m in enumerate(signature):
            mus.add(piano(m, g, 6, 1.2), a + (0.0 if a == T["six"] else 0.17 * j), -0.3 + 0.2 * j, 1.0)
    for j, x in enumerate([38, 50, 57, 62, 66]):
        mus.add(piano(x, 0.6, 6), T["six"], -0.2 + 0.1 * j)
    # ---- l'ouverture : le trait du logo est une canne, il fait donc le bruit d'une canne
    for a, g in ((0.5, 0.42), (1.0, 0.36), (1.55, 0.5), (4.7, 0.5)):
        fx.add(canne(rng.uniform(0.93, 1.07)), a - DEC, rng.uniform(-0.2, 0.2), g)
    fx.glisse(frotte(0.85), 1.45 - DEC, -0.3, 0.3, 0.10)          # il trace l'anneau
    env = sum(piano(x, 0.45, 2.0) for x in (50, 57, 62))[::-1][-int(1.1 * SR):]
    mus.add(env * np.linspace(0, 1, len(env)) ** 1.6, 1.02 - DEC, gain=0.55)
    fx.add(canne(0.75), 2.12 - DEC, 0.1, 0.4)                     # le point tombe
    for j, x in enumerate((38, 45, 50, 57)):
        mus.add(piano(x, 0.6, 5.5), 2.12 - DEC, -0.15 + 0.1 * j, 0.9)
    # ---- ce qu'on entend dans l'image
    pas = 0
    for t in D["clips"]["bande"]["ticks"][1:]:                   # le premier est celui qui finit l'ouverture
        cote = 1 if (pas := pas + 1) % 2 else -1                  # un coup à gauche, un coup à droite
        fx.add(canne(1 + 0.05 * cote + rng.uniform(-0.03, 0.03)), t, 0.25 * cote, rng.uniform(0.40, 0.55))
        fx.glisse(frotte(rng.uniform(0.4, 0.5)), t + 0.1, 0.2 * cote, -0.2 * cote, rng.uniform(0.022, 0.034))
    for a, g in ((T["echos"][0], 0.17), (T["echos"][1], 0.12), (T["logo"], 0.10), (T["retour"] + 0.1, 0.14), (T["fin"] + 0.3, 0.09)):
        fx.add(ping(86), a, 0, g)
        fx.add(ping(86), a + 0.42, 0.3, g * 0.22)
    fx.add(canne(0.7), T["chute"] + 0.45, 0, 0.42)
    sec_.add(coup(), T["chute"] + 0.45, gain=0.3)

    for i, (_, v) in enumerate(T["voyages"]):                    # le voyage : un seul glissement le long du bandeau, jamais le même
        fx.glisse(frotte(1.15, 220 + 30 * (i % 3), 950 + 140 * (i * 2 % 5)), v - 1.08, -0.6, 0.6, 0.085)
    for a, notes in ((T["pixels"] + 0.75, (86, 81, 78, 74)), (T["pixels"] + 2.0, (81, 78, 74, 69))):      # l'image se réduit : la phrase descend
        for k, x in enumerate(notes):
            fx.add(goutte(x), a + 0.15 * k + rng.uniform(0, 0.012), -0.25 + 0.1 * k, 0.05 - 0.006 * k)
    for k, x in enumerate((74, 78, 76, 81, 78, 85, 81, 86)):     # les octets partent
        fx.add(goutte(x), T["octets"] + 1.15 + 1.6 * (k / 8) ** 0.85 + rng.uniform(-0.015, 0.015), -0.6 + 0.16 * k, rng.uniform(0.026, 0.038))
    for k, a in enumerate([0.75, 1.4, 2.05, 2.7, 3.4]):          # une note par couche : l'accord se construit
        for j, x in enumerate(((62, 69), (66, 73), (69, 76), (73, 78), (74, 81))[k]):
            fx.add(goutte(x, 1.4), T["reseau"] + a + 0.03 * j, -0.5 + 0.25 * k, 0.05)
    for m in D["ui"]["fil"]["marks"] + D["ui"]["code"]["marks"]:
        prise = "fil" if m in D["ui"]["fil"]["marks"] else "code"
        s = film_de(prise, m[1])
        if m[0] in ("clic", "prise", "pose", "debranche", "rebranche", "selection"):
            fx.add(touche(), s, 0.1, rng.uniform(0.05, 0.07))
        if m[0] == "tape":
            for k in range(5):
                fx.add(touche(), s - 0.11 * (5 - k) + rng.uniform(-0.02, 0.03), rng.uniform(0, 0.2), rng.uniform(0.022, 0.045))
        if m[0] in ("televerse", "pose"):
            mus.add(piano(81, 0.32, 2.5), s + 0.05, 0.15, 0.6)
            mus.add(piano(86, 0.28, 2.5), s + 0.17, 0.2, 0.6)
    for i in range(3):
        mus.add(piano([74, 78, 81][i], 0.42, 3.5), T["chiffres"] + 0.1 + i * 0.75, -0.2 + 0.2 * i, 0.9)
    # ---- la carte elle-même
    carte = Piste()
    for i, c in enumerate([3, 2, 1, 4]):
        b, m = buzzer(c, 2.42)
        carte.add(b, T["alertes"] + i * 2.5 + 0.04, 0, 0.075)
        carte.add(m, T["alertes"] + i * 2.5 + 0.04, 0, 0.07)
    for i, c in enumerate([3, 3, 2, 1, 1, 4]):
        b, m = buzzer(c, 1.18, une_fois=True)              # pendant la marche, l'alerte ne sonne qu'une fois
        carte.add(b, T["parcours"] + i * 2.5 + 1.25, 0, 0.034)
        carte.add(m, T["parcours"] + i * 2.5 + 1.25, 0, 0.034)
    musique, bruits = salle(mus.x, 2.6, 0.3) + sec_.x, salle(fx.x, 2.2, 0.34) + salle(carte.x, 0.9, 0.16)
    niv = 10 ** ((-16 - lufs(hp(musique + bruits, 30))) / 20)
    parole, actif = voix(dossier)
    k = np.hanning(SR // 2)
    recul = fftconvolve(actif, k / k.sum(), "same").clip(0, 1)
    print(f"bruits : {20 * np.log10(np.std(bruits) / np.std(musique)):.1f} dB par rapport à la musique, {100 * np.sum(hp(bruits, 3000) ** 2) / np.sum(bruits ** 2):.1f} % d'énergie au-dessus de 3 kHz")
    fond = hp(musique * niv * 10 ** (-12 * recul / 20)[:, None] + bruits * niv * 10 ** (-9 * recul / 20)[:, None], 30)      # la musique recule quand on parle
    if actif.any():
        on = actif > 0
        print(f"voix {20 * np.log10(np.sqrt(np.mean(parole[on] ** 2)) / np.sqrt(np.mean(fond[on] ** 2))):.1f} dB au-dessus de la musique")
    mix = fond + parole
    mix *= np.interp(TT, [-DEC, 0.02 - DEC, DUR - 1.8, DUR - 0.05], [0, 1, 1, 0])[:, None]
    mix *= 10 ** ((-16 - lufs(mix)) / 20)
    limit = 10 ** (-1.6 / 20)
    k = 0.8 * limit                                              # arrondit les quelques crêtes les plus fortes
    over = np.abs(mix) > k
    mix[over] = np.sign(mix[over]) * (k + (limit - k) * np.tanh((np.abs(mix[over]) - k) / (limit - k)))
    sf.write(sortie, mix, SR, subtype="PCM_24")
    print(f"{DUR + DEC} s, {lufs(mix):.1f} LUFS, crête {20 * np.log10(np.abs(mix).max()):.1f} dB, {over.mean() * 100:.2f} % arrondi")
    for a, z, nom in ((-5, 0, "ouverture"), (0, 6.5, "canne"), (10, 13, "écho"), (13, 19, "logo"), (20, 40, "laboratoire"), (50, 67, "carte"), (80, 90, "alertes"), (90, 105, "parcours"), (105, 107, "six"), (117, 122, "limites"), (122, 128, "retour"), (128, 135, "fin")):
        x = mix[int((a + DEC) * SR):int((z + DEC) * SR)]
        print(f"  {nom:12s} {20 * np.log10(np.sqrt(np.mean(x ** 2)) + 1e-9):6.1f} dB")


def lufs(x: np.ndarray) -> float:
    import imageio_ffmpeg
    tmp = HERE / f"build/_mesure-{os.getpid()}.wav"
    sf.write(tmp, x, SR, subtype="PCM_24")
    log = subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-i", str(tmp), "-af", "loudnorm=print_format=json", "-f", "null", "-"], capture_output=True, text=True, encoding="utf-8", errors="replace").stderr
    tmp.unlink()
    return float(re.search(r'"input_i" : "(-?[\d.]+|-inf)"', log).group(1).replace("-inf", "-99"))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--voix", type=Path, default=HERE / "voix")
    ap.add_argument("--sortie", type=Path, default=HERE / "build/mix.wav")
    a = ap.parse_args()
    sys.exit(main(a.voix, a.sortie))
