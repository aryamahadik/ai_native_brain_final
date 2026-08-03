"""chat_vision — describe an uploaded IMAGE once, at upload time, so a text-only model can "see" it.

WHY THIS EXISTS
OCR is not vision. PP-OCRv6 transcribes the letters in an image and does it very well — a code
screenshot comes back byte-perfect — but it cannot describe a photo, read the shape of a chart, or
tell you what is in a UI mockup. And the chat's models physically cannot look: Fireworks reports
`supports_image_input: false` for deepseek-v4-flash, and sending an image part gets HTTP 400 "This
model does not support image inputs" (both nemotron fallbacks answer 404). So an image with no
writing in it reached the model as nothing at all.

THE APPROACH: DESCRIBE ONCE, AT UPLOAD — not per turn.
The description is produced a single time when the file is uploaded and is stored alongside the OCR
text in the same `<attachment>` envelope. Everything downstream then works unchanged, because it is
all still text: the chat model, the investigation and lookup lanes, Storage search, the artifact
panel, the initiative bridge. The alternative — routing image-bearing turns to a vision model — gives
true interactive vision but only helps the chat lane, and re-sends the image on every later turn of
the thread. This costs one call per image, ever.

The trade-off is honest and worth stating: a later question like "what is in the bottom-left corner?"
is answered from this description rather than by looking again. That is why the prompt below asks for
detail and for concrete values rather than a one-line caption.

⚠️ PRIVACY — THIS IS THE ONE PART OF THE EXTRACTION PIPELINE THAT LEAVES THE MACHINE.
`chat_files` is deliberately all-local (PaddleOCR, Kreuzberg, MarkItDown). This module would send
the image bytes to whatever gateway `brain.provider` resolves. See the ORPHANED note below: it is
not called and has no model configured, so nothing leaves the machine today.

NEVER raises: a failure returns ok:False and the attachment keeps whatever OCR found.


⚠️ ORPHANED 2026-08-02 — NOTHING IMPORTS THIS MODULE. The upload path
(`chat_artifacts.py:267-273`) reads images with LOCAL PaddleOCR only, and `vision_model` is ''
on every provider profile, so `describe()` would return {'ok': False} even if it were called.
Corrections to the text above, which predates that change: CHAT_VISION_ENABLED defaults to OFF
(see the ENABLED assignment below, not 'default on'), and the gateway is whatever brain.provider resolves (DeepInfra by
default), not Fireworks. Kept on disk as the reference implementation for restoring vision.
"""
import base64
import io
import os

# kimi-k3 measured against the account's other image-capable models (kimi-k2p6, inkling,
# qwen3p7-plus) on a real photo: clean, accurate, 4.7s. qwen3p7-plus was rejected — it leaks its
# chain of thought into `content` ("The user wants a factual description… 1. Identify the type…").
# Vision runs on the SAME gateway as everything else (brain/provider.py) — switch both with
# LLM_PROVIDER, or point vision alone somewhere else with CHAT_VISION_PROVIDER/CHAT_VISION_MODEL.
from brain import provider as _provider

VISION_PROVIDER = (os.environ.get("CHAT_VISION_PROVIDER") or _provider.PRIMARY).strip().lower()
MODEL = _provider.vision_model(VISION_PROVIDER)
API_URL = _provider.chat_url(VISION_PROVIDER)
# ⚠️ DEFAULT OFF. Image understanding is handled by the LOCAL PaddleOCR (PP-OCRv6 medium, §0bk) —
# it stays on the machine, costs nothing, and is what a PM actually attaches (screenshots, dashboards,
# error dialogs, documents: all text-bearing). A remote vision model is the ONLY component here that
# would send image bytes off the box, so it is opt-in, not opt-out.
# HONEST LIMIT: OCR transcribes CHARACTERS, it does not describe pictures. A photo or a chart with no
# labels yields "no text found" rather than a description. Set CHAT_VISION_ENABLED=1 to add that back.
ENABLED = os.environ.get("CHAT_VISION_ENABLED", "0") == "1"
TIMEOUT = float(os.environ.get("CHAT_VISION_TIMEOUT", "60"))
MAX_TOKENS = int(os.environ.get("CHAT_VISION_MAX_TOKENS", "900"))
# Longest edge sent to the model. A 4000px phone photo carries no more MEANING than a 1600px one for
# describing it, but it costs ~6x the bytes and can exceed the provider's own image limit outright.
MAX_PX = int(os.environ.get("CHAT_VISION_MAX_PX", "1600"))
JPEG_Q = int(os.environ.get("CHAT_VISION_JPEG_QUALITY", "85"))

