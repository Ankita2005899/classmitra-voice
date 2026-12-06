(() => {
const $ = (id) => document.getElementById(id);
const cv = $("tvCanvas"), ctx = cv.getContext("2d");
const titleEl = $("tvTitle"), cardsEl = $("tvCards"), manualEl = $("tvManualText"), interimEl = $("tvInterim"), statusEl = $("sbStatus");

const COLORS = [
  ["White Chalk", "#ffffff"],
  ["Gold Yellow", "#ffd54a"],
  ["Bright Orange", "#ff7a1a"],
  ["Coral Red", "#ff4f64"],
  ["Mint Green", "#43d97b"],
  ["Sky Blue", "#38bdf8"],
  ["Lavender", "#b78bfa"],
  ["Hot Pink", "#f472b6"],
];

const STARTERS = {
  python: `# Write Python here (or write with the pencil and click "Pencil -> Code")\nname = "ClassMitra"\nfor i in range(1, 4):\n    print(f"{i}. Hello from {name}!")\n`,
  java: `public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello from ClassMitra Java!");\n        for (int i = 1; i <= 3; i++) {\n            System.out.println("Step " + i);\n        }\n    }\n}\n`,
  cpp: `#include <iostream>\nusing namespace std;\n\nint main() {\n    cout << "Hello from ClassMitra C++!" << endl;\n    for (int i = 1; i <= 3; i++) {\n        cout << "Count: " << i << endl;\n    }\n    return 0;\n}\n`,
  c: `#include <stdio.h>\n\nint main() {\n    printf("Hello from ClassMitra C!\\n");\n    for (int i = 1; i <= 3; i++) {\n        printf("Item %d\\n", i);\n    }\n    return 0;\n}\n`,
  javascript: `const name = "ClassMitra";\nfor (let i = 1; i <= 3; i++) {\n  console.log(\`\${i}. Hello from \${name} JS!\`);\n}\n`,
};

let color = COLORS[0][1], brushSize = 4, erasing = false, drawing = false, lastPt = null;
let fontSize = 21, smartNotes = true, textEditMode = false, codeOpen = false, lastStarter = STARTERS.python;
const history = [];

const todayStr = () => new Date().toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
$("tvDateBadge").textContent = "📅 " + todayStr();

/* ================= Multi-Page Smart Slides ================= */
const makePage = () => ({
  subject: $("subjectSelect").value,
  title: "",
  cards: [], // { kind: "point"|"def"|"formula"|"imp", label, text, color }
  manual: "",
  diagramSrc: "",
  inkDataUrl: "",
  code: $("codeEdit").value || STARTERS.python,
  codeLang: $("codeLang").value || "python",
});

let pages = [makePage()], curIdx = 0;

function saveCurrentPage() {
  const p = pages[curIdx];
  if (!p) return;
  p.subject = $("subjectSelect").value;
  p.title = titleEl.textContent.trim();
  p.manual = manualEl.textContent;
  p.inkDataUrl = cv.toDataURL("image/png");
  p.code = $("codeEdit").value;
  p.codeLang = $("codeLang").value;
}

function renderCards(p) {
  cardsEl.innerHTML = "";
  p.cards.forEach((c) => {
    const d = document.createElement("div");
    d.className = "sb-card " + (c.kind || "point");
    if (c.kind === "point" && c.color) d.style.borderLeftColor = c.color;
    d.style.fontSize = (c.kind === "formula" ? Math.max(17, fontSize - 1) : fontSize) + "px";
    if (c.label) {
      const kw = document.createElement("span");
      kw.className = "kw";
      kw.style.color = c.color || "#38bdf8";
      kw.textContent = c.label + ":";
      d.append(kw);
    }
    d.append(document.createTextNode(c.text));
    cardsEl.append(d);
  });
}

function loadPage(idx) {
  curIdx = Math.max(0, Math.min(idx, pages.length - 1));
  const p = pages[curIdx];
  $("tvSubjectBadge").textContent = p.subject;
  $("tvSlideBadge").textContent = `Slide ${curIdx + 1}`;
  $("pageLabel").textContent = `Slide ${curIdx + 1} / ${pages.length}`;
  titleEl.textContent = p.title || "";
  manualEl.textContent = p.manual || "";
  renderCards(p);
  if (p.diagramSrc) {
    $("tvDiagramImg").src = p.diagramSrc;
    $("tvDiagramWrap").hidden = false;
    $("tvBodyGrid").classList.add("has-diagram");
  } else {
    $("tvDiagramImg").removeAttribute("src");
    $("tvDiagramWrap").hidden = true;
    $("tvBodyGrid").classList.remove("has-diagram");
  }
  ctx.clearRect(0, 0, cv.width, cv.height);
  if (p.inkDataUrl) {
    const im = new Image();
    im.onload = () => ctx.drawImage(im, 0, 0);
    im.src = p.inkDataUrl;
  }
  history.length = 0;
}

function goPage(idx) {
  saveCurrentPage();
  loadPage(idx);
}

function createNewPage(autoReason) {
  saveCurrentPage();
  pages.push(makePage());
  loadPage(pages.length - 1);
  if (autoReason) statusEl.textContent = `Board filled — automatically started Slide ${pages.length}`;
}

$("prevPageBtn").onclick = () => curIdx > 0 && goPage(curIdx - 1);
$("nextPageBtn").onclick = () => curIdx < pages.length - 1 && goPage(curIdx + 1);
$("newPageBtn").onclick = () => createNewPage(false);

function ensureSpaceOrNewPage() {
  const box = $("tvContent");
  if (box.scrollHeight > box.clientHeight - 10 && (pages[curIdx].cards.length > 0 || pages[curIdx].title)) {
    createNewPage(true);
  }
}

/* ================= Colorful Pencils & Drawing ================= */
const pencilBox = $("pencils");
COLORS.forEach(([name, hex], idx) => {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "swatch" + (idx === 0 ? " active" : "");
  b.style.background = hex;
  b.title = name;
  b.onclick = () => {
    color = hex; erasing = false; $("eraserBtn").classList.remove("active");
    if (textEditMode) $("editTxtBtn").click();
    pencilBox.querySelectorAll(".swatch").forEach((s) => s.classList.remove("active"));
    b.classList.add("active");
    statusEl.textContent = `Pencil: ${name}`;
  };
  pencilBox.append(b);
});

document.querySelectorAll(".sz-btn").forEach((b) => {
  b.onclick = () => {
    brushSize = +b.dataset.sz;
    document.querySelectorAll(".sz-btn").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
  };
});

$("eraserBtn").onclick = () => {
  erasing = !erasing;
  $("eraserBtn").classList.toggle("active", erasing);
  statusEl.textContent = erasing ? "Eraser active" : "Pencil active";
};

function pushHistory() {
  if (history.length >= 25) history.shift();
  history.push(ctx.getImageData(0, 0, cv.width, cv.height));
}
$("undoBtn").onclick = () => { if (history.length) ctx.putImageData(history.pop(), 0, 0); };
$("clearDrawBtn").onclick = () => { pushHistory(); ctx.clearRect(0, 0, cv.width, cv.height); saveCurrentPage(); };

function pt(ev) {
  const r = cv.getBoundingClientRect();
  return { x: ((ev.clientX - r.left) * cv.width) / r.width, y: ((ev.clientY - r.top) * cv.height) / r.height };
}
cv.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  try { cv.setPointerCapture(ev.pointerId); } catch (_) {}
  pushHistory();
  drawing = true; lastPt = pt(ev);
  ctx.save();
  ctx.globalCompositeOperation = erasing ? "destination-out" : "source-over";
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(lastPt.x, lastPt.y, (erasing ? brushSize * 2.4 : brushSize) / 2, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
});
cv.addEventListener("pointermove", (ev) => {
  if (!drawing || !lastPt) return;
  const p = pt(ev);
  ctx.save();
  ctx.globalCompositeOperation = erasing ? "destination-out" : "source-over";
  ctx.strokeStyle = color;
  ctx.lineWidth = erasing ? brushSize * 2.4 : brushSize;
  ctx.lineCap = "round"; ctx.lineJoin = "round";
  ctx.beginPath(); ctx.moveTo(lastPt.x, lastPt.y); ctx.lineTo(p.x, p.y); ctx.stroke();
  ctx.restore();
  lastPt = p;
});
const stopDraw = () => { if (drawing) { drawing = false; lastPt = null; saveCurrentPage(); } };
cv.addEventListener("pointerup", stopDraw);
cv.addEventListener("pointercancel", stopDraw);

/* ================= Subject Mode + Toolbar Text Controls ================= */
$("subjectSelect").onchange = () => {
  const subj = $("subjectSelect").value;
  pages[curIdx].subject = subj;
  $("tvSubjectBadge").textContent = subj;
  const codingMap = { Python: "python", Java: "java", "C++": "cpp", "DSA / Programming": "cpp" };
  const isCoding = subj in codingMap || subj === "C";
  $("codeBtn").classList.toggle("coding-ready", isCoding);
  if (codingMap[subj]) {
    $("codeLang").value = codingMap[subj];
    $("codeLang").onchange();
    if (!codeOpen) $("codeBtn").click();
  }
  statusEl.textContent = `Subject set to ${subj}`;
};

$("smartToggleBtn").onclick = () => {
  smartNotes = !smartNotes;
  $("smartToggleBtn").classList.toggle("active", smartNotes);
  $("smartToggleBtn").textContent = smartNotes ? "✨ Smart Notes: ON" : "✨ Smart Notes: OFF";
};

$("txtUp").onclick = () => { fontSize = Math.min(34, fontSize + 2); manualEl.style.fontSize = (fontSize + 2) + "px"; renderCards(pages[curIdx]); };
$("txtDown").onclick = () => { fontSize = Math.max(15, fontSize - 2); manualEl.style.fontSize = (fontSize + 2) + "px"; renderCards(pages[curIdx]); };
$("clearTxtBtn").onclick = () => {
  const p = pages[curIdx];
  p.title = ""; p.cards = []; p.manual = ""; p.diagramSrc = "";
  loadPage(curIdx);
};
$("editTxtBtn").onclick = () => {
  textEditMode = !textEditMode;
  $("editTxtBtn").classList.toggle("active", textEditMode);
  cv.style.pointerEvents = textEditMode ? "none" : "auto";
  if (textEditMode) manualEl.focus();
  statusEl.textContent = textEditMode ? "Text edit mode — click any title or note to type" : "Pencil draw mode";
};

/* ================= Live Mic -> Smart AI Colorful Notes + Auto Diagrams ================= */
async function applySmartSpeech(speech) {
  const subject = $("subjectSelect").value;
  if (!smartNotes) {
    const cur = manualEl.textContent.trim();
    manualEl.textContent = (cur ? cur + " " : "") + speech;
    saveCurrentPage();
    return;
  }
  statusEl.textContent = `Organizing "${speech.slice(0, 40)}…" for ${subject}…`;
  try {
    const r = await fetch("/smart_format", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speech, subject }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Format failed");
    if (d.title) {
      if (pages[curIdx].title && pages[curIdx].cards.length >= 2) createNewPage(true);
      pages[curIdx].title = d.title;
      titleEl.textContent = d.title;
    }
    const toAdd = [];
    (d.points || []).forEach((pt) => toAdd.push({ kind: "point", label: pt.label, text: pt.text, color: pt.color || "#38bdf8" }));
    if (d.definition) toAdd.push({ kind: "def", label: "Definition", text: d.definition, color: "#43d97b" });
    if (d.formula) toAdd.push({ kind: "formula", label: "Formula", text: d.formula, color: "#f472b6" });
    if (d.important) toAdd.push({ kind: "imp", label: "Key Fact", text: d.important, color: "#ff7a1a" });

    for (const item of toAdd) {
      pages[curIdx].cards.push(item);
      renderCards(pages[curIdx]);
      ensureSpaceOrNewPage();
    }
    renderCards(pages[curIdx]);
    if (d.diagram_prompt) {
      fetch(`/image?style=2d&n=${curIdx}&q=${encodeURIComponent(d.diagram_prompt.slice(0, 70))}&p=${encodeURIComponent(d.diagram_prompt)}`)
        .then((res) => res.json())
        .then((img) => {
          if (!img.url) return;
          pages[curIdx].diagramSrc = img.url;
          $("tvDiagramImg").src = img.url;
          $("tvDiagramWrap").hidden = false;
          $("tvBodyGrid").classList.add("has-diagram");
        })
        .catch(() => {});
    }
    statusEl.textContent = "Listening… smart notes updated on board";
  } catch (e) {
    const cur = manualEl.textContent.trim();
    manualEl.textContent = (cur ? cur + " " : "") + speech;
    saveCurrentPage();
  }
}

const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
let rec = null, listening = false;
function stopMic() {
  listening = false;
  if (rec) { try { rec.onend = null; rec.stop(); } catch (_) {} rec = null; }
  $("micBtn").classList.remove("listening");
  $("tvLed").classList.remove("rec");
  interimEl.hidden = true;
  statusEl.textContent = "Mic stopped";
}
function startMic() {
  if (!SpeechRec) {
    statusEl.textContent = "Speech recognition requires Chrome or Edge. Click ⌨️ Type to write directly.";
    return;
  }
  rec = new SpeechRec();
  rec.lang = $("micLang").value;
  rec.continuous = true;
  rec.interimResults = true;
  listening = true;
  $("micBtn").classList.add("listening");
  $("tvLed").classList.add("rec");
  statusEl.textContent = "Listening… speak naturally and watch clean notes appear";

  rec.onresult = (ev) => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const tr = ev.results[i][0].transcript.trim();
      if (ev.results[i].isFinal && tr) applySmartSpeech(tr);
      else interim += tr + " ";
    }
    if (interim.trim()) { interimEl.textContent = "🎤 " + interim.trim(); interimEl.hidden = false; }
    else interimEl.hidden = true;
  };
  rec.onerror = (ev) => {
    if (ev.error === "not-allowed") { statusEl.textContent = "Microphone permission blocked."; stopMic(); }
    else statusEl.textContent = "Mic notice: " + ev.error;
  };
  rec.onend = () => { if (listening) { try { rec.start(); } catch (_) { stopMic(); } } };
  try { rec.start(); } catch (_) { stopMic(); }
}
$("micBtn").onclick = () => (listening ? stopMic() : startMic());
$("micLang").onchange = () => { if (listening) { stopMic(); startMic(); } };

