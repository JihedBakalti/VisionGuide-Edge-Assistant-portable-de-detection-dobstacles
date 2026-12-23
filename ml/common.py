"""Données, augmentation et architectures partagées par l'entraînement et les études comparatives."""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
ARTIFACTS = ROOT / "ml" / "artifacts"
CLASSES = ["Voie libre", "Escalier", "Mur/Porte", "Personne/Obstacle", "AUTRE"]
AUTRE = 4
SEED = 42


@dataclass
class Split:
    x: torch.Tensor          # (N, 64, 64) uint8
    d: torch.Tensor          # distance int8 vue par la carte (0..127), 127 = pas d'écho
    y: torch.Tensor
    alt: torch.Tensor
    ambiguous: torch.Tensor
    fault: torch.Tensor

    def __len__(self) -> int:
        return len(self.y)


def quantize_distance(cm: np.ndarray) -> np.ndarray:
    """Même calcul que distanceInt8() dans le firmware."""
    cm = np.asarray(cm, np.float64)
    q = np.floor(cm * 127.0 / 400.0 + 1e-6)
    return np.where((cm <= 0) | (cm >= 400), 127, q).astype(np.int64)


def load(split: str, device: str) -> Split:
    z = np.load(DATA / f"{split}.npz")
    t = lambda a, dt: torch.as_tensor(np.asarray(a), device=device, dtype=dt)  # noqa: E731
    return Split(t(z["x"], torch.uint8), t(quantize_distance(z["dist_cm"]), torch.long), t(z["y"], torch.long),
                 t(z["alt"], torch.long), t(z["ambiguous"], torch.bool), t(z["fault"], torch.long))


def gateway(x: torch.Tensor, size: int = 16) -> torch.Tensor:
    """Prétraitement de la passerelle : moyenne par blocs 64x64 -> 16x16, puis 0..127 entier."""
    v = x.float().unsqueeze(1)
    v = F.adaptive_avg_pool2d(v, size) if 64 % size == 0 else F.interpolate(v, size=(size, size), mode="area")
    return torch.floor(v * 127.0 / 255.0 + 0.5)


def augment(x: torch.Tensor, d: torch.Tensor, g: torch.Generator) -> tuple[torch.Tensor, torch.Tensor]:
    """Variations optiques et géométriques légères ; aucune ne change la classe."""
    n, dev = len(x), x.device
    u = lambda a, b, *s: torch.rand(s or (n, 1, 1, 1), generator=g, device=dev) * (b - a) + a  # noqa: E731
    v = x.float().unsqueeze(1) / 255.0
    flip = torch.where(u(0, 1, n) < 0.5, -1.0, 1.0)
    zoom, ang = u(0.9, 1.1, n), u(-0.07, 0.07, n)
    theta = torch.stack([torch.stack([flip * zoom * ang.cos(), -zoom * ang.sin(), u(-0.08, 0.08, n)], 1),
                         torch.stack([flip * zoom * ang.sin(), zoom * ang.cos(), u(-0.08, 0.08, n)], 1)], 1)
    v = F.grid_sample(v, F.affine_grid(theta, v.shape, align_corners=False), padding_mode="border", align_corners=False)
    v = (v - 0.5) * u(0.8, 1.25) + 0.5 + u(-0.07, 0.07)
    v = v.clamp(1e-3, 1) ** u(0.8, 1.25)
    v = v + torch.randn(v.shape, generator=g, device=dev) * u(0, 0.03)
    d = d.float()
    d = torch.where(d < 127, (d + torch.randn(n, generator=g, device=dev) * 1.2).round().clamp(1, 126), d)
    d = torch.where(u(0, 1, n) < 0.12, torch.full_like(d, 127.0), d)     # écho perdu
    return (v.clamp(0, 1) * 255).squeeze(1), d.long()


