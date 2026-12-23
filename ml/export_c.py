"""Écrit le modèle entier en C99 pur : firmware/visionguide/model_weights.h et model_inference.h."""
from __future__ import annotations

from pathlib import Path

import numpy as np

from int8_engine import ModelQ

FIRMWARE = Path(__file__).resolve().parents[1] / "firmware" / "visionguide"


def array(ctype: str, name: str, a: np.ndarray, width: int = 24) -> str:
    v = [str(int(x)) for x in np.asarray(a).ravel()]
    rows = ",\n  ".join(", ".join(v[i:i + width]) for i in range(0, len(v), width))
    return f"static const {ctype} {name}[{len(v)}] = {{\n  {rows}\n}};\n"


def write(m: ModelQ, test_img: np.ndarray, test_dist: int, out: Path = FIRMWARE) -> None:
    logits = m.infer(test_img[None], np.array([test_dist]))[0]
    parts = [f"""/* Généré par ml/train.py. Ne pas modifier à la main.
 * {m.version} : {m.params} paramètres, {m.macs} MAC, {m.flash_bytes} octets de tables en Flash. */
#ifndef VISIONGUIDE_MODEL_WEIGHTS_H
#define VISIONGUIDE_MODEL_WEIGHTS_H
#include <stdint.h>

#define VG_MODEL_VERSION "{m.version}"
#define VG_SIZE {m.size}
#define VG_PIXELS (VG_SIZE * VG_SIZE)
#define VG_LOGIT_SCALE {m.out_scale:.8f}f
"""]
    s, layers, packs, ch, offset = m.size, [], [], 1, 0
    buf_in, buf_out = 0, 0
    for i, c in enumerate(m.convs):
        filters = c.w.shape[0]
        parts += [array("int8_t", f"VG_C{i}_W", c.w), array("int32_t", f"VG_C{i}_B", c.b, 10), array("int32_t", f"VG_C{i}_M", c.mult, 10), array("uint8_t", f"VG_C{i}_S", c.shift)]
        after = s - 2 + 2 * c.pad
        buf_in = max(buf_in, (s + 2 * c.pad) ** 2 * ch)
        end = after // 2 if c.pool else after
        layers.append(f"  s = vg_conv3x3(padded, x, s, {ch}, {filters}, {c.pad}, {int(c.pool)}, packed + {offset}, VG_C{i}_B, VG_C{i}_M, VG_C{i}_S);")
        packs.append(f"    vg_pack(VG_C{i}_W, {filters}, {9 * ch}, packed + {offset});")
        offset += filters * 9 * ch // 2
        s, ch = end, filters
        buf_out = max(buf_out, s * s * ch)
    n1 = m.fc1.w.shape
    packs.append(f"    vg_pack(VG_F1_W, {n1[0]}, {n1[1]}, packed + {offset});")
    if any(c.w.shape[0] % 2 for c in m.convs) or n1[0] % 2:
        raise ValueError("le nombre de filtres de chaque couche doit être pair")
    for name, l in (("F1", m.fc1), ("F2", m.fc2)):
        parts += [array("int8_t", f"VG_{name}_W", l.w), array("int32_t", f"VG_{name}_B", l.b, 10), array("int32_t", f"VG_{name}_M", l.mult, 10), array("uint8_t", f"VG_{name}_S", l.shift)]
    parts += ["/* Auto-test : une image, et les logits que Python obtient avec le même modèle. */\n",
              array("int8_t", "VG_TEST_IMAGE", test_img), f"#define VG_TEST_DISTANCE {int(test_dist)}\n",
              array("int8_t", "VG_TEST_LOGITS", logits), "#endif\n"]
    out.mkdir(parents=True, exist_ok=True)
    (out / "model_weights.h").write_text("\n".join(parts), encoding="utf-8", newline="\n")
    code = TEMPLATE
    buf_x = max(buf_out + 1, m.size * m.size)
    for k, v in {"@LAYERS@": "\n".join(layers), "@PADDED@": str(buf_in), "@X@": str(buf_x), "@FLAT@": str(n1[1] - 1),
                 "@H@": str(n1[0]), "@IN1@": str(n1[1]),
                 "@PACK@": "\n".join(packs), "@PACKED@": str(offset + n1[0] * n1[1] // 2), "@DENSE@": str(offset)}.items():
        code = code.replace(k, v)
    (out / "model_inference.h").write_text(code, encoding="utf-8", newline="\n")


TEMPLATE = r"""/* Généré par ml/export_c.py : inférence int8 en C99 pur, sans bibliothèque ni allocation dynamique.
 *
 * Tout est entier. Activations dans 0..127, poids int8 (une échelle par filtre), sommes int32, remise
 * à l'échelle par le mot haut d'un produit 32x32 : une seule instruction sur l'ESP32 (MULSH).
 *
 * Deux MAC par multiplication : les poids de deux filtres voisins sont rangés dans un mot de 32 bits,
 *     p = x * (a + b * 65536) = x*a + (x*b) * 65536
 * puis les deux moitiés sont séparées. Avec x <= 127 et |poids| <= 127, la somme de deux produits
 * tient toujours dans 16 bits signés (2 * 127 * 127 = 32258) : le résultat est exact. */
#ifndef VISIONGUIDE_MODEL_INFERENCE_H
#define VISIONGUIDE_MODEL_INFERENCE_H
#include <math.h>
#include <stdint.h>
#include <string.h>
#include "model_weights.h"

/* La carte virtuelle définit VG_CHARGE pour ajouter à son horloge les cycles mesurés sur le binaire ESP32. */
#ifndef VG_CHARGE
#define VG_CHARGE()
#endif

#if defined(__GNUC__) && !defined(__clang__)
#pragma GCC push_options
#pragma GCC optimize("O2") /* l'IDE Arduino compile en -Os : ~30 % plus lent sur ces boucles */
#endif

static inline int32_t vg_scale(int32_t acc, int32_t mult, int shift) {
  const int32_t high = (int32_t)(((int64_t)acc * mult) >> 32);
  return (high + (1 << (shift - 1))) >> shift;
}

/* Produits scalaires de x avec deux filtres à la fois. */
static inline void vg_dot2(const uint8_t *x, const int32_t *w, int n, int32_t *acc_a, int32_t *acc_b) {
  int32_t a = *acc_a, b = *acc_b;
  for (; n >= 4; n -= 4, x += 4, w += 4) {
    const int32_t p = x[0] * w[0] + x[1] * w[1], q = x[2] * w[2] + x[3] * w[3];
    const int32_t pa = (int16_t)p, qa = (int16_t)q;
    a += pa + qa;
    b += ((p - pa) >> 16) + ((q - qa) >> 16);
  }
  for (; n > 0; --n) {
    const int32_t p = *x++ * *w++, pa = (int16_t)p;
    a += pa;
    b += (p - pa) >> 16;
  }
  *acc_a = a;
  *acc_b = b;
}

/* Range côte à côte les poids des filtres 2k et 2k+1 (nombre de filtres pair). */
static void vg_pack(const int8_t *w, int filters, int length, int32_t *out) {
  for (int f = 0; f < filters; f += 2, w += 2 * length)
    for (int i = 0; i < length; ++i) *out++ = w[i] + w[length + i] * 65536;
}

static inline uint8_t vg_relu(int32_t acc, int32_t mult, int shift) {
  if (acc <= 0) return 0;
  acc = vg_scale(acc, mult, shift);
  return (uint8_t)(acc > 127 ? 127 : acc);
}

/* Convolution 3x3 + ReLU + max-pooling 2x2 optionnel, en une passe : `x` est lu puis réécrit. */
static int vg_conv3x3(uint8_t *padded, uint8_t *x, int size, int cin, int cout, int pad, int pool,
                      const int32_t *w, const int32_t *bias, const int32_t *mult, const uint8_t *shift) {
  const int side = size + 2 * pad, row = side * cin, span = 3 * cin;
  const int out = side - 2, kept = pool ? out / 2 : out, used = pool ? kept * 2 : out;
  if (pad) memset(padded, 0, (size_t)(row * side));
  for (int r = 0; r < size; ++r) memcpy(padded + (r + pad) * row + pad * cin, x + r * size * cin, (size_t)(size * cin));
  if (pool) memset(x, 0, (size_t)(kept * kept * cout));
  for (int r = 0; r < used; ++r) {
    uint8_t *line = x + (pool ? r >> 1 : r) * kept * cout;
    for (int c = 0; c < used; ++c) {
      const uint8_t *p = padded + r * row + c * cin;
      uint8_t *dst = line + (pool ? c >> 1 : c) * cout;
      const int32_t *k = w;
      for (int f = 0; f < cout; f += 2, k += 3 * span) {
        int32_t a = bias[f], b = bias[f + 1];
        vg_dot2(p, k, span, &a, &b);
        vg_dot2(p + row, k + span, span, &a, &b);
        vg_dot2(p + 2 * row, k + 2 * span, span, &a, &b);
        const uint8_t va = vg_relu(a, mult[f], shift[f]), vb = vg_relu(b, mult[f + 1], shift[f + 1]);
        if (!pool || va > dst[f]) dst[f] = va;
        if (!pool || vb > dst[f + 1]) dst[f + 1] = vb;
      }
    }
  }
  return kept;
}

/* img : pixels 0..127 ligne par ligne ; distance : 0..127 (127 = pas d'écho). */
static void vg_infer(const int8_t *img, int8_t distance, int8_t logits[5]) {
  static int32_t packed[@PACKED@]; /* poids dépliés en SRAM au premier appel : ni attente Flash ni défaut de cache */
  static uint8_t padded[@PADDED@], x[@X@], ready = 0;
  uint8_t h[@H@];
  int s = VG_SIZE;
  if (!ready) {
@PACK@
    ready = 1;
  }
  memcpy(x, img, VG_PIXELS);
@LAYERS@
  (void)s;
  x[@FLAT@] = (uint8_t)distance;
  for (int j = 0; j < @H@; j += 2) {
    int32_t a = VG_F1_B[j], b = VG_F1_B[j + 1];
    vg_dot2(x, packed + @DENSE@ + (j / 2) * @IN1@, @IN1@, &a, &b);
    h[j] = vg_relu(a, VG_F1_M[j], VG_F1_S[j]);
    h[j + 1] = vg_relu(b, VG_F1_M[j + 1], VG_F1_S[j + 1]);
  }
  for (int j = 0; j < 5; ++j) {
    int32_t v = VG_F2_B[j];
    for (int i = 0; i < @H@; ++i) v += h[i] * VG_F2_W[j * @H@ + i];
    v = vg_scale(v, VG_F2_M[j], VG_F2_S[j]);
    logits[j] = (int8_t)(v > 127 ? 127 : v < -127 ? -127 : v);
  }
  VG_CHARGE();
}

#if defined(__GNUC__) && !defined(__clang__)
#pragma GCC pop_options
#endif

/* Classe la plus probable et sa probabilité (softmax). */
static inline uint8_t vg_decide(const int8_t logits[5], float *confidence) {
  int best = 0;
  float sum = 0;
  for (int i = 1; i < 5; ++i)
    if (logits[i] > logits[best]) best = i;
  for (int i = 0; i < 5; ++i) sum += expf((logits[i] - logits[best]) * VG_LOGIT_SCALE);
  *confidence = 1.0f / sum;
  return (uint8_t)best;
}
#endif
"""
