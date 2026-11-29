(() => {
const $ = (id) => document.getElementById(id);
const cv = $("tcv"), ctx = cv.getContext("2d"), CW = 960, CH = 540, lim = (v, a, b) => Math.max(a, Math.min(b, v));
const BX = 360, BY = 40, BW = 580, BH = 326, SC = BW / 1280;            // the screen on the right, and its scale from a 1280x720 slide
const FS = 0.8, FX0 = 178 - 320 * FS, FY0 = 528 - 672 * FS;            // the teacher stands at the left (figure drawn in 640x720 units)
const UIF = "'Segoe UI','Nirmala UI',sans-serif", SKIN = "#f0c9a0", SKIN_D = "#b9835c", DARK = "#2b1d14";
const tau = new Audio();
let ac, an, buf, fbuf, dest, rec, chunks = [], sm = 0, gs = 0, hi = 0.5, peak = 0.05, audioOn = false, runId = 0, prog = () => 0;
const L = { state: "idle", lesson: null, i: 0, n: 0, parts: [], reads: [], pf: 0, cum: [], total: 0, part: 0, frac: 0, canv: [], wps: [], score: 0, q: null, wrong: [], hover: -1, fb: null, revealed: false, opt: [], pick: null };

/* ================= helpers ================= */
const rr = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
function wrap(c, text, maxW) {
  const words = String(text).split(" "), lines = []; let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (c.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  lines.push(cur); return lines;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ================= slides drawn onto the screen (same layout as the editor) ================= */
const imgs = new Map();
const loadImg = (src) => !src ? Promise.resolve(null) : (imgs.has(src) ? imgs.get(src) : (imgs.set(src, new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; })), imgs.get(src)));
async function renderSlide(sl, pal) {
  const W = 1280, H = 720, u = W / 100, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
  if (sl.bg) x.fillStyle = sl.bg; else { const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, pal[0]); g.addColorStop(1, pal[1]); x.fillStyle = g; }
  x.fillRect(0, 0, W, H); x.fillStyle = pal[4]; x.fillRect(0, 0, u * 1.1, H);
  const wps = [];                                                         // pointer targets, in the same order as the lesson's points
  for (const e of sl.els) {
    const ex = (e.x * W) / 100, ey = (e.y * H) / 100, ew = (e.w * W) / 100, eh = (e.h * H) / 100;
    if (e.type === "text") {
      const fs = e.size * u, al = e.align === "center" ? "center" : e.align === "right" ? "right" : "left";
      x.font = `${e.bold ? 800 : 500} ${fs}px ${UIF}`; x.fillStyle = e.color; x.textBaseline = "top"; x.textAlign = al;
      const ax = al === "center" ? ex + ew / 2 : al === "right" ? ex + ew : ex, lh = fs * 1.45, boxes = []; let cy = ey;
      for (const para of String(e.text).split("\n")) {
        const lines = wrap(x, para, ew), top = cy; let mw = 0; const ls = [];
        for (const ln of lines) {
          const lw = x.measureText(ln).width; x.fillText(ln, ax, cy); mw = Math.max(mw, lw);
          ls.push({ x: al === "center" ? ex + (ew - lw) / 2 : al === "right" ? ex + ew - lw : ex, y: cy, w: lw, h: lh, n: ln.length }); cy += lh;
        }
        if (para.trim()) boxes.push({ x: al === "center" ? ex + (ew - mw) / 2 : al === "right" ? ex + ew - mw : ex, y: top, w: mw, h: lines.length * lh, lines: ls });
      }
      if (e.role === "title" || e.role === "head") {
        if (boxes.length) { const x0 = Math.min(...boxes.map((b) => b.x)), y0 = Math.min(...boxes.map((b) => b.y)), x1 = Math.max(...boxes.map((b) => b.x + b.w)), y1 = Math.max(...boxes.map((b) => b.y + b.h)); wps.push({ kind: "title", x: x0, y: y0, w: x1 - x0, h: y1 - y0, lines: boxes.flatMap((b) => b.lines) }); }
      } else boxes.forEach((b) => wps.push(Object.assign({ kind: "point" }, b)));
    } else if (e.type === "img") {
      const im = await loadImg(e.src);
      x.save(); rr(x, ex, ey, ew, eh, u * 1.2); x.clip();
      if (im) { const s = e.fit === "contain" ? Math.min(ew / im.width, eh / im.height) : Math.max(ew / im.width, eh / im.height); x.drawImage(im, ex + (ew - im.width * s) / 2, ey + (eh - im.height * s) / 2, im.width * s, im.height * s); }
      else { x.fillStyle = "rgba(255,255,255,.07)"; x.fillRect(ex, ey, ew, eh); }
      x.restore(); x.strokeStyle = pal[5]; x.lineWidth = u * 0.5; rr(x, ex, ey, ew, eh, u * 1.2); x.stroke();
      wps.push({ kind: "image", x: ex, y: ey, w: ew, h: eh });
    }
  }
  return { canvas: c, wps };
}
async function buildSlides(data) {
  const cs = [], ws = [];
  for (const sl of data.slides) { const r = await renderSlide(sl, data.pal); cs.push(r.canvas); ws.push(r.wps); }
  L.canv = cs; L.wps = ws; L.n = cs.length;
}
async function refresh() {                                                 // keeps the screen showing the latest slides while no lesson is running
  if (L.state !== "idle" || !window.Studio) return;
  try { await buildSlides(window.Studio.lessonData()); } catch (_) {}
}

/* ================= arms: never folded, elbow always well outside the body ================= */
const ARM1 = 105, ARM2 = 100, REST_R = [466, 477], REST_L = [174, 477];
const GEST = [   // relaxed hand positions (x, y, hold seconds) while the teacher talks without pointing
  { R: [[520, 372, 1.5]] },
  { R: [[505, 385, 0.9], [535, 355, 0.9]], L: [[135, 385, 0.9], [105, 355, 0.9]] },
  { R: [[548, 335, 1.3]], L: [[92, 335, 1.3]] },
  { R: [[515, 360, 0.6], [525, 335, 0.6], [515, 360, 0.6]] },
];
const arms = { rx: REST_R[0], ry: REST_R[1], lx: REST_L[0], ly: REST_L[1] }, seq = { g: null, wi: 0, until: 0, gap: 0 };
let lastT = 0, lastG = -1, yaw = 0;
function updateArms(t, speaking, mv, read) {
  const dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t;
  let tr = REST_R, tl = REST_L;
  if (read) { tr = [read.x, read.y]; seq.g = { look: !!read.look, pseudo: 1 }; }
  else if (speaking) {
    if (seq.g && seq.g.pseudo) seq.g = null;
    if (!seq.g) {
      if (t >= seq.gap) { const pool = GEST.map((_, i) => i).filter((i) => i !== lastG); lastG = pool[Math.floor(Math.random() * pool.length)]; seq.g = GEST[lastG]; seq.wi = 0; seq.until = t + seq.g.R[0][2]; }
    } else if (t > seq.until) {
      seq.wi++;
      if (seq.wi >= seq.g.R.length) { seq.g = null; seq.gap = t + 0.5 + Math.random() * 0.8; } else seq.until = t + seq.g.R[seq.wi][2];
    }
    if (seq.g) { tr = seq.g.R[seq.wi]; if (seq.g.L) tl = seq.g.L[seq.wi]; }
  } else seq.g = null;
  const mix = (a, r) => [r[0] + (a[0] - r[0]) * mv, r[1] + (a[1] - r[1]) * mv], R = mix(tr, REST_R), Lh = mix(tl, REST_L), k = 1 - Math.exp(-dt * (read ? 6 : 4));
  arms.rx += (R[0] - arms.rx) * k; arms.ry += (R[1] - arms.ry) * k; arms.lx += (Lh[0] - arms.lx) * k; arms.ly += (Lh[1] - arms.ly) * k;
  yaw += ((seq.g && seq.g.look ? 1 : 0) - yaw) * (1 - Math.exp(-dt * 3));      // head turns to the screen, then back to the class
}
/* ---- drawing helpers ---- */
function svg(d) {                                                              // tiny SVG-path reader (M L C Q Z, absolute)
  const t = d.match(/[MLCQZ]|-?\d*\.?\d+/g); ctx.beginPath(); let i = 0, c;
  const n = () => +t[i++];
  while (i < t.length) { if (/[MLCQZ]/.test(t[i])) c = t[i++]; if (c === "M") ctx.moveTo(n(), n()); else if (c === "L") ctx.lineTo(n(), n()); else if (c === "C") ctx.bezierCurveTo(n(), n(), n(), n(), n(), n()); else if (c === "Q") ctx.quadraticCurveTo(n(), n(), n(), n()); else if (c === "Z") ctx.closePath(); }
}
const shade = (h, f) => { const v = parseInt(h.slice(1), 16), c = (x) => lim(Math.round(f >= 1 ? x + (255 - x) * (f - 1) : x * f), 0, 255); return `rgb(${c((v >> 16) & 255)},${c((v >> 8) & 255)},${c(v & 255)})`; };
const fillStroke = (fill, stroke, lw) => { if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw || 2; ctx.stroke(); } };
function limb(x0, y0, x1, y1, w0, w1, fill, edge) {                            // a tapered sleeve / trouser leg
  const dx = x1 - x0, dy = y1 - y0, l = Math.hypot(dx, dy) || 1, nx = -dy / l, ny = dx / l;
  const shape = (e) => {
    ctx.beginPath(); ctx.moveTo(x0 + nx * (w0 / 2 + e), y0 + ny * (w0 / 2 + e)); ctx.lineTo(x1 + nx * (w1 / 2 + e), y1 + ny * (w1 / 2 + e)); ctx.lineTo(x1 - nx * (w1 / 2 + e), y1 - ny * (w1 / 2 + e)); ctx.lineTo(x0 - nx * (w0 / 2 + e), y0 - ny * (w0 / 2 + e)); ctx.closePath(); ctx.fill();
    ctx.beginPath(); ctx.arc(x0, y0, w0 / 2 + e, 0, 7); ctx.fill(); ctx.beginPath(); ctx.arc(x1, y1, w1 / 2 + e, 0, 7); ctx.fill();
  };
  ctx.fillStyle = edge; shape(2.4); ctx.fillStyle = fill; shape(0);
}
function hand(hx, hy, ux, uy, side, o, grip) {                                 // a hand with fingers and a thumb (open palm, or a fist around the pointer)
  ctx.save(); ctx.translate(hx, hy); ctx.rotate(Math.atan2(uy, ux));
  const sk = o.skin, ed = shade(sk, 0.76); ctx.fillStyle = sk; ctx.strokeStyle = ed; ctx.lineWidth = 2; ctx.lineJoin = "round";
  rr(ctx, -9, -12, 27, 24, 9); fillStroke(sk, ed, 2);
  if (grip) { for (let k = 0; k < 4; k++) { ctx.beginPath(); ctx.ellipse(17, -9 + k * 6, 7, 4.2, 0, 0, 7); fillStroke(sk, ed, 1.6); } }
  else { [15, 18, 17, 13].forEach((len, k) => { rr(ctx, 14, -12 + k * 7, len, 7, 3.5); fillStroke(sk, ed, 1.6); }); }
  ctx.save(); ctx.translate(0, -side * 12); ctx.rotate(-0.6 * side); rr(ctx, 0, -4.5, 17, 9, 4.5); fillStroke(sk, ed, 1.6); ctx.restore();
  ctx.restore();
}

