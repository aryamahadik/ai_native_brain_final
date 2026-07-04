"""artwork.py — the generative editorial ARTWORK engine for the premium PDF report.

McKinsey-style reports lead with full-bleed, deep-blue abstract "tech" imagery (isometric
cube fields, converging light beams, node networks, orbits, contour fields…). We can't
embed stock photos in a self-contained PDF, so this module GENERATES that imagery as
crisp inline SVG — seeded from the initiative so:
  • every initiative's report looks visually distinct (different motif + palette + layout),
  • the same report version renders identically (reproducible PDFs; re-generating an
    initiative — a new version — freshens the look),
  • the art is themed to the initiative (palette biased by its category; density hinted by
    its real signal / integration / confidence numbers).

Pure Python + `random` (seeded). No dependencies, no network — runs in the PDF subprocess.

Public API:
  seed_for(iid, version)                      -> int
  choose_theme(seed, category, data)          -> theme dict {palette, motifs, variant, ...}
  art(theme, role, w, h, motif=None, data=)   -> full <svg> string (unique scoped ids)
"""

import hashlib
import math
import random


# ── palettes ──────────────────────────────────────────────────────────────────────
# Each: deep→mid→bright background stops, the accent, a set of "light" motif colors, and
# a warm SPARK accent (the amber flecks McKinsey scatters through the blue). Tuned to read
# premium in print (-webkit-print-color-adjust: exact forces these through Chromium's PDF).
PALETTES = {
    "cobalt":  {"bg": ["#050f47", "#0e2296", "#1f46e0"], "accent": "#2a54ff", "lights": ["#eaf1ff", "#8fb4ff", "#4f86ff"], "spark": "#ffb03a"},
    "azure":   {"bg": ["#04234f", "#0a4aa8", "#2e8bff"], "accent": "#1f7aff", "lights": ["#eef6ff", "#9fd0ff", "#57a8ff"], "spark": "#ffc24d"},
    "indigo":  {"bg": ["#0a0942", "#291a86", "#5433d6"], "accent": "#6a4bff", "lights": ["#efeaff", "#b7a3ff", "#8163ff"], "spark": "#ff6ad0"},
    "teal":    {"bg": ["#032630", "#065f6f", "#0aa6b4"], "accent": "#0bb8c4", "lights": ["#e9feff", "#93ecf2", "#37cdd8"], "spark": "#c6ff5e"},
    "royal":   {"bg": ["#0a1636", "#182f6e", "#2f57c9"], "accent": "#3b6fe0", "lights": ["#eef2ff", "#a6bdf5", "#5f86e8"], "spark": "#ffbf4a"},
    "violet":  {"bg": ["#1a0733", "#40167a", "#7a2edb"], "accent": "#8a3bff", "lights": ["#f6ecff", "#cfa8ff", "#a768ff"], "spark": "#ff8a5e"},
}

# category → a preferred palette FAMILY (so the art relates to the initiative), plus the
# seed picks among close variants for per-report variety.
CATEGORY_FAMILY = {
    "reliability": ["cobalt", "royal", "azure"],
    "quality":     ["royal", "cobalt", "azure"],
    "performance": ["azure", "cobalt", "teal"],
    "growth":      ["teal", "azure", "cobalt"],
    "security":    ["indigo", "violet", "royal"],
    "compliance":  ["indigo", "royal", "cobalt"],
    "cost":        ["teal", "royal", "azure"],
    "ux":          ["violet", "indigo", "azure"],
}
_ALL_FAMILIES = list(PALETTES.keys())

MOTIFS = ["cubes", "beams", "network", "orbits", "contours", "aurora", "dataforest", "grid"]


def seed_for(iid, version):
    key = f"{iid or ''}:{int(version or 1)}"
    return int(hashlib.sha1(key.encode("utf-8")).hexdigest()[:12], 16)


def _rng(seed, salt=""):
    return random.Random(f"{seed}:{salt}")


