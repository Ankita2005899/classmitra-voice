(() => {
const $ = (id) => document.getElementById(id);
const cv = $("tcv"), ctx = cv.getContext("2d"), CW = 1280, CH = 720, lim = (v, a, b) => Math.max(a, Math.min(b, v));
// Screen gets 71.25% width (912 / 1280) and 71.25% height (513 / 720); human presenter stands on the left
const BX = 352, BY = 16, BW = 912, BH = 513;
const UIF = "'Segoe UI','Nirmala UI',sans-serif";
const tau = new Audio();
let ac, an, buf, fbuf, dest, rec, chunks = [], sm = 0, gs = 0, hi = 0.5, peak = 0.05, audioOn = false, runId = 0, prog = () => 0;
let laserPos = { x: BX + BW * 0.25, y: BY + BH * 0.3 }, pointerHand = { x: 240, y: 690, lift: 0 };
const L = { state: "idle", lesson: null, i: 0, n: 0, parts: [], reads: [], pf: 0, cum: [], total: 0, part: 0, frac: 0, canv: [], wps: [], score: 0, q: null, wrong: [], hover: -1, fb: null, revealed: false, opt: [], pick: null };

/* ================= helpers ================= */
const rr = (c, x, y, w, h, r) => { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); };
function wrap(c, text, maxW) {
  const words = String(text).split(" "), lines = []; let cur = "";
  for (const w of words) { const t = cur ? cur + " " + w : w; if (c.measureText(t).width > maxW && cur) { lines.push(cur); cur = w; } else cur = t; }
  lines.push(cur); return lines;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shadeRgb = (rgb, f) => {
  const m = String(rgb).match(/\d+/g); if (!m) return rgb;
  const c = (v) => lim(Math.round(f >= 1 ? v + (255 - v) * (f - 1) : v * f), 0, 255);
  return `rgb(${c(+m[0])},${c(+m[1])},${c(+m[2])})`;
};

/* ================= slides drawn onto the screen (enlarged text, completely steady) ================= */
const imgs = new Map();
const loadImg = (src) => !src ? Promise.resolve(null) : (imgs.has(src) ? imgs.get(src) : (imgs.set(src, new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; })), imgs.get(src)));

function measureParagraphs(x, text, ew, fs, lh) {
  let totalH = 0;
  for (const para of String(text).split("\n")) totalH += wrap(x, para, ew).length * lh;
  return totalH;
}