/* ---- who the teacher is ---- */
const LOOKS = {
  teacher:   { f: 1, skin: "#e6b48c", hair: "#2a1a14", hs: "long", top: "#2b3f73", top2: "#1f2f58", under: "#f7f4ef", tie: null, pants: "#2b2f3a", shoes: "#2a1d18", cuff: "#f7f4ef", glasses: "#7a2f3a", lip: "#c35a63", suit: 1, pearls: 1 },
  principal: { f: 0, skin: "#dcac84", hair: "#a3a3a8", hs: "short", top: "#2b2d3a", top2: "#1d1f2a", under: "#f4f4f4", tie: "#b8932f", pants: "#23252e", shoes: "#16110d", cuff: "#f4f4f4", glasses: "#2a2a30", lip: "#b3665c", suit: 1, stache: 1 },
  scientist: { f: 0, skin: "#e8bd96", hair: "#4a3526", hs: "curly", top: "#f3f3f3", top2: "#d3d8df", under: "#3b6ea5", tie: null, pants: "#3a3f4d", shoes: "#2a2a2a", cuff: "#3b6ea5", glasses: "#2a2a30", lip: "#b9655f", suit: 1 },
  farmer:    { f: 0, skin: "#c98f64", hair: "#2e211b", hs: "short", top: "#4d8a4a", top2: "#3d6e3b", under: null, pants: "#cdbf94", shoes: "#6b4423", lip: "#a9584c", hat: "straw", stache: 1 },
  cricketer: { f: 0, skin: "#d6a078", hair: "#1f1612", hs: "short", top: "#2d6bd6", top2: "#1f4fa8", under: null, pants: "#f0f0f0", shoes: "#ffffff", cuff: "#ffffff", lip: "#b05a52", hat: "cap" },
};
const LOOK_DEFAULT = { f: 1, skin: "#e2ad85", hair: "#3a2a22", hs: "bob", top: "#6a4c93", top2: "#4f3573", under: "#f6f2ee", tie: null, pants: "#3a3f50", shoes: "#2a1d18", cuff: "#f6f2ee", lip: "#c05a64", suit: 1 };