# ---------------------------------------------------------------- modèles
class Teacher(nn.Module):
    """Voit l'image 64x64 complète. Trop gros pour la carte : il ne sert qu'à enseigner."""

    def __init__(self) -> None:
        super().__init__()
        def conv(a: int, b: int, k: int = 3, stride: int = 1) -> nn.Sequential:
            return nn.Sequential(nn.Conv2d(a, b, k, stride, k // 2, bias=False), nn.BatchNorm2d(b), nn.ReLU())

        # le format channels_last est ~6x plus lent sur RTX 3050 : on garde le format standard
        self.body = nn.Sequential(conv(1, 32, 5, 2), conv(32, 48), nn.MaxPool2d(2), conv(48, 80), conv(80, 80), nn.MaxPool2d(2),
                                  conv(80, 128), conv(128, 128), nn.MaxPool2d(2))
        self.head = nn.Sequential(nn.Linear(128 * 16 + 1, 128), nn.ReLU(), nn.Dropout(0.4), nn.Linear(128, 5))

    def forward(self, x64: torch.Tensor, d: torch.Tensor) -> torch.Tensor:
        h = self.body(x64.unsqueeze(1) / 255.0 - 0.5).flatten(1)
        return self.head(torch.cat([h, d.float().unsqueeze(1) / 127.0], 1))


@dataclass(frozen=True)
class Arch:
    """convs : liste de (type, canaux de sortie, pool). type = 'c' (3x3), 'd' (3x3 par canal) ou 'p' (1x1)."""
    name: str
    convs: tuple[tuple[str, int, bool], ...]
    hidden: int
    size: int = 16
    pad: int = 1


class Student(nn.Module):
    def __init__(self, arch: Arch) -> None:
        super().__init__()
        self.arch = arch
        layers, norms, c, s, self.macs = [], [], 1, arch.size, 0
        for kind, out, pool in arch.convs:
            k = 1 if kind == "p" else 3
            p = arch.pad if k == 3 else 0
            layers.append(nn.Conv2d(c, out, k, padding=p, groups=c if kind == "d" else 1, bias=True))
            norms.append(nn.BatchNorm2d(out))
            s = s - k + 1 + 2 * p
            self.macs += s * s * out * k * k * (1 if kind == "d" else c)
            c = out
            if pool:
                s //= 2
        self.convs, self.norms = nn.ModuleList(layers), nn.ModuleList(norms)
        self.flat = c * s * s
        self.fc1, self.fc2 = nn.Linear(self.flat + 1, arch.hidden), nn.Linear(arch.hidden, 5)
        self.macs += (self.flat + 1) * arch.hidden + arch.hidden * 5

    @property
    def params(self) -> int:
        return sum(p.numel() for m in (*self.convs, self.fc1, self.fc2) for p in m.parameters())

    def forward(self, x: torch.Tensor, d: torch.Tensor) -> torch.Tensor:
        h = x / 127.0
        for conv, bn, (_, _, pool) in zip(self.convs, self.norms, self.arch.convs):
            h = F.relu(bn(conv(h)))
            if pool:
                h = F.max_pool2d(h, 2)
        h = h.permute(0, 2, 3, 1).flatten(1)            # ordre HWC, comme dans le code C
        return self.fc2(F.relu(self.fc1(torch.cat([h, d.float().unsqueeze(1) / 127.0], 1))))


ARCHS = {a.name: a for a in [
    Arch("v1", (("c", 8, True), ("c", 12, True)), 16, pad=0),                    # architecture du cahier des charges
    Arch("v2-s", (("c", 12, True), ("c", 20, True), ("c", 24, True)), 24),
    Arch("v2-m", (("c", 16, True), ("c", 24, True), ("c", 32, True)), 32),
    Arch("v2-l", (("c", 16, False), ("c", 24, True), ("c", 32, True), ("c", 48, True)), 32),
    Arch("v2-ds", (("c", 16, True), ("d", 16, False), ("p", 32, True), ("d", 32, False), ("p", 48, True)), 32),
    Arch("v2-m24", (("c", 16, True), ("c", 24, True), ("c", 32, True)), 32, size=24),
    Arch("v2-m32", (("c", 16, True), ("c", 24, True), ("c", 32, True)), 32, size=32),
]}


# ---------------------------------------------------------------- entraînement et mesure
def targets(s: Split, idx: torch.Tensor) -> torch.Tensor:
    """Dans une zone de transition les deux réponses sont acceptables : la cible est partagée."""
    t = F.one_hot(s.y[idx], 5).float()
    a = F.one_hot(s.alt[idx], 5).float()
    w = s.ambiguous[idx].float().unsqueeze(1) * 0.4
    return t * (1 - w) + a * w


def score(logits: torch.Tensor, s: Split) -> dict[str, float]:
    pred = logits.argmax(1)
    ok = pred == s.y
    tol = ok | (s.ambiguous & (pred == s.alt))
    return {"strict": ok.float().mean().item() * 100, "tolerant": tol.float().mean().item() * 100,
            "clear": ok[~s.ambiguous].float().mean().item() * 100}


@torch.no_grad()
def predict(model: nn.Module, s: Split, size: int | None) -> torch.Tensor:
    model.eval()
    out = []
    for i in range(0, len(s), 2000):
        x = s.x[i:i + 2000]
        out.append(model(x.float() if size is None else gateway(x, size), s.d[i:i + 2000]))
    return torch.cat(out)


def fit(model: nn.Module, train: Split, val: Split, *, size: int | None, epochs: int, lr: float, batch: int = 512,
        teacher: nn.Module | None = None, seed: int = SEED, wd: float = 1e-4, log: str = "", keep_best: bool = True) -> float:
    g = torch.Generator(device=train.x.device).manual_seed(seed)
    steps = len(train) // batch
    opt = torch.optim.AdamW(model.parameters(), lr=lr, weight_decay=wd)
    sched = torch.optim.lr_scheduler.OneCycleLR(opt, lr, total_steps=epochs * steps, pct_start=0.15)
    amp = size is None and train.x.is_cuda       # précision mixte pour le professeur seulement
    scaler = torch.amp.GradScaler(enabled=amp)
    # le point de départ compte aussi : un réentraînement ne peut pas rendre un modèle plus mauvais
    best = score(predict(model, val, size), val)["tolerant"]
    state = {k: v.detach().clone() for k, v in model.state_dict().items()}
    if log:
        print(f"{log} départ  val {best:.1f} %", flush=True)
    for ep in range(epochs):
        model.train()
        order = torch.randperm(len(train), generator=g, device=train.x.device)
        for k in range(steps):
            idx = order[k * batch:(k + 1) * batch]
            x64, d = augment(train.x[idx], train.d[idx], g)
            with torch.autocast(x64.device.type, enabled=amp):
                out = model(x64 if size is None else gateway(x64, size), d)
            out = out.float()
            loss = -(targets(train, idx) * F.log_softmax(out, 1)).sum(1).mean()
            if teacher is not None:
                with torch.no_grad(), torch.autocast(x64.device.type, enabled=x64.is_cuda):
                    soft = F.softmax(teacher(x64, d).float() / 2.0, 1)
                loss = 0.3 * loss + 0.7 * 4.0 * F.kl_div(F.log_softmax(out / 2.0, 1), soft, reduction="batchmean")
            opt.zero_grad(set_to_none=True)
            scaler.scale(loss).backward()
            scaler.step(opt)
            scaler.update()
            sched.step()
        if ep % 4 == 3 or ep == epochs - 1:
            acc = score(predict(model, val, size), val)["tolerant"]
            if acc >= best:
                best, state = acc, {k: v.detach().clone() for k, v in model.state_dict().items()}
            if log:
                print(f"{log} époque {ep + 1}/{epochs}  val {acc:.1f} %", flush=True)
    if keep_best and state:
        model.load_state_dict(state)
    return best
