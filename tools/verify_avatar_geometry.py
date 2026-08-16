"""Gate — a presence badge and the hole punched for it must land on the SAME point.

WHY THIS EXISTS, and it is a hole in a gate rather than only a hole in the product.

`StatusDot.css` positions the badge at `--sd-anchor` of the HOST, and punches the matching hole at
`--sd-anchor` of the host's AVATAR CHILD (`.sd-host > :not(.sd)`). Those are the same point only
while the two boxes are the same size. Nothing enforced that.

`tools/verify_avatar_presence.js` already checks a great deal about these badges, but every one of
its host checks reads SOURCE: it verifies that `--sd-dot` equals the `size` prop, that an anchor is
declared, that `.sd-host` is present iff a badge is drawn. All true of MasterPanel's account tile —
and its badge was still 2.78px below its own hole, because `.acct__av` was `position:relative` and
nothing else, so it was a block whose height came from the INLINE STRUT (35px) rather than from its
32px avatar. No amount of source reading can see that; it is a layout fact and it needs a layout
engine. So this gate renders the real DOM shape with the real stylesheets and MEASURES.

    python3 -m tools.verify_avatar_geometry

⚠️ COVERAGE IS PARTIAL AND IS REPORTED AS SUCH. Each case below MODELS one host's DOM. A host this
file does not model is NOT covered, and the summary says how many that is — a geometry gate that
implied whole-app coverage would be the same species of overclaim it was written to catch.

Needs Playwright (python) + chromium. No server, no network, no DB.
"""
from __future__ import annotations

import math
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
FE = ROOT / "frontend"

PASS: list[str] = []
FAIL: list[str] = []
# Hosts that exist in the app but are NOT modelled here. Named so the shortfall is legible.
UNMODELLED = [
    "components/livechat/util.js Avatar (23 call sites)",
    "components/UserAvatar.js (team, settings, activity, comments)",
    "components/profile/ProfileCard.js",
]

TOL = 0.5   # px. Sub-pixel rounding is fine; a visible offset is not.


def check(desc: str, ok: bool, detail: str = "") -> bool:
    (PASS if ok else FAIL).append(desc)
    print(f"  {'PASS' if ok else 'FAIL'}  {desc}" + (f"   [{detail}]" if detail and not ok else ""))
    return ok


def anchor(radius_frac: float) -> str:
    """Mirror of StatusDot.js::dotAnchor — the 45° point on a box with that corner radius."""
    k = max(0.0, min(0.5, radius_frac))
    return f"{((1 - k) + k / math.sqrt(2)) * 100:.2f}%"


def page_html(host_cls: str, host_style: str, avatar_px: int, dot_px: int, anchor_pct: str) -> str:
    """One host, modelled: a `.sd-host` wrapper around an avatar box, with the badge as a SIBLING."""
    return f"""<!doctype html><html><body style="margin:0;font:14px/1.45 system-ui">
<div style="width:240px;background:#1a1815;padding:8px">
  <div class="acct">
    <span class="{host_cls} sd-host" id="host"
          style="--sd-dot:{dot_px}px;--sd-anchor:{anchor_pct};{host_style}">
      <span id="avatar" style="overflow:hidden;padding:0;width:{avatar_px}px;height:{avatar_px}px;
            border-radius:8px;display:inline-flex;background:transparent">
        <span style="width:{avatar_px}px;height:{avatar_px}px;display:block;background:#4a7"></span>
      </span>
      <svg class="sd" id="dot" width="{dot_px}" height="{dot_px}" viewBox="0 0 24 24">
        <circle cx="12" cy="12" r="12" fill="#23a55a"/></svg>
    </span>
    <span class="acct__meta"><span class="acct__name">Name</span>
      <span class="acct__status">status</span></span>
  </div></div></body></html>"""


