/* Le montage : tout est calculé à partir de t, en secondes. Les temps forts sont dans temps.json, partagés avec le son. */
const T = D.temps, INK = '#0b0c12', JAUNE = '#ffc400', PIERRE = '#eceae5', E = S.E, P = S.P, K = S.K, L = S.L, cl = S.cl;
const COUL = ['#0e7a43', '#cf2a1b', '#f08a00', '#b4480a', '#4c505c'], SURC = ['#fff', '#fff', INK, '#fff', '#fff'], NOM = ['Voie libre', 'Escalier', 'Mur ou porte', 'Personne', 'Je ne sais pas'];
const DEC = T.ouverture;            // le film commence après l'ouverture interCon : t = 0 au premier pas
S.setup({ dur: T.duree + DEC, theme: { bg: INK, ink: '#ffffff', grey: '#a9acb6', dim: '#5b5f6b', acc: JAUNE, panel: '#ffffff', display: '"AH Next"', serif: '"AH Next"', mono: '"AH Mono"', weight: 760, track: -0.02 } });
const NEXT = '"AH Next"', MONO = '"AH Mono"', BAS = 936;           // le bandeau occupe 936..1080
const toile = (parent = S.stage, cls = 'plein', w = 1920, h = 1080) => { const c = S.el('canvas', cls, parent); c.width = w; c.height = h; c.g = c.getContext('2d'); return c; };

/* ---------- les plans filmés : une image par instant, décodée avant d'être montrée ---------- */
let attente = [];
const image = (dir, n, sec, fps = 60) => { const i = cl(Math.floor(sec * fps + 1e-4), 0, n - 1) + 1, im = new Image(); im.src = `plans/${dir}/${String(i).padStart(4, '0')}.jpg`; return im.decode().then(() => im).catch(() => { console.error('image absente : ' + im.src); return null; }); };
const plan = (c, nom, sec) => attente.push(image(nom, D.clips[nom].n, sec).then((im) => im && c.g.drawImage(im, 0, 0, 1920, 1080)));
const ui = (c, nom, sec, [x, y, w] = [0, 0, 1920]) => attente.push(image('ui_' + nom, D.ui[nom].n, sec).then((im) => { if (im) { c.g.imageSmoothingQuality = 'high'; c.g.drawImage(im, x, y, w, (w * 9) / 16, 0, 0, c.width, c.height); } }));
const moment = (nom, m, k = 0) => D.ui[nom].marks.filter((x) => x[0] === m)[k][1];

/* ---------- calques, du fond vers l'avant ---------- */
const fond = S.el('div', 'fond'), vue = toile(), vue2 = toile(), graph = toile();
const fenetre = () => { const f = S.el('div', 'fen'); f.c = toile(f, '', 1920, 1080); f.pose = (x, y, w, s = 1) => { Object.assign(f.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: (w * 9) / 16 + 'px', transform: `scale(${s})` }); }; return f; };
const fa = fenetre(), fb = fenetre(), textes = S.group(20), bande = toile(); bande.style.zIndex = 30;
const G = bande.g, rr = (g, x, y, w, h, r) => { g.beginPath(); g.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); };
const SIGNES = D.signes.map((d) => new Path2D(d));
const signe = (g, c, x, y, s, col) => { g.save(); g.translate(x, y); g.scale(s / 40, s / 40); g.fillStyle = col; g.fill(SIGNES[c], 'evenodd'); g.restore(); };
/** Le balayage de la canne : un secteur qui s'ouvre depuis le bas de l'image. q de 0 à 1. */
const balaie = (el, q) => { if (q >= 1) { el.style.clipPath = 'none'; return; } const cx = 960, cy = 1350, R = 2600, a0 = Math.PI * 1.02 + 0.32, a1 = Math.PI * 1.98 - 0.32, a = L(a0, a1, q), pts = [[cx, cy]]; for (let i = 0; i <= 24; i++) { const b = L(a0 - 0.6, a, i / 24); pts.push([cx + R * Math.cos(b), cy + R * Math.sin(b)]); } el.style.clipPath = `polygon(${pts.map(([x, y]) => `${x.toFixed(1)}px ${y.toFixed(1)}px`).join(',')})`; };

/* ---------- l'image qui voyage ---------- */
const carreau = (px, n, max) => { const c = document.createElement('canvas'); c.width = c.height = n; const g = c.getContext('2d'), d = g.createImageData(n, n); px.forEach((v, i) => { const k = Math.min(255, (v * 255) / max); d.data.set([k, k, k, 255], i * 4); }); g.putImageData(d, 0, 0); return c; };
const px64 = carreau(D.image.px64, 64, 255), px16 = carreau(D.image.px16, 16, 127);
const pose = (g, im, x, y, s) => { g.imageSmoothingEnabled = false; g.drawImage(im, x, y, s, s); g.imageSmoothingEnabled = true; };
const jeton = (g, cx, cy, s, o = 1) => { if (o <= 0) return; g.save(); g.globalAlpha = o; g.fillStyle = INK; rr(g, cx - s / 2 - s * 0.07, cy - s / 2 - s * 0.07, s * 1.14, s * 1.14, s * 0.13); g.fill(); rr(g, cx - s / 2, cy - s / 2, s, s, s * 0.07); g.clip(); pose(g, px16, cx - s / 2, cy - s / 2, s); g.restore(); };

