"""pdf_render.py — the PDF render worker (runs in system-python3 via Playwright).

Invoked as a subprocess:  python3 -m reports.pdf_render <input.json> <output.pdf>
  input.json = {"report": <stored report {meta,investigation,spec}>, "logo_data_uri": "data:..."}

It builds the premium HTML (reports.html_render) and drives headless Chromium's native
PDF engine (Playwright) — the highest-fidelity, low-compute path (Chromium + the headless
shell are already installed here; the chat-server .venv has neither). Isolated: no DB, no
LLM, no network — it only turns a report dict into PDF bytes. Prints "OK <n>" on success.

The running footer (wordmark · CONFIDENTIAL · Page X / Y) is added here via Playwright's
footer template — the one thing that needs real, per-page page numbers.
"""

import json
import sys

from reports.html_render import render_report_html


def render(input_path, output_path):
    with open(input_path, "r", encoding="utf-8") as fh:
        payload = json.load(fh)
    report = payload.get("report") or {}
    logo = payload.get("logo_data_uri") or None
    html = render_report_html(report, logo_data_uri=logo)

    from playwright.sync_api import sync_playwright
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True, args=["--no-sandbox", "--disable-dev-shm-usage"])
        try:
            page = browser.new_page()
            page.emulate_media(media="print")
            page.set_content(html, wait_until="load")
            # CSS @page owns the layout — margined content pages + named `@page bleed{margin:0}` for
            # full-bleed cover / chapter openers / thesis. Playwright margins are 0 so they don't clip.
            page.pdf(
                path=output_path,
                print_background=True,
                prefer_css_page_size=True,
                margin={"top": "0", "bottom": "0", "left": "0", "right": "0"},
            )
        finally:
            browser.close()


def main(argv):
    if len(argv) < 3:
        print("usage: python3 -m reports.pdf_render <input.json> <output.pdf>", file=sys.stderr)
        return 2
    try:
        render(argv[1], argv[2])
    except Exception as e:
        import traceback
        traceback.print_exc()
        print(f"ERROR {type(e).__name__}: {e}", file=sys.stderr)
        return 1
    print("OK")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