def choose_theme(seed, category=None, data=None):
    """Pick a per-report palette + a shuffled motif rotation + a layout variant. Deterministic
    for (seed) so a report is stable, but distinct across initiatives."""
    rng = _rng(seed, "theme")
    fam_opts = CATEGORY_FAMILY.get((category or "").strip().lower(), _ALL_FAMILIES)
    palette_name = rng.choice(fam_opts)
    pal = PALETTES[palette_name]
    # a shuffled motif order → cover motif + a distinct motif per chapter opener
    motifs = MOTIFS[:]
    rng.shuffle(motifs)
    return {
        "palette_name": palette_name,
        "pal": pal,
        "motifs": motifs,
        "cover_motif": motifs[0],
        "variant": rng.randint(0, 3),        # layout variant (cover text side, stat placement…)
        "cover_side": rng.choice(["left", "left", "right"]),  # bias to left (McKinsey)
        "seed": seed,
    }


# ── color helpers ───────────────────────────────────────────────────────────────────
def _hex_to_rgb(h):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def _rgba(h, a):
    r, g, b = _hex_to_rgb(h)
    return f"rgba({r},{g},{b},{a:.3f})"


# ── motif renderers — each returns inner SVG markup (shapes only) ────────────────────
def _m_cubes(rng, W, H, pal, data=None):
    """Isometric cube field drifting toward a corner — the signature McKinsey cover motif."""
    out = []
    n = 150 + rng.randint(0, 120)
    if data and data.get("signals"):
        n = max(90, min(320, 60 + int(data["signals"]) * 2))
    fx, fy = rng.choice([(W * 0.72, H * 0.62), (W * 0.66, H * 0.7), (W * 0.5, H * 0.72)])
    lights = pal["lights"]
    for _ in range(n):
        # gaussian-ish cluster toward the focal corner, thinning outward
        ang = rng.uniform(0, 2 * math.pi)
        rad = abs(rng.gauss(0, 1)) * (min(W, H) * 0.55)
        x = fx + math.cos(ang) * rad
        y = fy + math.sin(ang) * rad
        if x < -40 or x > W + 40 or y < -40 or y > H + 40:
            continue
        s = rng.uniform(4, 16) * (1.0 - 0.5 * (rad / (min(W, H) * 0.6)))
        s = max(3, s)
        op = max(0.12, min(0.92, 1.15 - rad / (min(W, H) * 0.55)))
        spark = rng.random() < 0.08
        top = pal["spark"] if spark else lights[0]
        left = pal["spark"] if spark else lights[2]
        right = pal["spark"] if spark else lights[1]
        hx = s * 0.86
        # top / left / right faces of an iso cube
        out.append(f'<polygon points="{x:.1f},{y - s:.1f} {x + hx:.1f},{y - s / 2:.1f} {x:.1f},{y:.1f} {x - hx:.1f},{y - s / 2:.1f}" fill="{_rgba(top, op)}"/>')
        out.append(f'<polygon points="{x - hx:.1f},{y - s / 2:.1f} {x:.1f},{y:.1f} {x:.1f},{y + s:.1f} {x - hx:.1f},{y + s / 2:.1f}" fill="{_rgba(left, op * 0.55)}"/>')
        out.append(f'<polygon points="{x + hx:.1f},{y - s / 2:.1f} {x:.1f},{y:.1f} {x:.1f},{y + s:.1f} {x + hx:.1f},{y + s / 2:.1f}" fill="{_rgba(right, op * 0.78)}"/>')
    return "".join(out)