/* ---------- le bandeau : la bande de guidage du film ---------- */
const LEGENDES = [[20.6, 23.65, 'Un laboratoire complet, sur un seul PC.'], [23.85, 27.0, 'Un monde 3D, une vidéo ou une webcam.'],
  [28.2, 32.3, 'Une caméra et un sonar, portés sur la poitrine.'], [32.5, 34.9, 'Suivons une de ces images.'], [35, 38.9, 'Chaque image est réduite : 64 × 64 pixels, puis 16 × 16.'],
  [40.7, 43.8, '256 pixels, un en-tête, un contrôle : 259 octets.'], [44, 48.9, 'Ils arrivent sur la carte en 22 millisecondes.'],
  [50.7, 54.8, 'Un ESP32 virtuel, avec le programme du vrai.'], [55, 60.3, 'On le câble à la souris. Un fil débranché est signalé aussitôt.'], [60.5, 66.4, 'Son programme se modifie, se compile et se téléverse.'],
  [68.2, 70.3, 'Chaque couche se regarde en direct.'], [70.5, 73.9, 'Un petit réseau : 30 829 paramètres, 31 Ko de tables.'], [74.1, 77.2, 'Entraîné sur 96 000 images de synthèse.'],
  [108.2, 110.2, 'Tout est mesuré pendant la marche.'], [110.4, 116.7, 'Trois objectifs du cahier des charges.']];