/* ================= Download All Smart TV Slides (ZIP) ================= */
$("dlSlidesBtn").onclick = async () => {
  saveCurrentPage();
  const btn = $("dlSlidesBtn"), old = btn.textContent;
  btn.disabled = true; btn.textContent = "Preparing ZIP…";
  const prevIdx = curIdx;
  try {
    const zip = new JSZip(), folder = zip.folder("classmitra-smartboard");
    const board = $("tvBoardWrap");
    interimEl.hidden = true;
    for (let i = 0; i < pages.length; i++) {
      loadPage(i);
      await new Promise((r) => setTimeout(r, 80));
      const canvas = await html2canvas(board, { scale: 1.5, useCORS: true, backgroundColor: "#0b1629" });
      folder.file(`smart-slide-${i + 1}.png`, await new Promise((r) => canvas.toBlob(r, "image/png")));
    }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await zip.generateAsync({ type: "blob" }));
    a.download = "classmitra-smartboard-slides.zip";
    a.click();
    statusEl.textContent = `Downloaded ${pages.length} slide(s)!`;
  } catch (e) {
    statusEl.textContent = "Slide download failed: " + e.message;
  } finally {
    loadPage(prevIdx);
    btn.disabled = false; btn.textContent = old;
  }
};

/* ================= Code Editor + Line Numbers + Pencil OCR + Runner ================= */
function syncLineNumbers() {
  const n = Math.max(1, $("codeEdit").value.split("\n").length);
  $("codeLines").textContent = Array.from({ length: n }, (_, i) => i + 1).join("\n");
  $("codeLines").scrollTop = $("codeEdit").scrollTop;
}
$("codeEdit").value = STARTERS.python;
syncLineNumbers();
$("codeEdit").addEventListener("input", syncLineNumbers);
$("codeEdit").addEventListener("scroll", () => { $("codeLines").scrollTop = $("codeEdit").scrollTop; });

