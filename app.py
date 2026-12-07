import os, io, re, sys, uuid, time, glob, shutil, asyncio, json, base64, tempfile, threading, subprocess, urllib.request, urllib.parse, urllib.error
from flask import Flask, render_template, request, jsonify, send_file
from dotenv import load_dotenv
from google import genai
from google.genai import types, errors
import edge_tts

load_dotenv()
app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 40 * 1024 * 1024

AUDIO_DIR = os.path.join(app.static_folder, "audio")
os.makedirs(AUDIO_DIR, exist_ok=True)

client = genai.Client(api_key=os.getenv("GEMINI_API_KEY"))
MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
MAX_CHARS = 8000

# tone -> (persona instruction, english voice, hindi voice)
TONES = {
    "teacher": (
        "a warm, patient school teacher. Explain step by step, give one simple example, end with a one-line recap.",
        "en-IN-NeerjaNeural", "hi-IN-SwaraNeural"),
    "principal": (
        "a respectful school principal addressing the students: calm, confident and encouraging. Explain clearly, then close with one motivating line.",
        "en-IN-PrabhatNeural", "hi-IN-MadhurNeural"),
    "scientist": (
        "an enthusiastic scientist. Explain using evidence, a simple experiment or observation, and curiosity.",
        "en-IN-NeerjaNeural", "hi-IN-SwaraNeural"),
    "farmer": (
        "a wise, down-to-earth village farmer. Explain using farming, soil, seasons, crops and rural life examples.",
        "en-IN-PrabhatNeural", "hi-IN-MadhurNeural"),
    "cricketer": (
        "an energetic cricketer and commentator. Explain using cricket analogies: batting, bowling, field, match pressure.",
        "en-IN-PrabhatNeural", "hi-IN-MadhurNeural"),
    "shopkeeper": (
        "a friendly neighbourhood shopkeeper. Explain using everyday buying, selling, profit and bargaining examples.",
        "en-IN-NeerjaNeural", "hi-IN-SwaraNeural"),
    "storyteller": (
        "a grandparent telling a short story. Explain the idea through a tiny story with a moral.",
        "en-IN-NeerjaNeural", "hi-IN-SwaraNeural"),
}
LANGS = {"english": "English", "hindi": "Hindi (Devanagari script)"}
VOICE_BY_GENDER = {
    "female": ("en-IN-NeerjaNeural", "hi-IN-SwaraNeural"),
    "male": ("en-IN-PrabhatNeural", "hi-IN-MadhurNeural"),
}


def pick_voice(tone, lang, gender=None):
    pair = VOICE_BY_GENDER.get(str(gender or "").lower())
    if pair:
        return pair[0] if lang == "english" else pair[1]
    return TONES[tone][1] if lang == "english" else TONES[tone][2]


FALLBACK_MODELS = [m.strip() for m in os.getenv("GEMINI_FALLBACK_MODELS", "gemini-3.5-flash,gemini-flash-latest").split(",") if m.strip()]


def gemini_call(**kw):
    """Gemini with patience: retries when Google is busy (503/500/504/429) and then tries backup models."""
    kw.pop("model", None)
    models, last = [MODEL] + [m for m in FALLBACK_MODELS if m != MODEL], None
    for mi, m in enumerate(models):
        for attempt in range(3 if mi == 0 else 2):
            try:
                return client.models.generate_content(model=m, **kw)
            except errors.APIError as e:
                last = e
                if e.code in (500, 502, 503, 504):
                    app.logger.warning("Gemini %s busy (%s), retry %d", m, e.code, attempt + 1)
                    time.sleep(1.5 * (attempt + 1)); continue
                if e.code in (404, 429):              # unknown model for this key / quota: go to the next model
                    break
                raise
    raise last


def cleanup_old_audio(max_age=3600):
    for f in glob.glob(os.path.join(AUDIO_DIR, "*.mp3")):
        if time.time() - os.path.getmtime(f) > max_age:
            os.remove(f)


def make_script(text, tone, lang):
    persona = TONES[tone][0]
    system = (
        f"You are {persona} Re-explain the user's text in your own voice, in {LANGS[lang]}. "
        "Keep the facts correct. Keep it under 150 words. "
        "Output plain spoken text only: no markdown, no bullet points, no emojis, no stage directions."
    )
    resp = gemini_call(
        model=MODEL, contents=text,
        config=types.GenerateContentConfig(system_instruction=system, max_output_tokens=2048),
    )
    return (resp.text or "").strip()


async def make_audio(script, voice, path):
    await edge_tts.Communicate(script, voice).save(path)


def gtts_fallback(script, lang, path):
    """Backup voice (Google Translate TTS, no key) when the Microsoft voice service refuses us."""
    from gtts import gTTS
    gTTS(script, lang="hi" if lang == "hindi" else "en", tld="co.in").save(path)


def make_audio_retry(script, voice, path, lang="english"):
    last = None
    for _ in range(2):
        try:
            asyncio.run(make_audio(script, voice, path))
            if os.path.exists(path) and os.path.getsize(path) > 500:
                return
            last = RuntimeError("the voice service returned an empty file")
        except Exception as e:
            last = e
        time.sleep(1)
    app.logger.warning("edge-tts failed (%s); using the backup voice", last)
    try:
        gtts_fallback(script, lang, path)
        if os.path.exists(path) and os.path.getsize(path) > 500:
            return
    except Exception as e:
        raise RuntimeError("Microsoft voice: %s | backup voice: %s" % (str(last)[:90], str(e)[:90]))
    raise last


@app.route("/")
def index():
    return render_template("studio.html", tones=list(TONES.keys()))


@app.route("/generate", methods=["POST"])
def generate():
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    tone = data.get("tone", "teacher")
    lang = data.get("language", "english")

    if not text:
        return jsonify(error="Please enter some text."), 400
    if len(text) > MAX_CHARS:
        return jsonify(error=f"Text is too long. Keep it under {MAX_CHARS} characters."), 400
    if tone not in TONES or lang not in LANGS:
        return jsonify(error="Invalid tone or language."), 400

    try:
        script = text if data.get("raw") else make_script(text, tone, lang)
        script = re.sub(r"[*_#`>~|]+", " ", script).strip()
        if not script:                      # the AI returned nothing: speak the user's own text instead
            script = text
        voice = pick_voice(tone, lang, data.get("voice_gender"))
        cleanup_old_audio()
        name = f"{uuid.uuid4().hex}.mp3"
        make_audio_retry(script, voice, os.path.join(AUDIO_DIR, name), lang)
        return jsonify(script=script, audio_url=f"/static/audio/{name}")
    except errors.APIError as e:
        return api_error_response(e)
    except Exception as e:
        app.logger.exception(e)
        return jsonify(error="Voice/AI problem (%s): %s" % (type(e).__name__, str(e)[:160])), 500


def api_error_response(e):
    msg = str(getattr(e, "message", "") or e)
    key = os.getenv("GEMINI_API_KEY", "").strip()
    if key:
        msg = msg.replace(key, "***")
    app.logger.warning("Gemini API error %s: %s", getattr(e, "code", "?"), msg)
    if e.code == 429:
        return jsonify(error="Free limit reached. Wait a minute and try again."), 429
    if e.code == 404:
        return jsonify(error="Model not available. Change GEMINI_MODEL in .env."), 500
    return jsonify(error="Gemini says (%s): %s" % (e.code, msg[:220])), 500


IMG_KEYS = ("cover", "key_points", "advantages", "disadvantages", "applications", "example")


def _img_item(v):
    if isinstance(v, str):
        v = {"query": v}
    v = v if isinstance(v, dict) else {}
    return {"query": str(v.get("query") or "").strip()[:60], "prompt": str(v.get("prompt") or "").strip()[:300],
            "emoji": str(v.get("emoji") or "").strip()[:8]}