const SONS = [[3, 'Deux bips courts'], [2, 'Un bip grave, lent'], [1, 'Des bips aigus, rapides'], [4, 'Un rappel discret']], DANGERS = [[3, 'Une personne dans le couloir'], [3, 'Des cartons au sol'], [2, 'Une porte fermée'], [1, 'Un escalier qui monte'], [1, 'Un escalier qui descend'], [4, "L'objectif couvert"]];
const V = T.voyages, PAS = 118, relief = (g, x, y, w, h) => { g.fillStyle = '#d49d00'; rr(g, x, y + h * 0.16, w, h, h / 2); g.fill(); g.fillStyle = '#ffd54a'; rr(g, x, y, w, h, h / 2); g.fill(); };
const defile = (t) => V.reduce((s, [, v]) => s + 3400 * P(t, v - 0.98, v - 0.12, E.ioQuart), 0);
const ouvre = (t) => { let u = 0; for (const [n, v] of V) u = Math.max(u, n === 'Mesures' ? P(t, T.six - 0.12, T.six + 0.4, E.oExpo) * (1 - P(t, v - 0.05, v + 0.62, E.ioExpo)) : P(t, v - 1, v - 0.52, E.oExpo) * (1 - P(t, v - 0.05, v + 0.62, E.ioExpo))); return u; };
function pastille(g, txt, x, cy, k, col = INK, sur = '#fff', c = -1) {
  g.font = `760 ${44 * k}px ${NEXT}`; g.letterSpacing = `${-0.6 * k}px`; const sg = c >= 0 ? 46 * k : 0, w = g.measureText(txt).width + 60 * k + (sg ? sg + 14 * k : 0), h = 88 * k;
  g.fillStyle = col; rr(g, x, cy - h / 2, w, h, 24 * k); g.fill(); if (sg) signe(g, c, x + 26 * k, cy - sg / 2, sg, sur); g.fillStyle = sur; g.textBaseline = 'alphabetic'; g.fillText(txt, x + 30 * k + (sg ? sg + 12 * k : 0), cy + 15.5 * k); g.letterSpacing = '0px'; return w;
}
function legende(g, txt, x, t, a, b, taille = 43) {
  const q = P(t, a, a + 0.55, E.oExpo), o = P(t, b, b + 0.22, E.iCubic); g.font = `620 ${taille}px ${NEXT}`; g.letterSpacing = '-0.4px'; const w = g.measureText(txt).width;
  g.save(); g.beginPath(); g.rect(x - 4, BAS + 34, w + 12, 78); g.clip(); g.fillStyle = INK; g.fillText(txt, x, 1008 + 15 + (1 - q) * 70 - o * 70); g.restore(); g.letterSpacing = '0px'; return w;
}
function bandeau(t) {
  G.clearRect(0, 0, 1920, 1080); const naissance = P(t, T.chute + 0.45, T.chute + 1.05, E.ioExpo), mort = P(t, T.honnete - 0.35, T.honnete + 0.4, E.ioExpo); if (t < T.chute || mort >= 1) return;
  if (t < T.chute + 0.45) return; const u = ouvre(t), haut = BAS * (1 - u), mid = (haut + 1080) / 2, k = 1 + 3.6 * u, x0 = L(960 - 30, 0, naissance), x1 = L(960 + 30, 1920, naissance) * (1 - mort), h0 = naissance < 1 ? L(60, 144, P(t, T.chute + 0.7, T.chute + 1.05, E.oQuart)) : 1080 - haut;
  G.save(); G.fillStyle = JAUNE; rr(G, x0, naissance < 1 ? 1008 - h0 / 2 : haut, x1 - x0, h0, naissance < 1 ? 40 * (1 - naissance) : 0); G.fill(); G.clip(); if (naissance < 1) { G.restore(); return; }
  // où en est-on : l'étape, sa légende
  const d = defile(t); let i = -1; V.forEach(([, v], n) => { if (t >= v - 0.98) i = n; }); const s0 = V.slice(0, Math.max(0, i)).length * 3400, dep = d - s0, enVoyage = i >= 0 && t < V[i][1] + 0.1;
  const danger = t >= T.parcours && t < T.six ? Math.floor((t - T.parcours) / 2.5) : -1, son = t >= T.alertes && t < V[4][1] - 1 ? Math.min(3, Math.floor((t - T.alertes) / 2.5)) : -1, repond = t >= T.reponse && t < T.alertes;
  const porte = t >= T.pixels + 3.95 && t < T.octets - 0.25 ? 1 : t > 48.2 && t < T.reseau ? P(t, 48.2, 48.6, E.oQuart) : 0;      // l'image voyage sur la bande, d'une étape à l'autre
  const X = L(40, 150, u), nom = i >= 0 ? V[i][0] : null, avant = i > 0 ? V[i - 1][0] : null; let fin = 0, large = 0;
  const lg = LEGENDES.find(([a, b]) => t >= a && t < b + 0.22), sonne = danger >= 0 ? P(t, T.parcours + danger * 2.5 + 1.25, T.parcours + danger * 2.5 + 1.5, E.oExpo) : 0;
  // les nervures : elles défilent pendant le voyage (flou de bougé = huit poses par image), immobiles sinon
  const nervures = (xa, xb) => { if (xb - xa < 30) return; G.save(); G.beginPath(); G.rect(xa, haut, xb - xa, 1080 - haut); G.clip(); const n = Math.abs(defile(t + 0.008) - defile(t - 0.008)) > 0.5 ? 8 : 1; for (let j = 0; j < n; j++) { const dd = n > 1 ? defile(t + (j / n - 0.5) / 120) : d; G.globalAlpha = n > 1 ? 1 / (j + 1) : 1; if (n > 1) { G.fillStyle = JAUNE; G.fillRect(xa, haut, xb - xa, 1080 - haut); } const p = PAS * k, off = (((-dd * (0.4 + 0.6 * u)) % p) + p) % p; for (let x = xa - p + (n > 1 ? off : 0); x < xb; x += p) for (const r of [-1, 0, 1]) { const w = 92 * k; if (n === 1 && ((xa > 0 && x < xa - 1) || (xb < 1920 && x + w > xb + 1))) continue; relief(G, x, mid + r * 34 * k - 8 * k, w, 16 * k); } } G.restore(); };
  const six = t >= T.six - 0.12 && t < V[5][1] - 0.98; if (u > 0.02) nervures(six ? 1560 : 0, 1920);
  if (six) { const q = P(t, T.six + 0.1, T.six + 0.6), o = P(t, V[5][1] - 1.15, V[5][1] - 0.8, E.iCubic); G.save(); G.translate(-1500 * o, 0); G.fillStyle = JAUNE; G.font = `800 420px ${NEXT}`; G.letterSpacing = '-14px'; G.save(); G.beginPath(); G.rect(100, 240, 1700, 420); G.clip(); G.fillStyle = INK; G.fillText('6 sur 6', 140, 620 + 460 * (1 - q)); G.restore(); G.letterSpacing = '-1px'; G.font = `620 64px ${NEXT}`; G.globalAlpha = P(t, T.six + 0.35, T.six + 0.7, E.ioSine); G.fillStyle = INK; G.fillText('tous signalés à temps, sur ce passage', 152, 750); G.restore(); G.letterSpacing = '0px'; }
  else if (danger >= 0) { const [c, txt] = DANGERS[danger], a = T.parcours + danger * 2.5; large = sonne > 0 ? pastille(G, NOM[c], X, mid - 14 * sonne, 1 + 0.32 * sonne, COUL[c], SURC[c], c) : pastille(G, `${danger + 1}`, X, mid, 1); if (sonne > 0) fin = 0; const lx = X + large + 44; const w = legende(G, txt, lx, t, a + (danger ? 0 : 0.35), a + 2.4); fin = lx + w; for (let j = 0; j < 6; j++) { const f = j < danger ? 1 : j === danger ? sonne : 0; relief(G, 1460 + j * 70, mid - 26, 48, 52); if (f > 0) { G.fillStyle = INK; const z = 48 * f; rr(G, 1460 + j * 70 + 24 - z / 2, mid - z / 2 - 0, z, z + 4 * f, 24); G.fill(); } } nervures(fin + 40, 1430); return void G.restore(); }
  else if (son >= 0) { const [c, txt] = SONS[son], a = T.alertes + son * 2.5, n = P(t, a, a + 0.3, E.oExpo); large = pastille(G, NOM[c], X, mid - 14 * n, 1 + 0.32 * n, COUL[c], SURC[c], c); const w = legende(G, txt, X + large + 44, t, a + 0.05, a + 2.3); rythme(G, c, t - a - 0.04, X + large + 44 + w + 60, 1880, mid); return void G.restore(); }
  else if (repond) { const c = 1; large = pastille(G, NOM[c], X, mid - 14, 1.32, COUL[c], SURC[c], c); const w = legende(G, 'Reste à le dire sans écran.', X + large + 44, t, T.reponse + 0.5, T.alertes - 0.2); fin = X + large + 44 + w; nervures(fin + 40, 1880); return void G.restore(); }
  else if (nom) { if (porte > 0) jeton(G, L(1790, 1560, u), mid, L(100, 330, u) * (t > 48 ? porte : 1)); if (enVoyage && avant) pastille(G, avant, X - dep * 1.0, mid, k); large = pastille(G, nom, X + (enVoyage ? 3400 - dep : 0), mid, k); fin = X + large; }
  else { fin = 40; }
  if (lg && u < 0.5) { const lx = nom ? fin + 44 : 60; G.globalAlpha = 1 - 2 * u; const w = legende(G, lg[2], lx, t, lg[0], lg[1]); G.globalAlpha = 1; fin = lx + w; }
  if (u <= 0.02) nervures(fin + 44, porte > 0 || (t > T.pixels + 3.4 && t < T.octets) ? 1690 : 1880);
  G.restore(); const vol = P(t, T.pixels + 3.4, T.pixels + 3.95, E.ioCubic); if (vol > 0 && t < T.pixels + 3.95) jeton(G, L(580, 1790, vol), L(468, 1008, vol), L(700, 100, vol));      // le carreau vient se poser sur la bande
}
/** Le motif sonore du firmware, à l'échelle du temps, qui passe sous un repère. */
function rythme(g, c, t, x0, x1, y) {
  const [hz, m] = D.motifs[c], per = m.reduce((a, b) => a + b, 0) / 1000, ech = 300, rep = x0 + 150; g.save(); g.beginPath(); g.rect(x0, y - 60, x1 - x0, 120); g.clip();
  for (let n = 0; n < 40; n++) { let s = n * per; for (let j = 0; j < 4; j++) { const d = m[j] / 1000; if (j % 2 === 0) { const a = rep + (s - t) * ech, w = d * ech, on = t >= s && t < s + d; if (a < x1 && a + w > x0) { const h = on ? 84 : 58; g.fillStyle = on ? COUL[c] : INK; rr(g, a + 2, y - h / 2, w - 4, h, 14); g.fill(); } } s += d; } }
  g.restore(); g.fillStyle = '#fff'; rr(g, rep - 3, y - 56, 6, 112, 3); g.fill(); g.font = `620 34px ${MONO}`; const s = `${hz} Hz`, w = g.measureText(s).width; g.fillStyle = JAUNE; g.fillRect(x1 - w - 20, y - 60, w + 20, 120); g.fillStyle = INK; g.fillText(s, x1 - w, y + 12);
}

