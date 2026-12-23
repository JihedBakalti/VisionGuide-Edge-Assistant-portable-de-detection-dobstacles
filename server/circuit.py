"""Simulation électrique de l'atelier : du câblage aux tensions, par analyse nodale.

Le navigateur envoie les pièces et les fils. Ici, les points reliés entre eux forment des nœuds
(bandes de la plaque d'essai comprises), chaque pièce devient un petit modèle électrique, et on
résout G.v = i. Rien n'est « vérifié par comparaison avec un schéma » : une LED s'allume parce
qu'un courant la traverse, et brûle s'il est trop fort.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

import numpy as np

ESP_LEFT = ["3V3", "EN", "36", "39", "34", "35", "32", "33", "25", "26", "27", "14", "12", "GND.1", "13", "9", "10", "11", "5V"]
ESP_RIGHT = ["GND.2", "23", "22", "TX", "RX", "21", "GND.3", "19", "18", "5", "17", "16", "4", "0", "2", "15", "8", "7", "6"]
ESP_PINS = ESP_LEFT + ESP_RIGHT
GPIO = {p: int(p) for p in ESP_PINS if p.isdigit()} | {"TX": 1, "RX": 3}
FLASH_PINS = {6, 7, 8, 9, 10, 11}
INPUT_ONLY = {34, 35, 36, 39}

PINS = {
    "esp32": ESP_PINS,
    "hcsr04": ["VCC", "TRIG", "ECHO", "GND"],
    "led": ["A", "K"],
    "resistor": ["1", "2"],
    "buzzer": ["+", "-"],
    "vibrator": ["GND", "VCC", "IN"],
}
LED_VF = {"green": 2.1, "orange": 2.0, "red": 1.9, "blue": 3.0}
LED_FR = {"green": "verte", "orange": "orange", "red": "rouge", "blue": "bleue"}
LED_MAX = 0.030
GPIO_ABS_MAX_V = 3.6
USB_LIMIT, LDO_LIMIT = 0.5, 0.6
V_HIGH = 0.75 * 3.3
HOLE = re.compile(r"^(?:([a-j])(\d{1,2})|([tb])([+-])(\d{1,2}))$")


def strip_of(hole: str) -> str:
    """Trou de la plaque d'essai -> bande conductrice à laquelle il appartient."""
    m = HOLE.match(hole)
    if not m:
        raise ValueError(f"trou inconnu : {hole}")
    if m[1]:
        n = int(m[2])
        if not 1 <= n <= 30:
            raise ValueError(f"trou inconnu : {hole}")
        return f"{'haut' if m[1] <= 'e' else 'bas'}{n}"
    return f"rail{m[3]}{m[4]}"


class Nets:
    def __init__(self) -> None:
        self.parent: dict[str, str] = {}

    def find(self, a: str) -> str:
        self.parent.setdefault(a, a)
        while self.parent[a] != a:
            self.parent[a] = self.parent[self.parent[a]]
            a = self.parent[a]
        return a

    def join(self, a: str, b: str) -> None:
        self.parent[self.find(a)] = self.find(b)


@dataclass
class PinState:
    """État d'une broche vue par le circuit. mode : 0 non configurée, 1 entrée, 3 sortie, 5 tirage haut."""
    mode: int = 0
    level: int = 0
    hz: float = 0.0
    duty: float = 0.0


@dataclass
class Solution:
    volts: dict[str, float]
    led: dict[str, float] = field(default_factory=dict)          # courant (A)
    buzzer: dict[str, dict] = field(default_factory=dict)
    vibrator: dict[str, float] = field(default_factory=dict)
    sonar_v: dict[str, float] = field(default_factory=dict)
    gpio_amps: dict[int, float] = field(default_factory=dict)
    i5v: float = 0.0
    i3v3: float = 0.0


