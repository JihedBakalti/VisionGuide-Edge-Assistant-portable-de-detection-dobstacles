/* Video studio engine. Everything is a pure function of time: window.render(t) must draw the frame at t seconds
   without depending on the frame before it (frames are rendered out of order, by several browsers at once).
   Extracted from the v2 intro video (examples/intro-v2/scene.html). Guide: docs/03-motion.md */
(() => {
  const S = (window.S = {});

  /* ================= time and easing ================= */
  const cl = (S.cl = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x));
  const L = (S.L = (a, b, x) => a + (b - a) * x);
  const E = (S.E = {
    lin: (t) => t,
    oExpo: (t) => (t >= 1 ? 1 : 1 - 2 ** (-10 * t)),
    iExpo: (t) => (t <= 0 ? 0 : 2 ** (10 * t - 10)),
    ioExpo: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t < 0.5 ? 2 ** (20 * t - 10) / 2 : (2 - 2 ** (-20 * t + 10)) / 2),
    iCubic: (t) => t * t * t,
    oCubic: (t) => 1 - (1 - t) ** 3,
    ioCubic: (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2),
    ioSine: (t) => -(Math.cos(Math.PI * t) - 1) / 2,
    oQuart: (t) => 1 - (1 - t) ** 4,
    ioQuart: (t) => (t < 0.5 ? 8 * t ** 4 : 1 - (-2 * t + 2) ** 4 / 2),
    oBack: (t) => 1 + 2.5 * (t - 1) ** 3 + 1.5 * (t - 1) ** 2, // small overshoot: buttons only
  });
  // Progress 0..1 between two times, eased.
  const P = (S.P = (t, a, b, e = E.oExpo) => e(cl((t - a) / (b - a))));
  // Keyframes: S.K(t, [[0, 0], [1, 100], [2, 40, S.E.oExpo]])
  const K = (S.K = (t, keys) => {
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      if (t <= keys[i][0]) return L(keys[i - 1][1], keys[i][1], (keys[i][2] || E.ioCubic)(cl((t - keys[i - 1][0]) / (keys[i][0] - keys[i - 1][0]))));
    }
    return keys[keys.length - 1][1];
  });
  // Machine motion: the same progress, but in n hard steps. Only for AI, wireframes and other machine moments.
  S.step = (q, n = 6) => Math.round(q * n) / n;

  /* ================= stage, theme, format ================= */
  const THEMES = {
    // Jihed (personal). Orange means "the person": caret, name, the client's idea, the call to action.
    jihed: { bg: '#0C0C0B', ink: '#ECE8DF', grey: '#8C8880', dim: '#57544E', acc: '#FF5A1F', panel: '#111110', weight: 500, track: -0.034,
      display: '"Neue Haas Grotesk Text Pro","Helvetica Neue",Arial,sans-serif', serif: '"Georgia Pro",Georgia,serif', mono: '"Cascadia Mono",Consolas,monospace' },
    // Optiflows (company). Monochrome like optiflows.net: the accent is white, emphasis comes from weight and grey.
    optiflows: { bg: '#060606', ink: '#F2F2EF', grey: '#8F8F8B', dim: '#55555A', acc: '#FFFFFF', panel: '#101012', weight: 400, track: -0.025,
      display: 'Archivo,"Helvetica Neue",Arial,sans-serif', serif: 'Archivo,"Helvetica Neue",Arial,sans-serif', mono: '"Geist Mono",Consolas,monospace',
      fonts: 'https://fonts.googleapis.com/css2?family=Archivo:wght@300;400;500&family=Geist+Mono:wght@300;400&display=block' },
  };
  const waits = [];
  S.setup = ({ dur, theme = 'jihed' }) => {
    const q = new URLSearchParams(location.search);
    S.W = +(q.get('w') || 1920); S.H = +(q.get('h') || 1080);
    S.fmt = S.W > S.H ? 'wide' : S.H / S.W > 1.5 ? 'story' : 'feed'; // wide 16:9 · feed 1:1 and 4:5 · story 9:16
    S.th = typeof theme === 'string' ? THEMES[theme] : { ...THEMES.jihed, ...theme };
    if (!S.th) throw new Error(`Unknown theme "${theme}"`);
    const r = document.documentElement.style;
    for (const k of ['bg', 'ink', 'grey', 'dim', 'acc', 'panel', 'display', 'serif', 'mono', 'weight']) r.setProperty('--' + k, S.th[k]);
    r.setProperty('--track', S.th.track + 'em'); r.setProperty('--W', S.W + 'px'); r.setProperty('--H', S.H + 'px');
    if (S.th.fonts) {
      const l = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: S.th.fonts });
      waits.push(new Promise((ok) => { l.onload = l.onerror = ok; })); document.head.append(l);
    }
    S.stage = S.el('div', '', document.body); S.stage.id = 'stage';
    window.DUR = S.DUR = dur;
  };
  // A value per format: S.pick({ wide: 900, feed: 700, story: 760 })
  S.pick = (o) => o[S.fmt] ?? o.feed ?? o.wide;

  S.el = (tag, cls, parent, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    (parent || S.stage).appendChild(e);
    return e;
  };
  S.show = (e, o) => { e.style.opacity = o; e.style.visibility = o <= 0.001 ? 'hidden' : 'visible'; };
  S.move = (e, x, y, s = 1) => { e.style.transform = `translate(${x}px,${y}px) scale(${s})`; };
  S.group = (z = 5) => { const g = S.el('div', 'grp'); g.style.zIndex = z; return g; };
  const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  S.mix = (a, b, x) => { a = hex(a); b = hex(b); return `rgb(${a.map((v, i) => Math.round(L(v, b[i], x))).join(',')})`; };

  // Call once at the end of the scene file. draw(t) is the frame function.
  S.play = (draw) => {
    window.render = draw;
    window.ready = Promise.all(waits)
      .then(() => {
        // Ask for every face used, otherwise a web font can load after the text was measured.
        const faces = [S.th.display, S.th.serif, S.th.mono].flatMap((f) => [`${S.th.weight} 40px ${f}`, `italic 300 40px ${f}`]);
        return Promise.all(faces.map((f) => document.fonts.load(f).catch(() => 0)));
      })
      .then(() => document.fonts.ready)
      .then(() => Promise.all([...document.images].map((i) => (i.complete ? 1 : new Promise((r) => { i.onload = r; i.onerror = () => { console.error('Missing image: ' + i.src); r(); }; })))))
      .then(() => { blocks.forEach((b) => b.lines.forEach(measure)); return draw(0); });
  };
  let pending = [];
  S.settle = async () => { const p = pending; pending = []; await Promise.all(p); };

  /* ================= words synced to the voice ================= */
  // window.WORDS comes from build/words.js (written by tools/sound/sound.py): [{ w, s, e }] in video seconds.
  // Marks inside text: *accent*  _italic_  _*both*_ . They can cover several words.
  const norm = (w) => w.toLowerCase().normalize('NFD').replace(/[^a-z0-9؀-ۿ]/g, '');
  const syll = (w) => Math.max(1, (norm(w).match(/[aeiouy]+/g) || []).length);
  function tokens(text) {
    let acc = false, ser = false;
    return text.trim().split(/\s+/).map((raw) => {
      let w = raw, close = '';
      while (/^[*_]/.test(w)) { if (w[0] === '*') acc = true; else ser = true; w = w.slice(1); }
      const m = w.match(/^(.*?)([*_]+)([.,!?;:]*)$/);
      if (m) { w = m[1] + m[3]; close = m[2]; }
      const tk = { w, cls: [ser && 'serif', acc && 'acc'].filter(Boolean).join(' ') };
      if (close.includes('*')) acc = false;
      if (close.includes('_')) ser = false;
      return tk;
    });
  }
  let cursor = 0;
  // Text spoken by the voice: takes its timing from the next matching words in the recording.
  S.say = (text) => tokens(text).map((tk) => {
    const W = window.WORDS || [];
    let i = cursor;
    while (i < W.length && norm(W[i].w) !== norm(tk.w)) i++;
    if (i >= W.length) throw new Error(`"${tk.w}" is not in the recording after word ${cursor}. Text on screen must match what is said (see build/words.js).`);
    cursor = i + 1;
    return { ...tk, ws: W[i].s, we: W[i].e };
  });
  // Text with no voice: spread between two times, longer words take longer.
  S.type = (t0, t1, text) => {
    const tk = tokens(text), tot = tk.reduce((s, x) => s + syll(x.w), 0);
    let a = 0;
    return tk.map((x) => { const ws = L(t0, t1, a / tot); a += syll(x.w); return { ...x, ws, we: L(t0, t1, a / tot) }; });
  };
  // When a word is spoken: S.when('idea') -> { s, e }. n = which occurrence (1 = first).
  S.when = (word, n = 1) => {
    const hit = (window.WORDS || []).filter((x) => norm(x.w) === norm(word))[n - 1];
    if (!hit) throw new Error(`"${word}" (#${n}) is not in the recording`);
    return hit;
  };

  /* ================= typed text: real kerning, revealed by a moving soft edge ================= */
  const blocks = [];
  // lines: array of token arrays from S.say / S.type
  S.text = ({ x, y, size, lh = 1.16, lines, z = 4 }) => {
    const b = S.el('div', 'block');
    Object.assign(b.style, { left: x + 'px', top: y + 'px', fontSize: size + 'px', lineHeight: lh, zIndex: z });
    b.lines = lines.map((tks) => {
      const d = S.el('div', 'line', b);
      d.style.height = size * lh + 'px';
      d.hl = S.el('div', 'sel', d);
      d.tx = S.el('span', 'tx', d);
      tks.forEach((tk, i) => { if (i) d.tx.append(' '); const s = S.el('span', tk.cls, d.tx); s.textContent = tk.w; });
      Object.assign(d, { tokens: tks, fs: size, lh: size * lh });
      return d;
    });
    b.start = lines[0][0].ws; b.end = Math.max(...lines.flat().map((k) => k.we));
    b.draw = (t) => b.lines.forEach((d) => reveal(d, t));
    // Older lines go quiet when the next one starts: b.dim(t)
    b.dim = (t) => b.lines.forEach((d, i) => { const n = b.lines[i + 1]; d.style.color = S.mix(S.th.ink, S.th.dim, n ? P(t, n.t0, n.t0 + 0.5, E.ioCubic) : 0); });
    // Leave upwards, line after line.
    b.leave = (t, t0) => b.lines.forEach((d, i) => { const o = P(t, t0 + i * 0.03, t0 + i * 0.03 + 0.32, E.iCubic); d.style.transform = `translateY(${-30 * o}px)`; d.style.opacity = 1 - o; });
    blocks.push(b);
    return b;
  };
  function measure(d) {
    const base = d.tx.getBoundingClientRect().left, r = document.createRange(), w = document.createTreeWalker(d.tx, NodeFilter.SHOW_TEXT);
    let n; d.B = [0];
    while ((n = w.nextNode())) for (let i = 0; i < n.length; i++) { r.setStart(n, i); r.setEnd(n, i + 1); d.B.push(r.getBoundingClientRect().right - base); }
    d.w = d.tx.getBoundingClientRect().width;
    const room = d.getBoundingClientRect().left + d.w;
    if (room > S.W - 20) console.error(`Text runs off the frame by ${Math.round(room - S.W + 20)}px: "${d.tx.textContent}"`);
    d.pts = []; let ci = 0;
    d.tokens.forEach((tk, i) => {
      const n = tk.w.length + (i ? 1 : 0), dt = cl(((tk.we - tk.ws) * 0.75) / n, 0.022, 0.062), t0 = tk.ws - 0.05;
      d.pts.push([t0 - 0.001, d.B[ci]]);
      for (let j = 0; j < n; j++) d.pts.push([t0 + (j + 1) * dt, d.B[++ci]]);
    });
    for (let i = 1; i < d.pts.length; i++) d.pts[i][0] = Math.max(d.pts[i][0], d.pts[i - 1][0] + 1e-4);
    d.t0 = d.pts[0][0]; d.t1 = d.pts[d.pts.length - 1][0];
  }
  const xAt = (d, t) => K(t, d.pts.map(([a, b]) => [a, b, E.lin]));
  function reveal(d, t) {
    d.tx.style.opacity = t < d.t0 ? 0 : 1;
    const X = xAt(d, t);
    d.tx.style.webkitMaskImage = X >= d.w - 0.5 && t >= d.t1 ? 'none' : `linear-gradient(90deg,#000 ${X - 9}px,rgba(0,0,0,0) ${X + 2}px)`;
  }
  // Select everything from the end, like in an editor, then it is deleted at t1.
  S.erase = (bs, t, t0, t1) => {
    const all = bs.flatMap((b) => b.lines), total = all.reduce((s, d) => s + d.B.length - 1, 0);
    const idx = Math.round(total * (1 - P(t, t0, t1 - 0.08, E.ioCubic)));
    let acc = 0, at = null;
    all.forEach((d) => {
      const n = d.B.length - 1, loc = cl(idx - acc, 0, n), on = t >= t0 && t < t1 && loc < n;
      d.hl.style.left = d.B[loc] + 'px'; d.hl.style.width = on ? d.w - d.B[loc] + 4 + 'px' : 0;
      if (!at && idx <= acc + n) at = [d, d.B[loc]];
      acc += n;
    });
    bs.forEach((b) => S.show(b, t < t1 ? 1 : 0));
    return at;
  };

  /* ================= the caret (the person) ================= */
  S.caret = () => {
    const c = S.el('div', ''); c.id = 'caret';
    const spot = (d, X) => {
      const r = d.getBoundingClientRect(), s = r.height / d.lh, tr = d.tx.getBoundingClientRect();
      return { x: tr.left + X * s, y: r.top + s * (d.lh / 2 - d.fs * 0.43), h: s * d.fs * 0.82, w: Math.max(3, d.fs * 0.042 * s) };
    };
    // Follows the newest line being typed in bs; blinks while nothing is typed. Returns its box.
    c.follow = (bs, t, opacity = 1) => {
      let d = bs[0].lines[0];
      for (const b of bs) for (const l of b.lines) if (t >= l.t0) d = l;
      const idle = t < d.t0 ? t : t - d.t1 - 0.42;
      return c.put(spot(d, t < d.t0 ? 0 : xAt(d, t)), idle > 0 && Math.floor(idle / 0.53) % 2 ? 0 : opacity);
    };
    c.at = (pair) => c.put(spot(...pair), 1); // pair from S.erase
    c.put = (b, o) => { Object.assign(c.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' }); S.show(c, o); return b; };
    c.hide = () => S.show(c, 0);
    return c;
  };

  /* ================= device frames with real screens ================= */
  // screens: image paths, or clips from tools/record.cjs: { clip: 'clips/name', n: 120, fps: 30 }
  function screens(vp, list) {
    return list.map((src) => {
      const im = S.el('img', '', vp);
      if (typeof src === 'string') { im.src = src; return im; }
      const frames = [...Array(src.n)].map((_, i) => { const f = new Image(); f.src = `${src.clip}/f${String(i + 1).padStart(4, '0')}.jpg`; return f; });
      waits.push(...frames.map((f) => f.decode().catch(() => console.error('Missing clip frame: ' + f.src))));
      im.src = frames[0].src;
      // Seconds inside the clip; holds the first and last frame outside its range.
      im.seek = (sec) => { const f = frames[cl(Math.floor(sec * src.fps + 1e-6), 0, src.n - 1)]; if (im.src !== f.src) { im.src = f.src; pending.push(im.decode().catch(() => 0)); } };
      return im;
    });
  }
  S.browser = (parent, list = []) => {
    const f = S.el('div', 'frame', parent), tb = S.el('div', 'tb', f);
    S.el('div', 'ln', tb); f.dots = [0, 1, 2].map((i) => { const d = S.el('i', '', tb); d.style.left = 16 + i * 16 + 'px'; return d; }); S.el('b', '', tb);
    f.vp = S.el('div', 'vp', f); f.imgs = screens(f.vp, list);
    // Position, size, title bar height and corner radius. Call it every frame.
    f.box = (x, y, w, h, tbH = 34, r = 14) => {
      Object.assign(f.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px', borderRadius: r + 'px' });
      tb.style.height = tbH + 'px'; tb.style.opacity = cl(tbH / 20); f.vp.style.top = tbH + 'px';
      f.imgs.forEach((i) => { i.style.width = w + 'px'; });
      Object.assign(f, { x, y, w, h, tbH, vw: w, vh: h - tbH });
      return f;
    };
    // Scroll a tall screenshot. frac 0..1 of its height, or px in the frame.
    f.scroll = (i, px) => { f.imgs[i].style.transform = `translateY(${-px}px)`; };
    // Several screens in one window: the next one slides over the current one. times = when each change starts.
    f.stack = (t, times, d = 0.75) => f.imgs.forEach((im, i) => {
      const a = i ? P(t, times[i - 1], times[i - 1] + d, E.ioCubic) : 1, next = i < times.length ? P(t, times[i], times[i] + d, E.ioCubic) : 0;
      Object.assign(im.style, { transform: `translateY(${(1 - a) * f.vh - next * f.vh * 0.28}px)`, filter: next ? `brightness(${1 - 0.6 * next})` : 'none', zIndex: i, visibility: a > 0 ? 'visible' : 'hidden' });
    });
    return f;
  };
  S.phone = (parent, list = []) => {
    const p = S.el('div', 'phone', parent); p.scr = S.el('div', 'scr', p); p.imgs = screens(p.scr, list); p.isl = S.el('div', 'isl', p);
    p.box = (x, y, w) => {
      const k = w / 260; // proportions of the 260 px phone in the intro video
      Object.assign(p.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: w * 2.162 + 'px', borderRadius: 34 * k + 'px' });
      Object.assign(p.scr.style, { inset: 8 * k + 'px', borderRadius: 27 * k + 'px' });
      Object.assign(p.isl.style, { top: 15 * k + 'px', width: 62 * k + 'px', height: 17 * k + 'px', marginLeft: -31 * k + 'px', borderRadius: 9 * k + 'px' });
      Object.assign(p, { x, y, w, h: w * 2.162 });
      return p;
    };
    return p;
  };
  // Opens a browser out of a point: dot -> line -> window. Returns true once it is fully open.
  S.openFrom = (f, t, t0, [x, y, w, h], tb = 34) => {
    const a = P(t, t0, t0 + 0.42), b = P(t, t0 + 0.38, t0 + 0.98), cx = x + w / 2, cy = y + h / 2;
    const ww = L(16, w, a), hh = b > 0 ? L(3, h, b) : L(16, 3, a);
    f.box(cx - ww / 2, cy - hh / 2, ww, hh, tb * P(t, t0 + 0.85, t0 + 1.2), b > 0 ? L(2, 14, b) : 8);
    f.style.background = b < 0.02 ? S.mix(S.th.acc, S.th.ink, P(t, t0 + 0.15, t0 + 0.5, E.lin)) : S.th.panel;
    f.vp.style.opacity = P(t, t0 + 0.75, t0 + 1.15, E.oCubic);
    f.style.outline = t < t0 + 1.4 ? `1.5px solid rgba(236,232,223,${0.75 * (1 - P(t, t0 + 0.7, t0 + 1.4, E.ioCubic))})` : 'none'; // the drawn outline, before the page fills it
    S.show(f, t >= t0 ? 1 : 0);
    return t >= t0 + 1.2;
  };
  // Lifts a part of the screen out of the window so it can be read. region = [x, y, w, h] in source image pixels.
  S.lift = (f, src, srcW, region) => {
    const c = S.el('div', 'lift', f.parentNode), im = S.el('img', '', c); im.src = src;
    const veil = S.el('div', 'veil', f.parentNode); // dims the whole group (window and phone) behind the lifted detail
    // to = [x, y, scale] on the stage; scrollPx = how far the screen is scrolled in the window
    c.draw = (t, t0, t1, to, scrollPx = 0) => {
      const s = f.vw / srcW, [rx, ry, rw, rh] = region, q = K(t, [[t0, 0], [t0 + 0.65, 1, E.oExpo], [t1, 1], [t1 + 0.42, 0, E.ioCubic]]);
      const x = L(f.x + rx * s, to[0], q), y = L(f.y + f.tbH + ry * s - scrollPx, to[1], q), k = L(1, to[2], q);
      Object.assign(c.style, { left: 0, top: 0, width: rw * s + 'px', height: rh * s + 'px', transform: `translate(${x}px,${y}px) scale(${k})` });
      Object.assign(im.style, { width: srcW * s + 'px', left: -rx * s + 'px', top: -ry * s + 'px' });
      S.show(c, q > 0.001 ? 1 : 0); veil.style.opacity = 0.5 * q;
    };
    return c;
  };
  // A mouse pointer for product demos. keys = [[t, x, y], ...]; clicks = [t, ...]
  S.pointer = (z = 40) => {
    const p = S.el('div', 'ptr', S.stage, '<svg viewBox="0 0 24 24" width="100%" height="100%"><path d="M4 2.5 L4 19.5 L8.6 15.4 L11.5 21.8 L14.4 20.5 L11.6 14.3 L17.8 13.9 Z" fill="#fff" stroke="#111" stroke-width="1.3" stroke-linejoin="round"/></svg>');
    p.style.zIndex = z; const ring = S.el('div', 'ring'); ring.style.zIndex = z - 1;
    const u = Math.min(S.W, S.H) / 1080; p.style.width = p.style.height = 40 * u + 'px';
    p.draw = (t, keys, clicks = [], from = keys[0][0], to = Infinity) => {
      const x = K(t, keys.map(([a, b]) => [a, b, E.ioQuart])), y = K(t, keys.map(([a, , c]) => [a, c, E.ioQuart]));
      const press = clicks.reduce((m, c) => Math.max(m, 1 - Math.abs(cl((t - c + 0.09) / 0.18) * 2 - 1)), 0);
      S.move(p, x - 6 * u, y - 4 * u, 1 - 0.14 * press); S.show(p, P(t, from, from + 0.2, E.lin) * (1 - P(t, to, to + 0.2, E.lin)));
      const c = clicks.filter((k) => t >= k).pop(), q = c == null ? 1 : P(t, c, c + 0.5, E.oCubic);
      S.move(ring, x, y, 0.3 + q); S.show(ring, q < 1 ? 0.55 * (1 - q) : 0);
    };
    return p;
  };

  /* ================= wireframe: drawn in steps, then filled with the real page ================= */
  // items in % of the image: ['bar'|'box'|'btn'|'pill'|'img', x0, y0, x1, y1]
  const NS = 'http://www.w3.org/2000/svg';
  S.wire = (vp, items, src, iw, ih) => {
    const svg = document.createElementNS(NS, 'svg'), parts = [], fills = [];
    svg.setAttribute('viewBox', `0 0 ${iw} ${ih}`); svg.setAttribute('preserveAspectRatio', 'none'); svg.classList.add('wire'); vp.append(svg);
    items.forEach(([k, x0, y0, x1, y1], i) => {
      const [X0, Y0, X1, Y1] = [(x0 * iw) / 100, (y0 * ih) / 100, (x1 * iw) / 100, (y1 * ih) / 100];
      const add = (tag, a) => { const e = document.createElementNS(NS, tag); Object.entries(a).forEach(([n, v]) => e.setAttribute(n, v)); e.setAttribute('pathLength', 1); e.setAttribute('vector-effect', 'non-scaling-stroke'); svg.append(e); parts.push([e, i, k === 'bar' || k === 'btn']); };
      add('rect', { x: X0, y: Y0, width: X1 - X0, height: Y1 - Y0, rx: k === 'box' || k === 'img' ? iw * 0.004 : (Y1 - Y0) / 2 });
      if (k === 'img') { add('line', { x1: X0, y1: Y0, x2: X1, y2: Y1 }); add('line', { x1: X1, y1: Y0, x2: X0, y2: Y1 }); return; }
      const b = S.el('div', 'fill', vp); b.style.backgroundImage = `url("${src}")`; fills.push([b, x0, y0, x1, y1]);
    });
    const pre = new Image(); pre.src = src; waits.push(pre.decode().catch(() => console.error('Missing image: ' + src)));
    return {
      draw(t, t0, vw, step = 0.06) {
        svg.style.width = vw + 'px'; svg.style.height = (vw * ih) / iw + 'px';
        parts.forEach(([e, i, solid]) => { const q = S.step(cl((t - t0 - i * step) / 0.32), 8); e.style.strokeDashoffset = 1 - q; if (solid) e.style.fillOpacity = 0.1 * q; });
      },
      fill(t, t0, vw, step = 0.03) {
        const H = (vw * ih) / iw;
        fills.forEach(([b, x0, y0, x1, y1], i) => {
          const X = (x0 / 100) * vw, Y = (y0 / 100) * H, q = P(t, t0 + i * step, t0 + i * step + 0.28, E.oQuart);
          Object.assign(b.style, { left: X + 'px', top: Y + 'px', width: ((x1 - x0) / 100) * vw + 'px', height: ((y1 - y0) / 100) * H + 'px', backgroundSize: `${vw}px ${H}px`, backgroundPosition: `${-X}px ${-Y}px`, clipPath: `inset(0 ${100 - q * 100}% 0 0)`, visibility: q > 0 ? 'visible' : 'hidden' });
        });
      },
      hide() { svg.style.visibility = 'hidden'; fills.forEach(([b]) => { b.style.visibility = 'hidden'; }); },
      show() { svg.style.visibility = 'visible'; },
    };
  };

  /* ================= titles, captions, numbers ================= */
  // Text that rises out of a mask, word by word (split: true) or as a whole line.
  S.rise = ({ x, y, size, html, cls = '', split = false, z = 20 }) => {
    const c = S.el('div', 'rise ' + cls);
    Object.assign(c.style, { left: x + 'px', top: y + 'px', fontSize: size + 'px', zIndex: z });
    c.innerHTML = (split ? html.split(' ') : [html]).map((w) => `<span class="mk"><span>${w}</span></span>`).join(' ');
    const sp = [...c.querySelectorAll('.mk>span')];
    c.draw = (t, t0, out = Infinity, stag = 0.07) => {
      S.show(c, t >= t0 && t < out + 1 ? 1 : 0);
      sp.forEach((s, i) => { const y1 = 1 - P(t, t0 + i * stag, t0 + i * stag + 0.78), y2 = P(t, out + i * stag * 0.6, out + i * stag * 0.6 + 0.45, E.iCubic); s.style.transform = `translateY(${((y1 - y2) * 108).toFixed(2)}%)`; });
    };
    return c;
  };
  // Counts to a real number. Only use figures the product can prove.
  S.count = (el, t, t0, to, dec = 0, d = 1.1) => { el.textContent = (to * P(t, t0, t0 + d, E.oCubic)).toFixed(dec); };

  /* ================= light and camera ================= */
  // A faint light in the project's own colour. rgb = '40,140,80'; strength .10 to .20
  S.light = (rgb, strength = 0.18, x = 55, y = 46) => { const a = S.el('div', 'amb'); a.style.background = `radial-gradient(${S.W * 0.58}px ${S.H * 0.7}px at ${x}% ${y}%,rgba(${rgb},${strength}),rgba(0,0,0,0) 72%)`; return a; };
  // Moves a group sideways with camera blur that follows its real speed. fn(t) returns x in px.
  let nBlur = 0; const defs = document.createElementNS(NS, 'svg'); defs.setAttribute('width', 0); defs.setAttribute('height', 0); defs.style.position = 'absolute';
  S.pan = (g, fn) => {
    const id = 'mb' + nBlur++, f = document.createElementNS(NS, 'filter'), b = document.createElementNS(NS, 'feGaussianBlur');
    f.id = id; f.setAttribute('x', '-5%'); f.setAttribute('y', '-5%'); f.setAttribute('width', '110%'); f.setAttribute('height', '110%'); f.setAttribute('color-interpolation-filters', 'sRGB'); f.append(b); defs.append(f);
    if (!defs.isConnected) document.body.append(defs);
    return (t) => {
      const x = fn(t), sd = Math.min(48, Math.abs(fn(t + 1 / 120) - fn(t - 1 / 120)) * 0.42);
      S.move(g, x, 0); b.setAttribute('stdDeviation', sd.toFixed(2) + ' 0'); g.style.filter = sd < 0.6 ? 'none' : `url(#${id})`;
      S.show(g, Math.abs(x) >= S.W * 1.09 ? 0 : 1);
    };
  };
  S.fade = () => { const f = S.el('div', 'fade', document.body); return (t, a, b) => { f.style.opacity = P(t, a, b, E.ioSine); }; };
})();
