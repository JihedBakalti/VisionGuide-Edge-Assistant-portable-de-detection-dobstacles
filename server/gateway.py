"""Passerelle PC : prétraitement 64x64 -> 16x16, trame série, lecture de la télémétrie, contrôle Python."""
from __future__ import annotations

import sys
from collections import deque
from dataclasses import dataclass
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ml"))
from int8_engine import ModelQ, gateway_16  # noqa: E402

CLASSES = ["Voie libre", "Escalier", "Mur/Porte", "Personne/Obstacle", "AUTRE"]
BAUD = 115200
FRAME_BYTES = 259


def packet(pixels: np.ndarray) -> bytes:
    """0xAA 0x55 | 256 pixels (0..127) | XOR. Les pixels ne valent jamais 0xAA : la synchronisation est sûre."""
    body = np.asarray(pixels, np.uint8).ravel()
    if body.size != 256 or body.max(initial=0) > 127:
        raise ValueError("il faut 256 pixels entre 0 et 127")
    return b"\xaa\x55" + body.tobytes() + bytes([int(np.bitwise_xor.reduce(body))])


def wire_ms(n: int, baud: int = BAUD) -> float:
    return n * 10_000 / baud          # 8N1 : 10 bits par octet


@dataclass
class Telemetry:
    n: int
    xor: int
    raw: int
    decision: int
    confidence: float
    distance_cm: float
    distance_q: int
    inference_us: int
    logits: list[int]


def parse(line: str) -> Telemetry | None:
    """$VG,n,xor,brute,decision,confiance_pm,distance_mm,distance_q,inference_us,l0..l4"""
    if not line.startswith("$VG,"):
        return None
    try:
        v = [int(x) for x in line[4:].split(",")]
    except ValueError:
        return None
    if len(v) != 13 or not (0 <= v[2] < 5 and 0 <= v[3] < 5):
        return None
    return Telemetry(v[0], v[1], v[2], v[3], v[4] / 1000, v[5] / 10, v[6], v[7], v[8:])


@dataclass
class Sent:
    seq: int
    pixels: np.ndarray
    xor: int
    at: float
    meta: dict


class Pending:
    """Associe chaque réponse de la carte à la trame envoyée, même si une trame s'est perdue."""

    def __init__(self) -> None:
        self.q: deque[Sent] = deque(maxlen=64)
        self.lost = 0

    def push(self, s: Sent) -> None:
        self.q.append(s)

    def match(self, xor: int) -> Sent | None:
        for k, s in enumerate(self.q):
            if s.xor == xor:
                self.lost += k
                for _ in range(k + 1):
                    self.q.popleft()
                return s
        return None

    def clear(self) -> None:
        self.q.clear()


__all__ = ["BAUD", "CLASSES", "FRAME_BYTES", "ModelQ", "Pending", "Sent", "Telemetry", "gateway_16", "packet", "parse", "wire_ms"]