class Circuit:
    def __init__(self, data: dict) -> None:
        self.parts = {p["id"]: p for p in data.get("parts", [])}
        self.wires = data.get("wires", [])
        self.burnt: set[str] = set()
        nets = Nets()
        nets.join("REF", "REF")
        for p in self.parts.values():
            if p["type"] == "esp32":
                for g in ("GND.1", "GND.2", "GND.3"):
                    nets.join(f"{p['id']}:{g}", "REF")
            for leg, hole in (p.get("plugs") or {}).items():
                if hole:
                    nets.join(self._node(f"{p['id']}:{leg}"), self._node(hole))
        for w in self.wires:
            nets.join(self._node(w["a"]), self._node(w["b"]))
        self.nets = nets
        self.index: dict[str, int] = {nets.find("REF"): 0}
        for p in self.parts.values():
            for leg in PINS.get(p["type"], []):
                self.index.setdefault(nets.find(f"{p['id']}:{leg}"), len(self.index))
        self.esp = next((p["id"] for p in self.parts.values() if p["type"] == "esp32"), None)
        touched: dict[int, int] = {}
        for p in self.parts.values():
            if p["type"] != "esp32":
                for leg in PINS.get(p["type"], []):
                    k = self.index[nets.find(f"{p['id']}:{leg}")]
                    touched[k] = touched.get(k, 0) + 1
        self.wired_gpio = [g for name, g in GPIO.items() if self.esp and touched.get(self.node(self.esp, name))]

    def _node(self, terminal: str) -> str:
        part, _, pin = terminal.partition(":")
        p = self.parts.get(part)
        if p is None:
            raise ValueError(f"borne inconnue : {terminal}")
        if p["type"] == "breadboard":
            return f"{part}:{strip_of(pin)}"
        if pin not in PINS.get(p["type"], []):
            raise ValueError(f"borne inconnue : {terminal}")
        return terminal

    def node(self, part: str, pin: str) -> int:
        return self.index[self.nets.find(f"{part}:{pin}")]

    def of(self, kind: str) -> list[dict]:
        return [p for p in self.parts.values() if p["type"] == kind]

    # ------------------------------------------------------------ résolution
    def solve(self, pins: dict[int, PinState] | None = None, *, echo: bool = False, powered: bool = True) -> Solution:
        pins, n = pins or {}, len(self.index)
        G0, I0 = np.zeros((n, n)), np.zeros(n)

        def res(G: np.ndarray, a: int, b: int, g: float) -> None:
            G[a, a] += g
            G[b, b] += g
            G[a, b] -= g
            G[b, a] -= g

        def src(G: np.ndarray, i: np.ndarray, a: int, b: int, v: float, r: float) -> None:
            res(G, a, b, 1 / r)
            i[a] += v / r
            i[b] -= v / r

        G0[np.diag_indices(n)] += 1e-9
        sources: dict[str, tuple[int, float, float]] = {}
        if self.esp and powered:
            sources["5V"] = (self.node(self.esp, "5V"), 5.0, 0.15)
            sources["3V3"] = (self.node(self.esp, "3V3"), 3.3, 0.25)
            for name, g in GPIO.items():
                st, node = pins.get(g), self.node(self.esp, name)
                if st is None:
                    continue
                if st.mode == 3 and g not in INPUT_ONLY:
                    high = st.level or (st.hz > 0 and st.duty > 0)
                    sources[f"g{g}"] = (node, 3.3 if high else 0.0, 35.0)
                elif st.mode == 5:
                    sources[f"g{g}"] = (node, 3.3, 45e3)
        for a, v, r in sources.values():
            src(G0, I0, a, 0, v, r)
        for p in self.of("resistor"):
            res(G0, self.node(p["id"], "1"), self.node(p["id"], "2"), 1 / max(0.1, float(p.get("ohms", 220))))
        for p in self.of("buzzer"):
            res(G0, self.node(p["id"], "+"), self.node(p["id"], "-"), 1 / 1000)
        sonars, vibs, leds = self.of("hcsr04"), self.of("vibrator"), self.of("led")
        for p in sonars:
            vcc, gnd = self.node(p["id"], "VCC"), self.node(p["id"], "GND")
            res(G0, vcc, gnd, 1 / 330)
            res(G0, self.node(p["id"], "TRIG"), gnd, 1 / 1e5)
            res(G0, self.node(p["id"], "ECHO"), vcc if echo else gnd, 1 / 100)
        for p in vibs:
            res(G0, self.node(p["id"], "IN"), self.node(p["id"], "GND"), 1 / 1e4)

        led_on = {p["id"]: False for p in leds}
        vib_on = {p["id"]: False for p in vibs}
        v = np.zeros(n)
        for _ in range(12):       # les diodes et le transistor commutent : on itère jusqu'à stabilité
            G, i = G0.copy(), I0.copy()
            for p in leds:
                if led_on[p["id"]]:
                    src(G, i, self.node(p["id"], "A"), self.node(p["id"], "K"), LED_VF.get(p.get("color"), 2.0), 8.0)
            for p in vibs:
                if vib_on[p["id"]]:
                    res(G, self.node(p["id"], "VCC"), self.node(p["id"], "GND"), 1 / 60)
            v = np.linalg.solve(G[1:, 1:], i[1:])
            v = np.concatenate([[0.0], v])
            changed = False
            for p in leds:
                k = p["id"]
                on = k not in self.burnt and v[self.node(k, "A")] - v[self.node(k, "K")] > LED_VF.get(p.get("color"), 2.0) + 1e-6
                changed, led_on[k] = changed or on != led_on[k], on
            for p in vibs:
                k = p["id"]
                g = v[self.node(k, "GND")]
                on = v[self.node(k, "IN")] - g > 1.6 and v[self.node(k, "VCC")] - g > 2.5
                changed, vib_on[k] = changed or on != vib_on[k], on
            if not changed:
                break

        s = Solution({name: float(v[i]) for name, i in self.index.items()})
        amps = lambda key: (sources[key][1] - v[sources[key][0]]) / sources[key][2] if key in sources else 0.0  # noqa: E731
        s.i5v, s.i3v3 = float(amps("5V")), float(amps("3V3"))
        s.gpio_amps = {int(k[1:]): float(amps(k)) for k in sources if k[0] == "g"}
        for p in leds:
            k = p["id"]
            s.led[k] = max(0.0, float((v[self.node(k, "A")] - v[self.node(k, "K")] - LED_VF.get(p.get("color"), 2.0)) / 8.0)) if led_on[k] else 0.0
        for p in self.of("buzzer"):
            dv = abs(v[self.node(p["id"], "+")] - v[self.node(p["id"], "-")])
            drive = self._pwm_on(p, pins)
            s.buzzer[p["id"]] = {"hz": drive or 0.0, "volume": round(min(1.0, dv / 3.3), 3) if drive else 0.0}
        for p in vibs:
            s.vibrator[p["id"]] = 1.0 if vib_on[p["id"]] else 0.0
        for p in sonars:
            s.sonar_v[p["id"]] = float(v[self.node(p["id"], "VCC")] - v[self.node(p["id"], "GND")])
        return s

    def _pwm_on(self, part: dict, pins: dict[int, PinState]) -> float:
        """Fréquence appliquée au buzzer : celle de la broche PWM reliée à l'une de ses bornes."""
        nodes = {self.node(part["id"], q) for q in PINS[part["type"]]} - {0}
        for name, g in GPIO.items():
            st = pins.get(g)
            if st and st.hz > 0 and st.duty > 0 and self.esp and self.node(self.esp, name) in self._reach(nodes):
                return st.hz
        return 0.0

    def _reach(self, nodes: set[int]) -> set[int]:
        """Nœuds atteints à travers des résistances en série (≤ 10 kΩ)."""
        out = set(nodes)
        for _ in range(4):
            for r in self.of("resistor"):
                a, b = self.node(r["id"], "1"), self.node(r["id"], "2")
                if float(r.get("ohms", 220)) <= 1e4 and 0 not in (a, b):
                    if a in out:
                        out.add(b)
                    if b in out:
                        out.add(a)
        return out

    # ------------------------------------------------------------ diagnostic
    def analyse(self) -> dict:
        """Alimentation, liaisons utiles (GPIO -> pièce) et erreurs de câblage, en français."""
        issues: list[dict] = []
        links: list[dict] = []

        def say(level: str, text: str, part: str | None = None) -> None:
            issues.append({"level": level, "text": text, "part": part})

        if not self.esp:
            say("error", "Aucune carte ESP32 sur l'établi.")
            return {"powered": False, "issues": issues, "links": links, "sonar": None}
        rest = self.solve({})
        powered = True
        if rest.i5v > USB_LIMIT:
            say("error", f"Court-circuit sur le 5 V ({rest.i5v:.1f} A demandés) : le port USB coupe l'alimentation.", self.esp)
            powered = False
        if rest.i3v3 > LDO_LIMIT or rest.i3v3 < -0.05:
            say("error", "Court-circuit sur le 3V3 : le régulateur se met en sécurité.", self.esp)
            powered = False
        if not powered:
            return {"powered": False, "issues": issues, "links": links, "sonar": None}

        probes = {g: self.solve({g: PinState(3, 1, 1000, 0.5)}) for g in self.wired_gpio if g not in INPUT_ONLY}
        for g in self.wired_gpio:
            if g in FLASH_PINS:
                say("error", f"GPIO{g} est réservée à la mémoire flash : la carte ne démarrerait pas.", self.esp)

        lit_by: dict[str, int] = {}
        for g, s in probes.items():
            for k, amps in s.led.items():
                if amps > 2e-4 and rest.led[k] <= 2e-4:
                    lit_by[k] = g
                    links.append({"gpio": g, "part": k, "text": f"LED {LED_FR.get(self.parts[k].get('color'), '')}", "detail": f"{amps * 1e3:.1f} mA"})
                    if amps > 0.016:
                        say("warn", f"LED {LED_FR.get(self.parts[k].get('color'), '')} : {amps * 1e3:.0f} mA sans résistance suffisante. Ajoutez 220 Ω en série.", k)
        for p in self.of("led"):
            k, name = p["id"], f"LED {LED_FR.get(p.get('color'), '')}"
            if k in self.burnt:
                say("error", f"{name} grillée. Corrigez le câblage, puis sélectionnez-la et remplacez-la.", k)
            elif rest.led[k] > LED_MAX:
                say("error", f"{name} branchée directement sur l'alimentation : {rest.led[k] * 1e3:.0f} mA, elle grille.", k)
            elif k not in lit_by and rest.led[k] <= 2e-4:
                a, c = self.node(k, "A"), self.node(k, "K")
                gp = {self.node(self.esp, n) for n, g in GPIO.items() if g in probes}
                reach_a, reach_c = self._reach({a} - {0}), self._reach({c} - {0})
                if a == 0 and reach_c & gp:
                    say("warn", f"{name} montée à l'envers : l'anode (patte longue) va côté GPIO.", k)
                elif reach_a & gp:
                    say("warn", f"{name} : la cathode n'est pas reliée à GND.", k)
                else:
                    say("info", f"{name} non reliée à un GPIO.", k)

        for p in self.of("buzzer"):
            hit = [g for g, s in probes.items() if s.buzzer[p["id"]]["volume"] > 0.15]
            if hit:
                links.append({"gpio": hit[0], "part": p["id"], "text": "Buzzer", "detail": f"{probes[hit[0]].buzzer[p['id']]['volume'] * 3.3:.1f} V"})
            else:
                say("info", "Buzzer : il faut un GPIO d'un côté et GND de l'autre.", p["id"])
        for p in self.of("vibrator"):
            hit = [g for g, s in probes.items() if s.vibrator[p["id"]] > 0 and rest.vibrator[p["id"]] == 0]
            k = p["id"]
            if hit:
                links.append({"gpio": hit[0], "part": k, "text": "Vibreur", "detail": "module à transistor"})
            elif rest.volts[self.nets.find(f"{k}:VCC")] - rest.volts[self.nets.find(f"{k}:GND")] < 2.5:
                say("info", "Vibreur non alimenté (VCC et GND).", k)
            else:
                say("info", "Vibreur : entrée IN non reliée à un GPIO.", k)

        sonar = None
        for p in self.of("hcsr04"):
            k, volts = p["id"], rest.sonar_v[p["id"]]
            if volts < -1:
                say("error", "HC-SR04 alimenté à l'envers : VCC et GND sont inversés.", k)
                continue
            if volts < 4.5:
                say("warn" if volts > 2 else "info", f"HC-SR04 sous-alimenté ({volts:.1f} V) : il lui faut 5 V." if volts > 2 else "HC-SR04 non alimenté (VCC sur 5V, GND sur GND).", k)
                continue
            gnd = self.nets.find(f"{k}:GND")
            trig = [g for g, s in probes.items() if s.volts[self.nets.find(f"{k}:TRIG")] - s.volts[gnd] > 2.0]
            up = self.solve({}, echo=True)
            echo = [(g, up.volts[self.nets.find(f"{self.esp}:{n}")]) for n, g in GPIO.items() if g in self.wired_gpio and g not in trig]
            echo = [(g, v) for g, v in echo if v > V_HIGH]
            if trig:
                links.append({"gpio": trig[0], "part": k, "text": "HC-SR04 TRIG", "detail": "impulsion 10 µs"})
            else:
                say("info", "HC-SR04 : TRIG non reliée à un GPIO.", k)
            if echo:
                g, v = echo[0]
                links.append({"gpio": g, "part": k, "text": "HC-SR04 ECHO", "detail": f"{v:.1f} V"})
                if v > GPIO_ABS_MAX_V:
                    say("warn", f"ECHO envoie {v:.1f} V sur GPIO{g} (maximum 3,6 V). Un pont diviseur 1 kΩ / 2 kΩ protège la carte.", k)
            else:
                say("info", "HC-SR04 : ECHO non reliée à un GPIO (ou tension trop faible).", k)
            if trig and echo and sonar is None:
                sonar = {"part": k, "trig": trig[0], "echo": echo[0][0]}
        links.sort(key=lambda x: x["gpio"])
        return {"powered": True, "issues": issues, "links": links, "sonar": sonar, "amps": round(rest.i5v, 3)}

    def input_levels(self, pins: dict[int, PinState]) -> dict[int, int | None]:
        """Niveau logique imposé par le circuit aux broches en entrée (None : broche en l'air)."""
        out: dict[int, int | None] = {}
        todo = [g for g in self.wired_gpio if pins.get(g) and pins[g].mode in (1, 5)]
        if not todo:
            return out
        s = self.solve(pins)
        for name, g in GPIO.items():
            if g in todo:
                v = s.volts[self.nets.find(f"{self.esp}:{name}")]
                out[g] = 1 if v > V_HIGH else 0 if v < 0.25 * 3.3 else None
        return out

    def burn(self, s: Solution) -> list[str]:
        """LED détruites par surintensité ; elles restent coupées jusqu'à leur remplacement."""
        new = [k for k, a in s.led.items() if a > LED_MAX and k not in self.burnt]
        self.burnt.update(new)
        return new
