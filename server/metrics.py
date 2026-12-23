"""Mesures en direct : justesse, latences, fausses alertes, dérive (section 5 et 6 du cahier des charges)."""
from __future__ import annotations

import csv
import time
from collections import deque
from pathlib import Path

AUTRE = 4
DRIFT_WINDOW_S, DRIFT_LIMIT, DRIFT_MIN = 300, 0.20, 60


def percentile(values, q: float) -> float | None:
    v = sorted(values)
    return round(v[min(len(v) - 1, int(q * len(v)))], 2) if v else None


class Metrics:
    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.frames = self.scored = self.raw_ok = self.vote_ok = 0
        self.confusion = [[0] * 5 for _ in range(5)]
        self.latency: deque[float] = deque(maxlen=600)
        self.alert_delay: deque[float] = deque(maxlen=100)
        self.checked = self.identical = 0
        self.dropped = 0
        self.false_alarms = 0
        self.first = self.last = 0.0
        self.active_s = 0.0
        self.recent: deque[tuple[float, bool]] = deque()
        self._label: int | None = None
        self._since: float | None = None       # première image où le réseau reconnaît le danger présent
        self._stable = 0
        self._warned = False
        self._previous: int | None = None
        self._in_false = False

    def add(self, *, label: int | None, alt: int | None, ambiguous: bool, raw: int, decision: int, latency_ms: float, seen_at: float, identical: bool) -> None:
        now = time.perf_counter()
        if self.last and now - self.last < 1.0:
            self.active_s += now - self.last          # les pauses ne comptent pas dans « par 10 min »
        self.first, self.last = self.first or now, now
        self.frames += 1
        self.latency.append(latency_ms)
        self.checked += 1
        self.identical += identical
        self.recent.append((now, decision == AUTRE))
        while self.recent and now - self.recent[0][0] > DRIFT_WINDOW_S:
            self.recent.popleft()
        if label is None:
            self._label = self._previous = None
            return
        self.scored += 1
        ok = {label, alt} if ambiguous else {label}
        self.raw_ok += raw in ok
        self.vote_ok += decision in ok
        self.confusion[label][decision if decision not in ok else label] += 1

        if label != self._label:               # une alerte déjà en cours ne mesure aucun temps de réaction
            self._label, self._since, self._stable, self._warned = label, None, 0, self._previous == label
        self._stable += 1
        self._previous = decision
        if label in (1, 2, 3) and not self._warned:
            if raw == label and self._since is None:
                self._since = seen_at
            if decision == label:
                self._warned = True
                self.alert_delay.append((now - (seen_at if self._since is None else self._since)) * 1000)
        false = label == 0 and not ambiguous and self._stable > 3 and decision in (1, 2, 3)
        self.false_alarms += false and not self._in_false
        self._in_false = false

    def drift(self) -> dict:
        n = len(self.recent)
        share = sum(o for _, o in self.recent) / n if n else 0.0
        return {"share": round(share, 3), "alarm": n >= DRIFT_MIN and share > DRIFT_LIMIT}

    def summary(self) -> dict:
        pct = lambda a, b: round(100 * a / b, 1) if b else None  # noqa: E731
        return {
            "frames": self.frames, "scored": self.scored, "raw": pct(self.raw_ok, self.scored), "voted": pct(self.vote_ok, self.scored),
            "confusion": self.confusion, "latency": {"p50": percentile(self.latency, 0.5), "p95": percentile(self.latency, 0.95)},
            "alert": {"p50": percentile(self.alert_delay, 0.5), "p95": percentile(self.alert_delay, 0.95), "n": len(self.alert_delay)},
            "checked": self.checked, "identical": self.identical, "dropped": self.dropped, "false_alarms": self.false_alarms,
            "active_s": round(self.active_s, 1), "false_per_10min": round(self.false_alarms * 600 / self.active_s, 2) if self.active_s > 30 else None,
            "drift": self.drift(),
        }


class Journal:
    """Télémétrie conservée sur le disque, une ligne par trame (surveillance MLOps)."""

    FIELDS = ["t", "seq", "truth", "raw", "decision", "confidence", "distance_cm", "inference_us", "latency_ms", "c_equals_python"]

    def __init__(self, folder: Path) -> None:
        folder.mkdir(exist_ok=True)
        self.path = folder / time.strftime("session-%Y%m%d-%H%M%S.csv")
        self.file = None

    def write(self, *row) -> None:
        if self.file is None:                          # rien n'est créé tant qu'aucune trame n'arrive
            self.file = self.path.open("w", newline="", encoding="utf-8")
            self.csv = csv.writer(self.file)
            self.csv.writerow(self.FIELDS)
        self.csv.writerow(row)

    def close(self) -> None:
        if self.file:
            self.file.close()
            self.file = None

    def flush(self) -> None:
        if self.file:
            self.file.flush()
