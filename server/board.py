"""La carte virtuelle : compilation du croquis, processus, et lien série."""
from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import threading
import time
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
FIRMWARE = ROOT / "firmware" / "visionguide"
CORE = ROOT / "virtual_esp32"
BUILD = ROOT / "build"
FILES = ("visionguide.ino", "model_inference.h", "model_weights.h")
FLAGS = ["-std=gnu++20", "-funsigned-char", "-DARDUINO=10819", "-DESP32", "-DARDUINO_ARCH_ESP32", "-DVG_VIRTUAL"]
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
DIAG = re.compile(r"^(?P<file>[^:\n]+(?::\\[^:\n]+)?):(?P<line>\d+):(?P<col>\d+): (?P<kind>error|warning|fatal error): (?P<msg>.*)$", re.M)
PROTOTYPE = re.compile(r"^(?!\s)(?!static\b.*\binline\b)((?:[A-Za-z_][\w:<>]*[\s*&]+)+)([A-Za-z_]\w*)\s*\(([^;{}()]*)\)\s*\{", re.M)
KEYWORDS = {"if", "for", "while", "switch", "else", "return", "struct", "class", "enum", "union", "namespace"}


def profile() -> dict:
    p = ROOT / "ml" / "artifacts" / "esp32_profile.json"
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def original_files() -> dict[str, str]:
    return {n: (FIRMWARE / n).read_text(encoding="utf-8") for n in FILES}


def sketch_to_cpp(source: str) -> str:
    """Comme l'IDE Arduino : ajoute Arduino.h et les prototypes des fonctions du croquis."""
    protos = []
    for m in PROTOTYPE.finditer(source):
        words = m[1].split()
        if words[0] in KEYWORDS or "constexpr" in words or m[2] in KEYWORDS or "=" in m[3]:
            continue
        protos.append((m.start(), f"{m[1].strip()} {m[2]}({m[3].strip()});"))
    first = protos[0][0] if protos else len(source)
    line = source.count("\n", 0, first) + 1
    head = '#include <Arduino.h>\n#line 1 "visionguide.ino"\n' + source[:first]
    return head + "\n" + "\n".join(p for _, p in protos) + f'\n#line {line} "visionguide.ino"\n' + source[first:]


def _run(cmd: list[str], cwd: Path) -> subprocess.CompletedProcess:
    return subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90, creationflags=NO_WINDOW)


_core_lock = threading.Lock()


def core_object() -> Path:
    """Le « cœur » Arduino virtuel, compilé une seule fois tant que ses sources ne changent pas."""
    key = hashlib.sha256(b"".join((CORE / n).read_bytes() for n in ("Arduino.h", "core.cpp")) + " ".join(FLAGS).encode()).hexdigest()[:12]
    out = BUILD / f"core-{key}.o"
    with _core_lock:
        if not out.exists():
            BUILD.mkdir(exist_ok=True)
            r = _run(["g++", *FLAGS, "-O2", "-c", str(CORE / "core.cpp"), "-o", str(out)], CORE)
            if r.returncode:
                raise RuntimeError("compilation de la carte virtuelle impossible :\n" + r.stderr)
    return out


