/* L'ouverture : « interCon présente ». Le trait penché du logo est une canne : il balaie, trace l'anneau, puis devient la canne du premier plan. */
const ouverture = (() => {
const { E, P, L } = S, NEXT = '"AH Next"';
const IC = D.logos.morceaux, box = (d) => { const n = d.match(/-?\d+\.?\d*/g).map(Number), x = n.filter((_, i) => i % 2 === 0), y = n.filter((_, i) => i % 2); return [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)]; };
const pres = (d, x0, y0, x1, y1) => { const b = box(d); return Math.abs(b[0] - x0) < 6 && Math.abs(b[1] - y0) < 6 && Math.abs(b[2] - x1) < 6 && Math.abs(b[3] - y1) < 6; };
const ANNEAU = IC.filter((d) => pres(d, 471, 416, 588, 603) || pres(d, 342, 346, 535, 592)), CANNE = IC.find((d) => pres(d, 426, 375, 580, 534)), POINT = [570, 341, 21.2], LETTRES = IC.filter((d) => box(d)[0] > 640);
const pAnneau = new Path2D(ANNEAU.join('')), pLettres = new Path2D(LETTRES.join(''));
/** La canne du logo, décrite par son axe et ses deux demi-largeurs : c'est ce qui lui permet de se transformer. */
const MANCHE = [574, 372], BOUT = [425, 535], PROFIL = (() => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'path'); s.setAttribute('d', CANNE); const L0 = s.getTotalLength(), ax = [BOUT[0] - MANCHE[0], BOUT[1] - MANCHE[1]], len = Math.hypot(...ax), u = ax.map((v) => v / len), pts = [];
  for (let i = 0; i <= 600; i++) { const p = s.getPointAtLength((L0 * i) / 600), dx = p.x - MANCHE[0], dy = p.y - MANCHE[1]; pts.push([(dx * u[0] + dy * u[1]) / len, dx * -u[1] + dy * u[0]]); }
  return Array.from({ length: 41 }, (_, k) => { const c = k / 40, near = pts.filter(([a]) => Math.abs(a - c) < 0.02).map(([, w]) => w / len); return near.length ? [Math.min(...near), Math.max(...near)] : [0, 0]; });
})();
/** Le même axe sur la première image filmée : largeur, longueur et partie rouge relevées sur cette image. */
const REEL = { h: [890, -60], b: [1271, 703] }, larg = (u) => (u < 0.613 ? 11.8 + 0.6 * u : 14.6 + 16 * (u - 0.613));
const ang = (a, b) => Math.atan2(b[1] - a[1], b[0] - a[0]), LG = Math.hypot(BOUT[0] - MANCHE[0], BOUT[1] - MANCHE[1]), LR = Math.hypot(REEL.b[0] - REEL.h[0], REEL.b[1] - REEL.h[1]), A0 = ang(MANCHE, BOUT), A1 = ang(REEL.h, REEL.b);
const io = E.ioCubic, balance = (t) => { const cotes = [[0, 1.02], [0.5, 2.1], [1.0, 1.02], [1.55, A0]]; for (let i = 1; i < cotes.length; i++) if (t < cotes[i][0]) { const [a, x] = cotes[i - 1], [b, y] = cotes[i], q = (t - a) / (b - a); return x + (y - x) * (0.5 - 0.5 * Math.cos(Math.PI * q)); } return A0; };
function ouverture(g, t) {
  g.save(); g.fillStyle = '#fff';
  // le signe est d'abord grand, au centre ; il se range ensuite à gauche de son nom
  const r = P(t, 2.15, 2.85, E.ioExpo), k = L(2.15, 0.95, r), ox = L(960 - 470 * 2.15, 960 - 1001 * 0.95, r), oy = L(510 - 462 * 2.15, 470 - 462 * 0.95, r), X = (x) => ox + x * k, Y = (y) => oy + y * k, part = P(t, 3.96, 4.36, E.ioCubic);
  // l'anneau : il part du bout de la canne, des deux côtés, et se referme sous le point
  const o = P(t, 1.5, 2.12, E.ioCubic) * (1 - part); if (o > 0) { g.save(); g.setTransform(k, 0, 0, k, ox, oy); g.beginPath(); g.moveTo(465, 470); g.arc(465, 470, 400, 2.11 - Math.PI * o, 2.11 + Math.PI * o); g.closePath(); g.clip(); g.fill(pAnneau, 'evenodd'); g.restore(); }
  // le nom, dévoilé depuis le signe ; il repart sous sa ligne
  const n = P(t, 2.42, 3.05, E.ioQuart), s = P(t, 4.0, 4.3, E.iCubic); if (n > 0 && s < 1) { g.save(); g.beginPath(); g.rect(X(640), Y(340), (X(1670) - X(640)) * n, Y(556) - Y(340)); g.clip(); g.translate(0, 230 * s); g.setTransform(k, 0, 0, k, ox, oy + 230 * s); g.fill(pLettres, 'evenodd'); g.restore(); }
  const p = P(t, 2.85, 3.4, E.oExpo), p1 = P(t, 3.94, 4.2, E.iCubic); if (p > 0 && p1 < 1) { g.save(); g.beginPath(); g.rect(X(640), Y(542) + 40, 800, 104); g.clip(); g.font = `460 78px ${NEXT}`; g.letterSpacing = '0px'; g.fillText('présente', X(649), Y(542) + 114 + 106 * (1 - p) - 106 * p1); g.restore(); }
  // la canne : elle balaie, se pose dans le logo, puis grandit jusqu'à celle du marcheur
  const m = P(t, 4.0, 4.7, E.ioCubic), h = [X(MANCHE[0]), Y(MANCHE[1])], a = L(balance(t), A1, m), len = L(LG * k, LR, m), H = [L(h[0], REEL.h[0], m), L(h[1], REEL.h[1], m)], nait = P(t, 0.02, 0.3, E.oQuart), c = Math.cos(a), si = Math.sin(a), at = (u, w) => [H[0] + c * u * len - si * w, H[1] + si * u * len + c * w];
  const fin = 1 - P(t, 4.9, 4.99, E.lin), w = (j, cote) => L(PROFIL[j][cote] * len, (cote ? 1 : -1) * larg(j / 40), E.ioSine(m)), trace = (j0, j1) => { g.beginPath(); for (let j = j0; j <= j1; j++) g.lineTo(...at((j / 40) * nait, w(j, 0))); for (let j = j1; j >= j0; j--) g.lineTo(...at((j / 40) * nait, w(j, 1))); g.closePath(); g.fill(); };
  g.globalAlpha = fin; g.fillStyle = m > 0 ? `rgb(${L(255, 205, m)},${L(255, 206, m)},${L(255, 200, m)})` : '#fff'; trace(0, 40); if (m > 0.35) { g.globalAlpha = fin * P(m, 0.45, 0.95, E.ioSine); g.fillStyle = '#9b1d10'; trace(25, 40); } g.globalAlpha = 1;
  // le point : il tombe sur la canne et fait le i ; il repart avec elle
  const d = P(t, 1.86, 2.12, (x) => x * x), reb = t > 2.12 ? Math.exp(-(t - 2.12) * 9) * Math.abs(Math.sin((t - 2.12) * 13)) * 16 : 0; if (t > 1.86) { const v = [POINT[0] - MANCHE[0], POINT[1] - MANCHE[1]], rot = a - A0, co = Math.cos(rot), s2 = Math.sin(rot), ex = L(k, k * 2.4, m), px = H[0] + (v[0] * co - v[1] * s2) * ex, py = H[1] + (v[0] * s2 + v[1] * co) * ex; g.fillStyle = '#fff'; g.beginPath(); g.arc(px, L(-60, py, d) - reb, POINT[2] * L(k, k * 1.4, m), 0, 7); g.fill(); }
  g.restore();
}
return ouverture;
})();