def _m_beams(rng, W, H, pal, data=None):
    """Light beams fanning from a focal point (converging-data look)."""
    out = []
    fx, fy = -W * 0.05, H * rng.uniform(0.4, 0.6)
    n = 34 + rng.randint(0, 22)
    for i in range(n):
        t = i / n
        ang = math.radians(-42 + t * 84) + rng.uniform(-0.03, 0.03)
        L = W * 1.25
        ex, ey = fx + math.cos(ang) * L, fy + math.sin(ang) * L
        w = rng.uniform(0.6, 2.2)
        col = rng.choice(pal["lights"])
        op = rng.uniform(0.18, 0.6)
        out.append(f'<line x1="{fx:.1f}" y1="{fy:.1f}" x2="{ex:.1f}" y2="{ey:.1f}" stroke="{_rgba(col, op)}" stroke-width="{w:.2f}"/>')
    # glowing nodes riding the beams
    for _ in range(50 + rng.randint(0, 40)):
        t = rng.random() ** 0.6
        ang = math.radians(-42 + rng.random() * 84)
        d = t * W * 1.1
        x, y = fx + math.cos(ang) * d, fy + math.sin(ang) * d
        r = rng.uniform(1.2, 4.0)
        spark = rng.random() < 0.1
        col = pal["spark"] if spark else pal["lights"][0]
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" fill="{_rgba(col, rng.uniform(0.4, 0.95))}"/>')
    return "".join(out)


def _m_network(rng, W, H, pal, data=None):
    """A node-link graph — clustered glowing nodes + faint edges."""
    out = []
    n = 46 + rng.randint(0, 40)
    if data and data.get("integrations"):
        n = max(30, min(90, 24 + int(data["integrations"]) * 6))
    pts = []
    clusters = [(W * rng.uniform(0.2, 0.8), H * rng.uniform(0.2, 0.8)) for _ in range(rng.randint(3, 5))]
    for _ in range(n):
        cx, cy = rng.choice(clusters)
        x = min(W, max(0, cx + rng.gauss(0, W * 0.13)))
        y = min(H, max(0, cy + rng.gauss(0, H * 0.13)))
        pts.append((x, y))
    for i, (x, y) in enumerate(pts):
        for j in range(i + 1, len(pts)):
            x2, y2 = pts[j]
            d = math.hypot(x - x2, y - y2)
            if d < W * 0.16 and rng.random() < 0.5:
                out.append(f'<line x1="{x:.1f}" y1="{y:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{_rgba(pal["lights"][2], 0.28)}" stroke-width="0.7"/>')
    for x, y in pts:
        r = rng.uniform(2.2, 6.5)
        spark = rng.random() < 0.12
        col = pal["spark"] if spark else rng.choice(pal["lights"][:2])
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r * 2.4:.1f}" fill="{_rgba(col, 0.10)}"/>')
        out.append(f'<circle cx="{x:.1f}" cy="{y:.1f}" r="{r:.1f}" fill="{_rgba(col, 0.9)}"/>')
    return "".join(out)


