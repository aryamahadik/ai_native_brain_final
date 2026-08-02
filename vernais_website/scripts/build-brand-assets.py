#!/usr/bin/env python3
"""Rebuild the shipped brand assets from the masters in design/brand/.

The masters are dark ink on transparent. Every brand surface on both sites is
dark, so the shipped art is the same shape with the ink recolored white and the
baked-in padding trimmed. See design/brand/README.md.

Needs Pillow. One-off, not wired into npm run verify:

    python3 scripts/build-brand-assets.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICON_BG = (9, 9, 11, 255)

# mark_end: x in the trimmed master where the symbol stops and the wordmark
# begins, measured from the widest run of fully transparent columns.
BRANDS = [
    {
        "master": "design/brand/vernais-logo-master.png",
        "mark_end": 260,
        "lockup": "public/assets/brand/vernais-logo.png",
        "mark": "public/assets/brand/vernais-mark.png",
        "icon_dir": "public",
        "max_width": 1200,
    },
    {
        "master": "design/brand/atmosphor-logo-master.png",
        "mark_end": 986,
        "lockup": "sites/atmosphor/assets/atmosphor-logo.png",
        "mark": "sites/atmosphor/assets/atmosphor-mark.png",
        "icon_dir": "sites/atmosphor/assets",
        "max_width": 1200,
    },
]


def whiten(im):
    """Recolor ink to pure white, preserving the antialiased alpha edge."""
    out = im.copy()
    out.putdata([(255, 255, 255, a) for (_, _, _, a) in im.getdata()])
    return out


def fit(im, width):
    if im.size[0] <= width:
        return im
    return im.resize((width, round(im.size[1] * width / im.size[0])), Image.LANCZOS)


def icon(mark, size, pad):
    """White mark centered on a dark rounded square, opaque so it reads on any tab bar."""
    canvas = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(canvas).rounded_rectangle(
        [0, 0, size - 1, size - 1], radius=int(size * 0.22), fill=ICON_BG
    )
    inner = int(size * (1 - pad * 2))
    m = mark.copy()
    m.thumbnail((inner, inner), Image.LANCZOS)
    canvas.alpha_composite(m, ((size - m.size[0]) // 2, (size - m.size[1]) // 2))
    return canvas


def save(im, rel):
    path = ROOT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    im.save(path, optimize=True)
    print(f"  {rel:45s} {str(im.size):12s} {path.stat().st_size / 1024:6.1f} KB")


def main():
    for b in BRANDS:
        master = Image.open(ROOT / b["master"]).convert("RGBA")
        print(f"{b['master']} ({master.size[0]}x{master.size[1]})")

        art = whiten(master.crop(master.getbbox()))
        save(fit(art, b["max_width"]), b["lockup"])

        mark = art.crop((0, 0, b["mark_end"], art.size[1]))
        mark = mark.crop(mark.getbbox())
        save(fit(mark, 512), b["mark"])

        # 32px runs tighter padding, it has too few pixels to spare.
        save(icon(mark, 32, 0.10), f"{b['icon_dir']}/favicon-32.png")
        save(icon(mark, 180, 0.18), f"{b['icon_dir']}/apple-touch-icon.png")

        # GOOGLE'S SEARCH FAVICON — the mark shown beside the result, next to the site name.
        # It must be a SQUARE MULTIPLE OF 48px; a 32x32 is below the documented minimum and simply
        # does not qualify, which is why the site had no icon in search. 48 is the floor, the larger
        # sizes cover high-DPI results, Android home screens and PWA installs from one source of
        # truth. Google picks whichever it likes best from the declared set.
        for size in (48, 96, 144, 192, 512):
            save(icon(mark, size, 0.18), f"{b['icon_dir']}/icon-{size}.png")
        print()


if __name__ == "__main__":
    main()
