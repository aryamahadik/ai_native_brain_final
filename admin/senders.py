"""The company mailbox catalog — the addresses an admin may send a broadcast *from*.

WHY THIS IS A CLOSED CATALOG AND NOT A FREE-TEXT FIELD
-----------------------------------------------------
The From header is the one part of an outbound email that carries the company's SPF/DKIM-aligned
identity. If the admin console let an operator type it, three things become possible at once:
header injection (a newline in the value splits the message and forges further headers), spoofing
another org's domain from our authenticated relay, and quietly burning the sending reputation of a
domain we do not control. So the UI offers a fixed list, the API accepts only a KEY from that list,
and the address is resolved here — no caller-supplied address ever reaches a mail header.

Every mailbox lives on ONE domain, which matters operationally: both transports authenticate once
for the domain (Resend verifies a domain, not an address; the Google Workspace relay authenticates
as a single account), so adding a mailbox here needs no new DNS and no new credential — it only
needs the address to actually exist as a mailbox/alias if you want to receive the replies.

`noreply@` is deliberately marked `transactional`: it carries password resets and verification
codes, and pushing campaign volume through it would put the deliverability of account recovery at
risk. The console therefore does not offer it for broadcasts.
"""
import os
import re

DOMAIN = os.environ.get("ADMIN_EMAIL_DOMAIN", "atmosphor.com").strip().lower()

# (local part, display name, what this mailbox is for, broadcastable?)
_CATALOG = [
    ("team",      "Vernais Team",      "Product news, changelog, and general company updates", True),
    ("founders",  "Vernais Founders",  "Personal notes from the founders — launches, milestones, asks", True),
    ("support",   "Vernais Support",   "Help, incident follow-ups, and account assistance", True),
    ("sales",     "Vernais Sales",     "Pricing, plans, demos, and upgrade conversations", True),
    ("security",  "Vernais Security",  "Security advisories, incident notices, and disclosures", True),
    ("legal",     "Vernais Legal",     "Terms, privacy, and policy changes", True),
    ("dev",       "Vernais Engineering", "API changes, deprecations, and developer updates", True),
    ("admin",     "Vernais Admin",     "Account administration and billing notices", True),
    # Reserved for transactional mail — never offered as a campaign sender (see the module docstring).
    ("noreply",   "Vernais",           "Transactional only — password resets and verification codes", False),
]

# A conservative address shape. Chiefly this exists to make a header-injection attempt
# (CR/LF/comma/semicolon in a value) impossible even if the catalog is later fed from env.
_ADDR_RX = re.compile(r"^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$")


def _extra_from_env():
    """`ADMIN_EMAIL_EXTRA_SENDERS=growth,partnerships` adds mailboxes without a code change."""
    raw = os.environ.get("ADMIN_EMAIL_EXTRA_SENDERS", "")
    out = []
    for part in raw.split(","):
        local = part.strip().lower()
        if local and re.fullmatch(r"[a-z0-9._-]{1,40}", local):
            out.append((local, f"Vernais {local.title()}", "Custom sender", True))
    return out


def _rows():
    seen, rows = set(), []
    for local, name, desc, castable in list(_CATALOG) + _extra_from_env():
        if local in seen:
            continue
        seen.add(local)
        addr = f"{local}@{DOMAIN}"
        if not _ADDR_RX.match(addr):
            continue
        rows.append({"key": local, "address": addr, "name": name,
                     "description": desc, "broadcast": castable,
                     "from_header": f"{name} <{addr}>"})
    return rows


def catalog(*, broadcast_only=True):
    """The senders the console may offer. Safe to serialize to the browser (no secrets)."""
    return [r for r in _rows() if r["broadcast"] or not broadcast_only]


def resolve(key, *, broadcast_only=True):
    """A sender KEY → the RFC-5322 From value, or None if it is not a sanctioned mailbox.

    Returning None (rather than falling back to a default) is deliberate: a caller that sent an
    unknown key is confused about who it is speaking as, and guessing on its behalf is how a
    security notice goes out signed 'Sales'.
    """
    k = (key or "").strip().lower()
    for r in catalog(broadcast_only=broadcast_only):
        if r["key"] == k or r["address"] == k:
            return r
    return None


def default_key():
    rows = catalog()
    return rows[0]["key"] if rows else ""