@app.route("/analyze", methods=["POST"])
def analyze():
    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    lang = data.get("language", "english")
    if not text:
        return jsonify(error="Please enter some text."), 400
    if len(text) > MAX_CHARS:
        return jsonify(error=f"Text is too long. Keep it under {MAX_CHARS} characters."), 400
    if lang not in LANGS:
        lang = "english"

    system = (
        "Analyse the user's text for a student slide deck. Write in " + LANGS[lang] + ". "
        "Return ONLY JSON with these keys: "
        '"title" (string, max 8 words), '
        '"context" (string, 2-5 English words naming the subject field, e.g. \"Java programming language\"), '
        '"important_line" (string, one-sentence definition or core idea of the concept), '
        '"key_points" (list), "advantages" (list), "disadvantages" (list), '
        '"applications" (list), "example" (string). '
        "Every list item: max 14 words, starting with one fitting emoji. "
        "Also add \"images\": an object with keys cover, key_points, advantages, disadvantages, applications, example. "
        "CRITICAL: Every slide key MUST have its OWN DIFFERENT, UNIQUE query and prompt matching THAT specific section's content (never reuse the same image prompt across slides!). "
        "Each value is an object {\"query\": ..., \"prompt\": ..., \"emoji\": ...}. "
        "query = 2-4 English words for ONE concrete subject for that slide. "
        "prompt = ONE English sentence (max 30 words) describing ONE simple, clean, uncluttered visual scene with ONE main subject (or at most two clearly separated subjects) and accurate anatomy: "
        "name the concrete objects, setting and action. Avoid cluttered crowds or merged animals. For abstract or technical topics show a friendly everyday scene (people, devices, tools), never an abstract concept. "
        "Every query and prompt must LITERALLY show the subject of that slide in its own field. NEVER use metaphors, symbols or puns "
        "(no hourglass for 'slow', no coffee for 'Java'): for technology show developers, laptops, servers, network cables; "
        "for science show the real equipment, organ or process; for business show offices, shops, folders. "
        "NEVER include signs, banners, labels, posters, book covers, charts, screens with writing, text, letters, numbers or logos in the picture. "
        "emoji = ONE emoji that best represents that slide. "
        "Max 5 items per list. If the text does not support a section, use an empty list or empty string. "
        "Do not invent facts that are not supported by the text or common knowledge."
    )
    try:
        resp = gemini_call(
            model=MODEL, contents=text,
            config=types.GenerateContentConfig(
                system_instruction=system, max_output_tokens=4096,
                response_mime_type="application/json"),
        )
        raw = (resp.text or "").strip().removeprefix("```json").removesuffix("```").strip()
        d = json.loads(raw)
    except errors.APIError as e:
        return api_error_response(e)
    except (json.JSONDecodeError, ValueError):
        return jsonify(error="Could not read the AI result. Please try again."), 500
    except Exception as e:
        app.logger.exception(e)
        return jsonify(error="Something went wrong. Please try again."), 500

    def lst(k):
        v = d.get(k) or []
        return [str(x).strip() for x in v if str(x).strip()][:5] if isinstance(v, list) else []

    title_v = str(d.get("title") or "").strip()
    ctx_v = str(d.get("context") or "").strip()[:60]
    imp_v = str(d.get("important_line") or "").strip()
    secs = {
        "cover": imp_v or title_v,
        "key_points": "; ".join(lst("key_points")[:2]),
        "advantages": "; ".join(lst("advantages")[:2]),
        "disadvantages": "; ".join(lst("disadvantages")[:2]),
        "applications": "; ".join(lst("applications")[:2]),
        "example": str(d.get("example") or "").strip(),
    }
    raw_imgs = d.get("images") or {}
    imgs_out, seen_p = {}, set()
    for k in IMG_KEYS:
        item = _img_item(raw_imgs.get(k))
        sec_txt = re.sub(r"[^\w\s,.-]", "", secs.get(k) or "").strip()
        if not item["prompt"] or item["prompt"] in seen_p:
            item["prompt"] = (f"{ctx_v} {k.replace('_', ' ')}: {sec_txt[:180]}" if sec_txt else f"{ctx_v} {k.replace('_', ' ')}").strip()
        if not item["query"] or item["query"] in seen_p:
            words = [w for w in re.split(r"\s+", sec_txt) if len(w) > 2][:4]
            item["query"] = (" ".join(words) or f"{title_v} {k.replace('_', ' ')}").strip()[:60]
        seen_p.add(item["prompt"])
        seen_p.add(item["query"])
        imgs_out[k] = item

    return jsonify(
        title=title_v,
        context=ctx_v,
        important_line=imp_v,
        key_points=lst("key_points"), advantages=lst("advantages"),
        disadvantages=lst("disadvantages"), applications=lst("applications"),
        example=secs["example"],
        images=imgs_out,
    )




def clean_for_tts(text):
    return re.sub(r"[*_#`>~|]+", " ", str(text)).strip()


@app.route("/tts", methods=["POST"])
def tts():
    """One short piece of speech (a slide's narration or a question) in the chosen character's voice."""
    data = request.get_json(silent=True) or {}
    text = clean_for_tts((data.get("text") or ""))[:1500]
    tone, lang = data.get("tone", "teacher"), data.get("language", "english")
    if not text:
        return jsonify(error="Nothing to say."), 400
    if tone not in TONES or lang not in LANGS:
        tone, lang = "teacher", "english"
    try:
        voice = pick_voice(tone, lang, data.get("voice_gender"))
        cleanup_old_audio()
        name = f"{uuid.uuid4().hex}.mp3"
        make_audio_retry(text, voice, os.path.join(AUDIO_DIR, name), lang)
        return jsonify(audio_url=f"/static/audio/{name}")
    except Exception as e:
        app.logger.exception(e)
        return jsonify(error="Voice problem (%s): %s" % (type(e).__name__, str(e)[:160])), 500