async function renderSlide(sl, pal) {
  const W = 1280, H = 720, u = W / 100, c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
  if (sl.bg) x.fillStyle = sl.bg; else { const g = x.createLinearGradient(0, 0, W, H); g.addColorStop(0, pal[0]); g.addColorStop(1, pal[1]); x.fillStyle = g; }
  x.fillRect(0, 0, W, H); x.fillStyle = pal[4]; x.fillRect(0, 0, u * 1.1, H);
  const wps = [];
  for (const e of sl.els) {
    const ex = (e.x * W) / 100, ey = (e.y * H) / 100, ew = (e.w * W) / 100, eh = (e.h * H) / 100;
    if (e.type === "text") {
      const baseFs = e.size * u;
      const maxBoost = e.role === "title" ? Math.max(baseFs * 1.25, 5.4 * u) : e.role === "head" ? Math.max(baseFs * 1.2, 5.2 * u) : Math.max(baseFs * 1.45, 3.4 * u);
      let fs = maxBoost;
      const minFs = Math.min(baseFs, 2.2 * u);
      const al = e.align === "center" ? "center" : e.align === "right" ? "right" : "left";
      while (fs > baseFs && fs > minFs) {
        x.font = `${e.bold ? 800 : 500} ${fs}px ${UIF}`;
        if (measureParagraphs(x, e.text, ew, fs, fs * 1.38) <= eh * 1.02) break;
        fs -= u * 0.12;
      }
      if (fs < baseFs) fs = baseFs;
      x.font = `${e.bold ? 800 : 500} ${fs}px ${UIF}`; x.fillStyle = e.color; x.textBaseline = "top"; x.textAlign = al;
      const ax = al === "center" ? ex + ew / 2 : al === "right" ? ex + ew : ex, lh = fs * 1.38, boxes = []; let cy = ey;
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
async function refresh() {
  if (L.state !== "idle" || !window.Studio) return;
  try { await buildSlides(window.Studio.lessonData()); } catch (_) {}
}

/* ================= 12 Real Human Teacher Presenters + Custom Photo ================= */
const FACES = [
  { id: "priya",     name: "Priya",      role: "Classic Teacher",  tone: "teacher",     gender: "female", img: "/static/faces/priya.jpg",     lx: 0.407, ly: 0.344, rx: 0.553, ry: 0.344, mx: 0.485, my: 0.479, mw: 0.141 },
  { id: "ananya",    name: "Ananya",     role: "Modern Educator",  tone: "teacher",     gender: "female", img: "/static/faces/ananya.jpg",    lx: 0.455, ly: 0.345, rx: 0.568, ry: 0.345, mx: 0.508, my: 0.448, mw: 0.120 },
  { id: "meera",     name: "Meera",      role: "Warm Mentor",      tone: "teacher",     gender: "female", img: "/static/faces/meera.jpg",     lx: 0.434, ly: 0.378, rx: 0.584, ry: 0.375, mx: 0.511, my: 0.528, mw: 0.138 },
  { id: "kavita",    name: "Dr. Kavita", role: "Science Prof",     tone: "scientist",   gender: "female", img: "/static/faces/kavita.jpg",    lx: 0.410, ly: 0.350, rx: 0.580, ry: 0.350, mx: 0.500, my: 0.530, mw: 0.155 },
  { id: "riya",      name: "Riya",       role: "Friendly Tutor",   tone: "shopkeeper",  gender: "female", img: "/static/faces/riya.jpg",      lx: 0.547, ly: 0.231, rx: 0.655, ry: 0.231, mx: 0.598, my: 0.344, mw: 0.100 },
  { id: "zoya",      name: "Zoya",       role: "Creative Coach",   tone: "teacher",     gender: "female", img: "/static/faces/zoya.jpg",      lx: 0.422, ly: 0.354, rx: 0.584, ry: 0.357, mx: 0.501, my: 0.512, mw: 0.128 },
  { id: "neha",      name: "Neha Dadi",  role: "Storyteller",      tone: "storyteller", gender: "female", img: "/static/faces/neha.jpg",      lx: 0.426, ly: 0.352, rx: 0.572, ry: 0.352, mx: 0.502, my: 0.488, mw: 0.135 },
  { id: "aarav",     name: "Aarav",      role: "Tech Mentor",      tone: "teacher",     gender: "male",   img: "/static/faces/aarav.jpg",     lx: 0.434, ly: 0.292, rx: 0.580, ry: 0.290, mx: 0.505, my: 0.436, mw: 0.155 },
  { id: "vikram",    name: "Vikram",     role: "Principal",        tone: "principal",   gender: "male",   img: "/static/faces/vikram.jpg",    lx: 0.444, ly: 0.285, rx: 0.553, ry: 0.283, mx: 0.501, my: 0.398, mw: 0.088 },
  { id: "rohan",     name: "Dr. Rohan",  role: "Scientist",        tone: "scientist",   gender: "male",   img: "/static/faces/rohan.jpg",     lx: 0.435, ly: 0.342, rx: 0.573, ry: 0.344, mx: 0.500, my: 0.462, mw: 0.134 },
  { id: "kabir",     name: "Kabir",      role: "Sports Coach",     tone: "cricketer",   gender: "male",   img: "/static/faces/kabir.jpg",     lx: 0.485, ly: 0.350, rx: 0.605, ry: 0.345, mx: 0.548, my: 0.478, mw: 0.143 },
  { id: "siddharth", name: "Prof. Sid",  role: "Senior Professor", tone: "principal",   gender: "male",   img: "/static/faces/siddharth.jpg", lx: 0.444, ly: 0.354, rx: 0.559, ry: 0.354, mx: 0.505, my: 0.487, mw: 0.155 },
];
let activeFaceId = FACES[0].id;
const presenterCache = new Map();
const customFace = { img: null, fm: null, marks: [], bgRGB: [20, 30, 50], prepared: null };

function currentFace() { return FACES.find((f) => f.id === activeFaceId) || FACES[0]; }
function voiceGender() {
  if (activeFaceId === "custom") {
    const t = $("tone").value;
    return (t === "principal" || t === "farmer" || t === "cricketer") ? "male" : "female";
  }
  return currentFace().gender;
}

/* ================= human portrait processing (intact shoulders/blazer + localized jaw + color sampling) ================= */
function patchColor(im, nx, ny) {
  const c = document.createElement("canvas"); c.width = c.height = 1; const x = c.getContext("2d");
  const px = lim(nx * im.width - 4, 0, Math.max(0, im.width - 8)), py = lim(ny * im.height - 4, 0, Math.max(0, im.height - 8));
  x.drawImage(im, px, py, Math.min(8, im.width), Math.min(8, im.height), 0, 0, 1, 1);
  const d = x.getImageData(0, 0, 1, 1).data;
  return `rgb(${d[0]},${d[1]},${d[2]})`;
}

function buildPresenterBuffer(im, landmarks, removeBg) {
  const W = 520, H = 520;
  const c = document.createElement("canvas"); c.width = W; c.height = H; const x = c.getContext("2d");
  x.drawImage(im, 0, 0, W, H);
  try {
    const id = x.getImageData(0, 0, W, H), d = id.data;
    if (removeBg) {
      // Optional flood-fill ONLY for custom uploaded user photos with bright/plain backgrounds
      const corner = (px, py) => { const i = (py * W + px) * 4; return [d[i], d[i + 1], d[i + 2]]; };
      const cs = [corner(8, 8), corner(W - 9, 8)];
      const bg = [0, 1, 2].map((k) => (cs[0][k] + cs[1][k]) / 2);
      const T2 = 40 * 40, vis = new Uint8Array(W * H), q = new Int32Array(W * H); let h = 0, t = 0;
      const dist2 = (i) => { const dr = d[i * 4] - bg[0], dg = d[i * 4 + 1] - bg[1], db = d[i * 4 + 2] - bg[2]; return dr * dr + dg * dg + db * db; };
      const push = (i) => { if (!vis[i] && dist2(i) < T2) { vis[i] = 1; q[t++] = i; } };
      for (let k = 0; k < W; k++) { push(k); push(W + k); }
      for (let k = 0; k < H * 0.72; k++) { push(k * W); push(k * W + W - 1); }
      while (h < t) {
        const i = q[h++], px = i % W, py = (i / W) | 0;
        if (px > 0) push(i - 1); if (px < W - 1) push(i + 1);
        if (py > 0) push(i - W); if (py < H - 1) push(i + W);
      }
      for (let i = 0; i < W * H; i++) if (vis[i]) d[i * 4 + 3] = 0;
    }
    // Smooth studio vignette on outer border ONLY — keeps 100% of blazer, shoulders & torso intact!
    for (let py = 0; py < H; py++) for (let px = 0; px < W; px++) {
      const fx = lim(Math.min(px / (W * 0.11), (W - 1 - px) / (W * 0.11)), 0, 1);
      const ft = py < H * 0.06 ? lim(py / (H * 0.06), 0, 1) : 1;
      const fb = py > H * 0.88 ? lim((H - 1 - py) / (H * 0.12), 0, 1) : 1;
      d[(py * W + px) * 4 + 3] *= fx * ft * fb;
    }
    x.putImageData(id, 0, 0);
  } catch (_) {}

  // Feathered lower-lip + chin patch ONLY (never shifts neck or blazer!)
  const mx = landmarks.mx * W, my = landmarks.my * H, mw = landmarks.mw * W;
  const jw = Math.round(mw * 1.18), jh = Math.round(mw * 0.56);
  const jx = Math.round(mx - jw / 2), jy = Math.round(my);
  const jaw = document.createElement("canvas"); jaw.width = jw; jaw.height = jh;
  const jctx = jaw.getContext("2d");
  jctx.drawImage(c, jx, jy, jw, jh, 0, 0, jw, jh);
  try {
    const jid = jctx.getImageData(0, 0, jw, jh), jd = jid.data;
    for (let py = 0; py < jh; py++) for (let px = 0; px < jw; px++) {
      const nx = (px / jw - 0.5) * 2, ny = (py / jh - 0.38) * 2;
      const edge = Math.pow(lim((1 - Math.hypot(nx, ny * 0.95)) / 0.42, 0, 1), 1.3);
      const topFade = py < 3 ? py / 3 : 1;
      jd[(py * jw + px) * 4 + 3] *= edge * topFade;
    }
    jctx.putImageData(jid, 0, 0);
  } catch (_) {}

  const lidColor = patchColor(im, landmarks.lx, landmarks.ly - 0.025);
  const skinColor = patchColor(im, landmarks.lx - 0.04, (landmarks.ly + landmarks.my) * 0.52);
  const sleeveColor = patchColor(im, Math.min(0.84, landmarks.mx + 0.24), Math.min(0.92, landmarks.my + 0.40));
  return { canvas: c, W, H, jaw, jx, jy, jw, jh, lm: landmarks, lidColor, skinColor, sleeveColor };
}

function getPresenter(face) {
  if (presenterCache.has(face.id)) return presenterCache.get(face.id);
  const rec = { ready: false, data: null };
  presenterCache.set(face.id, rec);
  const im = new Image();
  im.onload = () => {
    rec.data = buildPresenterBuffer(im, face, false);
    rec.ready = true;
  };
  im.src = face.img;
  return rec;
}

function prepareCustomPresenter() {
  if (!customFace.img || !customFace.fm) return null;
  if (customFace.prepared) return customFace.prepared;
  const im = customFace.img, fm = customFace.fm;
  const lm = {
    mx: fm.x / im.width, my: fm.y / im.height, mw: fm.w / im.width,
    lx: (fm.x - fm.w * 0.45) / im.width, ly: (fm.y - fm.w * 0.9) / im.height,
    rx: (fm.x + fm.w * 0.45) / im.width, ry: (fm.y - fm.w * 0.9) / im.height,
  };
  const bgRem = $("bgrem") ? $("bgrem").checked : true;
  return (customFace.prepared = buildPresenterBuffer(im, lm, bgRem));
}

/* ================= natural shaded pointing arm & pointer wand ================= */
function drawNaturalPointerArm(pres, handX, handY, targetX, targetY, lift, anchorX, anchorY) {
  if (lift < 0.03) return null;
  const sleeve = pres.sleeveColor, sleeveDark = shadeRgb(sleeve, 0.72), sleeveLight = shadeRgb(sleeve, 1.18);
  const skin = pres.skinColor, skinDark = shadeRgb(skin, 0.78), skinLight = shadeRgb(skin, 1.10);
  const ang = Math.atan2(targetY - handY, targetX - handX);

  ctx.save();
  ctx.globalAlpha = lim(lift * 1.25, 0, 1);

  // Smooth forearm emerging from presenter's right sleeve toward wrist (soft gradient shading, zero black outlines)
  const wx = handX - Math.cos(ang) * 16, wy = handY - Math.sin(ang) * 16;
  const ex = anchorX + (wx - anchorX) * 0.42 - 14, ey = Math.max(anchorY, wy) + 28;
  const drawTaper = (x0, y0, x1, y1, r0, r1) => {
    const ddx = x1 - x0, ddy = y1 - y0, len = Math.hypot(ddx, ddy) || 1, nx = -ddy / len, ny = ddx / len;
    const gr = ctx.createLinearGradient(x0 + nx * r0, y0 + ny * r0, x0 - nx * r0, y0 - ny * r0);
    gr.addColorStop(0, sleeveLight); gr.addColorStop(0.55, sleeve); gr.addColorStop(1, sleeveDark);
    ctx.fillStyle = gr;
    ctx.beginPath();
    ctx.moveTo(x0 + nx * r0, y0 + ny * r0);
    ctx.lineTo(x1 + nx * r1, y1 + ny * r1);
    ctx.arc(x1, y1, r1, Math.atan2(ny, nx), Math.atan2(-ny, -nx), false);
    ctx.lineTo(x0 - nx * r0, y0 - ny * r0);
    ctx.arc(x0, y0, r0, Math.atan2(-ny, -nx), Math.atan2(ny, nx), false);
    ctx.closePath(); ctx.fill();
  };
  drawTaper(anchorX, anchorY, ex, ey, 26, 20);
  drawTaper(ex, ey, wx, wy, 20, 14);

  // Subtle soft white shirt cuff peek at wrist
  const ux = Math.cos(ang), uy = Math.sin(ang);
  ctx.strokeStyle = "rgba(245, 245, 250, 0.85)"; ctx.lineWidth = 5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(wx - uy * 11, wy + ux * 11); ctx.lineTo(wx + uy * 11, wy - ux * 11); ctx.stroke();

  // Hand + sleek presenter pointer wand aimed directly along `ang`
  ctx.save();
  ctx.translate(handX, handY);
  ctx.rotate(ang);

  // Palm behind wand
  const hg = ctx.createLinearGradient(0, -14, 0, 14);
  hg.addColorStop(0, skinLight); hg.addColorStop(1, skinDark);
  ctx.fillStyle = hg;
  rr(ctx, -16, -11, 28, 22, 9); ctx.fill();

  // Sleek tapered dark-graphite & silver pointer wand
  const wg = ctx.createLinearGradient(-14, -4, 98, 4);
  wg.addColorStop(0, "#1c202a"); wg.addColorStop(0.65, "#424a5e"); wg.addColorStop(1, "#cfd6e6");
  ctx.fillStyle = wg;
  ctx.beginPath();
  ctx.moveTo(-14, -3.5); ctx.lineTo(96, -1.3); ctx.lineTo(96, 1.3); ctx.lineTo(-14, 3.5); ctx.closePath();
  ctx.fill();
  // Glowing red laser emitter tip
  ctx.fillStyle = "#ff4444";
  ctx.beginPath(); ctx.arc(97, 0, 2.8, 0, Math.PI * 2); ctx.fill();

  // Natural index finger extending along pointer + curled fingers & thumb gripping wand
  ctx.fillStyle = skin;
  rr(ctx, 2, -9, 24, 7.5, 3.7); ctx.fill(); // index finger guiding wand
  for (let k = 0; k < 3; k++) {
    ctx.fillStyle = k === 1 ? skinLight : skinDark;
    rr(ctx, -1, -2 + k * 5.2, 13 - k * 1.5, 5.2, 2.6); ctx.fill();
  }
  ctx.fillStyle = skinLight;
  rr(ctx, -5, -13, 15, 7, 3.5); ctx.fill(); // thumb

  ctx.restore();
  ctx.restore();
  return { x: handX + ux * 97, y: handY + uy * 97 };
}

/* ================= drawing the human presenter ================= */
let yaw = 0;
function drawHumanPresenter(open, amp, t, activeTarget) {
  const mv = +$("tmove").value;
  const isCustom = activeFaceId === "custom" && customFace.img;
  const pres = isCustom ? prepareCustomPresenter() : getPresenter(currentFace()).data;
  if (!pres) return;

  const teaching = L.state === "teaching" && !!activeTarget;
  yaw += ((teaching ? 1 : 0) - yaw) * 0.06;

  const lm = pres.lm;
  const fScale = isCustom && $("fsize") ? +$("fsize").value : 1;
  const zoomRatio = lim(0.115 / Math.max(0.075, lm.mw), 0.85, 1.25) * fScale;
  const dw = 392 * zoomRatio, dh = 392 * zoomRatio;
  const cx = 174 + Math.sin(t * 0.75) * 2 * mv;
  const breathe = Math.sin(t * 1.45) * 1.6;
  const tilt = (Math.sin(t * 1.05) * 0.015 * (0.4 + lim(gs * 2, 0, 1)) + yaw * 0.022) * mv;
  const dx = cx - dw * lm.mx;
  const dy = Math.min(708 - dh, 352 - dh * lm.my) + breathe - amp * 1.5 * mv;

  ctx.save();
  // Clip cleanly at the screen border (BX - 6) & floor line (708)
  ctx.beginPath(); ctx.rect(0, 0, BX - 6, 708); ctx.clip();
  ctx.save();
  ctx.translate(cx, dy + dh * 0.84);
  ctx.rotate(tilt);
  ctx.translate(-cx, -(dy + dh * 0.84));

  const sx = dw / pres.W, sy = dh / pres.H;
  ctx.drawImage(pres.canvas, dx, dy, dw, dh);

  // Smooth natural lip-sync without double-chin/neck shift
  const oh = Math.min(open * 10 * +$("tstrength").value, 13);
  if (oh > 0.6) {
    const mx = dx + lm.mx * dw, my = dy + lm.my * dh, mw = lm.mw * dw;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(mx - mw * 0.42, my);
    ctx.quadraticCurveTo(mx, my - 1.2, mx + mw * 0.42, my);
    ctx.quadraticCurveTo(mx, my + oh * 1.12, mx - mw * 0.42, my);
    ctx.closePath();
    ctx.fillStyle = "#3c1016"; ctx.fill();
    ctx.clip();
    ctx.fillStyle = "rgba(248, 244, 238, 0.70)";
    ctx.fillRect(mx - mw * 0.30, my - 0.8, mw * 0.60, Math.min(oh * 0.35, 3.6));
    ctx.fillStyle = "rgba(182, 86, 94, 0.72)";
    ctx.beginPath(); ctx.ellipse(mx, my + oh * 0.78, mw * 0.22, oh * 0.28, 0, 0, Math.PI * 2); ctx.fill();
    ctx.restore();

    ctx.drawImage(
      pres.jaw,
      dx + pres.jx * sx,
      dy + pres.jy * sy + oh * 0.62,
      pres.jw * sx,
      pres.jh * sy
    );
  }

  // Natural skin-toned blink every ~4.2s
  if (t % 4.2 < 0.13) {
    const ew = Math.max(10, lm.mw * dw * 0.22), eh = Math.max(4, ew * 0.42);
    ctx.fillStyle = pres.lidColor;
    for (const [ex, ey] of [[dx + lm.lx * dw, dy + lm.ly * dh], [dx + lm.rx * dw, dy + lm.ry * dh]]) {
      ctx.beginPath(); ctx.ellipse(ex, ey, ew, eh, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = "rgba(35, 22, 16, 0.55)"; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(ex - ew * 0.85, ey + 1); ctx.quadraticCurveTo(ex, ey + eh * 0.55, ex + ew * 0.85, ey + 1); ctx.stroke();
    }
  }
  ctx.restore();
  ctx.restore();

  // Foreground pointing arm + pointer stick in her/his hand aimed at the exact active line
  const tgtLift = teaching ? 1 : 0;
  pointerHand.lift += (tgtLift - pointerHand.lift) * 0.12;
  const restHandX = cx + 52, restHandY = 675;
  const aimHandX = 258, aimHandY = lim(activeTarget ? 395 + (activeTarget.y - BY) * 0.32 : 475, 395, 555);
  pointerHand.x += ((teaching ? aimHandX : restHandX) - pointerHand.x) * 0.14;
  pointerHand.y += ((teaching ? aimHandY : restHandY) - pointerHand.y) * 0.14;

  const anchorX = Math.min(BX - 55, cx + dw * 0.24), anchorY = 650;
  const tip = drawNaturalPointerArm(
    pres,
    pointerHand.x,
    pointerHand.y,
    activeTarget ? activeTarget.x : BX + 120,
    activeTarget ? activeTarget.y : BY + 160,
    pointerHand.lift,
    anchorX,
    anchorY
  );
  return tip;
}

/* ================= face gallery + custom photo upload ================= */
function drawPhotoPreview() {
  const fcv = $("fcv"); if (!fcv || !customFace.img) return;
  const fc = fcv.getContext("2d"), im = customFace.img;
  const s = Math.min(fcv.width / im.width, fcv.height / im.height), dw = im.width * s, dh = im.height * s, ox = (fcv.width - dw) / 2, oy = (fcv.height - dh) / 2;
  fc.clearRect(0, 0, fcv.width, fcv.height); fc.drawImage(im, ox, oy, dw, dh);
  if (customFace.fm) {
    const fm = customFace.fm;
    fc.strokeStyle = "#ff7a1a"; fc.lineWidth = 2;
    fc.beginPath(); fc.arc(ox + fm.x * s, oy + fm.y * s, Math.max(4, fm.w * s * 0.5), 0, 7); fc.stroke();
  }
  customFace.marks.forEach((m) => { fc.fillStyle = "#ff7a1a"; fc.beginPath(); fc.arc(ox + m.x * s, oy + m.y * s, 4, 0, 7); fc.fill(); });
}

function selectFace(id) {
  activeFaceId = id;
  if (L.state === "done") L.state = "idle";
  document.querySelectorAll(".face-card").forEach((b) => b.classList.toggle("active", b.dataset.face === id));
  const cfBox = $("customFaceBox");
  if (id === "custom") {
    if (cfBox) cfBox.hidden = !customFace.img;
    if ($("tmsg") && L.state === "idle") { $("tmsg").className = ""; $("tmsg").textContent = "Custom photo face selected. Press 'Generate & Start lesson video'."; }
    return;
  }
  if (cfBox) cfBox.hidden = true;
  const f = currentFace();
  getPresenter(f);
  if ($("tone") && $("tone").value !== f.tone) {
    $("tone").value = f.tone;
    if (window.Studio && window.Studio.invalidateLesson) window.Studio.invalidateLesson();
  }
  if ($("tmsg") && L.state === "idle") {
    $("tmsg").className = "";
    $("tmsg").textContent = `Selected ${f.name} (${f.role}). Press "Generate & Start lesson video" to create the video with this face.`;
  }
}

function buildFaceGalleries() {
  ["faceGrid", "tfaceGrid"].forEach((gid) => {
    const box = $(gid); if (!box) return;
    box.innerHTML = "";
    FACES.forEach((f) => {
      const b = document.createElement("button"); b.type = "button"; b.className = "face-card"; b.dataset.face = f.id;
      const im = document.createElement("img"); im.src = f.img; im.alt = f.name;
      const nm = document.createElement("span"); nm.textContent = f.name;
      const rl = document.createElement("small"); rl.textContent = f.role;
      b.append(im, nm, rl);
      b.onclick = () => selectFace(f.id);
      box.append(b);
    });
    const up = document.createElement("button"); up.type = "button"; up.className = "face-card"; up.dataset.face = "custom";
    const ic = document.createElement("div"); ic.className = "face-up"; ic.textContent = "+";
    const nm = document.createElement("span"); nm.textContent = "Your Photo";
    const rl = document.createElement("small"); rl.textContent = "Upload face";
    up.append(ic, nm, rl);
    up.onclick = () => {
      if (customFace.img && activeFaceId !== "custom") selectFace("custom");
      else if ($("faceFile")) $("faceFile").click();
    };
    box.append(up);
  });
  getPresenter(currentFace());
  selectFace(activeFaceId);
}

if ($("faceFile")) {
  $("faceFile").onchange = () => {
    const f = $("faceFile").files[0]; if (!f) return;
    const rd = new FileReader();
    rd.onload = () => {
      const im = new Image();
      im.onload = () => {
        customFace.img = im; customFace.marks = []; customFace.prepared = null;
        customFace.fm = { x: im.width * 0.5, y: im.height * 0.52, w: im.width * 0.14 };
        activeFaceId = "custom";
        document.querySelectorAll('.face-card[data-face="custom"]').forEach((card) => {
          const old = card.querySelector(".face-up, img");
          const ti = document.createElement("img"); ti.src = rd.result; ti.alt = "Your photo";
          if (old) old.replaceWith(ti);
        });
        selectFace("custom"); drawPhotoPreview();
      };
      im.src = rd.result;
    };
    rd.readAsDataURL(f); $("faceFile").value = "";
  };
}
if ($("changePhoto")) $("changePhoto").onclick = () => { if ($("faceFile")) $("faceFile").click(); };
if ($("fcv")) {
  $("fcv").onclick = (ev) => {
    if (!customFace.img) return;
    const r = $("fcv").getBoundingClientRect(), im = customFace.img;
    const s = Math.min($("fcv").width / im.width, $("fcv").height / im.height), dw = im.width * s, dh = im.height * s, ox = ($("fcv").width - dw) / 2, oy = ($("fcv").height - dh) / 2;
    const cx = ((ev.clientX - r.left) * $("fcv").width) / r.width, cy = ((ev.clientY - r.top) * $("fcv").height) / r.height;
    const ix = lim((cx - ox) / s, 0, im.width), iy = lim((cy - oy) / s, 0, im.height);
    if (customFace.marks.length >= 2) customFace.marks = [];
    customFace.marks.push({ x: ix, y: iy });
    if (customFace.marks.length === 2) {
      const [a, b] = customFace.marks;
      customFace.fm = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, w: Math.max(12, Math.hypot(b.x - a.x, b.y - a.y)) };
      customFace.prepared = null;
    }
    drawPhotoPreview();
  };
}
if ($("resetMouth")) $("resetMouth").onclick = () => { if (!customFace.img) return; customFace.marks = []; customFace.fm = { x: customFace.img.width * 0.5, y: customFace.img.height * 0.52, w: customFace.img.width * 0.14 }; customFace.prepared = null; drawPhotoPreview(); };
if ($("bgrem")) $("bgrem").onchange = () => { customFace.prepared = null; };

/* ================= steady screen view + pointer targets ================= */
function wpIndex() {
  const W = (L.wps[L.i] || []).length, P = L.parts.length;
  return !W ? -1 : P === W ? L.part : Math.round((L.part * (W - 1)) / Math.max(P - 1, 1));
}
function pointerAt(w, pf) {
  const ls = w.lines || []; if (!ls.length) return { x: w.x + w.w * pf, y: w.y + w.h * 0.6, line: w };
  const tot = ls.reduce((s, l) => s + l.n, 0) || 1; let c = pf * tot, i = 0;
  while (i < ls.length - 1 && c > ls[i].n) { c -= ls[i].n; i++; }
  const l = ls[i]; return { x: l.x + l.w * lim(c / (l.n || 1), 0, 1), y: l.y + l.h * 0.58, line: l };
}

function slideView() {
  const z = lim(($("tzoom") ? +$("tzoom").value : 1.06) || 1.06, 1.0, 1.4);
  const sw = 1280 / z, sh = 720 / z;
  const sx = (1280 - sw) / 2, sy = (720 - sh) / 2;
  return { sx, sy, sw, sh, toX: (px) => BX + ((px - sx) / sw) * BW, toY: (py) => BY + ((py - sy) / sh) * BH, sc: BW / sw };
}

/* ================= the screen: slide, question card, results ================= */
function drawQuiz() {
  const q = L.q; ctx.fillStyle = "rgba(8,14,34,.88)"; ctx.fillRect(BX, BY, BW, BH);
  const cx = BX + 22, cy = BY + 18, cw = BW - 44; ctx.fillStyle = "#ffffff"; rr(ctx, cx, cy, cw, BH - 36, 16); ctx.fill();
  ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.fillStyle = "#6a7388"; ctx.font = `700 17px ${UIF}`; ctx.fillText(`QUESTION ${L.i + 1} OF ${L.n}`, cx + 24, cy + 18);
  ctx.fillStyle = "#14213d"; ctx.font = `700 26px ${UIF}`; const ql = wrap(ctx, q.question, cw - 48).slice(0, 3); ql.forEach((ln, k) => ctx.fillText(ln, cx + 24, cy + 48 + k * 34));
  const oy = cy + 56 + ql.length * 34 + 10, oh = 54, gap = 11; L.opt = [];
  q.options.forEach((txt, k) => {
    const y = oy + k * (oh + gap), wrong = L.wrong.includes(k), right = L.revealed && k === q.answer, hov = L.state === "answering" && L.hover === k && !wrong;
    ctx.fillStyle = right ? "#d4f3dc" : wrong ? "#fbdcdc" : hov ? "#e6eeff" : "#f3f5fa"; rr(ctx, cx + 24, y, cw - 48, oh, 11); ctx.fill();
    ctx.strokeStyle = right ? "#2e9d4f" : wrong ? "#d34c4c" : hov ? "#4a76e8" : "#d5dbe8"; ctx.lineWidth = 2.5; ctx.stroke();
    ctx.fillStyle = right ? "#2e9d4f" : wrong ? "#d34c4c" : "#2b3a67"; ctx.beginPath(); ctx.arc(cx + 56, y + oh / 2, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#fff"; ctx.font = `700 18px ${UIF}`; ctx.textAlign = "center"; ctx.fillText("ABCD"[k], cx + 56, y + oh / 2 - 11); ctx.textAlign = "left";
    ctx.fillStyle = "#14213d"; ctx.font = `500 22px ${UIF}`; let tt = txt; while (ctx.measureText(tt).width > cw - 130 && tt.length > 4) tt = tt.slice(0, -2); ctx.fillText(tt === txt ? tt : tt + "…", cx + 86, y + oh / 2 - 13);
    L.opt[k] = { x: cx + 24, y, w: cw - 48, h: oh };
  });
}
function drawResult() {
  ctx.fillStyle = "#f7f3ea"; ctx.fillRect(BX, BY, BW, BH); ctx.textAlign = "center"; ctx.textBaseline = "middle";
  ctx.fillStyle = "#2b3a67"; ctx.font = `800 44px ${UIF}`; ctx.fillText("Lesson complete! 🎉", BX + BW / 2, BY + BH / 2 - 58);
  ctx.fillStyle = "#14213d"; ctx.font = `600 27px ${UIF}`; ctx.fillText(`You answered ${L.score} of ${L.n} questions correctly`, BX + BW / 2, BY + BH / 2 + 4); ctx.fillText("on the first try.", BX + BW / 2, BY + BH / 2 + 40);
  ctx.fillStyle = "#6a7388"; ctx.font = `500 21px ${UIF}`; ctx.fillText("Press “Generate & Start lesson video” to play again.", BX + BW / 2, BY + BH / 2 + 96); ctx.textAlign = "left";
}
function caption(text, big) {
  const x = BX, y = BY + BH + 14, w = BW, h = CH - y - 14, fb = L.fb && ["answering", "feedback"].includes(L.state) ? L.fb : null;
  ctx.fillStyle = fb ? (fb.ok ? "rgba(46,157,79,.32)" : "rgba(211,76,76,.32)") : "rgba(255,255,255,.08)"; rr(ctx, x, y, w, h, 14); ctx.fill();
  if (fb) { ctx.strokeStyle = fb.ok ? "#43c46a" : "#e46464"; ctx.lineWidth = 3; ctx.stroke(); }
  ctx.textBaseline = "top"; ctx.textAlign = "left"; ctx.fillStyle = "#f2f5fc";
  const fs = fb ? 26 : big ? 25 : 23, t = (fb ? (fb.ok ? "✔  " : "✖  ") : "") + text; ctx.font = `${big || fb ? 700 : 500} ${fs}px ${UIF}`;
  wrap(ctx, t, w - 44).slice(0, 4).forEach((ln, k) => ctx.fillText(ln, x + 22, y + 16 + k * (fs + 9)));
  if (L.n && L.state !== "idle") { ctx.font = `700 16px ${UIF}`; ctx.fillStyle = "#c8a24a"; ctx.textAlign = "right"; ctx.fillText(`Slide ${Math.min(L.i + 1, L.n)} of ${L.n}`, x + w - 18, y + h - 28); ctx.textAlign = "left"; }
}
function drawScene(open, amp, t) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const bg = ctx.createLinearGradient(0, 0, 0, CH); bg.addColorStop(0, "#1b2a49"); bg.addColorStop(1, "#0d1730"); ctx.fillStyle = bg; ctx.fillRect(0, 0, CW, CH);
  ctx.strokeStyle = "rgba(245,237,230,.2)"; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(26, 708); ctx.lineTo(1254, 708); ctx.stroke();

  const wi = L.state === "teaching" ? wpIndex() : -1, w = wi >= 0 && L.wps[L.i] ? L.wps[L.i][wi] : null;
  const view = slideView();

  ctx.save(); ctx.beginPath(); ctx.rect(BX, BY, BW, BH); ctx.clip();
  const sl = L.canv[Math.min(L.i, L.canv.length - 1)];
  if (sl) ctx.drawImage(sl, view.sx, view.sy, view.sw, view.sh, BX, BY, BW, BH);
  else { ctx.fillStyle = "#f7f3ea"; ctx.fillRect(BX, BY, BW, BH); }
  let activeTarget = null;
  if (w && w.kind !== "image") {
    const p = pointerAt(w, L.pf), ln = p.line;
    const hx = view.toX(ln.x - 8), hy = view.toY(ln.y - 2), hw = (ln.w + 16) * view.sc, hh = (ln.h + 4) * view.sc;
    ctx.fillStyle = "rgba(255,225,110,.22)"; rr(ctx, hx, hy, hw, hh, 6); ctx.fill();
    ctx.strokeStyle = "#ffd54a"; ctx.lineWidth = 2.5; ctx.stroke();
    const tx = view.toX(p.x), ty = view.toY(p.y);
    laserPos.x += (tx - laserPos.x) * 0.25; laserPos.y += (ty - laserPos.y) * 0.25;
    activeTarget = laserPos;
  } else if (w && w.kind === "image") {
    const tx = view.toX(w.x + w.w * 0.5), ty = view.toY(w.y + w.h * 0.5);
    laserPos.x += (tx - laserPos.x) * 0.2; laserPos.y += (ty - laserPos.y) * 0.2;
    const hx = view.toX(w.x - 4), hy = view.toY(w.y - 4), hw = (w.w + 8) * view.sc, hh = (w.h + 8) * view.sc;
    ctx.strokeStyle = "#ffd54a"; ctx.lineWidth = 3; rr(ctx, hx, hy, hw, hh, 10); ctx.stroke();
    activeTarget = laserPos;
  }
  if (["asking", "answering", "feedback"].includes(L.state) && L.q) drawQuiz();
  if (L.state === "done") drawResult();
  ctx.restore(); ctx.strokeStyle = "#c8a24a"; ctx.lineWidth = 6; ctx.strokeRect(BX - 3, BY - 3, BW + 6, BH + 6);

  let cap = "Choose any teacher face above, then press “Generate & Start lesson video”.";
  if (L.state === "loading") cap = "Preparing the lesson…";
  else if (L.state === "teaching") cap = L.parts[L.part] || "";
  else if (L.state === "asking") cap = "Listen to the question…";
  else if (L.state === "answering") cap = (L.fb ? L.fb.text : "Click the correct answer to go on to the next slide.");
  else if (L.state === "feedback") cap = L.fb ? L.fb.text : "";
  else if (L.state === "done") cap = "Well done! You finished all the slides.";
  caption(cap, L.state === "teaching");
  const wandTip = drawHumanPresenter(open, amp, t, activeTarget);

  // Laser beam from the pointer wand in her hand straight to the active word/line
  if (L.state === "teaching" && activeTarget && wandTip) {
    ctx.save();
    ctx.strokeStyle = "rgba(255, 60, 60, 0.48)"; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.moveTo(wandTip.x, wandTip.y); ctx.lineTo(activeTarget.x, activeTarget.y); ctx.stroke();
    const gr = ctx.createRadialGradient(activeTarget.x, activeTarget.y, 0, activeTarget.x, activeTarget.y, 13);
    gr.addColorStop(0, "rgba(255, 70, 70, 0.96)"); gr.addColorStop(1, "rgba(255, 70, 70, 0)");
    ctx.fillStyle = gr; ctx.beginPath(); ctx.arc(activeTarget.x, activeTarget.y, 13, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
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
  const share = L.reads[k] && L.parts[k] ? lim(L.reads[k] / L.parts[k].length, 0.05, 1) : 1; L.pf = lim(L.frac / share, 0, 1);
}
function frame() {
  const t = performance.now() / 1000; let open = 0;
  if (audioOn && an) { const { rms, h } = analyse(); peak = Math.max(peak * 0.996, rms, 0.04); const a = rms < 0.015 ? 0 : lim((rms / peak - 0.15) * 1.5, 0, 1); sm += (a - sm) * (a > sm ? 0.55 : 0.3); hi += (h - hi) * 0.2; gs = gs * 0.94 + sm * 0.06; open = sm; }
  else { sm *= 0.7; gs *= 0.95; }
  if (L.state === "teaching") updateReading();
  drawScene(open, open, t); requestAnimationFrame(frame);
}
function speak(url, text) {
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
  const vg = voiceGender(), key = $("tone").value + "|" + vg + "|" + $("lang").value + "|" + text;
  if (!ttsCache.has(key)) ttsCache.set(key, fetch("/tts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, tone: $("tone").value, language: $("lang").value, voice_gender: vg }) })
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
  const narr = L.parts.join(" "), nextS = L.lesson.slides[i + 1], urlP = tts(narr);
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
  if (!window.Studio) return;
  if (!window.Studio.lessonData().slides.length) { msg.textContent = "Generate the slides first."; msg.className = "err"; return; }
  $("tplay").disabled = true; L.state = "loading"; msg.textContent = "Loading all slide images and preparing the lesson…";
  try {
    if (window.Studio.waitForImages) await window.Studio.waitForImages();
    if (my !== runId) return;
    const data = window.Studio.lessonData();
    await buildSlides(data);
    L.lesson = await window.Studio.fetchLesson(); if (my !== runId) return;
    L.score = 0; L.n = data.slides.length; setupAudio(); await ac.resume(); startRec(); msg.textContent = ""; $("tplay").textContent = "↺ Restart lesson video";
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

buildFaceGalleries();
window.Teacher = { refresh, voiceGender };
requestAnimationFrame(frame);
})();