MEASURE = """() => {
  const g = (id) => { const b = document.getElementById(id).getBoundingClientRect();
    return { w:+b.width.toFixed(2), h:+b.height.toFixed(2), top:+b.top.toFixed(2),
             left:+b.left.toFixed(2), cx:+(b.left+b.width/2).toFixed(2),
             cy:+(b.top+b.height/2).toFixed(2) }; };
  const host = g('host'), av = g('avatar'), dot = g('dot');
  const frac = parseFloat(getComputedStyle(document.getElementById('host'))
                 .getPropertyValue('--sd-anchor')) / 100;
  // Where the HOLE is centred: --sd-anchor of the AVATAR's own box (that is the masked element).
  const holeX = av.left + av.w * frac, holeY = av.top + av.h * frac;
  const mask = getComputedStyle(document.getElementById('avatar')).maskImage
            || getComputedStyle(document.getElementById('avatar')).webkitMaskImage;
  return { hostH: host.h, hostW: host.w, avH: av.h, avW: av.w,
           dx: +(dot.cx - holeX).toFixed(2), dy: +(dot.cy - holeY).toFixed(2),
           masked: !!(mask && mask !== 'none') };
}"""


def main() -> int:
    try:
        from playwright.sync_api import sync_playwright
    except Exception as e:                                              # noqa: BLE001
        # ⚠️ A SKIP, not a pass. A geometry gate with no layout engine measured nothing, and
        # reporting that as green is exactly the failure this file exists to prevent (§0bu).
        print(f"SKIP: playwright is unavailable in this interpreter ({e}).")
        print(f"      interpreter: {sys.prefix}")
        print("0 passed, 0 failed, 1 skipped")
        return 0

    sd_css = (FE / "components" / "StatusDot.css").read_text(encoding="utf-8")
    app_css = (FE / "app" / "styles" / "app.css").read_text(encoding="utf-8")

    # (label, host class, inline host style, avatar px, badge px, corner radius px)
    # MasterPanel's account tile, both rail states — the host that regressed. Its radius is the
    # design system's `--r` (8px), which is what MasterPanel.js feeds dotAnchor.
    CASES = [
        ("MasterPanel account tile, expanded",  "acct__av", "", 32, 10, 8),
        ("MasterPanel account tile, collapsed", "acct__av", "", 28,  9, 8),
    ]

    print(f"stylesheets: StatusDot.css + app.css   [{sys.prefix}]")
    rule = next((ln.strip() for ln in app_css.splitlines() if ln.startswith(".acct__av{")), "(absent)")
    print(f"rule under test: {rule}\n")

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            for label, cls, style, av_px, dot_px, rad_px in CASES:
                page = browser.new_page()
                page.set_content(page_html(cls, style, av_px, dot_px, anchor(rad_px / av_px)))
                page.add_style_tag(content=sd_css)
                page.add_style_tag(content=app_css)
                m = page.evaluate(MEASURE)
                page.close()

                aligned = abs(m["dx"]) < TOL and abs(m["dy"]) < TOL
                check(f"{label}: badge sits on its own hole "
                      f"(dx {m['dx']:+.2f}, dy {m['dy']:+.2f})", aligned,
                      f"host {m['hostW']}x{m['hostH']} vs avatar {m['avW']}x{m['avH']} — "
                      f"the host box must hug the avatar, or the two anchors resolve to "
                      f"different points")
                # The host box hugging the avatar is the CAUSE; assert it directly so a failure
                # names the reason rather than only the symptom.
                check(f"{label}: host box == avatar box",
                      abs(m["hostH"] - m["avH"]) < TOL and abs(m["hostW"] - m["avW"]) < TOL,
                      f"host {m['hostW']}x{m['hostH']}, avatar {m['avW']}x{m['avH']}")
                check(f"{label}: the hole is actually punched", m["masked"])

            # Non-vacuity: with the hugging declarations removed, this MUST go red. A geometry gate
            # that cannot fail is worth nothing, and the shipped rule is one line from being reverted.
            page = browser.new_page()
            page.set_content(page_html("acct__av", "", 32, 10, anchor(8 / 32)))
            page.add_style_tag(content=sd_css)
            page.add_style_tag(content=app_css)
            page.add_style_tag(content=".acct__av{ display:block; line-height:normal; }")
            bad = page.evaluate(MEASURE)
            page.close()
            check("non-vacuity: reverting the host to a strut-sized block IS detected",
                  abs(bad["dy"]) >= TOL,
                  f"dy {bad['dy']:+.2f} — the check would not have caught the original defect")
        finally:
            browser.close()

    print("\n  coverage: 2 host states modelled; NOT modelled here — "
          + "; ".join(UNMODELLED))
    print("=" * 74)
    print(f"{len(PASS)} passed, {len(FAIL)} failed   [{sys.prefix}]")
    for f in FAIL:
        print(f"   x {f}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