def _m_orbits(rng, W, H, pal, data=None):
    """Concentric orbit rings with travelling dots + a bright core."""
    out = []
    cx, cy = W * rng.uniform(0.35, 0.7), H * rng.uniform(0.4, 0.62)
    rings = rng.randint(5, 8)
    base = min(W, H) * 0.09
    for k in range(1, rings + 1):
        rr = base * k * rng.uniform(0.9, 1.15)
        ry = rr * rng.uniform(0.5, 0.85)
        rot = rng.uniform(-30, 30)
        out.append(f'<ellipse cx="{cx:.1f}" cy="{cy:.1f}" rx="{rr:.1f}" ry="{ry:.1f}" fill="none" stroke="{_rgba(pal["lights"][2], 0.35)}" stroke-width="1" transform="rotate({rot:.1f} {cx:.1f} {cy:.1f})"/>')
        for _ in range(rng.randint(1, 3)):
            a = rng.uniform(0, 2 * math.pi)
            px = cx + math.cos(a) * rr
            py = cy + math.sin(a) * ry
            # rotate the point around center by rot
            ar = math.radians(rot)
            dx, dy = px - cx, py - cy
            rx = cx + dx * math.cos(ar) - dy * math.sin(ar)
            rey = cy + dx * math.sin(ar) + dy * math.cos(ar)
            spark = rng.random() < 0.15
            col = pal["spark"] if spark else pal["lights"][0]
            out.append(f'<circle cx="{rx:.1f}" cy="{rey:.1f}" r="{rng.uniform(2, 4):.1f}" fill="{_rgba(col, 0.9)}"/>')
    out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{base * 0.6:.1f}" fill="{_rgba(pal["lights"][0], 0.16)}"/>')
    out.append(f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{base * 0.28:.1f}" fill="{_rgba(pal["lights"][0], 0.85)}"/>')
    return "".join(out)


def _m_contours(rng, W, H, pal, data=None):
    """Topographic contour field — nested flowing lines."""
    out = []
    layers = 16 + rng.randint(0, 10)
    amp = H * rng.uniform(0.04, 0.08)
    freq = rng.uniform(1.4, 2.6)
    phase0 = rng.uniform(0, 6)
    for k in range(layers):
        y0 = H * (k / layers) * 1.05
        pts = []
        for i in range(41):
            x = W * i / 40
            y = y0 + math.sin(freq * (i / 40) * 2 * math.pi + phase0 + k * 0.5) * amp * (0.6 + 0.4 * math.sin(k))
            pts.append(f"{x:.1f},{y:.1f}")
        op = 0.10 + 0.4 * (k / layers)
        col = pal["lights"][2] if k % 3 else pal["lights"][1]
        out.append(f'<polyline points="{" ".join(pts)}" fill="none" stroke="{_rgba(col, op)}" stroke-width="{rng.uniform(0.7,1.4):.2f}"/>')
    return "".join(out)


def _m_aurora(rng, W, H, pal, data=None, prefix="a"):
    """Soft overlapping radial-gradient blobs (defs returned via the caller's grad list)."""
    defs, out = [], []
    for i in range(6 + rng.randint(0, 3)):
        gx, gy = rng.uniform(0.1, 0.9), rng.uniform(0.1, 0.9)
        rr = rng.uniform(0.25, 0.55)
        col = rng.choice(pal["lights"] + [pal["spark"]])
        gid = f"{prefix}g{i}"
        defs.append(
            f'<radialGradient id="{gid}" cx="{gx:.2f}" cy="{gy:.2f}" r="{rr:.2f}">'
            f'<stop offset="0%" stop-color="{_rgba(col, rng.uniform(0.25, 0.5))}"/>'
            f'<stop offset="100%" stop-color="{_rgba(col, 0)}"/></radialGradient>'
        )
        out.append(f'<rect x="0" y="0" width="{W}" height="{H}" fill="url(#{gid})"/>')
    return "".join(out), "".join(defs)


def _m_grid(rng, W, H, pal, data=None):
    """A perspective circuit grid with glowing pads."""
    out = []
    step = rng.randint(26, 40)
    vp = (W * rng.uniform(0.4, 0.6), H * rng.uniform(-0.2, 0.1))   # vanishing point
    for gx in range(0, W + step, step):
        op = 0.06 + 0.14 * (1 - abs(gx - W / 2) / (W / 2))
        out.append(f'<line x1="{gx}" y1="{H}" x2="{vp[0]:.0f}" y2="{vp[1]:.0f}" stroke="{_rgba(pal["lights"][2], op)}" stroke-width="0.7"/>')
    for k in range(1, 16):
        yy = H - (H * (k / 16) ** 1.5)
        out.append(f'<line x1="0" y1="{yy:.0f}" x2="{W}" y2="{yy:.0f}" stroke="{_rgba(pal["lights"][2], 0.10)}" stroke-width="0.6"/>')
    for _ in range(40 + rng.randint(0, 30)):
        x, y = rng.uniform(0, W), rng.uniform(H * 0.25, H)
        spark = rng.random() < 0.12
        col = pal["spark"] if spark else pal["lights"][0]
        out.append(f'<rect x="{x:.0f}" y="{y:.0f}" width="{rng.uniform(2,5):.0f}" height="{rng.uniform(2,5):.0f}" fill="{_rgba(col, rng.uniform(0.4,0.9))}"/>')
    return "".join(out)


def _m_dataforest(rng, W, H, pal, data=None):
    """Abstract glowing columns — heights hint the initiative's real source mix when present."""
    out = []
    heights = None
    if data and isinstance(data.get("bars"), list) and data["bars"]:
        vals = [max(0.0, float(v)) for v in data["bars"] if isinstance(v, (int, float))]
        m = max(vals) if vals else 0
        if m > 0:
            heights = [v / m for v in vals]
    n = len(heights) if heights else (26 + rng.randint(0, 18))
    bw = W / (n * 1.6)
    for i in range(n):
        hnorm = heights[i] if heights else (0.25 + 0.7 * rng.random())
        bh = H * (0.2 + hnorm * 0.6)
        x = (i + 0.4) * (W / n)
        y = H - bh
        col = rng.choice(pal["lights"][:2]) if rng.random() > 0.15 else pal["spark"]
        out.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="{bw:.1f}" height="{bh:.1f}" rx="{bw*0.25:.1f}" fill="{_rgba(col, 0.55)}"/>')
        out.append(f'<circle cx="{x + bw/2:.1f}" cy="{y:.1f}" r="{bw*0.7:.1f}" fill="{_rgba(col, 0.22)}"/>')
        out.append(f'<circle cx="{x + bw/2:.1f}" cy="{y:.1f}" r="{bw*0.32:.1f}" fill="{_rgba(col, 0.95)}"/>')
    return "".join(out)


_MOTIF_FN = {
    "cubes": _m_cubes, "beams": _m_beams, "network": _m_network, "orbits": _m_orbits,
    "contours": _m_contours, "grid": _m_grid, "dataforest": _m_dataforest,
}


def art(theme, role, w, h, motif=None, data=None):
    """A complete <svg> art panel (w×h) with a deep gradient bg + a seeded motif overlay.
    `role` salts the RNG so each surface (cover / chapter-N / thumb) differs but is stable.
    All ids are scoped by a per-call prefix so multiple panels on a page never collide."""
    pal = theme["pal"]
    seed = theme.get("seed", 0)
    rng = _rng(seed, f"art:{role}:{motif or ''}")
    pfx = "x" + hashlib.sha1(f"{seed}:{role}:{motif}".encode()).hexdigest()[:8]
    if motif is None:
        # rotate motif by role so chapter openers differ from the cover + each other
        idx = abs(hash(role)) % len(theme["motifs"])
        motif = theme["motifs"][idx]
    W, H = int(w), int(h)
    b = pal["bg"]
    ang = rng.choice([(0, 0, 1, 1), (0, 0, 1, 0), (0, 1, 1, 0)])
    defs = [
        f'<linearGradient id="{pfx}bg" x1="{ang[0]}" y1="{ang[1]}" x2="{ang[2]}" y2="{ang[3]}">'
        f'<stop offset="0%" stop-color="{b[0]}"/><stop offset="55%" stop-color="{b[1]}"/>'
        f'<stop offset="100%" stop-color="{b[2]}"/></linearGradient>',
        f'<radialGradient id="{pfx}vig" cx="0.5" cy="0.45" r="0.75">'
        f'<stop offset="60%" stop-color="rgba(0,0,0,0)"/><stop offset="100%" stop-color="rgba(0,0,0,0.34)"/></radialGradient>',
    ]
    body = [f'<rect x="0" y="0" width="{W}" height="{H}" fill="url(#{pfx}bg)"/>']
    if motif == "aurora":
        inner, adefs = _m_aurora(rng, W, H, pal, data=data, prefix=pfx)
        defs.append(adefs)
        body.append(inner)
    else:
        fn = _MOTIF_FN.get(motif, _m_cubes)
        body.append(fn(rng, W, H, pal, data=data))
    body.append(f'<rect x="0" y="0" width="{W}" height="{H}" fill="url(#{pfx}vig)"/>')
    return (
        f'<svg class="rpt-art" viewBox="0 0 {W} {H}" preserveAspectRatio="xMidYMid slice" '
        f'xmlns="http://www.w3.org/2000/svg"><defs>{"".join(defs)}</defs>{"".join(body)}</svg>'
    )