@app.route("/lesson", methods=["POST"])
def lesson():
    """For every slide: what the teacher says about each point (in order) + one multiple-choice question."""
    import random
    data = request.get_json(silent=True) or {}
    points = data.get("points") or []
    tone, lang = data.get("tone", "teacher"), data.get("language", "english")
    if not points or not isinstance(points, list):
        return jsonify(error="There are no slides to teach."), 400
    if tone not in TONES or lang not in LANGS:
        tone, lang = "teacher", "english"
    outline = [{"slide": i + 1, "points": [{"n": j + 1, "type": p.get("kind", "point"), "text": str(p.get("text", ""))[:300]}
                                           for j, p in enumerate(sl)]} for i, sl in enumerate(points[:20])]
    system = (
        "You are " + TONES[tone][0] + " You are teaching a slide show to students, speaking in " + LANGS[lang] + ". "
        "The user sends a JSON list of slides; each slide has numbered points (type title, point or image). "
        'Return ONLY JSON: {"slides":[{"explain":[...],"question":"...","options":["...","...","...","..."],"answer":0,"hint":"..."}]}. '
        "Rules: exactly one entry per input slide, in order. The teacher reads each point aloud first (that is done for you), so "
        "explain = exactly one string per point of that slide, in the same order: ONE short spoken sentence (max 20 words) that explains the meaning "
        "of THAT point or gives a tiny example, without repeating its words. For an image point say what the picture shows. "
        "For a title point introduce the topic (the very first title of the first slide may greet the class). "
        "No markdown, no emojis, no stage directions. "
        "question = ONE multiple-choice question about what was taught on that slide only, answerable from the slide. "
        "options = exactly 4 short options (max 8 words each), only one correct. answer = index 0-3 of the correct option. "
        "hint = one short sentence that helps without giving the answer away."
    )
    try:
        resp = gemini_call(
            model=MODEL, contents=json.dumps(outline, ensure_ascii=False),
            config=types.GenerateContentConfig(system_instruction=system, max_output_tokens=8192, response_mime_type="application/json"))
        raw = (resp.text or "").strip().removeprefix("```json").removesuffix("```").strip()
        d = json.loads(raw)
    except errors.APIError as e:
        return api_error_response(e)
    except (json.JSONDecodeError, ValueError):
        return jsonify(error="Could not read the lesson from the AI. Please try again."), 500
    except Exception as e:
        app.logger.exception(e)
        return jsonify(error="Lesson problem (%s): %s" % (type(e).__name__, str(e)[:140])), 500
    out = []
    items = d.get("slides") if isinstance(d, dict) else d
    for i, sl in enumerate(outline):
        it = (items[i] if isinstance(items, list) and i < len(items) else {}) or {}
        ex = [clean_for_tts(p) for p in (it.get("explain") or it.get("parts") or [])]
        parts, reads = [], []
        for j, p in enumerate(sl["points"]):                      # the teacher READS the point, then adds a short explanation
            rd = "" if p.get("type") == "image" else re.sub(r"\s+", " ", clean_for_tts(p.get("text", ""))).strip()
            if rd and rd[-1] not in ".!?:;।":
                rd += "."
            e = ex[j] if j < len(ex) else ""
            parts.append((rd + " " + e).strip()); reads.append(len(rd))
        opts = [str(o).strip()[:90] for o in (it.get("options") or []) if str(o).strip()][:4]
        try:
            ans = int(it.get("answer", 0))
        except (TypeError, ValueError):
            ans = 0
        if len(opts) < 2 or not (0 <= ans < len(opts)):
            opts, ans = ["True", "False"], 0
            question = "Was this slide about: " + (sl["points"][0]["text"] if sl["points"] else "this topic") + "?"
        else:
            question = str(it.get("question") or "").strip()[:260] or "Which answer is correct?"
        order = list(range(len(opts))); random.shuffle(order)               # the right answer is not always in the same place
        out.append({"parts": parts, "reads": reads, "question": question, "options": [opts[k] for k in order],
                    "answer": order.index(ans), "hint": str(it.get("hint") or "").strip()[:200]})
    return jsonify(slides=out)


VALID_SCENES = {
    "pet_love", "pet_play", "protect_guard", "care_health", "cycle",
    "flow", "network", "nature_grow", "chart_up", "teamwork", "warning_fix",
    "science_lab", "space_cosmos", "code_build", "learn_book", "custom_illust",
}
VALID_MOODS = {"love", "joy", "energy", "flow", "alert", "nature", "sparkle"}


@app.route("/explain_clips", methods=["POST"])
def explain_clips():
    """Return expressive animation storyboards for each spoken point when Best Explanation mode is enabled."""
    data = request.get_json(silent=True) or {}
    slides = data.get("slides") or []
    topic = str(data.get("topic") or "").strip()[:120]
    if not slides or not isinstance(slides, list):
        return jsonify(error="No slides provided."), 400
    payload = {"topic": topic, "slides": [{"slide": i + 1, "points": [str(p)[:240] for p in (sl or [])[:10]]} for i, sl in enumerate(slides[:20])]}
    system = (
        "You are a visual animation director for a classroom explainer video. "
        "For EVERY spoken sentence in each slide, produce an EXACT visual storyboard directly illustrating THAT sentence's exact words and meaning. "
        'Return ONLY JSON: {"slides":[[{"scene":"...","label":"2-4 exact words","mood":"...","nodes":["emoji + exact word",...],"prompt":"exact 2D scene"}]]}. '
        "IMPORTANT RULE: Default to 'custom_illust' for almost ALL sentences so each spoken sentence gets an exact, high-quality custom 2D illustration generated specifically for THAT sentence's real meaning! "
        "Only use a diagram scene when the sentence LITERALLY describes that abstract diagram: "
        "cycle (3-stage repeating loop), flow (3-step input->process->output), network (connected nodes/servers), chart_up (rising bar chart/stats), "
        "science_lab (chemistry flask & atom), space_cosmos (planets & rocket), code_build (code editor & gear). "
        "For everything else (animals, people, instincts, history, geography, everyday life, examples, benefits, risks, objects), ALWAYS choose 'custom_illust'. "
        "Allowed mood values ONLY: love, joy, energy, flow, alert, nature, sparkle. "
        "label: 2-4 exact words summarizing THAT specific sentence (e.g. 'Loyal Companionship', 'Protective Instincts', 'Daily Exercise'). "
        "nodes: 2 or 3 exact key words/phrases taken DIRECTLY from THAT spoken sentence with 1 fitting emoji each (max 18 chars each). "
        "prompt: ONE crisp English 2D vector illustration scene (max 24 words) literally depicting THAT exact spoken sentence with accurate anatomy and NO text, letters, or numbers. "
        "Match the array length of slides and points strictly."
    )
    try:
        resp = gemini_call(
            model=MODEL, contents=json.dumps(payload, ensure_ascii=False),
            config=types.GenerateContentConfig(system_instruction=system, max_output_tokens=6144, response_mime_type="application/json"),
        )
        raw = (resp.text or "").strip().removeprefix("```json").removesuffix("```").strip()
        d = json.loads(raw)
        raw_slides = d.get("slides") if isinstance(d, dict) else d
    except Exception as e:
        app.logger.warning("explain_clips fallback: %s", e)
        raw_slides = []

    out = []
    for i, sl in enumerate(payload["slides"]):
        entry = raw_slides[i] if isinstance(raw_slides, list) and i < len(raw_slides) else []
        src_sl = entry.get("points", []) if isinstance(entry, dict) else (entry if isinstance(entry, list) else [])
        sl_out = []
        for j, pt in enumerate(sl["points"]):
            item = src_sl[j] if j < len(src_sl) and isinstance(src_sl[j], dict) else None
            if not item or item.get("scene") not in VALID_SCENES:
                sl_out.append(None)
                continue
            sc = item["scene"]
            md = item.get("mood") if item.get("mood") in VALID_MOODS else "sparkle"
            lbl = str(item.get("label") or "Visual Story").strip()[:28]
            nodes = [str(n).strip()[:20] for n in (item.get("nodes") or []) if str(n).strip()][:3]
            pr = str(item.get("prompt") or pt).strip()[:180]
            sl_out.append({"scene": sc, "label": lbl, "mood": md, "nodes": nodes, "prompt": pr})
        out.append(sl_out)
    return jsonify(slides=out)


ALLOWED_EXT = {".pptx", ".docx", ".pdf", ".png", ".jpg", ".jpeg", ".webp", ".txt", ".md"}
IMG_MIME = {".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp"}


def text_from_pptx(raw):
    from pptx import Presentation
    prs, out = Presentation(io.BytesIO(raw)), []
    for i, sl in enumerate(prs.slides, 1):
        parts = []
        for sh in sl.shapes:
            if sh.has_text_frame and sh.text_frame.text.strip():
                parts.append(sh.text_frame.text.strip())
            if getattr(sh, "has_table", False) and sh.has_table:
                for row in sh.table.rows:
                    parts.append(" | ".join(c.text.strip() for c in row.cells if c.text.strip()))
        if sl.has_notes_slide and sl.notes_slide.notes_text_frame.text.strip():
            parts.append(sl.notes_slide.notes_text_frame.text.strip())
        if parts:
            out.append("Slide %d:\n%s" % (i, "\n".join(parts)))
    return "\n\n".join(out)


def text_from_docx(raw):
    import docx
    d, out = docx.Document(io.BytesIO(raw)), []
    out += [p.text.strip() for p in d.paragraphs if p.text.strip()]
    for t in d.tables:
        for row in t.rows:
            cells = [c.text.strip() for c in row.cells if c.text.strip()]
            if cells:
                out.append(" | ".join(cells))
    return "\n".join(out)