$("codeBtn").onclick = () => {
  codeOpen = !codeOpen;
  $("codePanel").hidden = !codeOpen;
  $("tvFrame").classList.toggle("with-code", codeOpen);
  $("codeBtn").classList.toggle("active", codeOpen);
  statusEl.textContent = codeOpen
    ? "Code Editor open — type code OR write with the colorful pencil and click Pencil → Code"
    : "Smart Board mode";
};

$("codeLang").onchange = () => {
  const lang = $("codeLang").value;
  if (!$("codeEdit").value.trim() || $("codeEdit").value === lastStarter) {
    $("codeEdit").value = STARTERS[lang] || "";
    syncLineNumbers();
  }
  lastStarter = STARTERS[lang] || "";
};

$("codeEdit").addEventListener("keydown", (ev) => {
  if (ev.key === "Tab") {
    ev.preventDefault();
    const s = $("codeEdit").selectionStart, e = $("codeEdit").selectionEnd, v = $("codeEdit").value;
    $("codeEdit").value = v.slice(0, s) + "    " + v.slice(e);
    $("codeEdit").selectionStart = $("codeEdit").selectionEnd = s + 4;
    syncLineNumbers();
  }
});

function boardImageForOcr() {
  const tmp = document.createElement("canvas");
  tmp.width = cv.width; tmp.height = cv.height;
  const tx = tmp.getContext("2d");
  tx.fillStyle = "#0b1629"; tx.fillRect(0, 0, tmp.width, tmp.height);
  tx.drawImage(cv, 0, 0);
  return tmp.toDataURL("image/png");
}

