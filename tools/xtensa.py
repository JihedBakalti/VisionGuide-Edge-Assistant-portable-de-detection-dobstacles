"""Petit interpréteur Xtensa LX6 : exécute sur le PC le code machine produit par le compilateur ESP32.

Il lit le désassemblage de l'ELF, exécute chaque instruction et compte les cycles avec un modèle
de pipeline à 7 étages (résultat d'un chargement ou d'un produit disponible 2 cycles plus tard,
branchement pris : 3 cycles perdus). Les défauts de cache ne sont pas modélisés.
"""
from __future__ import annotations

import re
import struct
import subprocess
from collections import Counter
from pathlib import Path

M32 = 0xFFFFFFFF
LINE = re.compile(r"^\s*([0-9a-f]+):\t(?:[0-9a-f]+ *\t)?([a-z][\w.]*)(?:\s+(.*?))?\s*(?:;.*)?$")
SYMBOL = re.compile(r"^([0-9a-f]+) <(.+)>:$")
LATENCY = {"l8ui": 3, "l16ui": 3, "l16si": 3, "l32i": 3, "l32r": 3, "mull": 3, "mul16s": 3, "mul16u": 3, "mulsh": 3, "muluh": 3}
TAKEN = 3


def sx(v: int, bits: int = 32) -> int:
    v &= (1 << bits) - 1
    return v - (1 << bits) if v >> (bits - 1) else v


class Halt(Exception):
    pass