/* ---------- textes ---------- */
const mot = (x, y, size, html, o = {}) => { const e = S.rise({ x, y, size, html, ...o }); textes.append(e); return e; };
const t1 = [mot(1250, 210, 92, 'Cette bande'), mot(1250, 312, 92, 'guide les pas.')], t2 = [mot(1010, 300, 96, 'Elle ne dit pas'), mot(1010, 408, 96, "ce qu'il y a devant.")];
const h1 = [mot(150, 280, 80, 'Entraîné sur des images de synthèse,'), mot(150, 372, 80, 'chronométré sur une carte virtuelle.')], h2 = mot(150, 552, 80, '<span class="acc">La suite : de vraies images, une vraie carte.</span>');
const f1 = [mot(1060, 390, 84, '<span class="acc">VisionGuide dit</span>'), mot(1060, 486, 84, "ce qu'il y a devant.")];

/* ---------- le logo, né de l'écho ---------- */
const lg = S.el('div', 'logo', textes); lg.innerHTML = D.logos.marque; const [brasD, brasG, paup] = lg.querySelectorAll('path'), pup = lg.querySelector('circle');
const lnom = S.el('div', 'logo', textes); lnom.innerHTML = D.logos.nom; const ldev = S.el('div', 'logo', textes); ldev.innerHTML = D.logos.devise; const lint = S.el('div', 'logo', textes); lint.innerHTML = D.logos.intercon;
const groupe = mot(0, 0, 40, '4IA5, ESPRIT', { cls: 'fin' }), projet = mot(0, 0, 40, 'Un projet du groupe', { cls: 'fin' });
/** a : début ; x, y, s : place finale du signe (s = taille d'une unité du dessin). */
function logo(t, a, x, y, s, de, tNom, tDev, partie = 1e9) {
  const on = t >= a && t < partie + 0.6; for (const e of [lg, lnom, ldev]) S.show(e, on ? 1 : 0); if (!on) return;
  const g = P(t, tNom - 0.35, tNom + 0.45, E.ioExpo), big = 1.75, cx = L(960 - 99 * s * big, x, g), cy = L(500 - 100 * s * big, y, g), k = s * L(big, 1, g), o = P(t, partie, partie + 0.35, E.iCubic);
  Object.assign(lg.style, { left: cx + 'px', top: cy + 'px', width: 200 * k + 'px', height: 200 * k + 'px', opacity: 1 });
  // la pupille part du point d'où venait l'écho
  const q = P(t, a, a + 0.62, E.ioCubic), px = (de[0] - cx) / k, py = (de[1] - cy) / k; pup.setAttribute('cx', L(px, 99, q)); pup.setAttribute('cy', L(py, 87, q)); pup.setAttribute('r', 21.5 * P(t, a, a + 0.3, E.oQuart)); pup.style.opacity = t >= partie ? 0 : 1;
  const arc = P(t, a + 0.5, a + 1.0, E.oExpo), z = L(0.32, 1, arc); paup.setAttribute('transform', `translate(99 87) scale(${z}) translate(-99 -87)`); paup.style.opacity = P(t, a + 0.5, a + 0.62, E.lin) * (1 - o);
  const w = P(t, a + 0.72, a + 1.3, E.ioCubic); for (const [b, f] of [[brasG, cl(w * 2)], [brasD, cl(w * 2 - 0.75)]]) { b.style.clipPath = `inset(${(1 - f) * 100}% -5% -5% -5%)`; b.style.opacity = f > 0 ? 1 - o : 0; }
  const m = P(t, tNom, tNom + 0.75, E.ioQuart), n = P(t, tDev, tDev + 0.8, E.ioQuart); Object.assign(lnom.style, { left: x + 'px', top: y - 0 * s + 'px', width: 977 * s + 'px', height: 200 * s + 'px', clipPath: `inset(-10% ${(1 - m) * 78}% -10% 22%)`, opacity: m > 0 ? 1 - o : 0 }); Object.assign(ldev.style, { left: x + 'px', top: y + 'px', width: 977 * s + 'px', height: 200 * s + 'px', clipPath: `inset(-10% ${(1 - n) * 78}% -14% 22%)`, opacity: n > 0 ? 1 - o : 0 });
}

/* ---------- étiquettes accrochées à un point filmé ---------- */
const etiq = (txt) => { const e = S.el('div', 'etiq', textes, txt); return { e, draw(t, a, b, pt, dx, dy) { const q = P(t, a, a + 0.4, E.oExpo) * (1 - P(t, b, b + 0.2, E.iCubic)); S.show(e, q); if (q <= 0) return; const x = pt[0] + dx, y = pt[1] + dy; Object.assign(e.style, { left: x + 'px', top: y - 33 + 'px', transform: `translateX(${(dx < 0 ? -100 : 0)}%) scale(${0.9 + 0.1 * q})`, transformOrigin: dx < 0 ? '100% 50%' : '0 50%' }); const g = graph.g; g.strokeStyle = '#fff'; g.lineWidth = 5; g.lineCap = 'round'; g.beginPath(); g.moveTo(...pt); g.lineTo(L(pt[0], x, q), L(pt[1], y, q)); g.stroke(); g.fillStyle = JAUNE; g.beginPath(); g.arc(pt[0], pt[1], 11 * q, 0, 7); g.fill(); } }; };
const eCam = etiq('Caméra'), eSon = etiq('Sonar'), pieces = ['ESP32', 'Sonar', 'LED', 'Buzzer', 'Vibreur'].map(etiq), points = (nom, sec) => D.clips[nom].points[cl(Math.floor(sec * 60), 0, D.clips[nom].points.length - 1)];

