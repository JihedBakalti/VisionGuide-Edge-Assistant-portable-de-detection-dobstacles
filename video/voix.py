"""La voix du film, avec le compte ElevenLabs de Jihed.

    python video/voix.py choix                ->  les voix d'homme françaises du compte
    python video/voix.py choix <voice_id>...  ->  video/build/voix-choix/*.mp3 : le même texte par voix, à écouter
    python video/voix.py film <voice_id>      ->  video/voix/<phrase>.wav : les phrases de temps.json, avec la voix choisie

    python video/voix.py decoupe prise.mp3   ->  video/voix/<phrase>.wav, depuis une prise faite sur le site (formule gratuite)

La clé vient de la variable ELEVENLABS_API_KEY (session ou compte Windows). Elle n'est jamais affichée ni écrite.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import soundfile as sf
from scipy.signal import resample_poly

HERE = Path(__file__).resolve().parent
PHRASES = json.loads((HERE / "temps.json").read_text(encoding="utf-8"))["voix"]
ESSAI = "interCon présente. Cette bande guide les pas. Elle ne dit pas ce qu'il y a devant. VisionGuide. Voir par le son, et le toucher."
MODELE = "eleven_v3"                              # le seul qui prenne vraiment son temps : 3 syllabes par seconde, contre 7 pour multilingual_v2
REGLAGES = {"stability": 0.5, "similarity_boost": 0.8}


def cle() -> str:
    k = os.environ.get("ELEVENLABS_API_KEY", "")
    if not k and sys.platform == "win32":
        import winreg
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, "Environment") as h:
                k = winreg.QueryValueEx(h, "ELEVENLABS_API_KEY")[0]
        except OSError:
            pass
    if not k.strip():
        sys.exit("Aucune clé : enregistrez ELEVENLABS_API_KEY dans Windows, puis relancez.")
    return k.strip()


def hauteur(f: Path) -> float:
    """Hauteur médiane de la voix, en Hz. Une voix grave d'homme est sous 105 Hz environ."""
    x, sr = sf.read(f)
    x = x.mean(1) if x.ndim > 1 else x
    x, sr = resample_poly(x, 1, sr // 8000), sr // (sr // 8000)      # 8 kHz suffisent pour la hauteur
    n, a, b, out = int(0.05 * sr), sr // 320, sr // 60, []
    seuil = 0.25 * np.sqrt(np.mean(x ** 2))
    for i in range(0, len(x) - 2 * n, n // 2):
        w = x[i:i + 2 * n] - x[i:i + 2 * n].mean()
        if np.sqrt(np.mean(w ** 2)) < seuil:
            continue
        c = np.correlate(w, w, "full")[len(w) - 1:]
        k = a + int(np.argmax(c[a:b]))
        if c[k] > 0.45 * c[0]:
            out.append(sr / k)
    return float(np.median(out)) if out else 0.0


def dire(client, voix: str, texte: str, dest: Path, **contexte) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    data = b"".join(client.text_to_speech.convert(voice_id=voix, text=texte, model_id=MODELE, output_format="mp3_44100_128", voice_settings=REGLAGES, seed=7, **contexte))
    mp3 = dest.with_suffix(".mp3")
    mp3.write_bytes(data)
    import imageio_ffmpeg
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-v", "error", "-i", str(mp3), "-ar", "48000", "-ac", "1", str(dest.with_suffix(".wav"))], check=True)


def raison(e: Exception) -> str:
    d = getattr(e, "body", None)
    d = d.get("detail", d) if isinstance(d, dict) else d
    return str(d.get("message", d) if isinstance(d, dict) else d or e)[:220]


def choix(client, voix: list[str]) -> None:
    """Sans identifiant : liste les voix d'homme françaises du compte. Avec : une même lecture par voix, à comparer."""
    s = client.user.subscription.get()
    print(f"formule {s.tier}, {s.character_count} crédits utilisés sur {s.character_limit}", flush=True)
    noms = {v.voice_id: v for v in client.voices.search(page_size=100).voices}
    if not voix:
        for v in noms.values():
            if (v.labels or {}).get("gender") == "male" and (v.labels or {}).get("language") == "fr":
                print(f"  {v.voice_id}  {v.name}")
        return

    def essai(vid: str) -> str:
        nom = noms[vid].name if vid in noms else vid
        f = HERE / "build/voix-choix" / (re.sub(r"\W+", "-", re.split(r" [-—] ", nom)[0]).strip("-") + ".wav")
        try:
            if not f.exists():                   # une voix déjà lue ne coûte pas deux fois
                dire(client, vid, ESSAI, f)
            return f"  {hauteur(f):4.0f} Hz  {sf.info(f).duration:4.1f} s  {nom}  [{vid}]"
        except Exception as e:  # noqa: BLE001
            return f"  refusée : {nom} : {raison(e)}"
    with ThreadPoolExecutor(2) as pool:
        for ligne in pool.map(essai, voix):
            print(ligne, flush=True)


def film(client, voix: str, dossier: Path) -> None:
    """Une seule prise, pour garder le même ton d'un bout à l'autre, puis on coupe."""
    f = HERE / f"build/prises/{voix}.wav"
    texte = (HERE / "lecture.txt").read_text(encoding="utf-8")
    if not f.exists():
        dire(client, voix, texte, f)
    decoupe(f, dossier)


def decoupe(fichier: Path, dossier: Path) -> None:
    """Un enregistrement fait sur le site (une seule prise, une pause entre les phrases) : on coupe aux plus longs silences."""
    import imageio_ffmpeg
    wav = dossier.with_name(f"_{dossier.name}.wav")
    dossier.mkdir(parents=True, exist_ok=True)
    subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-v", "error", "-i", str(fichier), "-ar", "48000", "-ac", "1", str(wav)], check=True)
    x, sr = sf.read(wav)
    wav.unlink()
    pas = sr // 100
    niveau = np.sqrt(np.mean(x[: len(x) // pas * pas].reshape(-1, pas) ** 2, 1))
    parle = np.nonzero(niveau > 0.03 * np.percentile(niveau, 98))[0]
    trous = sorted(sorted(zip(np.diff(parle), parle[:-1], parle[1:]), reverse=True)[: len(PHRASES) - 1], key=lambda g: g[1])
    debuts, fins = [parle[0]] + [g[2] for g in trous], [g[1] for g in trous] + [parle[-1]]
    print(f"plus courte pause gardée : {min(g[0] for g in trous) / 100:.2f} s")
    rythme = np.median([(b - a) / 100 / len(t) for a, b, (_, _, t) in zip(debuts, fins, PHRASES)])
    for a, b, (nom, _, texte) in zip(debuts, fins, PHRASES):
        seg, f = x[max(0, a - 6) * pas:(b + 14) * pas], dossier / f"{nom}.wav"
        sf.write(f, seg, sr, subtype="PCM_24")
        q = (b - a) / 100 / len(texte) / rythme
        print(f"  {nom:9s} {(b - a) / 100:4.1f} s{'   <- durée inattendue, à écouter' if not 0.6 < q < 1.7 else ''}  {texte}")
    print(f"  hauteur {hauteur(dossier / 'poitrine.wav'):.0f} Hz")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["choix", "film", "decoupe"])
    ap.add_argument("voix", nargs="*")
    ap.add_argument("--dossier", type=Path, default=HERE / "voix")
    a = ap.parse_args()
    if a.mode == "film" and len(a.voix) != 1:
        ap.error("donnez l'identifiant de la voix choisie")
    if a.mode == "decoupe":
        sys.exit(decoupe(Path(a.voix[0]), a.dossier))
    from elevenlabs.client import ElevenLabs
    c = ElevenLabs(api_key=cle(), timeout=45)
    choix(c, a.voix) if a.mode == "choix" else film(c, a.voix[0], a.dossier)
