"""pdf.py — server-side wrapper: render a stored report to premium PDF bytes.

Spawns the Playwright render worker (reports.pdf_render) in system-python3 — the same
subprocess idiom the investigations / measure-recompute use — so the chat-server process
(whose venv lacks Playwright/Chromium) doesn't need them and the event loop is never
blocked by the sync Playwright API. Returns the PDF bytes, or None on failure.

The Vernais cover logo is embedded once as a downscaled base64 data-URI (best-effort;
falls back to the full asset, then to a text wordmark in the template).
"""

import base64
import json
import os
import subprocess
from security.subproc_env import untrusted_env
import tempfile
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
BRAIN_PYTHON = os.environ.get(
    "BRAIN_PYTHON", "/Library/Frameworks/Python.framework/Versions/3.12/bin/python3")
_LOGO_PATH = PROJECT_ROOT / "frontend" / "public" / "atmosphor-logo-trim.png"
_RENDER_TIMEOUT = int(os.environ.get("REPORT_PDF_TIMEOUT", "120"))

_logo_cache = None   # computed once per process


def _logo_data_uri():
    global _logo_cache
    if _logo_cache is not None:
        return _logo_cache or None
    _logo_cache = ""
    try:
        if not _LOGO_PATH.exists():
            return None
        raw = _LOGO_PATH.read_bytes()
        # Downscale to keep the embedded data-URI light (best-effort; full asset if PIL absent).
        try:
            import io
            from PIL import Image
            img = Image.open(io.BytesIO(raw))
            if img.width > 480:
                h = int(img.height * (480 / img.width))
                img = img.resize((480, h), Image.LANCZOS)
            buf = io.BytesIO()
            img.save(buf, format="PNG", optimize=True)
            raw = buf.getvalue()
        except Exception:
            pass
        _logo_cache = "data:image/png;base64," + base64.b64encode(raw).decode("ascii")
    except Exception as e:
        print("[reports.pdf] logo load failed:", e)
        _logo_cache = ""
    return _logo_cache or None


def render_pdf(report, timeout=None):
    """Render a stored report dict → PDF bytes (or None). `report` = {meta, investigation, spec}."""
    if not isinstance(report, dict) or not (report.get("spec") or {}).get("sections"):
        return None
    payload = {"report": report, "logo_data_uri": _logo_data_uri()}
    with tempfile.TemporaryDirectory(prefix="atmos_report_") as d:
        inp = os.path.join(d, "report.json")
        outp = os.path.join(d, "report.pdf")
        try:
            with open(inp, "w", encoding="utf-8") as fh:
                json.dump(payload, fh)
        except Exception as e:
            print("[reports.pdf] write input failed:", e)
            return None
        try:
            proc = subprocess.run(
                [BRAIN_PYTHON, "-m", "reports.pdf_render", inp, outp],
                cwd=str(PROJECT_ROOT), capture_output=True, text=True,
                timeout=timeout or _RENDER_TIMEOUT,
                env=untrusted_env(allow_prefixes=("PLAYWRIGHT_",), extra={"PYTHONUNBUFFERED": "1"}),
            )
        except subprocess.TimeoutExpired:
            print("[reports.pdf] render timed out")
            return None
        except Exception as e:
            print(f"[reports.pdf] spawn failed ({e}); check BRAIN_PYTHON={BRAIN_PYTHON}")
            return None
        if proc.returncode != 0 or not os.path.exists(outp):
            print("[reports.pdf] render failed:", (proc.stderr or "")[-800:])
            return None
        try:
            with open(outp, "rb") as fh:
                return fh.read()
        except Exception as e:
            print("[reports.pdf] read output failed:", e)
            return None


def pdf_filename(report):
    meta = (report or {}).get("meta") or {}
    base = (meta.get("human_id") or meta.get("name") or "initiative-report")
    safe = "".join(ch if ch.isalnum() or ch in "-_" else "-" for ch in str(base)).strip("-") or "report"
    return f"{safe}-report.pdf"