def text_from_pdf(raw):
    from pypdf import PdfReader
    rd = PdfReader(io.BytesIO(raw))
    return "\n".join((p.extract_text() or "") for p in rd.pages[:40]).strip()


def gemini_read(raw, mime):
    """Images and scanned PDFs: let Gemini read the text and describe the content."""
    resp = gemini_call(
        model=MODEL,
        contents=[types.Part.from_bytes(data=raw, mime_type=mime),
                  "Extract all readable text from this file, in reading order. If it is a diagram, chart or photo, "
                  "describe what it shows in a few clear sentences so it can be taught as a lesson. Plain text only."],
        config=types.GenerateContentConfig(max_output_tokens=4096),
    )
    return (resp.text or "").strip()


@app.route("/extract", methods=["POST"])
def extract():
    f = request.files.get("file")
    if not f or not f.filename:
        return jsonify(error="No file received."), 400
    ext = os.path.splitext(f.filename)[1].lower()
    if ext not in ALLOWED_EXT:
        return jsonify(error="This file type is not supported. Allowed: PowerPoint (.pptx), Word (.docx), PDF (.pdf), "
                             "images (.png .jpg .jpeg .webp), text (.txt .md). Old .ppt / .doc files: save them as .pptx / .docx first."), 400
    raw = f.read()
    if len(raw) > 15 * 1024 * 1024:
        return jsonify(error="The file is larger than 15 MB."), 400
    try:
        if ext == ".pptx":
            text = text_from_pptx(raw)
        elif ext == ".docx":
            text = text_from_docx(raw)
        elif ext == ".pdf":
            text = text_from_pdf(raw)
            if len(text) < 40:
                text = gemini_read(raw, "application/pdf")
        elif ext in IMG_MIME:
            text = gemini_read(raw, IMG_MIME[ext])
        else:
            text = raw.decode("utf-8", "ignore")
    except errors.APIError as e:
        return api_error_response(e)
    except ImportError as e:
        return jsonify(error="A library is missing (%s). Run: pip install -r requirements.txt" % e.name), 500
    except Exception as e:
        app.logger.exception(e)
        return jsonify(error="Could not read this file (%s: %s)." % (type(e).__name__, str(e)[:120])), 500
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        return jsonify(error="No readable text was found in this file."), 400
    return jsonify(text=text[:MAX_CHARS], name=f.filename, truncated=len(text) > MAX_CHARS)