class Machine:
    def __init__(self, elf: Path, objdump: str) -> None:
        run = lambda *a: subprocess.run([objdump, *a, str(elf)], capture_output=True, text=True, check=True).stdout  # noqa: E731
        self.code: dict[int, tuple] = {}
        self.symbols: dict[str, int] = {}
        rows = []
        for line in run("-d").splitlines():
            if m := SYMBOL.match(line):
                self.symbols[m[2]] = int(m[1], 16)
            elif m := LINE.match(line):
                rows.append((int(m[1], 16), m[2], [a.strip() for a in m[3].split(",")] if m[3] else []))
        for line in run("-t").splitlines():
            f = line.split()
            if len(f) >= 5 and re.fullmatch(r"[0-9a-f]{8}", f[0]):
                self.symbols.setdefault(f[-1], int(f[0], 16))
        for k, (pc, op, args) in enumerate(rows):
            nxt = rows[k + 1][0] if k + 1 < len(rows) else pc + 3
            self.code[pc] = (op.removesuffix(".n"), tuple(self._arg(a) for a in args), nxt if nxt - pc in (2, 3) else pc + (2 if op.endswith(".n") else 3))
        self.mem: dict[int, bytearray] = {}
        self._load(elf)

    @staticmethod
    def _arg(a: str):
        if re.fullmatch(r"a\d+", a):
            return ("r", int(a[1:]))
        # une adresse est suivie de son symbole (« 400434 <f+0x10> ») et s'écrit en hexadécimal nu
        if "<" in a:
            return ("i", int(a.split()[0], 16))
        return ("i", int(a, 0))

    # ------------------------------------------------------------ mémoire
    def _load(self, elf: Path) -> None:
        d = elf.read_bytes()
        phoff, = struct.unpack_from("<I", d, 28)
        size, n = struct.unpack_from("<HH", d, 42)
        for i in range(n):
            kind, off, vaddr, _, filesz, _, _, _ = struct.unpack_from("<8I", d, phoff + i * size)
            if kind == 1:
                self.write(vaddr, d[off:off + filesz])

    def page(self, a: int) -> bytearray:
        p = self.mem.get(a >> 12)
        if p is None:
            p = self.mem[a >> 12] = bytearray(4096)
        return p

    def write(self, a: int, data: bytes) -> None:
        for i, b in enumerate(data):
            self.page(a + i)[(a + i) & 4095] = b

    def read(self, a: int, n: int) -> bytes:
        return bytes(self.page(a + i)[(a + i) & 4095] for i in range(n))

    def l32(self, a: int) -> int:
        p, o = self.page(a), a & 4095
        return p[o] | p[o + 1] << 8 | p[o + 2] << 16 | p[o + 3] << 24

    def s32(self, a: int, v: int) -> None:
        p, o = self.page(a), a & 4095
        p[o], p[o + 1], p[o + 2], p[o + 3] = v & 255, v >> 8 & 255, v >> 16 & 255, v >> 24 & 255

    # ------------------------------------------------------------ exécution
    def call(self, name: str, *args: int, sp: int = 0x3FFE0000, limit: int = 60_000_000) -> dict:
        """Appelle une fonction (convention « windowed ») et rend le nombre d'instructions et de cycles."""
        R = [0] * 16
        R[1] = sp
        for i, a in enumerate(args):
            R[2 + i] = a & M32
        frames: list[tuple] = []
        ready = [0] * 16
        pc, sar, inc = self.symbols[name], 0, 0
        lbeg = lend = lcount = 0
        cycles = count = 0
        used: Counter = Counter()
        code, page = self.code, self.page
        lowest = sp
        first = True
        while True:
            op, a, nxt = code[pc]
            count += 1
            if count > limit:
                raise RuntimeError("trop d'instructions : boucle infinie ?")
            used[op] += 1
            start = cycles + 1
            store = op[0] == "s" and op in ("s32i", "s8i", "s16i")
            for k, (t, v) in enumerate(a):
                if t == "r" and (k > 0 or store or op[0] == "b" or op[:4] in ("loop", "call")) and ready[v] > start:
                    start = ready[v]
            cycles = start
            jump = None
            A = a[0][1] if a else 0
            B = (R[a[1][1]] if a[1][0] == "r" else a[1][1]) if len(a) > 1 else 0
            C = (R[a[2][1]] if a[2][0] == "r" else a[2][1]) if len(a) > 2 else 0
            res = None
            if op == "l8ui":
                q = B + C & M32
                res = page(q)[q & 4095]
            elif op in ("add", "addi", "addmi"):
                res = B + C
            elif op == "sext":
                res = sx(B, C + 1)
            elif op in ("mul16s",):
                res = sx(B, 16) * sx(C, 16)
            elif op == "l32i":
                res = self.l32(B + C & M32)
            elif op == "s32i":
                self.s32(B + C & M32, R[A])
            elif op == "s8i":
                q = B + C & M32
                page(q)[q & 4095] = R[A] & 255
            elif op in ("movi", "mov"):
                res = B
            elif op == "l32r":
                res = self.l32(a[1][1])
            elif op == "sub":
                res = B - C
            elif op in ("addx2", "addx4", "addx8"):
                res = B * int(op[-1]) + C
            elif op in ("subx2", "subx4", "subx8"):
                res = B * int(op[-1]) - C
            elif op == "mull":
                res = B * C
            elif op == "mul16u":
                res = (B & 0xFFFF) * (C & 0xFFFF)
            elif op == "mulsh":
                res = sx(B) * sx(C) >> 32
            elif op == "muluh":
                res = B * C >> 32
            elif op == "l16ui":
                q = B + C & M32
                res = page(q)[q & 4095] | page(q + 1)[(q + 1) & 4095] << 8
            elif op == "l16si":
                q = B + C & M32
                res = sx(page(q)[q & 4095] | page(q + 1)[(q + 1) & 4095] << 8, 16)
            elif op == "s16i":
                q = B + C & M32
                page(q)[q & 4095], page(q + 1)[(q + 1) & 4095] = R[A] & 255, R[A] >> 8 & 255
            elif op == "and":
                res = B & C
            elif op == "or":
                res = B | C
            elif op == "xor":
                res = B ^ C
            elif op == "neg":
                res = -B
            elif op == "abs":
                res = abs(sx(B))
            elif op == "extui":
                res = B >> a[2][1] & (1 << a[3][1]) - 1
            elif op == "slli":
                res = B << C
            elif op == "srli":
                res = B >> C
            elif op == "srai":
                res = sx(B) >> C
            elif op == "ssr":
                sar = R[A] & 31
            elif op == "ssl":
                sar = 32 - (R[A] & 31)
            elif op == "ssai":
                sar = A
            elif op == "ssa8l":
                sar = (R[A] & 3) * 8
            elif op == "sra":
                res = sx(B) >> sar
            elif op == "srl":
                res = B >> sar
            elif op == "sll":
                res = B << 32 - sar
            elif op == "src":
                res = (B << 32 | C) >> sar
            elif op == "min":
                res = min(sx(B), sx(C))
            elif op == "max":
                res = max(sx(B), sx(C))
            elif op == "minu":
                res = min(B, C)
            elif op == "maxu":
                res = max(B, C)
            elif op in ("moveqz", "movnez", "movltz", "movgez"):
                t = sx(C)
                if {"moveqz": t == 0, "movnez": t != 0, "movltz": t < 0, "movgez": t >= 0}[op]:
                    res = B
            elif op == "j":
                jump = A
            elif op[0] == "b" and op != "break":
                x = R[A]
                if op.endswith("z"):
                    s = sx(x)
                    taken, jump_to = {"beqz": s == 0, "bnez": s != 0, "bltz": s < 0, "bgez": s >= 0}[op], a[1][1]
                else:
                    y, jump_to = B, a[2][1]
                    if op in ("beq", "beqi"):
                        taken = x == y & M32
                    elif op in ("bne", "bnei"):
                        taken = x != y & M32
                    elif op in ("blt", "blti"):
                        taken = sx(x) < sx(y)
                    elif op in ("bge", "bgei"):
                        taken = sx(x) >= sx(y)
                    elif op in ("bltu", "bltui"):
                        taken = x < y & M32
                    elif op in ("bgeu", "bgeui"):
                        taken = x >= y & M32
                    elif op in ("bbsi", "bbci", "bbs", "bbc"):
                        taken = bool(x >> (y & 31) & 1) == (op[2] == "s")
                    elif op == "bany":
                        taken = x & y != 0
                    elif op == "bnone":
                        taken = x & y == 0
                    elif op == "ball":
                        taken = ~x & y & M32 == 0
                    elif op == "bnall":
                        taken = ~x & y & M32 != 0
                    else:
                        raise NotImplementedError(op)
                if taken:
                    jump = jump_to
            elif op in ("loop", "loopnez", "loopgtz"):
                n = R[A]
                lbeg, lend, lcount = nxt, a[1][1], n - 1 & M32
                if (op == "loopnez" and n == 0) or (op == "loopgtz" and sx(n) <= 0):
                    lcount, jump = 0, lend
            elif op in ("call8", "callx8", "call4", "callx4", "call12", "callx12"):
                inc = int(op.removeprefix("callx").removeprefix("call"))
                jump = R[A] if op[4] == "x" else A
                R[inc] = nxt & 0x3FFFFFFF | inc << 28
            elif op == "entry":
                old_sp = R[1]
                if not first:
                    frames.append((R, inc, lbeg, lend, lcount))
                    R = R[inc:16] + [0] * inc
                first = False
                R[1] = old_sp - a[1][1] & M32
                lowest = min(lowest, R[1])
                ready = [0] * 16
            elif op == "retw":
                if not frames:
                    return {"instructions": count, "cycles": cycles, "stack": sp - lowest, "mix": used, "result": sx(R[2])}
                callee, (R, k, *_loop) = R, frames.pop()
                R[k:16] = callee[:16 - k]
                jump = R[k] & 0x3FFFFFFF | pc & 0xC0000000
                ready = [0] * 16
            elif op in ("nop", "memw", "extw", "isync", "rsync", "esync", "dsync"):
                pass
            else:
                raise NotImplementedError(f"{op} à {pc:#x}")
            if res is not None:
                R[A] = res & M32
                ready[A] = cycles + LATENCY.get(op, 1)
            if jump is not None:
                cycles += TAKEN
                pc = jump
            else:
                pc = nxt
                if pc == lend and lcount and op not in ("loop", "loopnez", "loopgtz"):
                    lcount -= 1
                    pc = lbeg
