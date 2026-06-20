"""Standalone PP-OCRv5 text extractor — run by the isolated PaddleOCR venv as a SUBPROCESS.

Usage:  <ppocr-venv>/bin/python ppocr_extract.py <input_path>
Prints the recognized text to stdout (one text line per detected line). On error: message to stderr,
exit 1. Images are OCR'd directly; PDFs are rendered page-by-page (pypdfium2) then OCR'd.

Kept OUT of the chat server process on purpose: PaddleOCR/PaddlePaddle live in their own venv so they
can't clash with the brain's torch/transformers, and their model memory is released when this exits.
"""
import os
import sys
import tempfile

# PP-OCRv5 models (env-overridable). mobile = lightweight/CPU/fast (easy compute); server = max accuracy.
DET = os.environ.get("CHAT_PPOCR_DET_MODEL", "PP-OCRv5_mobile_det")
REC = os.environ.get("CHAT_PPOCR_REC_MODEL", "PP-OCRv5_mobile_rec")
LANG = os.environ.get("CHAT_PPOCR_LANG", "").strip()
PDF_SCALE = float(os.environ.get("CHAT_PPOCR_PDF_SCALE", "2.0"))   # render DPI factor for PDF pages
PDF_MAX_PAGES = int(os.environ.get("CHAT_PPOCR_PDF_MAX_PAGES", "30"))


def make_ocr():
    from paddleocr import PaddleOCR
    kw = dict(use_doc_orientation_classify=False, use_doc_unwarping=False, use_textline_orientation=True)
    if DET:
        kw["text_detection_model_name"] = DET
    if REC:
        kw["text_recognition_model_name"] = REC
    if LANG:
        kw["lang"] = LANG
    return PaddleOCR(**kw)


def _texts(result):
    """Pull recognized strings out of a PaddleOCR 3.x predict() result (list of OCRResult dicts), with
    fallbacks for the legacy [[box,(text,score)], …] shape."""
    out = []
    for res in (result or []):
        rec = None
        try:
            rec = res["rec_texts"]                       # PaddleOCR 3.x
        except Exception:
            rec = getattr(res, "rec_texts", None)
        if rec:
            out.extend(str(t) for t in rec if t)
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
