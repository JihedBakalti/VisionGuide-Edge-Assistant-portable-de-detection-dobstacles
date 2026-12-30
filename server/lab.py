"""L'atelier : relie le navigateur, le circuit, la carte virtuelle et la passerelle."""
from __future__ import annotations

import asyncio
from collections import deque
import base64
import struct
import time
from pathlib import Path

import numpy as np

from .board import Board, compile_sketch, original_files, profile
from .circuit import Circuit, PinState
from .gateway import BAUD, FRAME_BYTES, ModelQ, Pending, Sent, gateway_16, packet, parse, wire_ms
from .metrics import Journal, Metrics

ROOT = Path(__file__).resolve().parents[1]
HEADER = struct.Struct("<BBBBIff")        # type, vérité, alternative, ambigu, seq, distance_cm, capture_ms
FRAME_LEN = HEADER.size + 64 * 64
NONE = 255


class Lab:
    def __init__(self) -> None:
        self.clients: set[asyncio.Queue] = set()
        self.console: deque[dict] = deque(maxlen=40)      # dernières lignes du moniteur série, pour une page qui s'ouvre
        self.pilot: asyncio.Queue | None = None      # la seule page dont les images et le câblage comptent
        self.loop: asyncio.AbstractEventLoop | None = None
        self.board = Board(self._from_thread)
        self.circuit = Circuit({"parts": [{"id": "esp", "type": "esp32"}], "wires": []})
        self.analysis = self.circuit.analyse()
        self.pins: dict[int, PinState] = {}
        self.pending, self.metrics, self.journal = Pending(), Metrics(), Journal(ROOT / "logs")
        self.model = ModelQ.load(ROOT / "ml" / "artifacts" / "model_int8.npz")
        self.files = original_files()
        self.exe: str | None = None
        self.state, self.detail = "off", ""
        self.want_on = True
        self.reboots = 0
        self.distance = 0.0
        self.baud = BAUD
        self.wire_busy_until = 0.0
        self.rx_text = bytearray()
        self.dirty = False
        self.count = 0

    # ------------------------------------------------------------ diffusion
    def push(self, **msg) -> None:
        if msg.get("t") == "serial" and msg.get("kind") != "telemetry":
            self.console.append(msg)
        for q in self.clients:
            if q.qsize() < 400:           # un onglet bloqué ne doit pas remplir la mémoire
                q.put_nowait(msg)

    def join(self, q: asyncio.Queue) -> None:
        for m in self.snapshot():
            q.put_nowait(m)
        self.clients.add(q)
        self.take(self.pilot or q)

    def leave(self, q: asyncio.Queue) -> None:
        self.clients.discard(q)
        if self.pilot is q:
            self.take(next(iter(self.clients), None))

    def take(self, q: asyncio.Queue | None) -> None:
        """Deux pages ouvertes enverraient deux flux d'images à la même carte : une seule pilote."""
        self.pilot = q
        for c in self.clients:
            c.put_nowait({"t": "pilot", "you": c is q})

    def snapshot(self) -> list[dict]:
        return [{"t": "hello", "files": self.files, "profile": profile(), "model": {"version": self.model.version, "params": self.model.params, "macs": self.model.macs, "flash": self.model.flash_bytes, "convs": [int(c.w.shape[0]) for c in self.model.convs]}, "baud": self.baud},
                *self.console, self._board_msg(), self._circuit_msg(), self._io_msg(), {"t": "metrics", **self.metrics.summary()}]

    def _board_msg(self) -> dict:
        return {"t": "board", "state": self.state, "detail": self.detail}

    def _circuit_msg(self) -> dict:
        return {"t": "circuit", **self.analysis, "burnt": sorted(self.circuit.burnt)}

    def set_state(self, state: str, detail: str = "") -> None:
        self.state, self.detail = state, detail
        self.push(**self._board_msg())

    # ------------------------------------------------------------ carte
    async def build(self, files: dict[str, str]) -> dict:
        self.push(t="building")
        r = await asyncio.to_thread(compile_sketch, files)
        if r["ok"]:
            self.files = {**self.files, **files}
            self.exe, self.want_on, self.reboots = r["exe"], True, 0
            self.power()
        r = {k: v for k, v in r.items() if k != "exe"}
        self.push(t="build", **r)
        return r

    def power(self) -> None:
        """(Re)démarre ou éteint la carte selon l'interrupteur et l'état de l'alimentation."""
        self.board.stop()
        self.pins = {}
        self.pending.clear()
        self.rx_text.clear()
        self.wire_busy_until = 0.0
        self.refresh_io()
        if not self.want_on:
            return self.set_state("off", "Carte éteinte.")
        if not self.analysis["powered"]:
            return self.set_state("fault", "Alimentation coupée : corrigez le court-circuit.")
        if not self.exe:
            return self.set_state("off", "Aucun programme téléversé.")
        self.board.start(self.exe)
        s = self.analysis["sonar"]
        self.board.send(f"U {self.baud}", f"D {self.distance:.1f}", f"P {s['trig']} {s['echo']}" if s else "P - -")
        self.set_state("on")

    def _from_thread(self, kind: str, us: float, data: object) -> None:
        if self.loop and not self.loop.is_closed():
            self.loop.call_soon_threadsafe(self.on_board, self.board.generation, kind, us, data)

    def on_board(self, generation: int, kind: str, us: float, data) -> None:
        if generation != self.board.generation:
            return
        if kind == "uart":
            self.rx_text += data
            while b"\n" in self.rx_text:
                line, _, rest = bytes(self.rx_text).partition(b"\n")
                self.rx_text = bytearray(rest)
                self.on_line(line.decode("utf-8", "replace").rstrip("\r"), us)
        elif kind == "gpio":
            pin, mode, level = data
            st = self.pins.setdefault(pin, PinState())
            st.mode, st.level = mode, level
            self.touch()
        elif kind == "pwm":
            pin, hz, duty = data
            st = self.pins.setdefault(pin, PinState(3))
            st.hz, st.duty = hz, duty
            self.touch()
        elif kind == "begin":
            self.push(t="serial", us=us, line=f"[UART0] {data[0]} bauds, tampon de réception {data[1]} octets", kind="info")
        elif kind == "overflow":
            self.push(t="serial", us=us, line=f"[UART0] tampon plein : {data} octets perdus", kind="error")
        elif kind == "crash":
            self.push(t="serial", us=us, line=str(data), kind="error")
        elif kind == "exit":
            self.reboots += 1
            self.pins = {}
            self.touch()
            if self.reboots <= 3:
                self.set_state("crash", "Le programme a planté : redémarrage…")
                assert self.loop
                self.loop.call_later(1.2, self._reboot, self.board.generation)
            else:
                self.set_state("crash", "Le programme plante en boucle. Corrigez-le puis téléversez.")

    def _reboot(self, generation: int) -> None:
        if generation == self.board.generation and self.want_on and self.state == "crash":
            self.power()

    def on_line(self, line: str, us: float) -> None:
        t = parse(line)
        if t is None:
            self.push(t="serial", us=us, line=line, kind="text")
            return
        now, sent = time.perf_counter(), self.pending.match(t.xor)
        if sent is None:
            self.push(t="serial", us=us, line=line, kind="telemetry")
            return
        self.reboots = 0
        self.count += 1
        show = self.count % 2 == 0
        dist = np.array([t.distance_q])
        ref, maps, hidden = self.model.infer(sent.pixels[None], dist, trace=True)
        same = ref[0].tolist() == t.logits
        up, infer = wire_ms(FRAME_BYTES, self.baud), t.inference_us / 1000
        travel = (now - sent.at) * 1000
        m = sent.meta
        stages = {"capture": round(m["capture_ms"], 2), "gateway": round(m["gateway_ms"], 2), "uart": round(up, 2), "wait": round(max(0.0, travel - up - infer), 2), "inference": round(infer, 3)}
        total = sum(stages.values())
        self.metrics.add(label=m["label"], alt=m["alt"], ambiguous=m["ambiguous"], raw=t.raw, decision=t.decision, latency_ms=total, seen_at=m["seen_at"], identical=same)
        self.journal.write(round(now, 4), sent.seq, m["label"], t.raw, t.decision, t.confidence, t.distance_cm, t.inference_us, round(total, 2), int(same))
        z = np.array(t.logits) * self.model.out_scale
        p = np.exp(z - z.max())
        msg = {"t": "telemetry", "seq": sent.seq, "n": t.n, "raw": t.raw, "decision": t.decision, "confidence": t.confidence, "distance": t.distance_cm, "us": t.inference_us,
               "logits": t.logits, "probs": [round(float(v), 4) for v in p / p.sum()], "stages": stages, "total": round(total, 1), "same": same, "line": line, "truth": m["label"], "alt": m["alt"], "ambiguous": m["ambiguous"]}
        if show:
            msg["maps"] = [base64.b64encode(a[0].transpose(2, 0, 1).astype(np.uint8).tobytes()).decode() for a in maps]
            msg["hidden"] = hidden[0].tolist()
        self.push(**msg)
        if self.count % 8 == 0:
            self.push(t="metrics", **self.metrics.summary())
            self.journal.flush()

    # ------------------------------------------------------------ circuit
    def touch(self) -> None:
        """Regroupe les changements d'un même instant en une seule résolution."""
        if not self.dirty and self.loop:
            self.dirty = True
            self.loop.call_soon(self.refresh_io)

    def refresh_io(self) -> None:
        self.dirty = False
        self.push(**self._io_msg())

    def _io_msg(self) -> dict:
        on = bool(self.analysis["powered"])
        s = self.circuit.solve(self.pins, powered=on)
        if self.circuit.burn(s):
            s = self.circuit.solve(self.pins, powered=on)
            self.analysis = self.circuit.analyse()
            self.push(**self._circuit_msg())
        levels = self.circuit.input_levels(self.pins) if on else {}
        if levels:
            self.board.send(*[f"I {g} {'-' if v is None else v}" for g, v in levels.items()])
        return {"t": "io", "led": {k: round(v * 1000, 2) for k, v in s.led.items()}, "buzzer": s.buzzer, "vibrator": s.vibrator, "burnt": sorted(self.circuit.burnt),
                "pins": {g: [p.mode, p.level, p.hz, p.duty] for g, p in self.pins.items()}, "amps": round(s.i5v, 3)}

    def set_circuit(self, data: dict) -> None:
        burnt = self.circuit.burnt
        c = Circuit(data)
        c.burnt = {k for k in burnt if k in c.parts}
        before, self.circuit = self.analysis, c
        self.analysis = c.analyse()
        self.push(**self._circuit_msg())
        if self.analysis["powered"] != before["powered"]:
            self.power()
            return
        s = self.analysis["sonar"]
        self.board.send(f"P {s['trig']} {s['echo']}" if s else "P - -")
        self.refresh_io()

    # ------------------------------------------------------------ passerelle
    def on_frame(self, data: bytes) -> None:
        t0 = time.perf_counter()
        _, label, alt, ambiguous, seq, dist, capture_ms = HEADER.unpack_from(data)
        if label != NONE and not (label < 5 and alt < 5):
            return
        self.distance = dist if 0 <= dist <= 400 else 0.0
        self.board.send(f"D {self.distance:.1f}")
        if self.state != "on":
            return
        if self.wire_busy_until - t0 > 0.045:          # le fil est encore occupé : mieux vaut une image fraîche
            self.metrics.dropped += 1
            return
        px = gateway_16(np.frombuffer(data, np.uint8, offset=HEADER.size).reshape(64, 64), self.model.size)[0]
        pkt = packet(px)
        self.board.uart(pkt)
        now = time.perf_counter()
        self.wire_busy_until = max(self.wire_busy_until, now) + wire_ms(len(pkt), self.baud) / 1000
        meta = {"label": None if label == NONE else label, "alt": None if label == NONE else alt, "ambiguous": bool(ambiguous), "capture_ms": min(capture_ms, 1000.0), "gateway_ms": (now - t0) * 1000, "seen_at": t0 - capture_ms / 1000}
        self.pending.push(Sent(seq, px, pkt[-1], now, meta))
        self.push(t="packet", seq=seq, px=base64.b64encode(px.tobytes()).decode(), xor=pkt[-1], gateway_ms=round(meta["gateway_ms"], 2))

    def command(self, msg: dict, sender: asyncio.Queue | None = None) -> None:
        kind = msg.get("t")
        if kind == "pilot" and sender is not None:
            self.take(sender)
        elif kind == "circuit" and sender is self.pilot:
            self.set_circuit(msg["data"])
        elif kind == "power":
            self.want_on, self.reboots = bool(msg["on"]), 0
            self.power()
        elif kind == "reset":
            self.want_on, self.reboots = True, 0
            self.power()
        elif kind == "replace":
            self.circuit.burnt.discard(msg["part"])
            self.analysis = self.circuit.analyse()
            self.push(**self._circuit_msg())
            self.refresh_io()
        elif kind == "baud" and int(msg["value"]) in (9600, 57600, 115200, 230400, 460800, 921600):
            self.baud = int(msg["value"])
            self.board.send(f"U {self.baud}")
            self.push(t="baud", value=self.baud)
        elif kind == "metrics.reset":
            self.metrics.reset()
            self.push(t="metrics", **self.metrics.summary())