async function readPencilCode() {
  const lang = $("codeLang").value;
  $("ocrBtn").disabled = $("ocrRunBtn").disabled = true;
  statusEl.textContent = `Reading your handwritten ${lang.toUpperCase()} code…`;
  try {
    const r = await fetch("/ocr_code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ image: boardImageForOcr(), language: lang }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Could not read handwritten code");
    if (!d.code) throw new Error("No handwritten code detected on the board.");
    $("codeEdit").value = d.code;
    syncLineNumbers();
    statusEl.textContent = "Converted pencil writing into code!";
    return true;
  } catch (e) {
    $("codeOut").className = "code-out err";
    $("codeOut").textContent = e.message;
    statusEl.textContent = e.message;
    return false;
  } finally {
    $("ocrBtn").disabled = $("ocrRunBtn").disabled = false;
  }
}

async function runEditorCode() {
  const lang = $("codeLang").value, code = $("codeEdit").value, stdin = $("codeStdin").value;
  $("runBtn").disabled = true;
  $("codeOut").className = "code-out";
  $("codeOut").textContent = `Running ${lang.toUpperCase()}…`;
  $("codeEngine").textContent = "";
  try {
    const r = await fetch("/run_code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ language: lang, code, stdin }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Execution failed");
    $("codeEngine").textContent = d.engine || "";
    const hasErr = Boolean(d.stderr && !d.stdout) || d.code !== 0;
    $("codeOut").className = "code-out" + (hasErr ? " err" : "");
    const parts = [];
    if (d.stdout) parts.push(d.stdout);
    if (d.stderr) parts.push(d.stderr);
    $("codeOut").textContent = parts.join("\n").trim() || "(Program finished with no output)";
    statusEl.textContent = `Executed ${lang.toUpperCase()} code`;
  } catch (e) {
    $("codeOut").className = "code-out err";
    $("codeOut").textContent = e.message;
  } finally {
    $("runBtn").disabled = false;
  }
}