def compile_sketch(files: dict[str, str], tag: str = "app") -> dict:
    """Compile le croquis (non modifié) contre la carte virtuelle. Rend le binaire ou les erreurs."""
    t0 = time.perf_counter()
    if shutil.which("g++") is None:
        return {"ok": False, "log": "g++ est introuvable (installer MinGW-w64 et l'ajouter au PATH).", "diagnostics": [], "seconds": 0}
    unknown = set(files) - set(FILES)
    if unknown:
        return {"ok": False, "log": f"fichier inattendu : {sorted(unknown)}", "diagnostics": [], "seconds": 0}
    core, src = core_object(), {**original_files(), **files}
    cycles = int(profile().get("cycles", 0))
    key = hashlib.sha256(json.dumps([src, cycles, core.name], sort_keys=True).encode()).hexdigest()[:12]
    work = BUILD / f"{tag}-{key}"
    exe = work / "firmware.exe"
    if not exe.exists():
        work.mkdir(parents=True, exist_ok=True)
        for n, text in src.items():
            (work / n).write_text(text, encoding="utf-8", newline="\n")
        (work / "sketch.cpp").write_text(sketch_to_cpp(src["visionguide.ino"]), encoding="utf-8", newline="\n")
        r = _run(["g++", *FLAGS, f"-DVG_CYCLES={cycles}", "-O1", "-Wall", "-Wno-unused-function", f"-I{CORE}", "-I.", "sketch.cpp", str(core), "-static", "-o", "firmware.exe"], work)
        diags = [{"file": Path(m["file"]).name, "line": int(m["line"]), "col": int(m["col"]), "kind": "error" if "error" in m["kind"] else "warning", "message": m["msg"]} for m in DIAG.finditer(r.stderr)]
        if r.returncode:
            shutil.rmtree(work, ignore_errors=True)
            return {"ok": False, "log": r.stderr.strip()[:6000] or "échec de l'édition de liens", "diagnostics": diags, "seconds": round(time.perf_counter() - t0, 2)}
        (work / "diagnostics.json").write_text(json.dumps(diags), encoding="utf-8")
    prune(tag, keep=work)
    diags = json.loads((work / "diagnostics.json").read_text(encoding="utf-8"))
    return {"ok": True, "exe": str(exe), "log": "", "diagnostics": diags, "seconds": round(time.perf_counter() - t0, 2)}


def prune(tag: str, keep: Path, limit: int = 6) -> None:
    old = sorted((p for p in BUILD.glob(f"{tag}-*") if p != keep), key=lambda p: p.stat().st_mtime, reverse=True)
    for p in old[limit:]:
        shutil.rmtree(p, ignore_errors=True)      # un binaire encore ouvert reste, sans gravité


class Board:
    """Un processus = une carte. Les évènements sont remis à `on_event(kind, virtual_us, data)`."""

    def __init__(self, on_event: Callable[[str, float, object], None]) -> None:
        self.on_event = on_event
        self.proc: subprocess.Popen | None = None
        self.lock = threading.Lock()
        self.generation = 0

    @property
    def running(self) -> bool:
        return self.proc is not None and self.proc.poll() is None

    def start(self, exe: str) -> None:
        self.stop()
        with self.lock:
            self.generation += 1
            self.proc = subprocess.Popen([exe], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, creationflags=NO_WINDOW)
            threading.Thread(target=self._listen, args=(self.proc, self.generation), daemon=True).start()

    def stop(self) -> None:
        with self.lock:
            p, self.proc = self.proc, None
            self.generation += 1
        if p and p.poll() is None:
            p.kill()
            p.wait(5)

    def send(self, *lines: str) -> None:
        with self.lock:
            p = self.proc
            if p is None or p.poll() is not None or p.stdin is None:
                return
            try:
                p.stdin.write(("\n".join(lines) + "\n").encode())
                p.stdin.flush()
            except OSError:
                pass

    def uart(self, data: bytes) -> None:
        self.send("R " + data.hex())

    def _listen(self, p: subprocess.Popen, generation: int) -> None:
        assert p.stdout is not None
        crashed = False
        for raw in p.stdout:
            if generation != self.generation:
                return
            kind, _, rest = raw.decode("utf-8", "replace").strip().partition(" ")
            us, _, data = rest.partition(" ")
            try:
                t = float(us)
                if kind == "T":
                    self.on_event("uart", t, bytes.fromhex(data))
                elif kind == "G":
                    self.on_event("gpio", t, tuple(int(v) for v in data.split()))
                elif kind == "W":
                    pin, hz, duty = data.split()
                    self.on_event("pwm", t, (int(pin), float(hz), float(duty)))
                elif kind == "B":
                    self.on_event("begin", t, tuple(int(v) for v in data.split()))
                elif kind == "O":
                    self.on_event("overflow", t, int(data))
                elif kind == "X":
                    crashed = True
                    self.on_event("crash", t, data)
            except ValueError:
                continue
        if generation == self.generation:
            self.on_event("exit", 0.0, {"code": p.wait(), "crashed": crashed})