# Written for THIS product: the images a PM actually pastes are dashboards, charts, error screenshots,
# UI mockups and whiteboard photos. Asking for "a description" gets a caption; asking for the specific
# things below gets something a later question can still be answered from.
PROMPT = (
    "Describe this image for someone who cannot see it and may ask about it later, so be specific and "
    "complete rather than brief.\n"
    "Cover, where each applies:\n"
    "· What kind of image it is (photo, screenshot, chart, diagram, UI mockup, whiteboard, document scan).\n"
    "· CHARTS/GRAPHS: the chart type, what each axis measures with its units and range, every series, the "
    "shape of the trend, and any values or labels you can actually read.\n"
    "· SCREENSHOTS/UI: the layout and what is where, the visible controls and their states, any error or "
    "empty state, and which application or page it appears to be.\n"
    "· DIAGRAMS: every box and its label, and the direction of the connections between them.\n"
    "· PHOTOS/SCENES: the setting, the notable objects and their arrangement, and what is happening.\n"
    "· Any writing you can read (numbers, labels, headings) — quote it exactly.\n"
    "State only what is actually visible. Do not guess at intent, do not invent numbers you cannot read, "
    "and say plainly when something is too small or blurred to make out. No preamble — start with the "
    "description itself."
)


def _shrink(data, mime):
    """Downscale to MAX_PX on the longest edge and re-encode. Returns (bytes, mime).

    Falls back to the ORIGINAL bytes on any failure — an image we cannot re-encode is still an image
    the model may be able to read, and refusing to describe it because Pillow disliked it would be the
    wrong trade.
    """
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data))
        im.load()
        w, h = im.size
        if max(w, h) <= MAX_PX and len(data) < 4 * 1024 * 1024:
            return data, (mime or "image/png")
        if max(w, h) > MAX_PX:
            scale = MAX_PX / float(max(w, h))
            im = im.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.LANCZOS)
        # RGB + JPEG: vision models do not use alpha, and a flattened JPEG is a fraction of the bytes.
        # (The text in a screenshot was already read by OCR at full resolution, so mild JPEG softening
        # here costs nothing that matters.)
        if im.mode not in ("RGB", "L"):
            im = im.convert("RGB")
        buf = io.BytesIO()
        im.save(buf, format="JPEG", quality=JPEG_Q, optimize=True)
        return buf.getvalue(), "image/jpeg"
    except Exception as e:                                   # noqa: BLE001
        print("[chat_vision] downscale failed, sending original:", type(e).__name__, e)
        return data, (mime or "image/png")


def _key():
    # LAZY — never snapshot at import (that would capture a pre-dotenv empty string).
    return _provider.api_key(VISION_PROVIDER).strip()


async def describe(data, mime="", name=""):
    """Describe an image → {ok, text, model, error}. Never raises.

    Async rather than threadpool: this is a network wait, and parking it on one of anyio's 40 shared
    worker threads for up to a minute would compete with the OCR subprocesses for the same pool.
    """
    if not ENABLED:
        return {"ok": False, "error": "vision disabled"}
    if not MODEL:
        return {"ok": False, "error": f"no vision model configured for provider {VISION_PROVIDER!r}"}
    if not _key():
        return {"ok": False, "error": f"{_provider.profile(VISION_PROVIDER)['key_env']} not set"}
    if not data:
        return {"ok": False, "error": "empty image"}
    try:
        import httpx
        payload, pmime = _shrink(data, mime)
        b64 = base64.b64encode(payload).decode("ascii")
        body = {
            "model": MODEL,
            "max_tokens": MAX_TOKENS,
            "temperature": 0,
            "messages": [{"role": "user", "content": [
                {"type": "text", "text": PROMPT},
                {"type": "image_url", "image_url": {"url": f"data:{pmime};base64,{b64}"}},
            ]}],
        }
        async with httpx.AsyncClient(timeout=TIMEOUT) as c:
            r = await c.post(API_URL, json=body, headers={
                "Authorization": f"Bearer {_key()}", "Content-Type": "application/json"})
        if r.status_code != 200:
            return {"ok": False, "error": f"vision HTTP {r.status_code}: {r.text[:160]}"}
        msg = ((r.json().get("choices") or [{}])[0].get("message") or {})
        text = (msg.get("content") or "").strip()
        if not text:
            return {"ok": False, "error": "vision returned nothing"}
        return {"ok": True, "text": text, "model": MODEL}
    except Exception as e:                                   # noqa: BLE001 — never break an upload
        return {"ok": False, "error": f"{type(e).__name__}: {str(e)[:160]}"}


def merge(description, ocr_text):
    """Combine the vision description and the OCR transcription into ONE labelled block.

    Labelled, because the two are different KINDS of evidence and the model should treat them
    differently: the OCR half is the literal characters in the image and can be quoted; the vision
    half is an AI's account of what it looks like and can be wrong about detail. Collapsing them into
    one anonymous blob invites the model to quote a description as if it were text on the screen.
    """
    parts = []
    if description:
        parts.append("[What the image shows — described by an AI vision model]\n" + description.strip())
    if ocr_text:
        parts.append("[Text read from the image by OCR — these are the literal characters]\n" + ocr_text.strip())
    return "\n\n".join(parts)