@app.route("/pptx", methods=["POST"])
def pptx_export():
    """Build a real PowerPoint file from the slides as they are in the editor."""
    try:
        from pptx import Presentation
        from pptx.util import Inches, Pt
        from pptx.dml.color import RGBColor
        from pptx.enum.text import PP_ALIGN
        from pptx.enum.shapes import MSO_SHAPE
        from PIL import Image
    except ImportError as e:
        return jsonify(error="A library is missing (%s). Run: pip install -r requirements.txt" % e.name), 500
    data = request.get_json(silent=True) or {}
    slides = data.get("slides") or []
    pal = data.get("pal") or ["#1b2a49", "#0d1730", "#ffffff", "#dbe3f0", "#c8a24a", "#2a3d66"]
    if not slides:
        return jsonify(error="There are no slides to export."), 400
    WI, HI = 13.333, 7.5
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(WI), Inches(HI)

    def rgb(h):
        h = str(h or "#000000").lstrip("#")
        return RGBColor.from_string((h + "000000")[:6].upper())

    for n, s in enumerate(slides, 1):
        sl = prs.slides.add_slide(prs.slide_layouts[6])
        fill = sl.background.fill
        if s.get("bg"):
            fill.solid(); fill.fore_color.rgb = rgb(s["bg"])
        else:
            fill.gradient(); fill.gradient_angle = 315
            st = fill.gradient_stops
            st[0].color.rgb, st[0].position = rgb(pal[0]), 0
            st[1].color.rgb, st[1].position = rgb(pal[1]), 1
        bar = sl.shapes.add_shape(MSO_SHAPE.RECTANGLE, 0, 0, Inches(0.14), prs.slide_height)
        bar.fill.solid(); bar.fill.fore_color.rgb = rgb(pal[4]); bar.line.fill.background()
        for e in s.get("els", []):
            x, y, w, h = [float(e.get(k, 0) or 0) for k in ("x", "y", "w", "h")]
            L, T, W, H = Inches(WI * x / 100), Inches(HI * y / 100), Inches(WI * w / 100), Inches(HI * h / 100)
            if e.get("type") == "text":
                tb = sl.shapes.add_textbox(L, T, W, H)
                tf = tb.text_frame; tf.word_wrap = True
                tf.margin_left = tf.margin_right = tf.margin_top = tf.margin_bottom = 0
                for i, line in enumerate(str(e.get("text", "")).split("\n")):
                    p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
                    p.alignment = {"center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT}.get(e.get("align"), PP_ALIGN.LEFT)
                    p.space_after = Pt(6)
                    r = p.add_run(); r.text = line
                    r.font.size = Pt(max(8, float(e.get("size", 3) or 3) * 9.6))
                    r.font.bold = bool(e.get("bold")); r.font.color.rgb = rgb(e.get("color")); r.font.name = "Segoe UI"
            elif e.get("type") == "img" and e.get("src"):
                try:
                    im = Image.open(io.BytesIO(base64.b64decode(e["src"].split(",", 1)[1])))
                    im = im.convert("RGBA" if e.get("fit") == "contain" else "RGB")
                    bw, bh = W / 914400 * 150, H / 914400 * 150          # target pixels at 150 dpi
                    if e.get("fit") == "contain":
                        im.thumbnail((int(bw), int(bh)))
                        pw, ph = im.size
                        L2, T2 = L + int((W - Inches(pw / 150)) / 2), T + int((H - Inches(ph / 150)) / 2)
                        W2, H2 = Inches(pw / 150), Inches(ph / 150)
                    else:                                                  # cover: crop to the box shape
                        ar, iw, ih = bw / bh, im.width, im.height
                        if iw / ih > ar:
                            nw = int(ih * ar); im = im.crop(((iw - nw) // 2, 0, (iw - nw) // 2 + nw, ih))
                        else:
                            nh = int(iw / ar); im = im.crop((0, (ih - nh) // 2, iw, (ih - nh) // 2 + nh))
                        L2, T2, W2, H2 = L, T, W, H
                    buf = io.BytesIO(); im.save(buf, "PNG" if im.mode == "RGBA" else "JPEG", **({} if im.mode == "RGBA" else {"quality": 92})); buf.seek(0)
                    pic = sl.shapes.add_picture(buf, L2, T2, W2, H2)
                    pic.line.color.rgb = rgb(pal[5]); pic.line.width = Pt(3)
                except Exception as ex:
                    app.logger.warning("pptx image skipped: %s", ex)
        ft = sl.shapes.add_textbox(Inches(WI - 3.3), Inches(HI - 0.5), Inches(3), Inches(0.3))
        fr = ft.text_frame.paragraphs[0]; fr.alignment = PP_ALIGN.RIGHT
        bgc = str(s.get("bg") or "").lstrip("#")
        light = len(bgc) == 6 and (0.299 * int(bgc[0:2], 16) + 0.587 * int(bgc[2:4], 16) + 0.114 * int(bgc[4:6], 16)) > 150
        r = fr.add_run(); r.text = "ClassMitra  %d/%d" % (n, len(slides)); r.font.size = Pt(10); r.font.color.rgb = rgb("#555555" if light else pal[3])
    if data.get("script"):
        prs.slides[0].notes_slide.notes_text_frame.text = str(data["script"])[:4000]
    bio = io.BytesIO(); prs.save(bio); bio.seek(0)
    return send_file(bio, as_attachment=True, download_name="classmitra-slides.pptx",
                     mimetype="application/vnd.openxmlformats-officedocument.presentationml.presentation")


_img_cache = {}
STYLES = {
    "photo": (
        "Real-life DSLR photograph, natural daylight, authentic real-world photo of: ",
        ", realistic photography, anatomically accurate, single clear subject, completely blank with zero text, no words, no letters, no signs, no labels, no watermark",
    ),
    "2d": (
        "Flat 2D vector illustration artwork, clean cartoon drawing, crisp shapes, soft cel-shaded colors, NOT a photograph, NOT realistic: ",
        ", flat 2D vector illustration style, anatomically accurate, single clear subject, no photorealism, completely blank with zero text, no words, no letters, no signs, no labels, no typography, no watermark",
    ),
    "3d": (
        "Stylized 3D clay render artwork, smooth 3D models, soft studio lighting, NOT a real photograph: ",
        ", 3D digital render style, anatomically accurate, single clear subject, completely blank with zero text, no words, no letters, no signs, no labels, no watermark",
    ),
    "cinematic": (
        "Cinematic stylized 4K digital artwork, dramatic lighting, rich depth of field: ",
        ", cinematic artwork style, anatomically accurate, single clear subject, completely blank with zero text, no words, no letters, no signs, no labels, no watermark",
    ),
}


def _get(url, headers=None, timeout=20):
    req = urllib.request.Request(url, headers=dict({"User-Agent": "ClassMitra/1.0 (student project; github.com/Ankita2005899)"}, **(headers or {})))
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(), r.headers.get("Content-Type", "image/jpeg").split(";")[0]


def _data_uri(raw, ctype):
    if not ctype.startswith("image/") or len(raw) < 1000:
        raise ValueError("not an image")
    return "data:%s;base64,%s" % (ctype, base64.b64encode(raw).decode())


_poll_lock, _poll_last = threading.Lock(), 0.0


def _pollinations(prompt):
    """Generated image fallback."""
    global _poll_last
    qs = urllib.parse.quote(prompt)
    pkey = os.getenv("POLLINATIONS_API_KEY", "").strip()
    if pkey and not pkey.startswith("paste_"):
        return _data_uri(*_get("https://gen.pollinations.ai/image/%s?width=800&height=800&key=%s" % (qs, pkey), timeout=60))
    url = "https://image.pollinations.ai/prompt/%s?width=640&height=640&nologo=true" % qs
    with _poll_lock:
        for _ in range(2):
            wait = 5 - (time.time() - _poll_last)
            if wait > 0:
                time.sleep(wait)
            _poll_last = time.time()
            try:
                return _data_uri(*_get(url, timeout=30))
            except urllib.error.HTTPError as e:
                if e.code not in (429, 500, 502, 503, 504):
                    raise
        raise RuntimeError("image service busy")


def _gemini_svg(desc, style):
    """Crisp watermark-free vector SVG illustration via Gemini when image APIs hit quota."""
    style_hint = {
        "2d": "flat 2D vector cartoon illustration with vibrant soft gradients and clean shapes",
        "3d": "stylized 3D-shaded vector illustration with radial highlights and soft drop shadows",
        "cinematic": "dramatic moody vector artwork with rich lighting gradients and depth",
    }.get(style, "colourful 2D vector illustration")
    prompt = (
        f"Create a rich, expressive, colourful {style_hint} as valid SVG (viewBox='0 0 800 600', width='800', height='600') "
        f"showing: {desc}. Include a pleasant background, main subject(s) with accurate shapes and warm colours. "
        "CRITICAL: Do NOT include ANY <text> elements, letters, words, or numbers in the SVG. "
        "Return ONLY raw <svg ...>...</svg> XML without markdown fences."
    )
    resp = gemini_call(contents=prompt, config=types.GenerateContentConfig(max_output_tokens=4096))
    txt = (resp.text or "").strip()
    m = re.search(r"<svg[\s\S]*?</svg>", txt, flags=re.I)
    if not m:
        raise ValueError("Gemini did not return valid SVG")
    svg = m.group(0)
    if "xmlns=" not in svg:
        svg = svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"', 1)
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode("utf-8")).decode("ascii")


def _commons(q):
    """Last-resort real photo from Wikimedia Commons (no key)."""
    url = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({
        "action": "query", "generator": "search", "gsrsearch": "filetype:bitmap " + q, "gsrnamespace": 6,
        "gsrlimit": 5, "prop": "imageinfo", "iiprop": "url|mime", "iiurlwidth": 800, "format": "json"})
    pages = json.loads(_get(url, timeout=10)[0]).get("query", {}).get("pages", {})
    for p in sorted(pages.values(), key=lambda x: x.get("index", 99)):
        ii = (p.get("imageinfo") or [{}])[0]
        if ii.get("mime") in ("image/jpeg", "image/png") and ii.get("thumburl"):
            try:
                return _data_uri(*_get(ii["thumburl"], timeout=15))
            except Exception:
                continue
    return None


class NoKeys(Exception):
    pass


VARIANTS = ["", ", centered framing", ", wide view", ", detailed composition", ", clean layout"]


def _cloudflare(prompt):
    """Free FLUX image generation (Cloudflare Workers AI). Sends only prompt + steps (the inputs the live API accepts)."""
    acct, tok = os.getenv("CF_ACCOUNT_ID", "").strip(), os.getenv("CF_API_TOKEN", "").strip()
    if not acct or not tok or acct.startswith("paste_") or tok.startswith("paste_"):
        raise NoKeys("no CF_ACCOUNT_ID / CF_API_TOKEN in .env")
    req = urllib.request.Request(
        "https://api.cloudflare.com/client/v4/accounts/%s/ai/run/@cf/black-forest-labs/flux-1-schnell" % acct,
        data=json.dumps({"prompt": prompt[:1500], "steps": 4}).encode(),
        headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            data = json.loads(r.read())
    except urllib.error.HTTPError as e:
        raise RuntimeError("HTTP %s %s" % (e.code, e.read().decode("utf-8", "ignore")[:200]))
    b64 = (data.get("result") or {}).get("image")
    if not b64:
        raise RuntimeError("no image in reply: %s" % str(data)[:200])
    return "data:image/jpeg;base64," + b64


@app.route("/image")
def image():
    """Slide picture. Photo: Pexels -> Pixabay -> generated. Other styles: generated. Generated = Cloudflare -> Pollinations."""
    q = (request.args.get("q") or "").strip()[:80]
    p = (request.args.get("p") or "").strip()[:600]
    style = request.args.get("style", "photo")
    n = max(0, min(int(request.args.get("n", "0") or 0), 20))
    if style not in STYLES:
        style = "photo"
    if not (q or p):
        return jsonify(url=None, why="empty prompt")
    ck = (q, p, style, n)
    if ck in _img_cache:
        return jsonify(url=_img_cache[ck])
    uri, why = None, []
    if request.args.get("exact") == "1" and style == "photo" and q:
        try:
            uri = _commons(q)
            if not uri:
                why.append("commons(exact): no photo found")
        except Exception as e:
            why.append("commons(exact): %s" % e)
    key = os.getenv("PEXELS_API_KEY", "").strip()
    if style == "photo":
        if not key or key.startswith("paste_"):
            why.append("pexels: no key")
        else:
            try:
                raw, _ = _get("https://api.pexels.com/v1/search?per_page=1&page=%d&orientation=landscape&query=%s"
                              % (n + 1, urllib.parse.quote(q or p)), {"Authorization": key}, 8)
                photos = json.loads(raw).get("photos") or []
                if photos:
                    uri = _data_uri(*_get(photos[0]["src"]["large"], timeout=10))
                else:
                    why.append("pexels: no photo found")
            except Exception as e:
                why.append("pexels: %s" % e)
    pkey = os.getenv("PIXABAY_API_KEY", "").strip()
    if style == "photo" and not uri:
        if not pkey or pkey.startswith("paste_"):
            why.append("pixabay: no key")
        else:
            try:
                raw, _ = _get("https://pixabay.com/api/?key=%s&image_type=photo&orientation=horizontal&safesearch=true&per_page=3&page=%d&q=%s"
                              % (pkey, n + 1, urllib.parse.quote(q or p)), timeout=10)
                hits = json.loads(raw).get("hits") or []
                if hits:
                    uri = _data_uri(*_get(hits[0].get("largeImageURL") or hits[0]["webformatURL"], timeout=15))
                else:
                    why.append("pixabay: no photo found")
            except Exception as e:
                why.append("pixabay: %s" % str(e).replace(pkey, "***"))
    base_desc = p or q
    base_desc = re.sub(r"\b(sign|signboard|poster|banner|label|caption|title|text|letter|letters|word|words|typography|written)\b", "", base_desc, flags=re.I)
    if style != "photo":
        base_desc = re.sub(r"\b(photo|photograph|photorealistic|realistic|camera|dslr|real[- ]life)\b", "", base_desc, flags=re.I)
    base_desc = re.sub(r"\s+", " ", base_desc).strip(" ,.;:") or q
    pre, suf = STYLES[style]
    scene = "%s%s%s" % (pre, base_desc, suf)
    cf_ready = True
    if not uri:
        try:
            uri = _cloudflare(scene + VARIANTS[n % len(VARIANTS)])
        except NoKeys as e:
            why.append("cloudflare: %s" % e)
        except Exception as e:
            why.append("cloudflare: %s" % e)
    if not uri and style == "photo":
        try:
            uri = _commons(q or base_desc)
            if not uri:
                why.append("commons: no photo found")
        except Exception as e:
            why.append("commons: %s" % e)
    if not uri and style != "photo":
        try:
            uri = _gemini_svg(base_desc, style)
        except Exception as e:
            why.append("svg: %s" % e)
    if not uri:
        try:
            uri = _pollinations(scene)
        except Exception as e:
            why.append("pollinations: %s" % e)
    if uri:
        _img_cache[ck] = uri
    else:
        app.logger.warning("image failed for %r: %s", q or p, "; ".join(why))
    return jsonify(url=uri, why="; ".join(why)[:300])


@app.route("/smartboard")
def smartboard():
    return render_template("smartboard.html")


@app.route("/smart_format", methods=["POST"])
def smart_format():
    """Turn raw teacher speech into clean, colorful, hierarchical Smart TV notes (title, subpoint, common line, formula, image)."""
    data = request.get_json(silent=True) or {}
    speech = str(data.get("speech") or "").strip()[:2000]
    subject = str(data.get("subject") or "General").strip()[:60]
    current_topic = str(data.get("current_topic") or "").strip()[:120]
    if not speech:
        return jsonify(error="No speech text received."), 400
    is_real_subj = subject in ("History", "Geography")
    system = (
        f"You are an intelligent Smart TV classroom board assistant. Current selected subject: {subject}. "
        f"Current active topic on board: {current_topic or 'None yet'}. "
        "The teacher just spoke aloud. Remove ALL filler phrases ('okay let's see', 'now we can start', 'which is related to', 'and all', 'basically', 'you know', 'so yeah'). "
        "Identify the exact hierarchy of what was said: "
        "1) If NO 'Current active topic on board' is set yet, set 'title' (bold heading) and 'talking_about' (2-4 words). "
        "If 'Current active topic on board' IS ALREADY set and the teacher is continuing or elaborating on the SAME lesson, keep 'title' EMPTY ('') and keep adding to the same topic (set 'talking_about' to the specific detail or topic). Only set a new 'title' if the teacher explicitly says they are switching to a completely unrelated new chapter/topic. "
        "2) Classify each extracted point in 'points' with a 'level': "
        "'subpoint' (a key sub-topic, feature, property, type, or step — give it a colorful 1-2 word 'label') OR "
        "'common' (a general supporting detail, ordinary explanation, or everyday example line). "
        "3) If a technical/math/history term is mentioned, fill 'definition' (1-line meaning), 'formula' (clean Unicode symbols like ∂f/∂x, ∫, ∑, √, x², → — NEVER LaTeX backslashes or $), and 'important' (key exam fact/year/complexity). "
        "4) ALWAYS provide 'image_query' (3-5 crisp English keywords matching the EXACT specific object, place, event, or concept in the latest sentence just spoken — NEVER a broad generic topic! E.g. if teacher talks about 'Gangotri glacier origin of Ganga', use 'Gangotri glacier Ganga origin', NOT 'India'; if 'India river system map', use 'India rivers drainage map') and "
        "'image_prompt' (ONE English sentence, max 30 words, describing ONE simple, clean, uncluttered visual scene depicting THAT EXACT specific detail spoken right now, with concrete objects, natural setting, and accurate anatomy — "
        "matching PPT slide image quality. Literally show that specific detail, NEVER metaphors or puns, and NEVER include signs, banners, labels, letters, words, numbers, or text in the picture). "
        f"Set 'image_style' to '{'photo' if is_real_subj else '2d'}' (use 'photo' for real maps, historical forts, monuments, people, or places; '2d' for diagrams, math curves, DSA structures, or concepts). "
        "Return ONLY JSON: "
        '{"talking_about":"...","title":"...","points":[{"level":"subpoint|common","label":"...","text":"...","color":"#38bdf8|#ffd54a|#43d97b|#ff9e55|#f472b6"}],'
        '"definition":"...","formula":"...","important":"...","image_query":"...","image_prompt":"...","image_style":"2d|photo"}.'
    )
    try:
        resp = gemini_call(
            contents=json.dumps({"subject": subject, "current_topic": current_topic, "speech": speech}),
            config=types.GenerateContentConfig(system_instruction=system, max_output_tokens=2048, response_mime_type="application/json"),
        )
        d = json.loads((resp.text or "").strip().removeprefix("```json").removesuffix("```").strip())
        pts = []
        for p in (d.get("points") or []):
            if isinstance(p, dict) and str(p.get("text") or "").strip():
                lvl = "common" if p.get("level") == "common" else "subpoint"
                pts.append({
                    "level": lvl,
                    "label": str(p.get("label") or "").strip()[:24],
                    "text": str(p.get("text") or "").strip()[:220],
                    "color": str(p.get("color") or "#38bdf8")[:16],
                })
        istyle = "photo" if d.get("image_style") == "photo" else "2d"
        return jsonify(
            talking_about=str(d.get("talking_about") or "").strip()[:60],
            title=str(d.get("title") or "").strip()[:90],
            points=pts[:5],
            definition=str(d.get("definition") or "").strip()[:240],
            formula=str(d.get("formula") or "").strip()[:180],
            important=str(d.get("important") or "").strip()[:220],
            image_query=str(d.get("image_query") or "").strip()[:80],
            image_prompt=str(d.get("image_prompt") or "").strip()[:240],
            image_style=istyle,
        )
    except Exception as e:
        app.logger.warning("smart_format fallback: %s", e)
        cleaned = re.sub(r"\b(okay|ok|let's see|lets see|now we can start|today's topic|which is related to|and all|basically|you know|so yeah)\b", "", speech, flags=re.I)
        cleaned = re.sub(r"\s+", " ", cleaned).strip(" ,.")
        return jsonify(talking_about=current_topic or subject, title="",
                       points=[{"level": "common", "label": "", "text": cleaned or speech, "color": "#38bdf8"}],
                       definition="", formula="", important="",
                       image_query=cleaned[:60], image_prompt=cleaned[:180],
                       image_style="photo" if is_real_subj else "2d")


@app.route("/smart_search")
def smart_search():
    """Search accurate educational visuals (ranked Wikipedia + Wikimedia Commons bitmap/SVG maps + AI variations) returning >=5 relevant images."""
    q = (request.args.get("q") or "").strip()[:120]
    subject = (request.args.get("subject") or "General").strip()[:60]
    if not q:
        return jsonify(error="Please enter something to search."), 400

    # Clean apostrophes & stop words into normalized keywords for strict relevance scoring
    norm_q = re.sub(r"['’]s\b", "", q, flags=re.I)
    norm_q = re.sub(r"[^\w\s-]", " ", norm_q)
    norm_q = re.sub(r"\s+", " ", norm_q).strip()
    stop_w = {"the", "of", "in", "on", "at", "to", "for", "and", "or", "a", "an", "with", "about"}
    kws = [w.lower().rstrip("s") for w in norm_q.split() if len(w) > 1 and w.lower() not in stop_w]
    if not kws:
        kws = [w.lower() for w in norm_q.split() if w]

    def rel_score(text):
        tl = re.sub(r"[^\w\s]", " ", str(text or "").lower())
        words = set(tl.split())
        stems = {w.rstrip("s") for w in words}
        hits = sum(1 for k in kws if k in stems or k in tl)
        return hits

    summary, wiki_title, wiki_url = "", "", ""
    results, seen_urls = [], set()

    def add_result(title, url, source):
        if not url or url in seen_urls:
            return
        seen_urls.add(url)
        results.append({"title": title[:60], "url": url, "source": source})

    # 1. Wikipedia article summary + lead thumbnail
    try:
        wapi = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode({
            "action": "query", "list": "search", "srsearch": norm_q, "srlimit": 4, "format": "json",
        })
        hits = json.loads(_get(wapi, timeout=8)[0]).get("query", {}).get("search") or []
        if not hits and subject not in ("General", "English"):
            wapi2 = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode({
                "action": "query", "list": "search", "srsearch": f"{norm_q} {subject}", "srlimit": 3, "format": "json",
            })
            hits = json.loads(_get(wapi2, timeout=8)[0]).get("query", {}).get("search") or []
        if hits:
            best = max(hits, key=lambda h: (rel_score(h.get("title")), len(h.get("title", "").split())))
            wiki_title = best["title"]
            s_url = "https://en.wikipedia.org/api/rest_v1/page/summary/" + urllib.parse.quote(wiki_title.replace(" ", "_"))
            sdata = json.loads(_get(s_url, timeout=8)[0])
            summary = str(sdata.get("extract") or "").strip()[:360]
            wiki_url = (sdata.get("content_urls") or {}).get("desktop", {}).get("page", "")
            thumb = (sdata.get("thumbnail") or {}).get("source")
            if thumb and rel_score(wiki_title) >= min(2, len(kws)):
                try:
                    add_result(wiki_title, _data_uri(*_get(thumb, timeout=10)), "Wikipedia")
                except Exception:
                    pass
    except Exception:
        pass

    # 2. Wikimedia Commons (both bitmap photos AND SVG maps/diagrams rendered to PNG via iiurlwidth=800), scored by keyword accuracy
    candidates = []
    search_variants = [norm_q]
    if len(kws) >= 2:
        search_variants.append(" ".join(kws))
    for sq in search_variants:
        try:
            capi = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({
                "action": "query", "generator": "search", "gsrsearch": sq, "gsrnamespace": 6,
                "gsrlimit": 16, "prop": "imageinfo", "iiprop": "url|mime", "iiurlwidth": 800, "format": "json",
            })
            pages = json.loads(_get(capi, timeout=10)[0]).get("query", {}).get("pages", {})
            for p in pages.values():
                ii = (p.get("imageinfo") or [{}])[0]
                if ii.get("mime") in ("image/jpeg", "image/png", "image/svg+xml") and ii.get("thumburl"):
                    ftitle = str(p.get("title") or q).removeprefix("File:").rsplit(".", 1)[0]
                    sc = rel_score(ftitle)
                    if sc >= min(2, len(kws)):
                        candidates.append((sc, -p.get("index", 99), ftitle, ii["thumburl"]))
        except Exception:
            pass
    candidates.sort(key=lambda x: (x[0], x[1]), reverse=True)
    seen_titles = set()
    for sc, _, ftitle, turl in candidates:
        if ftitle in seen_titles:
            continue
        seen_titles.add(ftitle)
        try:
            add_result(ftitle, _data_uri(*_get(turl, timeout=10)), "Wikimedia")
            if len(results) >= 6:
                break
        except Exception:
            continue

    # 3. Guarantee at least 5 exact visual images related to the user's search text via Cloudflare / SVG variations
    ai_variants = [
        "",
        ", clean educational diagram view",
        ", detailed high-clarity perspective",
        ", bright textbook visual",
        ", realistic educational illustration",
    ]
    style_hint = "realistic detailed educational photo/map visual" if subject in ("History", "Geography") else "clear colorful 2D educational visual"
    vi = 0
    while len(results) < 5 and vi < len(ai_variants):
        v_prompt = f"{norm_q} ({subject}), {style_hint}{ai_variants[vi]}, accurate depiction, no blurry artifacts, no watermark"
        uri = None
        try:
            uri = _cloudflare(v_prompt)
        except Exception:
            if vi == 0:
                try:
                    uri = _gemini_svg(f"{norm_q} ({subject})", "2d")
                except Exception:
                    uri = None
        if uri:
            add_result(f"{q} ({vi + 1})", uri, "ClassMitra AI")
        vi += 1

    return jsonify(
        query=q,
        wiki_title=wiki_title,
        summary=summary,
        wiki_url=wiki_url,
        google_url="https://www.google.com/search?" + urllib.parse.urlencode({"q": f"{q} {subject}".strip()}),
        google_images_url="https://www.google.com/search?" + urllib.parse.urlencode({"tbm": "isch", "q": f"{q} {subject}".strip()}),
        images=results[:6],
    )


@app.route("/explain_board", methods=["POST"])
def explain_board():
    """Explain the current Smart TV board (text first, then code, or a selected range) in chosen language, tone, and depth + TTS."""
    data = request.get_json(silent=True) or {}
    subject = str(data.get("subject") or "General").strip()[:60]
    lang = data.get("language", "english")
    tone = data.get("tone", "friend")
    depth = data.get("depth", "medium")
    range_mode = data.get("range_mode", "all")
    from_idx = int(data.get("from_idx") or 1)
    to_idx = int(data.get("to_idx") or 999)
    text_items = [str(x).strip() for x in (data.get("text_items") or []) if str(x).strip()]
    code = str(data.get("code") or "")
    code_lang = str(data.get("code_lang") or "python")

    if not text_items and not code.strip():
        return jsonify(error="The current slide has no text or code to explain yet."), 400
    if lang not in LANGS:
        lang = "english"

    tone_desc = {
        "friend": "a warm, encouraging close friend talking casually and clearly, using everyday examples",
        "teacher": "a friendly, patient classroom teacher explaining clearly step by step",
        "simple": "a super simple beginner mentor who avoids jargon and explains as if to a complete beginner",
    }.get(tone, "a friendly, helpful guide")

    depth_desc = {
        "short": "Keep it brief and crisp (around 60-90 words): quick big-picture summary only.",
        "medium": "Give a clear step-by-step walkthrough (around 120-180 words) covering each key idea and line.",
        "deep": "Give a thorough, deep step-by-step explanation (around 220-320 words) explaining every single detail, why it works, and how data flows.",
    }.get(depth, "Give a clear step-by-step explanation.")

    code_lines = code.splitlines()
    selected_text = text_items
    selected_code = code
    if range_mode == "text":
        selected_code = ""
    elif range_mode == "code":
        selected_text = []
    elif range_mode == "range":
        s_i = max(1, from_idx)
        e_i = max(s_i, to_idx)
        if code.strip():
            sliced = code_lines[s_i - 1:e_i]
            selected_code = "\n".join(f"Line {s_i + k}: {ln}" for k, ln in enumerate(sliced))
            selected_text = []
        else:
            selected_text = text_items[s_i - 1:e_i]

    system = (
        f"You are {tone_desc}. Subject: {subject}. Speak in {LANGS[lang]}. "
        f"{depth_desc} "
        "If BOTH board text and code are provided, ALWAYS start by explaining the board text cleanly first, and THEN walk through the code step by step. "
        "Output plain spoken text ONLY: no markdown symbols (* # `), no bullet symbols, no emojis."
    )
    user_payload = json.dumps({
        "board_text": selected_text,
        "code_language": code_lang if selected_code.strip() else "",
        "code": selected_code[:6000],
    }, ensure_ascii=False)

    try:
        resp = gemini_call(
            contents=user_payload,
            config=types.GenerateContentConfig(system_instruction=system, max_output_tokens=2048),
        )
        script = clean_for_tts(resp.text or "")
        if not script:
            return jsonify(error="Could not generate explanation."), 500
        voice = pick_voice("teacher", lang, "female")
        cleanup_old_audio()
        name = f"{uuid.uuid4().hex}.mp3"
        make_audio_retry(script, voice, os.path.join(AUDIO_DIR, name), lang)
        return jsonify(script=script, audio_url=f"/static/audio/{name}")
    except errors.APIError as e:
        return api_error_response(e)
    except Exception as e:
        app.logger.exception(e)
        return jsonify(error="Explanation failed: %s" % str(e)[:160]), 500


@app.route("/ocr_code", methods=["POST"])
def ocr_code():
    """Read handwritten pencil code from the Smart TV canvas into runnable source code."""
    data = request.get_json(silent=True) or {}
    img_uri = str(data.get("image") or "")
    lang = str(data.get("language") or "python").lower()
    if "," not in img_uri:
        return jsonify(error="No canvas image received."), 400
    try:
        raw = base64.b64decode(img_uri.split(",", 1)[1])
    except Exception:
        return jsonify(error="Invalid image data."), 400
    prompt = (
        f"You are reading handwritten programming code written with a stylus/pencil on a Smart Board. "
        f"Target programming language: {lang}. "
        "Transcribe the handwritten code accurately into clean, properly indented, runnable source code in that language. "
        "Fix minor handwriting ambiguities (like missing semicolons or brackets if clearly intended, or preserve exact logic). "
        "Return ONLY the raw source code text with NO markdown code fences and NO explanation."
    )
    try:
        resp = gemini_call(
            contents=[types.Part.from_bytes(data=raw, mime_type="image/png"), prompt],
            config=types.GenerateContentConfig(max_output_tokens=2048),
        )
        code = (resp.text or "").strip()
        code = re.sub(r"^```[a-zA-Z0-9+#]*\s*", "", code)
        code = re.sub(r"\s*```$", "", code).strip()
        return jsonify(code=code)
    except errors.APIError as e:
        return api_error_response(e)
    except Exception as e:
        return jsonify(error="Could not read handwritten code: %s" % str(e)[:160]), 500


@app.route("/run_code", methods=["POST"])
def run_code():
    """Execute Python/JavaScript natively, or compile/run C++/C/Java locally or via Smart Compiler."""
    data = request.get_json(silent=True) or {}
    lang = str(data.get("language") or "python").lower()
    code = str(data.get("code") or "")
    stdin = str(data.get("stdin") or "")
    if not code.strip():
        return jsonify(error="Code editor is empty."), 400
    if len(code) > 20000:
        return jsonify(error="Code is too long."), 400

    with tempfile.TemporaryDirectory() as tmp:
        try:
            if lang == "python":
                fp = os.path.join(tmp, "main.py")
                with open(fp, "w", encoding="utf-8") as f:
                    f.write(code)
                p = subprocess.run([sys.executable, fp], input=stdin, capture_output=True, text=True, timeout=6)
                return jsonify(stdout=p.stdout, stderr=p.stderr, code=p.returncode, engine="Python (local)")

            if lang in ("javascript", "js"):
                node = shutil.which("node")
                if node:
                    fp = os.path.join(tmp, "main.js")
                    with open(fp, "w", encoding="utf-8") as f:
                        f.write(code)
                    p = subprocess.run([node, fp], input=stdin, capture_output=True, text=True, timeout=6)
                    return jsonify(stdout=p.stdout, stderr=p.stderr, code=p.returncode, engine="Node.js (local)")

            if lang in ("cpp", "c") and shutil.which("g++" if lang == "cpp" else "gcc"):
                comp = shutil.which("g++" if lang == "cpp" else "gcc")
                src = os.path.join(tmp, "main." + ("cpp" if lang == "cpp" else "c"))
                exe = os.path.join(tmp, "main.exe")
                with open(src, "w", encoding="utf-8") as f:
                    f.write(code)
                c = subprocess.run([comp, src, "-o", exe], capture_output=True, text=True, timeout=10)
                if c.returncode != 0:
                    return jsonify(stdout="", stderr=c.stderr, code=c.returncode, engine=f"{lang.upper()} (local)")
                p = subprocess.run([exe], input=stdin, capture_output=True, text=True, timeout=6)
                return jsonify(stdout=p.stdout, stderr=p.stderr, code=p.returncode, engine=f"{lang.upper()} (local)")

            if lang == "java" and shutil.which("javac") and shutil.which("java"):
                m = re.search(r"public\s+class\s+([A-Za-z_]\w*)", code)
                cls = m.group(1) if m else "Main"
                src = os.path.join(tmp, cls + ".java")
                with open(src, "w", encoding="utf-8") as f:
                    f.write(code)
                c = subprocess.run([shutil.which("javac"), src], capture_output=True, text=True, timeout=12)
                if c.returncode != 0:
                    return jsonify(stdout="", stderr=c.stderr, code=c.returncode, engine="Java (local)")
                p = subprocess.run([shutil.which("java"), "-cp", tmp, cls], input=stdin, capture_output=True, text=True, timeout=6)
                return jsonify(stdout=p.stdout, stderr=p.stderr, code=p.returncode, engine="Java (local)")
        except subprocess.TimeoutExpired:
            return jsonify(stdout="", stderr="Execution timed out (limit: 6 seconds).", code=1, engine="Local")

    # Smart Compiler fallback for C++ / Java / C when local compiler isn't installed on this PC
    try:
        sys_msg = (
            f"Act as a strict {lang.upper()} compiler and runtime. "
            "Check the user's code for any syntax, type, or compile errors first. "
            "If valid, trace execution carefully using the provided stdin and return exact stdout. "
            'Return ONLY JSON: {"compile_error":"","stdout":"","stderr":""}.'
        )
        resp = gemini_call(
            contents=json.dumps({"language": lang, "code": code, "stdin": stdin}),
            config=types.GenerateContentConfig(system_instruction=sys_msg, max_output_tokens=2048, response_mime_type="application/json"),
        )
        res = json.loads((resp.text or "").strip().removeprefix("```json").removesuffix("```").strip())
        err = res.get("compile_error") or res.get("stderr") or ""
        return jsonify(stdout=res.get("stdout") or "", stderr=err, code=1 if err else 0, engine=f"{lang.upper()} (Smart Compiler)")
    except Exception as e:
        return jsonify(error="Compiler error: %s" % str(e)[:160]), 500


if __name__ == "__main__":
    app.run(debug=True)