/* ---------- graphiques ---------- */
function pixels(t) {           // l'œil devient 64x64, puis 16x16, puis un carreau posé sur la bande
  const g = graph.g, a = T.pixels, q = P(t, a, a + 0.7, E.ioExpo), vol = P(t, a + 3.4, a + 3.95, E.ioCubic), cote = L(1080, 700, q), x = L(420, 230, q), y = L(0, 118, q);
  g.fillStyle = PIERRE; g.fillRect(0, 0, 1920, 1080); const sw = L(1920, 1080, P(t, a, a + 0.55, E.ioExpo)), dw = (sw * cote) / 1080;      // la prise de vue se referme en carré
  if (t >= a) { attente.push(image('oeil', D.clips.oeil.n, 9).then((im) => { if (!im) return; if (vol <= 0) g.drawImage(im, 960 - sw / 2, 0, sw, 1080, x + cote / 2 - dw / 2, y, dw, cote); const n = S.step(P(t, a + 0.75, a + 1.35, E.lin), 16), r = S.step(P(t, a + 2.0, a + 2.6, E.lin), 16); g.imageSmoothingEnabled = false;
    if (vol <= 0) { if (n > 0) g.drawImage(px64, 0, 0, 64, 64 * n, x, y, cote, cote * n); if (r > 0) g.drawImage(px16, 0, 0, 16, 16 * r, x, y, cote, cote * r); for (const f of [n, r]) if (f > 0 && f < 1) { g.fillStyle = JAUNE; g.fillRect(x - 14, y + cote * f - 5, cote + 28, 10); } } g.imageSmoothingEnabled = true;
    const gros = (txt, sous, t0, t1) => { const i = P(t, t0, t0 + 0.55), o = P(t, t1, t1 + 0.25, E.iCubic); if (i <= 0 || o >= 1) return; g.save(); g.beginPath(); g.rect(1010, 300, 900, 200); g.clip(); g.fillStyle = INK; g.font = `800 176px ${NEXT}`; g.letterSpacing = '-6px'; g.fillText(txt, 1020, 460 + 200 * (1 - i) - 200 * o); g.restore(); g.globalAlpha = i * (1 - o); g.fillStyle = '#4c505c'; g.letterSpacing = '0px'; g.font = `500 46px ${NEXT}`; g.fillText(sous, 1028, 560); g.globalAlpha = 1; };
    gros('64 × 64', 'ce que garde la caméra', a + 0.75, a + 1.85); gros('16 × 16', 'ce que reçoit la carte', a + 2.05, a + 3.35); })); }
}
const OCTETS = [0xaa, 0x55, ...D.image.px16, D.image.xor], hex = (v) => v.toString(16).padStart(2, '0').toUpperCase();
function octets(t) {
  const g = graph.g, a = T.octets, W = 58, H = 92, Y = 560, s0 = 44, gx = 960 - 8 * s0, gy = 116; g.fillStyle = INK; g.fillRect(0, 0, 1920, 1080);
  const mont = P(t, a - 0.25, a + 0.25, E.oQuart), sc = P(t, a + 1.15, a + 2.75, E.ioCubic), X = L(960 - 3 * W, 960 - 258.5 * W, sc), dehors = P(t, a + 0.35, a + 1.15, E.lin); g.textAlign = 'center';
  if (dehors <= 0) { const s = L(100, 16 * s0, mont); pose(g, px16, L(1790, 960, mont) - s / 2, L(1008, gy + 8 * s0, mont) - s / 2, s); }
  else for (let i = 0; i < 259; i++) { const px = i - 2, r = px >> 4, c = px & 15, tete = i < 2 || i === 258, q = tete ? P(t, a + 0.9, a + 1.15, E.oQuart) : E.ioCubic(cl(dehors * 1.9 - (r / 16) * 0.9)), v = OCTETS[i], xx = X + i * W, x = tete ? xx : L(gx + c * s0, xx, q), y = tete ? Y - H / 2 : L(gy + r * s0, Y - H / 2, q), w = tete ? W : L(s0, W, q), h = tete ? H : L(s0, H, q); if (x > 1980 || x + w < -60 || (tete && q <= 0)) continue;
    const gr = Math.round((v * 255) / 127); g.globalAlpha = tete ? q : 1; g.fillStyle = tete ? JAUNE : `rgb(${gr},${gr},${gr})`; const j = tete || q > 0.98 ? 2 : 0; g.fillRect(x + j / 2, y, w - j + (j ? 0 : 0.6), h + (j ? 0 : 0.6)); if (q > 0.98) { g.fillStyle = tete || gr > 118 ? INK : '#fff'; g.font = `600 27px ${MONO}`; g.fillText(hex(v), x + w / 2, Y + 9); } g.globalAlpha = 1; }
  const n = Math.round(L(3, 259, sc)), i = P(t, a + 1.0, a + 1.5); g.textAlign = 'left'; if (i > 0) { g.save(); g.beginPath(); g.rect(100, 170, 1700, 230); g.clip(); g.fillStyle = '#fff'; g.font = `800 230px ${NEXT}`; g.letterSpacing = '-8px'; g.textAlign = 'right'; g.fillText(String(n), 950, 370 + 230 * (1 - i)); g.letterSpacing = '-2px'; g.textAlign = 'left'; g.font = `620 92px ${NEXT}`; g.fillText('octets', 990, 370 + 230 * (1 - i)); g.restore(); g.letterSpacing = '0px'; }
  if (sc > 0) { g.fillStyle = JAUNE; rr(g, 957, Y - H / 2 - 40, 6, 30, 3); g.fill(); rr(g, 957, Y + H / 2 + 10, 6, 30, 3); g.fill(); }
}
const CHAUD = (v) => (v < 0.7 ? [24 + 231 * (v / 0.7), 26 + 170 * (v / 0.7), 36 * (1 - v / 0.7)] : [255, 196 + 59 * ((v - 0.7) / 0.3), 235 * ((v - 0.7) / 0.3)]);
const CARTES = D.image.maps.map(({ n, s, v }) => [...Array(n)].map((_, k) => { const f = v.slice(k * s * s, (k + 1) * s * s), m = Math.max(24, ...f), c = document.createElement('canvas'); c.width = c.height = s; const g = c.getContext('2d'), d = g.createImageData(s, s); f.forEach((x, i) => d.data.set([...CHAUD(x / m), 255], i * 4)); g.putImageData(d, 0, 0); return c; }));
const COLS = [[330, 2, 8], [560, 3, 8], [856, 4, 8], [1218, 6, 8]];
function reseau(t) {
  const g = graph.g, a = T.reseau, H = 640, y0 = 128, c0 = H / 8, m = c0 - 8; g.fillStyle = INK; g.fillRect(0, 0, 1920, 1080); const nom = (txt, x, w, t0) => { g.globalAlpha = P(t, t0, t0 + 0.3, E.ioSine); g.fillStyle = '#a9acb6'; g.textAlign = 'center'; g.font = `560 30px ${NEXT}`; g.fillText(txt, x + w / 2, y0 + H + 52); g.textAlign = 'left'; g.globalAlpha = 1; };
  const e = P(t, a, a + 0.55, E.oQuart), s = L(100, 210, e); jeton(g, L(1790, 60 + 105, e), L(1008, y0 + H / 2, e), s); nom('Image', 60, 210, a + 0.4); const temps = [0.75, 1.4, 2.05, 2.7];
  CARTES.forEach((cs, k) => { const [x, nc] = COLS[k], t0 = a + temps[k]; cs.forEach((c, i) => { const cx = i % nc, cy = Math.floor(i / nc), q = S.step(P(t, t0 + cx * 0.05 + cy * 0.025, t0 + 0.2 + cx * 0.05 + cy * 0.025, E.lin), 4); if (q <= 0) return; const z = m * q; g.imageSmoothingEnabled = false; g.drawImage(c, x + cx * c0 * 0.92 + (m - z) / 2 * 0.92, y0 + cy * c0 + (m - z) / 2, z * 0.92, z); }); g.imageSmoothingEnabled = true; nom(`${cs.length} filtres`, x, nc * c0 * 0.92 - 8, t0 + 0.2); });
  const td = a + 3.4; D.image.hidden.forEach((v, i) => { const q = S.step(P(t, td + i * 0.008, td + 0.15 + i * 0.008, E.lin), 3); if (q <= 0) return; const [r, gg, b] = CHAUD(v / Math.max(...D.image.hidden)); g.fillStyle = `rgb(${r},${gg},${b})`; g.fillRect(1700 + (i % 2) * 40, y0 + Math.floor(i / 2) * 40, 34, 34 * q); });
  // les cinq réponses prennent la place du réseau
  const tr = a + 4.2, r = P(t, tr, tr + 0.7, E.ioExpo); if (r > 0) { g.fillStyle = INK; const X = L(1920, 0, r); g.fillRect(X, 0, 1920, 1080); jeton(g, X + 300, 448, 380); D.image.probs.forEach((p, i) => { const y = 120 + i * 134, top = i === 1, f = P(t, tr + 0.55 + i * 0.05, tr + 1.25 + i * 0.05, E.oQuart), w = 820; signe(g, i, X + 640, y + 4, 64, top ? '#fff' : '#a9acb6'); g.fillStyle = top ? '#fff' : '#a9acb6'; g.font = `${top ? 760 : 520} 46px ${NEXT}`; g.fillText(['Voie libre', 'Escalier', 'Mur ou porte', 'Personne', 'Autre'][i], X + 736, y + 34); g.fillStyle = '#23252f'; rr(g, X + 736, y + 54, w, 24, 12); g.fill(); if (p > 0.004) { g.fillStyle = top ? COUL[1] : '#a9acb6'; rr(g, X + 736, y + 54, Math.max(24, w * p * f), 24, 12); g.fill(); } g.fillStyle = top ? '#fff' : '#a9acb6'; g.font = `${top ? 760 : 520} 54px ${NEXT}`; g.fillText(`${Math.round(p * 100 * f)} %`, X + 1596, y + 78); }); }
}
function reponse(t) {          // la bonne ligne grandit et devient l'alerte
  const g = graph.g, a = T.reponse, q = P(t, a, a + 0.55, E.ioExpo), x = L(610, 0, q), y = L(232, 0, q), w = L(1130, 1920, q), h = L(118, 1080, q); g.fillStyle = COUL[1]; rr(g, x, y, w, h, 30 * (1 - q)); g.fill();
  signe(g, 1, L(640, 190, q), L(258, 210, q), L(64, 480, q), '#fff'); g.fillStyle = '#fff'; g.font = `${Math.round(L(760, 800, q))} ${L(46, 270, q)}px ${NEXT}`; g.letterSpacing = `${L(0, -10, q)}px`; g.fillText('Escalier', L(736, 770, q), L(288, 520, q)); g.letterSpacing = '0px';
}
const LIGNES = [['85,5', '%', 'de bonnes réponses, dans un bâtiment jamais vu', 0.855, 0.85, 'objectif : 85 %'], ['33', 'ms', "de calcul par image sur l'ESP32, durée estimée", 33.4 / 60, 50 / 60, 'limite : 50 ms'], ['64', 'ms', "de la caméra à l'alerte, pour 95 % des images", 64 / 360, 300 / 360, 'limite : 300 ms']];
function chiffres(t) {
  const g = graph.g, a = T.chiffres; g.fillStyle = PIERRE; g.fillRect(0, 0, 1920, 1080);
  LIGNES.forEach(([n, u, txt, v, lim, obj], i) => { const t0 = a + 0.1 + i * 0.75, y = 90 + i * 280, q = P(t, t0, t0 + 0.6), f = P(t, t0 + 0.25, t0 + 1.2, E.oQuart), X = 720, w = 1080; if (q <= 0) return; g.save(); g.beginPath(); g.rect(80, y - 10, 620, 210); g.clip(); g.fillStyle = INK; g.font = `800 190px ${NEXT}`; g.letterSpacing = '-7px'; g.fillText(n, 100, y + 160 + 210 * (1 - q)); const nw = g.measureText(n).width; g.font = `620 76px ${NEXT}`; g.letterSpacing = '0px'; g.fillText(u, 100 + nw + 16, y + 160 + 210 * (1 - q)); g.restore();
    g.globalAlpha = q; g.font = `560 42px ${NEXT}`; g.fillStyle = INK; g.fillText(txt, X, y + 48); g.globalAlpha = 1; g.fillStyle = JAUNE; rr(g, X, y + 86, w * q, 66, 14); g.fill(); g.save(); g.clip(); for (let x = X + 16; x < X + w; x += 70) for (const r of [0, 1]) relief(g, x, y + 100 + r * 24, 54, 12); g.restore(); g.fillStyle = INK; rr(g, X, y + 86, w * v * f, 66, 14); g.fill();
    g.globalAlpha = P(t, t0 + 0.9, t0 + 1.2, E.ioSine); g.fillStyle = INK; rr(g, X + w * lim - 4, y + 74, 8, 90, 4); g.fill(); g.strokeStyle = PIERRE; g.lineWidth = 3; g.stroke(); g.font = `500 32px ${NEXT}`; const lw = g.measureText(obj).width; g.fillText(obj, Math.min(X + w - lw, X + w * lim - lw / 2), y + 200); g.globalAlpha = 1; });
}

