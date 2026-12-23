"""Entraînement conscient de la quantification (QAT), puis conversion exacte vers le moteur entier."""
from __future__ import annotations

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F

from common import Split, Student, gateway
from int8_engine import ConvQ, DenseQ, ModelQ, fixed_point


class Round(torch.autograd.Function):
    """Arrondi dont le gradient passe comme l'identité (straight-through)."""

    @staticmethod
    def forward(ctx, x):
        return torch.floor(x + 0.5)

    @staticmethod
    def backward(ctx, g):
        return g


rnd = Round.apply


def fold(conv: nn.Conv2d, bn: nn.BatchNorm2d) -> tuple[torch.Tensor, torch.Tensor]:
    """Fusionne la normalisation dans la convolution : rien à calculer sur la carte."""
    k = bn.weight / torch.sqrt(bn.running_var + bn.eps)
    return conv.weight * k.view(-1, 1, 1, 1), (conv.bias - bn.running_mean) * k + bn.bias


class QATStudent(nn.Module):
    """Même réseau, mais chaque couche reçoit et rend des entiers 0..127 comme sur la carte.

    Les poids appris restent dans leur unité naturelle ; `pre` les convertit en « par pas d'entrée ».
    Les ranger déjà multipliés (valeurs de l'ordre du millième) rendait chaque pas d'Adam énorme en
    proportion : le petit réseau s'en remettait, le grand s'effondrait.
    """

    def __init__(self, s: Student, cal: Split) -> None:
        super().__init__()
        if any(kind != "c" for kind, _, _ in s.arch.convs):
            raise ValueError("seules les convolutions 3x3 classiques sont exportées")
        self.arch = s.arch
        s.eval()
        self.w, self.b, self.pre = nn.ParameterList(), nn.ParameterList(), []
        scales = []
        with torch.no_grad():
            x, prev = gateway(cal.x, s.arch.size), 1 / 127.0
            h = x / 127.0
            for conv, bn, (_, _, pool) in zip(s.convs, s.norms, s.arch.convs):
                w, b = fold(conv, bn)
                h = F.relu(F.conv2d(h, w, b, padding=conv.padding))
                scale = self._range(h) / 127.0
                self.w.append(nn.Parameter(w.clone()))
                self.pre.append(prev)
                self.b.append(nn.Parameter(b.clone()))
                scales.append(scale)
                prev = scale
                if pool:
                    h = F.max_pool2d(h, 2)
            f = torch.cat([h.permute(0, 2, 3, 1).flatten(1), cal.d.float().unsqueeze(1) / 127.0], 1)
            pre1 = torch.full((1, f.shape[1]), prev, device=f.device)     # caractéristiques visuelles
            pre1[0, -1] = 1 / 127.0                                       # distance : déjà un entier 0..127
            a = F.relu(s.fc1(f))
            sa = self._range(a) / 127.0
            o = s.fc2(a)
            self.w.append(nn.Parameter(s.fc1.weight.clone()))
            self.b.append(nn.Parameter(s.fc1.bias.clone()))
            self.w.append(nn.Parameter(s.fc2.weight.clone()))
            self.pre += [pre1, sa]
            self.b.append(nn.Parameter(s.fc2.bias.clone()))
            scales += [sa, float(o.abs().quantile(0.9995) if o.numel() < 1e6 else o.abs().max()) / 127.0]
        self.scales = [float(v) for v in scales]
        self.temperature = 1.0

    @staticmethod
    def _range(h: torch.Tensor) -> float:
        v = h.flatten()
        v = v[torch.randperm(len(v), device=v.device)[:2_000_000]]
        return max(float(torch.quantile(v[:1_000_000].float(), 0.9995)), 1e-3)

    @staticmethod
    def _quant(w: torch.Tensor, b: torch.Tensor):
        sw = w.detach().abs().flatten(1).amax(1).clamp_min(1e-8) / 127.0
        s = sw.view(-1, *[1] * (w.dim() - 1))
        return rnd((w / s).clamp(-127, 127)) * s, rnd(b / sw) * sw

    def forward(self, x: torch.Tensor, d: torch.Tensor) -> torch.Tensor:
        h, n = x, len(self.arch.convs)
        for i, (_, _, pool) in enumerate(self.arch.convs):
            w, b = self._quant(self.w[i] * self.pre[i], self.b[i])
            h = rnd((F.conv2d(h, w, b, padding=self.arch.pad) / self.scales[i]).clamp(0, 127))
            if pool:
                h = F.max_pool2d(h, 2)
        f = torch.cat([h.permute(0, 2, 3, 1).flatten(1), d.float().unsqueeze(1)], 1)
        w, b = self._quant(self.w[n] * self.pre[n], self.b[n])
        a = rnd((F.linear(f, w, b) / self.scales[n]).clamp(0, 127))
        w, b = self._quant(self.w[n + 1] * self.pre[n + 1], self.b[n + 1])
        return rnd((F.linear(a, w, b) / self.scales[n + 1]).clamp(-127, 127)) * self.scales[n + 1]

    @torch.no_grad()
    def calibrate_confidence(self, logits: torch.Tensor, y: torch.Tensor) -> None:
        """Température : la confiance affichée doit correspondre au taux de réussite réel."""
        ts = torch.linspace(0.3, 4, 75, device=logits.device)
        nll = torch.stack([F.cross_entropy(logits / t, y) for t in ts])
        self.temperature = float(ts[nll.argmin()])

    @torch.no_grad()
    def export(self, version: str) -> ModelQ:
        m, n = ModelQ(version, self.arch.size), len(self.arch.convs)

        def layer(i: int):
            w, b = (self.w[i] * self.pre[i]).double().cpu().numpy(), self.b[i].double().cpu().numpy()
            sw = np.maximum(np.abs(w).reshape(len(w), -1).max(1), 1e-8) / 127.0
            q = np.clip(np.floor(w / sw.reshape(-1, *[1] * (w.ndim - 1)) + 0.5), -127, 127).astype(np.int8)
            mult, shift = fixed_point(sw / self.scales[i])
            return q, np.floor(b / sw + 0.5).astype(np.int32), mult, shift

        for i, (_, _, pool) in enumerate(self.arch.convs):
            q, b, mult, shift = layer(i)
            m.convs.append(ConvQ(q.transpose(0, 2, 3, 1).copy(), b, mult, shift, pool, self.arch.pad))
        m.fc1, m.fc2 = DenseQ(*layer(n)), DenseQ(*layer(n + 1))
        m.out_scale = self.scales[n + 1] / self.temperature
        return m
