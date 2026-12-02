(() => {
const $ = (id) => document.getElementById(id);
const cv = $("tvCanvas"), ctx = cv.getContext("2d");
const textLayer = $("tvTextLayer"), interimEl = $("tvInterim"), statusEl = $("sbStatus");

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
let fontSize = 28;
const history = [];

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

$("undoBtn").onclick = () => {
  if (!history.length) return;
  ctx.putImageData(history.pop(), 0, 0);
};
$("clearDrawBtn").onclick = () => {
  pushHistory();
  ctx.clearRect(0, 0, cv.width, cv.height);
  statusEl.textContent = "Cleared board drawings";
};

function pt(ev) {
  const r = cv.getBoundingClientRect();
  return { x: ((ev.clientX - r.left) * cv.width) / r.width, y: ((ev.clientY - r.top) * cv.height) / r.height };
}

cv.addEventListener("pointerdown", (ev) => {
  ev.preventDefault();
  try { cv.setPointerCapture(ev.pointerId); } catch (_) {}
  pushHistory();
  drawing = true;
  lastPt = pt(ev);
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

const stopDraw = () => { drawing = false; lastPt = null; };
cv.addEventListener("pointerup", stopDraw);
cv.addEventListener("pointercancel", stopDraw);

/* ================= Text Size & Board Text ================= */
$("txtUp").onclick = () => { fontSize = Math.min(54, fontSize + 4); textLayer.style.fontSize = fontSize + "px"; };
$("txtDown").onclick = () => { fontSize = Math.max(16, fontSize - 4); textLayer.style.fontSize = fontSize + "px"; };
$("clearTxtBtn").onclick = () => { textLayer.textContent = ""; interimEl.hidden = true; };
let textEditMode = false;
$("editTxtBtn").onclick = () => {
  textEditMode = !textEditMode;
  $("editTxtBtn").classList.toggle("active", textEditMode);
  cv.style.pointerEvents = textEditMode ? "none" : "auto";
  if (textEditMode) textLayer.focus();
  statusEl.textContent = textEditMode ? "Text edit mode — type/edit text on screen" : "Pencil draw mode";
};

/* ================= Live Mic -> Text Directly on Smart TV Screen ================= */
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
    statusEl.textContent = "Speech recognition requires Chrome or Edge. You can still type directly on the screen!";
    textLayer.focus();
    return;
  }
  rec = new SpeechRec();
  rec.lang = $("micLang").value;
  rec.continuous = true;
  rec.interimResults = true;
  listening = true;
  $("micBtn").classList.add("listening");
  $("tvLed").classList.add("rec");
  statusEl.textContent = "Listening… speak clearly and watch your words appear on the Smart TV";

  rec.onresult = (ev) => {
    let interim = "";
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const tr = ev.results[i][0].transcript;
      if (ev.results[i].isFinal) {
        const cur = textLayer.textContent.trim();
        textLayer.textContent = (cur ? cur + " " : "") + tr.trim();
      } else {
        interim += tr;
      }
    }
    if (interim.trim()) {
      interimEl.textContent = "🎤 " + interim.trim();
      interimEl.hidden = false;
    } else {
      interimEl.hidden = true;
    }
  };
  rec.onerror = (ev) => {
    if (ev.error === "not-allowed") {
      statusEl.textContent = "Microphone permission blocked — allow mic access in your browser.";
      stopMic();
    } else {
      statusEl.textContent = "Mic notice: " + ev.error;
    }
  };
  rec.onend = () => {
    if (listening) {
      try { rec.start(); } catch (_) { stopMic(); }
    }
  };
  try { rec.start(); } catch (_) { stopMic(); }
}

$("micBtn").onclick = () => (listening ? stopMic() : startMic());
$("micLang").onchange = () => { if (listening) { stopMic(); startMic(); } };

/* ================= Save Smart TV Board PNG ================= */
$("saveBtn").onclick = () => {
  const out = document.createElement("canvas");
  out.width = cv.width; out.height = cv.height;
  const ox = out.getContext("2d");
  const bg = ox.createLinearGradient(0, 0, out.width, out.height);
  bg.addColorStop(0, "#162b4d"); bg.addColorStop(1, "#07101f");
  ox.fillStyle = bg; ox.fillRect(0, 0, out.width, out.height);
  const txt = textLayer.textContent.trim();
  if (txt) {
    ox.fillStyle = "#f6f9ff"; ox.font = `500 ${fontSize * 1.4}px "Segoe UI", sans-serif`; ox.textBaseline = "top";
    const maxW = out.width - 80;
    let y = 40;
    for (const para of txt.split("\n")) {
      let line = "";
      for (const word of para.split(" ")) {
        const t = line ? line + " " + word : word;
        if (ox.measureText(t).width > maxW && line) { ox.fillText(line, 40, y); y += fontSize * 2; line = word; }
        else line = t;
      }
      ox.fillText(line, 40, y); y += fontSize * 2;
    }
  }
  ox.drawImage(cv, 0, 0);
  const a = document.createElement("a");
  a.href = out.toDataURL("image/png");
  a.download = "classmitra-smartboard.png";
  a.click();
};

/* ================= Code Editor + Pencil-to-Code + C++/Java/Python/JS Runner ================= */
let codeOpen = false, lastStarter = STARTERS.python;
$("codeEdit").value = STARTERS.python;

$("codeBtn").onclick = () => {
  codeOpen = !codeOpen;
  $("codePanel").hidden = !codeOpen;
  $("tvFrame").classList.toggle("with-code", codeOpen);
  $("codeBtn").classList.toggle("active", codeOpen);
  statusEl.textContent = codeOpen
    ? "Code Editor open — type code OR write with the colorful pencil on the left and click Pencil → Code"
    : "Smart Board mode";
};

$("codeLang").onchange = () => {
  const lang = $("codeLang").value;
  if (!$("codeEdit").value.trim() || $("codeEdit").value === lastStarter) {
    $("codeEdit").value = STARTERS[lang] || "";
  }
  lastStarter = STARTERS[lang] || "";
};

$("codeEdit").addEventListener("keydown", (ev) => {
  if (ev.key === "Tab") {
    ev.preventDefault();
    const s = $("codeEdit").selectionStart, e = $("codeEdit").selectionEnd, v = $("codeEdit").value;
    $("codeEdit").value = v.slice(0, s) + "    " + v.slice(e);
    $("codeEdit").selectionStart = $("codeEdit").selectionEnd = s + 4;
  }
});

function boardImageForOcr() {
  // Composite dark navy background under pencil strokes so OCR sees high-contrast handwriting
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
  statusEl.textContent = `Reading your handwritten ${lang.toUpperCase()} code from the Smart TV board…`;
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
})();