/* ---------- le film ---------- */
const FX = 212, FY = 47, FW = 1496;         // place d'une fenêtre de l'application au-dessus du bandeau
/** Où en est une prise : l'instant à montrer et le cadrage, lus dans la régie. */
const regie = (nom, s) => { const k = D.regie[nom], at = (i, e) => K(s, k.map((r) => [r[0], r[i], e])); return [at(1, E.lin), [2, 3, 4].map((i) => at(i, E.ioCubic))]; };
const cadre = (f, nom, s, t, a, b) => { const [sec, zone] = regie(nom, s); const q = a == null ? 1 : P(t, a, a + 0.75, E.oExpo), o = b == null ? 0 : P(t, b, b + 0.6, E.ioCubic); S.show(f, q > 0 && o < 1 ? 1 : 0); if (q <= 0 || o >= 1) return; f.pose(FX + (1 - q) * 1750, FY - 30 * o, FW, 1 - 0.07 * o); f.style.filter = o ? `brightness(${1 - 0.35 * o})` : 'none'; ui(f.c, nom, sec, zone); };
S.play(async (total) => { const t = total - DEC;
  attente = []; graph.g.setTransform(1, 0, 0, 1, 0, 0); graph.g.clearRect(0, 0, 1920, 1080); graph.g.textAlign = 'left'; for (const v of [vue, vue2]) { S.show(v, 0); balaie(v, 1); } S.show(fa, 0); S.show(fb, 0); fa.style.zIndex = 1; fb.style.zIndex = 2; graph.style.clipPath = 'none'; let bg = INK;
  const filme = (v, nom, sec) => { S.show(v, 1); plan(v, nom, sec); };
  // 1. la bande, le noir, l'écho
  if (t < 13.4) { filme(vue, 'bande', t); vue.style.opacity = P(t, -0.32, -0.04, E.ioSine); } else vue.style.opacity = 1; if (t < 0.12) ouverture(graph.g, total); t1.forEach((m, i) => m.draw(t, T.texte1[0] + i * 0.12, T.texte1[1])); t2.forEach((m, i) => m.draw(t, T.texte2[0] + i * 0.12, T.texte2[1]));
  // 2. le logo
  if (t < 60) logo(t, T.logo, 330, 400, 1.29, D.clips.bande.poitrine, T.nom, T.devise, T.chute); if (t >= T.chute && t < T.chute + 0.5) { const q = P(t, T.chute, T.chute + 0.45, (x) => x * x); graph.g.fillStyle = JAUNE; graph.g.beginPath(); graph.g.arc(L(330 + 99 * 1.29, 960, P(t, T.chute, T.chute + 0.45, E.ioCubic)), L(400 + 87 * 1.29, 1008, q), L(27.7, 30, q), 0, 7); graph.g.fill(); }
  // 3. le laboratoire
  if (t >= T.labo - 0.2 && t < T.oeil - 4) { const q = P(t, T.labo - 0.2, T.labo + 0.5, E.ioExpo); graph.g.fillStyle = PIERRE; graph.g.fillRect(0, 1080 * (1 - q), 1920, 1080); if (t >= T.labo) { const e = P(t, T.labo + 0.28, T.labo + 1.2, E.oExpo); if (t < T.sources + 0.6) { cadre(fa, 'accueil', t - T.labo, t, null, T.sources); if (t < T.sources) fa.pose(FX, FY + 900 * (1 - e), FW); } if (t >= T.sources) cadre(fb, 'sources', t - T.sources, t, T.sources, null); } bg = PIERRE; }
  // 4. le monde
  if (t >= V[0][1] - 0.4 && t < T.oeil) { S.show(fa, 0); S.show(fb, 0); graph.g.clearRect(0, 0, 1920, 1080); const s = Math.max(0, t - V[0][1] + 0.25); filme(vue, 'capteurs', s); const p = points('capteurs', s); eCam.draw(t, 28.3, 30.2, p[0], -300, -170); eSon.draw(t, 28.7, 30.2, p[1], -330, 60); } else { eCam.draw(0, 1, 2, [0, 0], 0, 0); eSon.draw(0, 1, 2, [0, 0], 0, 0); }
  if (t >= T.oeil && t < T.pixels + 0.6) filme(vue, 'oeil', t - T.oeil); if (t >= T.pixels && t < T.octets - 0.6) pixels(t);
  // 5. la liaison
  if (t >= T.octets - 0.6 && t < T.cable) octets(t); if (t >= T.cable && t < T.ecran + 0.7) filme(vue, 'cable', t - T.cable);
  if (t >= T.ecran && t < 49.6) { const q = P(t, T.ecran, T.ecran + 0.6, E.ioExpo); graph.g.fillStyle = PIERRE; graph.g.fillRect(1920 * (1 - q), 0, 1920, 1080); cadre(fa, 'liaison', t - T.ecran, t, T.ecran + 0.05, null); }
  // 6. la carte
  const s6 = t - V[2][1] + 0.35; if (t >= 49.6 && t < T.fil + 0.8) { filme(vue, 'carte', s6); const p = points('carte', s6), q = [[-40, -190], [90, -150], [-70, -260], [-60, 210], [70, 170]]; pieces.forEach((e, i) => e.draw(t, 52.9 + i * 0.12, 54.8, p[i], ...q[i])); } else pieces.forEach((e) => e.draw(0, 1, 2, [0, 0], 0, 0));
  if (t >= T.fil && t < 67) { const q = P(t, T.fil, T.fil + 0.6, E.ioExpo); graph.g.fillStyle = PIERRE; graph.g.fillRect(1920 * (1 - q), 0, 1920, 1080); if (t < T.code + 0.7) cadre(fa, 'fil', t - T.fil, t, T.fil + 0.05, T.code); if (t >= T.code) cadre(fb, 'code', t - T.code, t, T.code, null); }
  // 7. le modèle
  if (t >= 67 && t < T.reseau) { bg = PIERRE; graph.g.fillStyle = PIERRE; graph.g.fillRect(0, 0, 1920, 1080); cadre(fa, 'modele', t - 67, t, null, null); } if (t >= T.reseau && t < T.reponse + 0.6) reseau(t); if (t >= T.reponse && t < T.alertes) reponse(t);
  // 8. l'alerte, puis le parcours
  if (t >= T.alertes && t < T.parcours) filme(vue, 'alertes', t - T.alertes); if (t >= T.parcours - 0.4 && t < T.six + 0.4) { const n = cl(Math.floor((t - T.parcours) / 2.5), 0, 5); filme(vue, 'd' + (n + 1), Math.max(0, t - T.parcours - n * 2.5)); if (n === 5) couvert(t - T.parcours - 12.5); }
  // 9. les mesures
  if (t >= T.six + 0.4 && t < T.chiffres + 0.7) { bg = PIERRE; graph.g.fillStyle = PIERRE; graph.g.fillRect(0, 0, 1920, 1080); cadre(fa, 'mesures', Math.max(0, t - V[5][1]), t, null, null); } if (t >= T.chiffres && t < T.honnete + 0.5) { chiffres(t); const q = P(t, T.chiffres, T.chiffres + 0.6, E.ioCubic); fa.style.transform = `translateY(${-1000 * q}px)`; }
  // 10. ce qui reste à prouver, puis la bande repart
  if (t >= T.honnete - 0.3 && t < T.fin + 8) { const q = P(t, T.honnete - 0.3, T.honnete + 0.4, E.ioExpo); if (t < T.honnete + 0.5) { graph.g.fillStyle = INK; graph.g.fillRect(0, 1080 * (1 - q), 1920, 1080); } }
  h1.forEach((m, i) => m.draw(t, T.honnete + 0.3 + i * 0.12, T.retour - 0.45)); h2.draw(t, T.honnete + 2.0, T.retour - 0.35);
  if (t >= T.retour && t < T.fin + 0.9) { filme(vue2, 'retour', t - T.retour); balaie(vue2, P(t, T.retour, T.retour + 0.9, E.ioCubic)); vue2.style.opacity = 1 - P(t, T.fin, T.fin + 0.7, E.ioSine); } f1.forEach((m, i) => m.draw(t, T.retour + 2.3 + i * 0.14, T.fin - 0.2));
  if (t >= 60) logo(t, T.fin + 0.3, 330, 300, 1.29, [960, 640], T.fin + 1.5, T.fin + 2.3); { const q = P(t, T.fin + 2.9, T.fin + 3.6, E.ioSine); Object.assign(lint.style, { left: '802px', top: '700px', width: '400px', height: (400 * 296) / 1330 + 'px' }); S.show(lint, q); Object.assign(projet.style, { left: '432px', top: '728px' }); Object.assign(groupe.style, { left: '1252px', top: '728px' }); projet.draw(t, T.fin + 2.8); groupe.draw(t, T.fin + 3.1); }
  fond.style.background = bg; await Promise.all(attente); await Promise.all(attente); bandeau(t);
});
/** L'objectif couvert : les images que la carte a vraiment reçues à ce moment. */
const RECUES = D.couvert.map(([u, px]) => [u, carreau(px, 16, 127)]);
function couvert(s) { const g = graph.g, q = P(s, 0.1, 0.6, E.oQuart), vu = RECUES.filter(([u]) => u <= s).pop() ?? RECUES[0]; g.save(); g.globalAlpha = q; const x = 110, y = 120, c = 330; g.fillStyle = '#fff'; rr(g, x - 14, y - 14, c + 28, c + 28, 26); g.fill(); rr(g, x, y, c, c, 14); g.clip(); pose(g, vu[1], x, y, c); g.restore(); }
