"""agentloop.skills — description-triggered playbooks the agent reads on demand (Phase 3).

Mirrors the Claude "skills" pattern: a `skills/` directory of markdown runbooks, each with frontmatter
(`name` + `description` = the trigger). Only the DIRECTORY (names + one-line triggers) is injected into
the agent's system prompt; the agent calls `read_skill(name)` to load a body ONLY when a trigger
matches — so a large skill library costs ~nothing in tokens until used. The name is NOT the trigger;
the description is.

Encodes the project's hard-won §0 knowledge (outcome semantics, multi-integration lookup, dashboard
authoring, field discovery, investigation) as reusable procedure, so the agent applies it consistently.
"""
import os
import re

SKILLS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "skills")
_cache = {"sig": None, "skills": None}


def _parse(path):
    """Read one SKILL .md → {name, description, body} (frontmatter + markdown), or None."""
    try:
        with open(path, "r", encoding="utf-8") as f:
            text = f.read()
    except Exception:
        return None
    name = os.path.splitext(os.path.basename(path))[0]
    desc, body = "", text
    m = re.match(r"\s*---\s*\n(.*?)\n---\s*\n(.*)", text, re.S)
    if m:
        fm, body = m.group(1), m.group(2)
        for line in fm.splitlines():
            if ":" in line:
                k, v = line.split(":", 1)
                k, v = k.strip().lower(), v.strip()
                if k == "name" and v:
                    name = v
                elif k == "description":
                    desc = v
    return {"name": name, "description": desc or "(no description)", "body": body.strip()}


def _scan():
    """All skills, cached on the directory's mtime signature (cheap re-scan only when files change)."""
    try:
        files = sorted(fn for fn in os.listdir(SKILLS_DIR) if fn.endswith(".md") and fn.lower() != "readme.md")
        sig = tuple((fn, os.path.getmtime(os.path.join(SKILLS_DIR, fn))) for fn in files)
    except Exception:
        return []
    if _cache["sig"] == sig and _cache["skills"] is not None:
        return _cache["skills"]
    out = []
    for fn in files:
        s = _parse(os.path.join(SKILLS_DIR, fn))
        if s:
            out.append(s)
    _cache.update(sig=sig, skills=out)
    return out


def list_skills():
    return [{"name": s["name"], "description": s["description"]} for s in _scan()]


def read_skill(name):
    n = (name or "").strip().lower()
    for s in _scan():
        if s["name"].lower() == n:
            return s["body"]
    # fuzzy: a unique substring match
    hits = [s for s in _scan() if n and n in s["name"].lower()]
    return hits[0]["body"] if len(hits) == 1 else None


def directory_text():
    """The prompt slice: names + triggers only (bodies are loaded on demand via read_skill)."""
    sk = list_skills()
    if not sk:
        return ""
    lines = ["SKILLS (call read_skill(name) to load one when its trigger matches the task):"]
    for s in sk:
        lines.append(f"  - {s['name']}: {s['description']}")
    return "\n".join(lines)
