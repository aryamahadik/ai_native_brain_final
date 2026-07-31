"""Standalone PP-OCR text extractor — run by the isolated PaddleOCR venv as a SUBPROCESS.

Usage:  <ppocr-venv>/bin/python ppocr_extract.py <input_path>
Prints the recognized text to stdout (one text line per detected line). On error: message to stderr,
exit 1. Images are OCR'd directly; PDFs are rendered page-by-page (pypdfium2) then OCR'd.

Kept OUT of the chat server process on purpose: PaddleOCR/PaddlePaddle live in their own venv so they
can't clash with the brain's torch/transformers, and their model memory is released when this exits.

MODEL TIER — PP-OCRv6 **medium** (2026-07-30). PaddleOCR ships v6 in tiny/small/medium tiers, and
`medium` is paddleocr 3.7's OWN default (`_pipelines/ocr.py::_get_ocr_model_names` returns
("PP-OCRv6_medium_det", "PP-OCRv6_medium_rec") when nothing is pinned) — the previous
`PP-OCRv5_mobile_*` pin was actively DOWNGRADING the engine below its own default.

MEASURED on a rendered code screenshot (14 lines of Python, ground truth known — the exact case that
matters for "the LLM must read all the code perfectly"):
    PP-OCRv5_mobile : 7/13 lines byte-exact · 97.92% char similarity
                      → mangled the docstring `\"\"\"` into `……\"`, dropped the space in
                        `unknown field: {…}` and in `return ' AND '.join(…)`
    PP-OCRv6_medium : 10/13 lines byte-exact · 99.07% char similarity — EVERY code line byte-perfect
The 3 remaining "misses" are the same on both engines and are not recognition errors: a source line
with a wide gap before a trailing `# comment` is detected as two text regions, so the lines shift by
one. All the text is present and correct.
Cost: 132 MB of models (vs 21 MB) and no measurable wall-clock penalty (28.3s vs 39.7s cold, the
difference is model-download/load noise, not inference).
"""
import os
import sys
import tempfile

# PP-OCR models (env-overridable). PP-OCRv6 tiers: tiny < small < **medium**. See the module docstring
# for the measured accuracy difference against the old PP-OCRv5_mobile pin.
DET = os.environ.get("CHAT_PPOCR_DET_MODEL", "PP-OCRv6_medium_det")
REC = os.environ.get("CHAT_PPOCR_REC_MODEL", "PP-OCRv6_medium_rec")
LANG = os.environ.get("CHAT_PPOCR_LANG", "").strip()
PDF_SCALE = float(os.environ.get("CHAT_PPOCR_PDF_SCALE", "2.0"))   # render DPI factor for PDF pages
PDF_MAX_PAGES = int(os.environ.get("CHAT_PPOCR_PDF_MAX_PAGES", "30"))
# Drop a recognised line below this confidence. PaddleOCR's own pipeline default is 0.0 (OCR.yaml
# `score_thresh: 0.0`), i.e. it keeps everything it guessed at — which on a photo with no writing in
# it means emitting shapes as words. Real text scores well above this (a clean screenshot line is
# >0.95), so 0.5 costs nothing on genuine content and removes the guesses.
MIN_SCORE = float(os.environ.get("CHAT_PPOCR_MIN_SCORE", "0.5"))


def make_ocr():
    from paddleocr import PaddleOCR
    kw = dict(use_doc_orientation_classify=False, use_doc_unwarping=False, use_textline_orientation=True)
    # `lang` and an explicit model name are MUTUALLY EXCLUSIVE in paddleocr 3.x — passing both makes it
    # warn "`lang` … will be ignored when model names … are not None" and silently drop the language.
    # So a caller who asks for a language gets language-selected models; otherwise we pin the tier above.
    if LANG:
        kw["lang"] = LANG
    else:
        if DET:
            kw["text_detection_model_name"] = DET
        if REC:
            kw["text_recognition_model_name"] = REC
    if MIN_SCORE > 0:
        kw["text_rec_score_thresh"] = MIN_SCORE
    return PaddleOCR(**kw)


def _texts(result):
    """Pull recognized strings out of a PaddleOCR 3.x predict() result (list of OCRResult dicts), with
    fallbacks for the legacy [[box,(text,score)], …] shape.

    The per-line confidence is applied HERE as well as via the pipeline's own `text_rec_score_thresh`.
    Belt and braces on purpose: the constructor kwarg is version-dependent, and a silently-ignored
    threshold would put invented words in front of the model with no sign anything went wrong.
    """
    out = []
    for res in (result or []):
        rec = scores = None
        try:
            rec = res["rec_texts"]                       # PaddleOCR 3.x
            scores = res.get("rec_scores")
        except Exception:
            rec = getattr(res, "rec_texts", None)
            scores = getattr(res, "rec_scores", None)
        if rec:
            for i, t in enumerate(rec):
                if not t:
                    continue
                if scores is not None and i < len(scores):
                    try:
                        if float(scores[i]) < MIN_SCORE:
                            continue
                    except (TypeError, ValueError):
                        pass                             # unreadable score → keep the line
                out.append(str(t))
            continue
        # legacy 2.x shape: res is a list of [box, (text, score)]
        try:
            for line in res:
                if isinstance(line, (list, tuple)) and len(line) >= 2 and isinstance(line[1], (list, tuple)):
                    if line[1] and line[1][0]:
                        out.append(str(line[1][0]))
        except TypeError:
            pass
    return out


def ocr_image(ocr, path):
    return _texts(ocr.predict(path))


def ocr_pdf(ocr, path):
    import pypdfium2 as pdfium
    pdf = pdfium.PdfDocument(path)
    lines = []
    try:
        n = min(len(pdf), PDF_MAX_PAGES)
        for i in range(n):
            page = pdf[i]
            pil = page.render(scale=PDF_SCALE).to_pil()
            with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as f:
                pil.save(f.name)
                tmp = f.name
            try:
                lines.extend(ocr_image(ocr, tmp))
            finally:
                try:
                    os.unlink(tmp)
                except OSError:
                    pass
    finally:
        pdf.close()
    return lines


def main():
    if len(sys.argv) < 2:
        sys.stderr.write("usage: ppocr_extract.py <input_path>")
        sys.exit(2)
    path = sys.argv[1]
    ocr = make_ocr()
    ext = os.path.splitext(path)[1].lower()
    lines = ocr_pdf(ocr, path) if ext == ".pdf" else ocr_image(ocr, path)
    sys.stdout.write("\n".join(lines))


if __name__ == "__main__":
    try:
        main()
    except Exception as e:                                # noqa: BLE001
        sys.stderr.write(f"{type(e).__name__}: {e}")
        sys.exit(1)