$("ocrBtn").onclick = () => readPencilCode();
$("ocrRunBtn").onclick = async () => { if (await readPencilCode()) await runEditorCode(); };
$("runBtn").onclick = () => runEditorCode();

/* ================= Voice Explainer for Board Text + Code (Range, Tone, Depth) ================= */
$("exScope").onchange = () => {
  $("rangeControls").hidden = $("exScope").value !== "range";
};

$("exMicBtn").onclick = async () => {
  saveCurrentPage();
  const p = pages[curIdx];
  const textItems = [];
  if (p.title) textItems.push("Topic: " + p.title);
  p.cards.forEach((c) => textItems.push((c.label ? c.label + ": " : "") + c.text));
  if (p.manual && p.manual.trim()) textItems.push(p.manual.trim());

  const btn = $("exMicBtn");
  btn.disabled = true; btn.textContent = "🎙️ Preparing…";
  $("exScript").hidden = true;
  try {
    const r = await fetch("/explain_board", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subject: p.subject,
        language: $("exLang").value,
        tone: $("exTone").value,
        depth: $("exDepth").value,
        range_mode: $("exScope").value,
        from_idx: +$("rangeFrom").value || 1,
        to_idx: +$("rangeTo").value || 999,
        text_items: textItems,
        code: $("codeEdit").value,
        code_lang: $("codeLang").value,
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || "Explanation failed");
    $("exScript").textContent = d.script;
    $("exScript").hidden = false;
    $("exAudio").src = d.audio_url;
    $("exAudio").hidden = false;
    await $("exAudio").play();
    statusEl.textContent = "Explaining current slide aloud!";
  } catch (e) {
    $("exScript").textContent = e.message;
    $("exScript").hidden = false;
  } finally {
    btn.disabled = false; btn.textContent = "🎙️ Explain Now";
  }
};

loadPage(0);
})();