function drawBackHair(o) {
  if (o.hs !== "long" && o.hs !== "bob") return;
  const d = o.hs === "long" ? "M 264 160 C 232 204 232 290 252 336 C 278 348 302 326 306 296 L 334 296 C 338 326 362 348 388 336 C 408 290 408 204 376 160 C 366 116 274 116 264 160 Z"
                            : "M 264 160 C 240 196 240 250 256 280 C 280 290 300 276 306 262 L 334 262 C 340 276 360 290 384 280 C 400 250 400 196 376 160 C 366 116 274 116 264 160 Z";
  svg(d); fillStroke(shade(o.hair, 0.85), shade(o.hair, 0.6), 2);
}
function drawLegs(o) {
  for (const side of [-1, 1]) {
    const hx = 320 + side * 25, kx = hx + side * 7, ax = kx + side * 3;
    limb(hx, 470, kx, 585, 46, 41, o.pants, shade(o.pants, 0.55)); limb(kx, 585, ax, 660, 41, 35, o.pants, shade(o.pants, 0.55));
    ctx.strokeStyle = shade(o.pants, 0.78); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(hx, 540); ctx.lineTo(ax, 650); ctx.stroke();      // crease
    const x0 = side > 0 ? ax - 14 : ax - 34; rr(ctx, x0, 650, 48, 20, 9); fillStroke(o.shoes, shade(o.shoes, 0.5), 2);                     // shoe
    ctx.fillStyle = "rgba(255,255,255,.18)"; rr(ctx, x0 + 8, 654, 22, 5, 2.5); ctx.fill();
    ctx.fillStyle = "rgba(0,0,0,.35)"; ctx.fillRect(x0 + 2, 665, 44, 4);                                                                   // sole
  }
}
function drawNeck(o) { svg("M 298 236 L 342 236 L 347 302 L 293 302 Z"); fillStroke(shade(o.skin, 0.94), null); ctx.fillStyle = "rgba(0,0,0,.16)"; ctx.beginPath(); ctx.ellipse(320, 262, 32, 14, 0, 0, 7); ctx.fill(); }
function drawTorso(o, br) {
  const gr = ctx.createLinearGradient(236, 0, 404, 0); gr.addColorStop(0, shade(o.top, 0.86)); gr.addColorStop(0.5, shade(o.top, 1.07)); gr.addColorStop(1, shade(o.top, 0.84));
  const body = `M 256 ${288 + br} Q 232 ${292 + br} 236 322 C 238 400 250 452 246 488 L 394 488 C 390 452 402 400 404 322 Q 408 ${292 + br} 384 ${288 + br} Z`;
  svg(body); fillStroke(gr, shade(o.top, 0.5), 3);
  for (const sx of [262, 378]) { ctx.beginPath(); ctx.arc(sx, 306 + br, 27, 0, 7); ctx.fillStyle = shade(o.top, 1.02); ctx.fill(); }          // padded shoulders
  if (o.suit) {
    svg(`M 296 ${288 + br} L 344 ${288 + br} L 320 364 Z`); fillStroke(o.under, shade(o.under, 0.8), 1.5);                                  // shirt / blouse V
    if (o.tie) {
      svg("M 311 300 L 329 300 L 326 316 L 314 316 Z"); fillStroke(o.tie, shade(o.tie, 0.6), 1.5);                                         // tie knot
      svg("M 313 316 L 327 316 L 337 432 L 320 452 L 303 432 Z"); fillStroke(o.tie, shade(o.tie, 0.6), 1.5);
      ctx.strokeStyle = shade(o.tie, 1.25); ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(317, 326); ctx.lineTo(312, 424); ctx.stroke();
    }
    if (o.pearls) { for (let k = 0; k < 9; k++) { const a = (k / 8) * Math.PI, px = 294 + 52 * (k / 8), py = 300 + br + Math.sin(a) * 34; ctx.beginPath(); ctx.arc(px, py, 3.4, 0, 7); fillStroke("#f6f1e8", "#cfc6b6", 1); } }
    svg(`M 270 ${292 + br} L 298 ${288 + br} L 324 366 L 286 402 Z`); fillStroke(o.top2, shade(o.top, 0.45), 2);                                 // lapels
    svg(`M 370 ${292 + br} L 342 ${288 + br} L 316 366 L 354 402 Z`); fillStroke(o.top2, shade(o.top, 0.45), 2);
    ctx.strokeStyle = "rgba(0,0,0,.28)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(320, 410); ctx.lineTo(320, 488); ctx.stroke();
    ctx.fillStyle = "#101014"; for (const by of [440, 470]) { ctx.beginPath(); ctx.arc(331, by, 5.5, 0, 7); ctx.fill(); }
    svg("M 352 352 L 376 349 L 376 362 L 352 365 Z"); fillStroke("#ffffff", "rgba(0,0,0,.2)", 1);                                           // pocket square
    ctx.strokeStyle = "rgba(0,0,0,.14)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(262, 420); ctx.quadraticCurveTo(300, 432, 316, 482); ctx.moveTo(378, 420); ctx.quadraticCurveTo(340, 432, 324, 482); ctx.stroke();   // coat folds
  } else {                                                                      // casual shirt / jersey
    ctx.strokeStyle = shade(o.top, 0.6); ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(320, 294 + br, 22, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
    if (o.hat === "cap") { ctx.fillStyle = "#ffffff"; ctx.fillRect(238, 330, 166, 7); ctx.fillRect(238, 346, 166, 4); }
    else { ctx.strokeStyle = "rgba(0,0,0,.25)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(320, 316); ctx.lineTo(320, 484); ctx.stroke(); ctx.fillStyle = "rgba(0,0,0,.35)"; for (const by of [340, 390, 440]) { ctx.beginPath(); ctx.arc(320, by, 3.4, 0, 7); ctx.fill(); } }
  }
}
function drawHead(o, open, amp, t, yw) {                                       // face centred at (320, 190), about 125 px wide
  const sk = o.skin, skD = shade(sk, 0.8), hairD = shade(o.hair, 0.7), gx = yw * 4, mth = 242;
  ctx.save(); ctx.translate(320 + yw * 6, 0); ctx.scale(1 - 0.05 * yw, 1); ctx.translate(-320, 0);
  for (const ex of [258, 382]) { ctx.beginPath(); ctx.ellipse(ex, 198, 9, 14, 0, 0, 7); fillStroke(sk, skD, 2); ctx.beginPath(); ctx.ellipse(ex + (ex < 320 ? 1 : -1), 199, 4, 8, 0, 0, 7); ctx.fillStyle = shade(sk, 0.86); ctx.fill(); }
  if (o.f) { for (const ex of [258, 382]) { ctx.beginPath(); ctx.arc(ex, 216, 3.6, 0, 7); fillStroke("#e5c25b", "#a98a2c", 1); } }               // earrings
  const FACE = "M 320 116 C 368 116 386 154 384 194 C 382 238 358 270 320 274 C 282 270 258 238 256 194 C 254 154 272 116 320 116 Z";
  const fg = ctx.createRadialGradient(312, 176, 12, 320, 200, 110); fg.addColorStop(0, shade(sk, 1.12)); fg.addColorStop(1, shade(sk, 0.96));
  svg(FACE); fillStroke(fg, skD, 2.4);
  ctx.fillStyle = o.f ? "rgba(224,96,104,.2)" : "rgba(210,100,90,.12)"; for (const cx of [284, 356]) { ctx.beginPath(); ctx.ellipse(cx, 226, 15, 9, 0, 0, 7); ctx.fill(); }   // cheeks
  const blink = t % 4.2 < 0.14;
  for (const ex of [296, 344]) {                                               // eyes
    const eye = `M ${ex - 13} 190 Q ${ex} 177 ${ex + 13} 190 Q ${ex} 200 ${ex - 13} 190 Z`;
    if (blink) { ctx.strokeStyle = hairD; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(ex - 13, 190); ctx.quadraticCurveTo(ex, 197, ex + 13, 190); ctx.stroke(); }
    else {
      svg(eye); ctx.fillStyle = "#fbfbf8"; ctx.fill(); ctx.save(); svg(eye); ctx.clip();
      ctx.beginPath(); ctx.arc(ex + gx, 190, 6.6, 0, 7); ctx.fillStyle = o.f ? "#4a2c1b" : "#3a2417"; ctx.fill(); ctx.beginPath(); ctx.arc(ex + gx, 190, 3.2, 0, 7); ctx.fillStyle = "#0e0a08"; ctx.fill();
      ctx.beginPath(); ctx.arc(ex + gx - 2, 187.5, 1.8, 0, 7); ctx.fillStyle = "#fff"; ctx.fill(); ctx.restore();
      ctx.strokeStyle = hairD; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(ex - 13, 190); ctx.quadraticCurveTo(ex, 176, ex + 13, 190); ctx.stroke();
      if (o.f) { ctx.lineWidth = 2; const s = ex < 320 ? -1 : 1; for (let k = 0; k < 3; k++) { ctx.beginPath(); ctx.moveTo(ex + s * (9 + k * 2), 183 + k * 2); ctx.lineTo(ex + s * (15 + k * 2), 179 + k * 3); ctx.stroke(); } }
    }
    ctx.strokeStyle = o.hair === "#a3a3a8" ? "#6e6e74" : o.hair; ctx.lineWidth = o.f ? 3.4 : 5.4; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(ex - 15, 171 - amp * 3); ctx.quadraticCurveTo(ex, 163 - amp * 5, ex + 15, 169 - amp * 3); ctx.stroke();
  }
  ctx.strokeStyle = shade(sk, 0.7); ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(320, 196); ctx.quadraticCurveTo(313, 216, 309, 222); ctx.quadraticCurveTo(320, 228, 331, 222); ctx.stroke();   // nose
  ctx.fillStyle = "rgba(0,0,0,.25)"; for (const nx of [313, 327]) { ctx.beginPath(); ctx.ellipse(nx, 223, 2.4, 1.6, 0, 0, 7); ctx.fill(); }
  const oh = Math.min(open * 17 * +$("tstrength").value, 24), lipC = o.lip, lipD = shade(o.lip, 0.72);                // mouth: real lips that open
  if (oh > 1.2) {
    svg(`M 301 ${mth} Q 320 ${mth - 1} 339 ${mth} Q 320 ${mth + 2 * oh} 301 ${mth} Z`); ctx.fillStyle = "#4a1018"; ctx.fill();
    ctx.save(); ctx.clip(); ctx.fillStyle = "#fafafa"; ctx.fillRect(300, mth - 1, 40, Math.min(oh * 0.55, 8)); ctx.fillStyle = "#c9565f"; ctx.beginPath(); ctx.ellipse(320, mth + oh * 1.5, 11, oh * 0.5, 0, 0, 7); ctx.fill(); ctx.restore();
  }
  svg(`M 301 ${mth} Q 311 ${mth - 12} 320 ${mth - 8} Q 329 ${mth - 12} 339 ${mth} Q 320 ${mth + 2} 301 ${mth} Z`); fillStroke(lipC, lipD, 1.5);                      // upper lip
  svg(`M 301 ${mth} Q 320 ${mth + 2 * oh + 2} 339 ${mth} Q 320 ${mth + 2 * oh + 17} 301 ${mth} Z`); fillStroke(shade(lipC, 1.08), lipD, 1.5);                 // lower lip
  ctx.strokeStyle = lipD; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(299, mth - 1); ctx.quadraticCurveTo(296, mth - 4, 295, mth - 6); ctx.moveTo(341, mth - 1); ctx.quadraticCurveTo(344, mth - 4, 345, mth - 6); ctx.stroke();
  if (o.stache) { svg(`M 292 ${mth - 8} Q 306 ${mth - 22} 320 ${mth - 14} Q 334 ${mth - 22} 348 ${mth - 8} Q 334 ${mth - 8} 320 ${mth - 9} Q 306 ${mth - 8} 292 ${mth - 8} Z`); fillStroke(o.hair, hairD, 1.5); }
  if (o.hs === "long" || o.hs === "bob") {                                      // hair: side parting + locks that frame the face
    svg("M 252 192 C 242 128 282 98 322 98 C 364 98 398 128 388 192 C 382 162 366 142 340 136 C 328 154 292 152 268 172 C 260 178 255 186 252 192 Z"); fillStroke(o.hair, hairD, 1.5);
    svg("M 252 192 C 247 222 250 252 266 276 C 272 252 270 222 272 190 Z"); fillStroke(o.hair, hairD, 1.2); svg("M 388 192 C 393 222 390 252 374 276 C 368 252 370 222 368 190 Z"); fillStroke(o.hair, hairD, 1.2);
    ctx.strokeStyle = "rgba(255,255,255,.14)"; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(282, 114); ctx.bezierCurveTo(312, 100, 352, 104, 374, 132); ctx.stroke();
  } else if (o.hs === "curly") {
    ctx.fillStyle = o.hair; for (const [cx, cy, r] of [[268, 150, 18], [284, 126, 18], [306, 112, 19], [330, 108, 19], [352, 112, 19], [372, 128, 18], [384, 152, 17], [262, 176, 12], [380, 176, 12]]) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, 7); ctx.fill(); }
    svg("M 262 172 C 262 130 290 118 322 118 C 354 118 382 130 380 172 C 366 150 340 144 322 144 C 300 144 276 150 262 172 Z"); fillStroke(o.hair, null);
  } else {
    svg("M 254 184 C 250 128 284 102 322 102 C 362 102 392 128 386 184 C 378 156 360 140 336 138 C 312 136 276 146 254 184 Z"); fillStroke(o.hair, hairD, 1.5);
    svg("M 256 184 C 254 196 255 206 258 212 L 262 190 Z"); fillStroke(o.hair, null); svg("M 384 184 C 386 196 385 206 382 212 L 378 190 Z"); fillStroke(o.hair, null);
  }
  if (o.glasses) {                                                              // glasses
    ctx.strokeStyle = o.glasses; ctx.lineWidth = 3; for (const ex of [296, 344]) { rr(ctx, ex - 19, 174, 38, 29, 11); ctx.fillStyle = "rgba(190,215,255,.13)"; ctx.fill(); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(315, 186); ctx.quadraticCurveTo(320, 182, 325, 186); ctx.moveTo(277, 186); ctx.lineTo(259, 183); ctx.moveTo(363, 186); ctx.lineTo(381, 183); ctx.stroke();
  }
  if (o.hat === "straw") { svg("M 214 128 C 214 110 426 110 426 128 C 426 146 214 146 214 128 Z"); fillStroke("#e9c36a", "#b88f2c", 3); svg("M 262 126 C 262 66 378 66 378 126 Z"); fillStroke("#e9c36a", "#b88f2c", 3); ctx.fillStyle = "#8a5a2b"; ctx.fillRect(264, 108, 112, 9); }
  if (o.hat === "cap") { svg("M 256 138 C 256 78 384 78 384 138 Z"); fillStroke("#4aa3ff", "#1f4fa0", 3); svg("M 250 138 C 280 150 360 150 390 138 C 392 146 380 158 320 158 C 262 158 248 146 250 138 Z"); fillStroke("#2f7fd8", "#1f4fa0", 3); ctx.beginPath(); ctx.arc(320, 84, 4.5, 0, 7); ctx.fillStyle = "#1f4fa0"; ctx.fill(); }
  ctx.restore();
}

function arm(side, sx, sy, tx, ty, o, device) {
  const dx = side * (tx - sx), dy = ty - sy;                                   // mirrored: "outward" is +x for both arms
  const bend = (d) => Math.acos(lim((ARM1 * ARM1 + d * d - ARM2 * ARM2) / (2 * ARM1 * d), -1, 1));
  let a = lim(Math.atan2(dy, dx), -0.2, 1.5), d = lim(Math.hypot(dx, dy), 150, 200);
  for (let n = 0; n < 80 && Math.cos(a + bend(d)) * ARM1 < 20; n++) { if (d < 199) d += 3; else a -= 0.03; }   // the elbow always stays 20+ px OUT from the shoulder: it never tucks in
  const ea = a + bend(d);                                                      // and always hangs BELOW the line shoulder -> hand, like a real arm
  const ex = sx + side * Math.cos(ea) * ARM1, ey = sy + Math.sin(ea) * ARM1, wx = sx + side * Math.cos(a) * d, wy = sy + Math.sin(a) * d;
  const fl = Math.hypot(wx - ex, wy - ey) || 1, ux = (wx - ex) / fl, uy = (wy - ey) / fl;
  limb(sx, sy, ex, ey, 42, 35, o.top, shade(o.top, 0.5)); limb(ex, ey, wx, wy, 35, 26, o.top, shade(o.top, 0.5));
  ctx.strokeStyle = "rgba(0,0,0,.1)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(ex, ey, 12, 0.3 * Math.PI * side + (side > 0 ? 0 : Math.PI), 0.9 * Math.PI * side + (side > 0 ? 0 : Math.PI)); ctx.stroke();   // elbow fold
  if (o.cuff) limb(wx - ux * 10, wy - uy * 10, wx, wy, 29, 28, o.cuff, shade(o.cuff, 0.7));
  const hx = wx + ux * 10, hy = wy + uy * 10;
  if (device) { ctx.strokeStyle = "#1d1d22"; ctx.lineWidth = 9; ctx.lineCap = "round"; ctx.beginPath(); ctx.moveTo(hx - ux * 14, hy - uy * 14); ctx.lineTo(hx + ux * 40, hy + uy * 40); ctx.stroke(); ctx.strokeStyle = "rgba(255,255,255,.3)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(hx + ux * 4, hy + uy * 4 - 2); ctx.lineTo(hx + ux * 34, hy + uy * 34 - 2); ctx.stroke(); }
  hand(hx, hy, ux, uy, side, o, !!device);
  return { x: hx + ux * 40, y: hy + uy * 40 };                                 // where the laser comes out
}

function wpIndex() {                                                            // which pointer target belongs to the sentence being spoken
  const W = (L.wps[L.i] || []).length, P = L.parts.length;
  return !W ? -1 : P === W ? L.part : Math.round((L.part * (W - 1)) / Math.max(P - 1, 1));
}
function pointerAt(w, pf) {                                                     // the exact spot on the text: along each wrapped line in turn, left to right
  const ls = w.lines || []; if (!ls.length) return { x: w.x + w.w * pf, y: w.y + w.h * 0.6, line: w };
  const tot = ls.reduce((s, l) => s + l.n, 0) || 1; let c = pf * tot, i = 0;
  while (i < ls.length - 1 && c > ls[i].n) { c -= ls[i].n; i++; }
  const l = ls[i]; return { x: l.x + l.w * lim(c / (l.n || 1), 0, 1), y: l.y + l.h * 0.58, line: l };
}
function drawFigure(open, amp, t) {
  const mv = +$("tmove").value, o = LOOKS[$("tone").value] || LOOK_DEFAULT, g = lim(gs * 2.2, 0, 1), br = Math.sin(t * 1.6) * 2;
  const sway = Math.sin(t * 0.8) * 2 * (0.3 + g) * mv, ox = FX0 + sway * FS;
  let read = null, target = null;                                               // teaching: the arm aims at the text, a laser dot touches the exact word
  if (L.state === "teaching") {
    const wi = wpIndex(), w = wi >= 0 ? L.wps[L.i][wi] : null;
    if (w) {
      let tx, ty; if (w.kind === "image") { tx = BX + (w.x + w.w * 0.5) * SC; ty = BY + (w.y + w.h * 0.5) * SC; } else { const p = pointerAt(w, L.pf); tx = BX + p.x * SC; ty = BY + p.y * SC; target = { x: tx, y: ty }; }
      const lx = (tx - ox) / FS, ly = (ty - FY0) / FS, dx = lx - 378, dy = ly - 298, dl = Math.hypot(dx, dy) || 1;
      read = { x: 378 + (dx / dl) * 158, y: 298 + (dy / dl) * 158, look: 1 };
    }
  }
  updateArms(t, audioOn && !read, mv, read);
  ctx.save(); ctx.translate(ox, FY0); ctx.scale(FS, FS); ctx.lineCap = "round"; ctx.lineJoin = "round";
  drawBackHair(o); drawLegs(o); drawNeck(o); drawTorso(o, br);
  const em = arm(1, 378, 298 + br, arms.rx, arms.ry, o, !!target); arm(-1, 262, 298 + br, arms.lx, arms.ly, o, false);
  ctx.save(); ctx.translate(320, 268); ctx.rotate((Math.sin(t * 1.1) * 0.03 * (0.4 + g) + (amp - 0.3) * 0.02 + yaw * 0.05) * mv); ctx.translate(-320, -268 + amp * 2 * mv);
  drawHead(o, open, amp, t, yaw); ctx.restore(); ctx.restore();
  if (target) {                                                                 // laser beam + red dot exactly on the text
    const ex = ox + em.x * FS, ey = FY0 + em.y * FS;
    ctx.save(); ctx.strokeStyle = "rgba(255,50,50,.5)"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(ex, ey); ctx.lineTo(target.x, target.y); ctx.stroke();
    const gr = ctx.createRadialGradient(target.x, target.y, 0, target.x, target.y, 12); gr.addColorStop(0, "rgba(255,60,60,1)"); gr.addColorStop(1, "rgba(255,60,60,0)");
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(target.x, target.y, 12, 0, Math.PI * 2); ctx.fill(); ctx.restore();
  }
}

/* ================= the screen: slide, question card, results ================= */
function drawQuiz() {
  const q = L.q; ctx.fillStyle = "rgba(8,14,34,.88)"; ctx.fillRect(BX, BY, BW, BH);
  const cx = BX + 14, cy = BY + 10, cw = BW - 28; ctx.fillStyle = "#ffffff"; rr(ctx, cx, cy, cw, BH - 20, 12); ctx.fill();
  ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.fillStyle = "#6a7388"; ctx.font = `600 13px ${UIF}`; ctx.fillText(`QUESTION ${L.i + 1} OF ${L.n}`, cx + 14, cy + 10);
  ctx.fillStyle = "#14213d"; ctx.font = `700 18px ${UIF}`; const ql = wrap(ctx, q.question, cw - 28).slice(0, 3); ql.forEach((ln, k) => ctx.fillText(ln, cx + 14, cy + 30 + k * 24));
  const oy = cy + 30 + ql.length * 24 + 8, oh = 36, gap = 7; L.opt = [];
  q.options.forEach((txt, k) => {
    const y = oy + k * (oh + gap), wrong = L.wrong.includes(k), right = L.revealed && k === q.answer, hov = L.state === "answering" && L.hover === k && !wrong;
    ctx.fillStyle = right ? "#d4f3dc" : wrong ? "#fbdcdc" : hov ? "#e6eeff" : "#f3f5fa"; rr(ctx, cx + 14, y, cw - 28, oh, 9); ctx.fill();
    ctx.strokeStyle = right ? "#2e9d4f" : wrong ? "#d34c4c" : hov ? "#4a76e8" : "#d5dbe8"; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = right ? "#2e9d4f" : wrong ? "#d34c4c" : "#2b3a67"; ctx.beginPath(); ctx.arc(cx + 36, y + oh / 2, 11, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = `700 13px ${UIF}`; ctx.textAlign = "center"; ctx.fillText("ABCD"[k], cx + 36, y + oh / 2 - 8); ctx.textAlign = "left";
    ctx.fillStyle = "#14213d"; ctx.font = `500 16px ${UIF}`; let tt = txt; while (ctx.measureText(tt).width > cw - 90 && tt.length > 4) tt = tt.slice(0, -2); ctx.fillText(tt === txt ? tt : tt + "…", cx + 56, y + oh / 2 - 9);
    L.opt[k] = { x: cx + 14, y, w: cw - 28, h: oh };
  });
}
function drawResult() {
  ctx.fillStyle = "#f7f3ea"; ctx.fillRect(BX, BY, BW, BH); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = "#2b3a67"; ctx.font = `800 30px ${UIF}`; ctx.fillText("Lesson complete! 🎉", BX + BW / 2, BY + BH / 2 - 40);
  ctx.fillStyle = "#14213d"; ctx.font = `600 19px ${UIF}`; ctx.fillText(`You answered ${L.score} of ${L.n} questions correctly`, BX + BW / 2, BY + BH / 2 + 2); ctx.fillText("on the first try.", BX + BW / 2, BY + BH / 2 + 28);
  ctx.fillStyle = "#6a7388"; ctx.font = `500 16px ${UIF}`; ctx.fillText("Press “Restart lesson” to learn it again.", BX + BW / 2, BY + BH / 2 + 66); ctx.textAlign = "left";
}
function caption(text, big) {
  const x = 306, y = BY + BH + 14, w = 940 - x, h = CH - y - 10, fb = L.fb && ["answering", "feedback"].includes(L.state) ? L.fb : null;
  ctx.fillStyle = fb ? (fb.ok ? "rgba(46,157,79,.3)" : "rgba(211,76,76,.3)") : "rgba(255,255,255,.08)"; rr(ctx, x, y, w, h, 12); ctx.fill();
  if (fb) { ctx.strokeStyle = fb.ok ? "#43c46a" : "#e46464"; ctx.lineWidth = 2.5; ctx.stroke(); }
  ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.fillStyle = "#f2f5fc";
  const fs = fb ? 23 : big ? 22 : 20, t = (fb ? (fb.ok ? "✔  " : "✖  ") : "") + text; ctx.font = `${big || fb ? 700 : 500} ${fs}px ${UIF}`;
  wrap(ctx, t, w - 36).slice(0, 4).forEach((ln, k) => ctx.fillText(ln, x + 18, y + 14 + k * (fs + 8)));
  if (L.n && L.state !== "idle") { ctx.font = `600 13px ${UIF}`; ctx.fillStyle = "#c8a24a"; ctx.textAlign = "right"; ctx.fillText(`Slide ${Math.min(L.i + 1, L.n)} of ${L.n}`, x + w - 14, y + h - 24); ctx.textAlign = "left"; }
}
function drawScene(open, amp, t) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const bg = ctx.createLinearGradient(0, 0, 0, CH); bg.addColorStop(0, "#1b2a49"); bg.addColorStop(1, "#0d1730"); ctx.fillStyle = bg; ctx.fillRect(0, 0, CW, CH);
  ctx.strokeStyle = "rgba(245,237,230,.2)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(30, 528); ctx.lineTo(930, 528); ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.rect(BX, BY, BW, BH); ctx.clip();            // the screen
  const sl = L.canv[Math.min(L.i, L.canv.length - 1)];
  if (sl) ctx.drawImage(sl, BX, BY, BW, BH); else { ctx.fillStyle = "#f7f3ea"; ctx.fillRect(BX, BY, BW, BH); }
  const wi = L.state === "teaching" ? wpIndex() : -1, w = wi >= 0 && L.wps[L.i] ? L.wps[L.i][wi] : null;
  if (w && w.kind !== "image") { const ln = pointerAt(w, L.pf).line, hx = BX + (ln.x - 8) * SC, hy = BY + (ln.y - 2) * SC, hw = (ln.w + 16) * SC, hh = (ln.h + 4) * SC; ctx.fillStyle = "rgba(255,225,110,.2)"; rr(ctx, hx, hy, hw, hh, 5); ctx.fill(); ctx.strokeStyle = "#ffd54a"; ctx.lineWidth = 2; ctx.stroke(); }
  if (["asking", "answering", "feedback"].includes(L.state) && L.q) drawQuiz();
  if (L.state === "done") drawResult();
  ctx.restore(); ctx.strokeStyle = "#c8a24a"; ctx.lineWidth = 6; ctx.strokeRect(BX - 3, BY - 3, BW + 6, BH + 6);
  let cap = "Press “Start lesson”. The teacher will teach your slides, one by one, and ask a question after each slide.";
  if (L.state === "loading") cap = "Preparing the lesson…";
  else if (L.state === "teaching") cap = L.parts[L.part] || "";
  else if (L.state === "asking") cap = "Listen to the question…";
  else if (L.state === "answering") cap = (L.fb ? L.fb.text : "Click the correct answer to go on to the next slide.");
  else if (L.state === "feedback") cap = L.fb ? L.fb.text : "";
  else if (L.state === "done") cap = "Well done! You finished all the slides.";
  caption(cap, L.state === "teaching");
  drawFigure(open, amp, t);
}

/* ================= voice -> mouth, lesson flow, recording ================= */
function setupAudio() {
  if (ac) return;
  ac = new (window.AudioContext || window.webkitAudioContext)();
  const src = ac.createMediaElementSource(tau);
  an = ac.createAnalyser(); an.fftSize = 1024; buf = new Uint8Array(an.fftSize); fbuf = new Uint8Array(an.frequencyBinCount);
  dest = ac.createMediaStreamDestination(); src.connect(an); an.connect(ac.destination); an.connect(dest);
}
function analyse() {
  an.getByteTimeDomainData(buf); let s = 0; for (const v of buf) { const d = (v - 128) / 128; s += d * d; }
  an.getByteFrequencyData(fbuf); let num = 0, den = 0; for (let i = 2; i < 100; i++) { num += i * fbuf[i]; den += fbuf[i]; }
  return { rms: Math.sqrt(s / buf.length), h: den ? lim((num / den - 8) / 22, 0, 1) : 0.5 };
}
function updateReading() {
  if (!L.total) return; const tg = prog() * L.total; let k = 0; while (k < L.cum.length - 1 && L.cum[k] <= tg) k++;
  const pv = k ? L.cum[k - 1] : 0; L.part = k; L.frac = lim((tg - pv) / ((L.cum[k] - pv) || 1), 0, 1);
  const share = L.reads[k] && L.parts[k] ? lim(L.reads[k] / L.parts[k].length, 0.05, 1) : 1; L.pf = lim(L.frac / share, 0, 1);   // the dot moves while the line is READ, then rests while it is explained
}
function frame() {
  const t = performance.now() / 1000; let open = 0;
  if (audioOn && an) { const { rms, h } = analyse(); peak = Math.max(peak * 0.996, rms, 0.04); const a = rms < 0.015 ? 0 : lim((rms / peak - 0.15) * 1.5, 0, 1); sm += (a - sm) * (a > sm ? 0.55 : 0.3); hi += (h - hi) * 0.2; gs = gs * 0.94 + sm * 0.06; open = sm; }
  else { sm *= 0.7; gs *= 0.95; }
  if (L.state === "teaching") updateReading();
  drawScene(open, open, t); requestAnimationFrame(frame);
}
function speak(url, text) {                                                    // plays the voice (or, if the voice failed, a silent timer so the lesson still goes on)
  return new Promise(async (res) => {
    if (url) {
      try {
        setupAudio(); await ac.resume(); tau.src = url; prog = () => (tau.duration ? lim(tau.currentTime / tau.duration, 0, 0.9999) : 0);
        tau.onended = () => { audioOn = false; res(); }; tau.onerror = () => { audioOn = false; res(); }; audioOn = true; sm = 0; peak = 0.05; await tau.play(); return;
      } catch (_) { audioOn = false; }
    }
    const dur = Math.max(2500, text.length * 65), t0 = performance.now(); prog = () => lim((performance.now() - t0) / dur, 0, 0.9999); setTimeout(res, dur);
  });
}
const ttsCache = new Map();
function tts(text) {
  text = String(text || "").trim(); if (!text) return Promise.resolve(null);
  const key = $("tone").value + "|" + $("lang").value + "|" + text;
  if (!ttsCache.has(key)) ttsCache.set(key, fetch("/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, tone: $("tone").value, language: $("lang").value }) })
    .then((r) => r.json()).then((d) => d.audio_url || null).catch(() => null));
  return ttsCache.get(key);
}
function startRec() {
  $("tdl").hidden = true; if (!window.MediaRecorder || !cv.captureStream || !dest) return;
  const ms = new MediaStream([...cv.captureStream(30).getVideoTracks(), ...dest.stream.getAudioTracks()]); chunks = [];
  rec = new MediaRecorder(ms, { mimeType: MediaRecorder.isTypeSupported("video/webm;codecs=vp9,opus") ? "video/webm;codecs=vp9,opus" : "video/webm" });
  rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  rec.onstop = () => { $("tdl").href = URL.createObjectURL(new Blob(chunks, { type: "video/webm" })); $("tdl").hidden = false; };
  rec.start();
}
async function teachSlide(i, my) {
  L.i = i; L.state = "teaching"; L.q = null; L.fb = null; L.wrong = []; L.revealed = false;
  const s = L.lesson.slides[i] || { parts: [] }; L.parts = s.parts || []; L.reads = s.reads || []; L.pf = 0; let t = 0; L.cum = L.parts.map((p) => (t += p.length + 1)); L.total = t; L.part = 0; L.frac = 0;
  const narr = L.parts.join(" "), nextS = L.lesson.slides[i + 1], urlP = tts(narr);        // this slide's voice first, then get the next voices ready
  tts(s.question); if (nextS) tts((nextS.parts || []).join(" "));
  const url = await urlP; if (my !== runId) return false;
  await speak(url, narr); return my === runId;
}
async function askQuestion(i, my) {
  const s = L.lesson.slides[i]; L.q = { question: s.question, options: s.options, answer: s.answer, hint: s.hint }; L.state = "asking"; L.fb = null; L.wrong = []; L.revealed = false;
  const url = await tts(s.question); if (my !== runId) return false; await speak(url, s.question); if (my !== runId) return false;
  L.state = "answering"; let tries = 0;
  for (;;) {
    const k = await new Promise((r) => (L.pick = r)); if (my !== runId) return false;
    if (k === L.q.answer) { if (!tries) L.score++; L.revealed = true; L.state = "feedback"; L.fb = { ok: true, text: tries ? "Correct! Let us go on." : "Correct! Well done! 🎉" }; await sleep(1700); return my === runId; }
    tries++; L.wrong.push(k);
    if (tries >= 3) { L.revealed = true; L.fb = { ok: false, text: "The correct answer is highlighted in green. Click it to continue." }; }
    else L.fb = { ok: false, text: tries >= 2 && L.q.hint ? "Not quite. Hint: " + L.q.hint : "Not quite, try again." };
  }
}
async function start() {
  const my = ++runId; tau.pause(); audioOn = false; L.pick = null; const msg = $("tmsg"); msg.className = "";
  if (!window.Studio) return; const data = window.Studio.lessonData();
  if (!data.slides.length) { msg.textContent = "Generate the slides first."; msg.className = "err"; return; }
  $("tplay").disabled = true; L.state = "loading"; msg.textContent = "Preparing the lesson… (about 15 seconds)";
  try {
    await buildSlides(data); L.lesson = await window.Studio.fetchLesson(); if (my !== runId) return;
    L.score = 0; L.n = data.slides.length; setupAudio(); await ac.resume(); startRec(); msg.textContent = ""; $("tplay").textContent = "↺ Restart lesson";
    for (let i = 0; i < L.n; i++) { if (!(await teachSlide(i, my))) return; if (!(await askQuestion(i, my))) return; }
    L.state = "done"; if (rec && rec.state !== "inactive") rec.stop();
  } catch (e) { L.state = "idle"; msg.textContent = e.message || "Could not start the lesson."; msg.className = "err"; }
  finally { if (my === runId) $("tplay").disabled = false; }
}
const pt = (e) => { const r = cv.getBoundingClientRect(); return { x: ((e.clientX - r.left) * CW) / r.width, y: ((e.clientY - r.top) * CH) / r.height }; };
const hit = (p) => L.opt.findIndex((r) => r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h);
cv.addEventListener("mousemove", (e) => { L.hover = L.state === "answering" ? hit(pt(e)) : -1; cv.style.cursor = L.hover >= 0 ? "pointer" : "default"; });
cv.addEventListener("click", (e) => { if (L.state !== "answering") return; const k = hit(pt(e)); if (k >= 0 && !L.wrong.includes(k) && L.pick) { const f = L.pick; L.pick = null; f(k); } });
document.addEventListener("keydown", (e) => { if (L.state === "answering" && "1234".includes(e.key) && L.pick && !e.target.matches("input,textarea,select")) { const k = +e.key - 1; if (!L.wrong.includes(k) && k < L.q.options.length) { const f = L.pick; L.pick = null; f(k); } } });
$("tplay").onclick = () => start();

window.Teacher = { refresh };
requestAnimationFrame(frame);
})();
