"""Moteur int8 de référence : la même arithmétique entière que le C de la carte, en NumPy.

Requantification : q = (acc * mult) >> 32, puis arrondi (q + 2^(s-1)) >> s, borné à [0, 127].
Sur l'ESP32 cela tient en quatre instructions (MULSH, ADD, SRA, MIN/MAX), sans aucun flottant.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path

import numpy as np


@dataclass
class ConvQ:
    w: np.ndarray       # (sorties, 3, 3, entrées) int8
    b: np.ndarray       # int32
    mult: np.ndarray    # int32, un par filtre
    shift: np.ndarray   # décalage après le mot haut
    pool: bool
    pad: int


@dataclass
class DenseQ:
    w: np.ndarray       # (sorties, entrées) int8
    b: np.ndarray
    mult: np.ndarray
    shift: np.ndarray


@dataclass
class ModelQ:
    version: str
    size: int
    convs: list[ConvQ] = field(default_factory=list)
    fc1: DenseQ | None = None
    fc2: DenseQ | None = None
    out_scale: float = 1.0

    # ---------------------------------------------------------------- inférence
    def infer(self, img: np.ndarray, dist: np.ndarray, trace: bool = False):
        """img : (N, S, S) dans 0..127 ; dist : (N,) dans 0..127. Rend les logits int8 (N, 5)."""
        x = np.asarray(img, np.int32).reshape(-1, self.size, self.size, 1)
        maps = []
        for c in self.convs:
            if c.pad:
                x = np.pad(x, ((0, 0), (1, 1), (1, 1), (0, 0)))
            n, h, w, ch = x.shape
            win = np.lib.stride_tricks.sliding_window_view(x, (3, 3), axis=(1, 2))          # N H W C 3 3
            win = win.transpose(0, 1, 2, 4, 5, 3).reshape(-1, 9 * ch).astype(np.float64)
            # float64 représente exactement ces sommes (< 2^53) et profite du BLAS
            acc = (win @ c.w.reshape(len(c.w), -1).T.astype(np.float64)).astype(np.int64) + c.b
            x = requant(acc, c.mult, c.shift, 0).reshape(n, h - 2, w - 2, -1)
            if trace:
                maps.append(x)
            if c.pool:
                k = x.shape[1] // 2 * 2
                x = x[:, :k, :k].reshape(n, k // 2, 2, k // 2, 2, -1).max(axis=(2, 4))
        h = np.concatenate([x.reshape(len(x), -1), np.asarray(dist, np.int32).reshape(-1, 1)], 1).astype(np.float64)
        a = requant((h @ self.fc1.w.T.astype(np.float64)).astype(np.int64) + self.fc1.b, self.fc1.mult, self.fc1.shift, 0)
        o = requant((a.astype(np.float64) @ self.fc2.w.T.astype(np.float64)).astype(np.int64) + self.fc2.b, self.fc2.mult, self.fc2.shift, -127)
        return (o.astype(np.int8), maps, a) if trace else o.astype(np.int8)

    def confidence(self, logits: np.ndarray) -> np.ndarray:
        z = logits.astype(np.float64) * self.out_scale
        z = np.exp(z - z.max(1, keepdims=True))
        return z.max(1) / z.sum(1)

    # ---------------------------------------------------------------- budgets
    @property
    def params(self) -> int:
        return sum(l.w.size + l.b.size for l in (*self.convs, self.fc1, self.fc2))

    @property
    def flash_bytes(self) -> int:
        """Poids int8 + biais int32 + multiplicateurs int32 + décalages int8."""
        return sum(l.w.size + 9 * l.b.size for l in (*self.convs, self.fc1, self.fc2))

    @property
    def macs(self) -> int:
        s, total = self.size, 0
        for c in self.convs:
            s = s - 2 + 2 * c.pad
            total += s * s * c.w.size
            s = s // 2 if c.pool else s
        return total + self.fc1.w.size + self.fc2.w.size

    # ---------------------------------------------------------------- fichier
    def save(self, path: Path) -> None:
        d = {"version": self.version, "size": self.size, "out_scale": self.out_scale, "n": len(self.convs)}
        for name, l in [(f"c{i}", c) for i, c in enumerate(self.convs)] + [("f1", self.fc1), ("f2", self.fc2)]:
            for k in ("w", "b", "mult", "shift"):
                d[f"{name}_{k}"] = getattr(l, k)
            if isinstance(l, ConvQ):
                d[f"{name}_pool"], d[f"{name}_pad"] = l.pool, l.pad
        np.savez_compressed(path, **d)

    @staticmethod
    def load(path: Path) -> "ModelQ":
        z = np.load(path)
        g = lambda n: {k: z[f"{n}_{k}"] for k in ("w", "b", "mult", "shift")}  # noqa: E731
        return ModelQ(str(z["version"]), int(z["size"]),
                      [ConvQ(**g(f"c{i}"), pool=bool(z[f"c{i}_pool"]), pad=int(z[f"c{i}_pad"])) for i in range(int(z["n"]))],
                      DenseQ(**g("f1")), DenseQ(**g("f2")), float(z["out_scale"]))


def requant(acc: np.ndarray, mult: np.ndarray, shift: np.ndarray, lo: int) -> np.ndarray:
    q = (acc * mult.astype(np.int64)) >> 32
    s = shift.astype(np.int64)
    return np.clip((q + (np.int64(1) << (s - 1))) >> s, lo, 127).astype(np.int32)


def fixed_point(m: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Réel m < 0,25 -> (mult int32, s) avec m = mult / 2^(32 + s), s >= 1."""
    m = np.maximum(np.asarray(m, np.float64), 1e-12)
    s = np.floor(-np.log2(m)).astype(np.int64) - 1           # place mult dans [2^30, 2^31)
    s = np.clip(s, 1, 24)
    mult = np.round(m * np.exp2(32 + s)).astype(np.int64)
    over = mult >= 2 ** 31
    s = np.where(over, s - 1, s)
    mult = np.where(over, np.round(m * np.exp2(32 + s)).astype(np.int64), mult)
    if (s < 1).any() or (mult >= 2 ** 31).any():
        raise ValueError("facteur d'échelle hors du domaine représentable")
    return mult.astype(np.int32), s.astype(np.int8)


def gateway_16(frame64: np.ndarray, size: int = 16) -> np.ndarray:
    """Passerelle PC : 64x64 (0..255) -> moyenne par blocs -> 0..127 entier. Exact, sans flottant."""
    k = 64 // size
    s = np.asarray(frame64, np.int64).reshape(-1, size, k, size, k).sum(axis=(2, 4))
    return ((2 * s * 127 + 255 * k * k) // (2 * 255 * k * k)).astype(np.uint8)
