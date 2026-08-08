# robots.txt fixture corpus

Twenty-three files that describe **one robots.txt shape each**, plus nine behaviours that are
deliberately *not* files. Ground truth for `python3 -m tools.verify_robots`.

Kept in a subdirectory rather than beside the pagination corpus one level up, because the two answer
different questions and share no loader: the parent corpus describes *what a page is as bytes*, this
one describes *what an operator asked us to do*.

---

## The files

| file | shape | the gate's expectation |
|---|---|---|
| `allow.txt` | `Allow: /` plus one narrow Disallow | fetch permitted, reason says *permitted* |
| `disallow_all.txt` | `Disallow: /` | **refused** — the one unambiguous case |
| `disallow_path.txt` | two path rules + `Allow: /` | `/admin/users` refused, `/public/ok` allowed |
| `crawl_delay_int.txt` | `Crawl-delay: 2` | delay 2.0 |
| `crawl_delay_float.txt` | `Crawl-delay: 1.5` | delay 1.5 — **stdlib drops this one entirely** |
| `wildcard_all.txt` | `Disallow: /*` | **refused** — stdlib reads it as *allow all* |
| `wildcard_path.txt` | `Disallow: /*.pdf$` | `/a/b.pdf` **refused** — this was a declared open gap until the D1 rewrite brought a real wildcard matcher. `/a/b.html` and `/a/b.pdf.html` stay allowed, which is what proves `$` anchors rather than blocking the site |
| `bot_named.txt` | `User-agent: VernaisBot` / `Disallow: /` | refused **even while sending a Chrome UA** |
| `bot_named_delay.txt` | 4s for us, 1s for `*` | 4.0 — a rule naming us outranks the catch-all |
| `bom_crlf.txt` | UTF-8 BOM + CRLF | parses; `/secret` refused, `/fine` allowed |
| `malformed.txt` | unparseable, non-markup garbage | allowed, reason says *no rules* — never *permitted* |
| `empty.txt` | zero bytes | allowed, reason says *no rules* |
| `soft404.html` | an HTML page served **200** at `/robots.txt` | treated as *no robots.txt*, not parsed as rules |

### D1 — the blank-line defect (the reason this corpus grew)

`urllib.robotparser` is a state machine, and an empty line arriving when it has seen a `User-agent:`
but not yet a rule executes `entry = Entry()` — **the group is destroyed and every directive after it
is discarded**. `can_fetch` then returns *allow* for a path the site explicitly disallowed, and the
old reason string called that *"robots.txt contains no rules"*: a confident wrong statement about a
file whose rules had been thrown away. These two files are that shape.

| file | shape | the gate's expectation |
|---|---|---|
| `blank_after_ua.txt` | MDN's shape: a `Sitemap:` and a **blank line** before the first rule | `/api/v1` and `/admin` refused, `/docs/…` allowed |
| `blank_crlf_bom.txt` | BOM + CRLF + blank line + a comment before the rule | `/secret` refused, `/fine` allowed |

### The real-world shapes the matcher must handle

| file | shape | the gate's expectation |
|---|---|---|
| `comment_block.txt` | comments inline on the agent line, full-line, and indented | the rules around them all bind |
| `allow_override.txt` | `Disallow: /docs/` + `Allow: /docs/public/` | `/docs/public/a` **allowed** — longest match wins, which the stdlib could not express |
| `multi_group.txt` | Googlebot, Bingbot, then `*` | our `*` rule binds; **neither other crawler's rule is applied to us** |
| `named_then_star.txt` | a group naming us, then `*` | both bind — the documented cost of evaluating both identities |
| `sitemap_between.txt` | `Sitemap:` / `Host:` / `Content-signal:` interleaved between rules | unknown directives neither split nor end the group |
| `other_agents_only.txt` | rules for Googlebot and AhrefsBot only | allowed, reason says *rules, but none addressed to us* — a third fact, distinct from *no rules* |
| `browser_agent.txt` | `User-agent: Mozilla` | refused **even with no UA yet** (D12) — the bot token alone would miss it |
| `unicode_path.txt` | a non-ASCII `Disallow:` | matches both the literal and percent-encoded request path |
| `ua_only.txt` | `User-agent: *` and nothing under it | allowed, reason says *no rules* — an agent line is not a rule |

## The behaviours (synthesised by the gate, not stored)

`notfound` (404) · `gone` (410) · `forbidden` (403) · `unauthorized` (401) · `ratelimited` (429) ·
`servererror` (503) · `timeout` (server sleeps 3s) · `oversize` (>256 KiB) · `redirect` (302 to
another origin's robots.txt).

**D13 — `forbidden`/`unauthorized` are not `notfound`.** A 404 is the server saying the file is
*absent*; a 401/403 is the server refusing to *show* it, and the sites most likely to refuse are the
most likely to be refusing us (Stack Overflow serves `Disallow: /` behind a bot wall). The
disposition is the same and still fails open — RFC 9309 §2.3.1.3 makes every 4xx "Unavailable" —
but the wording must never claim absence, and `SCRAPER_ROBOTS_STRICT_REFUSAL=1` flips those two to a
refusal.

A 300 KB file, and a file whose only property is *"the server never answers"*, are not documents.
Committing them would be committing a behaviour as bytes — and the oversize one would put 300 KB of
padding in git for a property one line of the handler expresses better.

---

## Rules these fixtures obey

| rule | why |
|---|---|
| **One shape per file.** | A fixture that tests two things cannot tell you which one broke. |
| **Every "we now refuse X" fixture carries a path that must still be ALLOWED.** | "Refuse everything" satisfies every refusal check ever written. The allow-path is what stops a fix from becoming a site-wide block — `wildcard_path.txt` asserts `/a/b.pdf` refused *and* `/a/b.html` and `/a/b.pdf.html` allowed. |
| **No file starts with `<` unless it is testing the soft-404 path.** | `scraper_policy` treats a body whose first non-whitespace character is `<` as markup, i.e. *not robots.txt*. `malformed.txt` originally opened with `<<<` and was silently classified as a soft-404 — it passed, for the wrong reason. Caught during the build, and the reason this row exists. |
| **The fixture is chosen by PORT, never by hostname.** | The gate's first version selected by `Host:` header and pinned `socket.getaddrinfo` to loopback. That works for httpx and **not** for `curl_cffi`, which is libcurl and resolves in C — every fetch returned `DNSError`, and because a failed robots fetch means *allow*, **84 checks reported PASS while nothing was under test**. Distinct loopback ports are distinct origins and need no resolver at all. |
| **Never `NET_GUARD_ALLOW_PRIVATE=1`.** | Constraint C5: it makes every SSRF assertion in the tree vacuous, and the environment outlives the process. Not needed — `robots_allowed` deliberately does not run the SSRF gate (its caller does). |
| **The corpus is exercised in BOTH interpreters.** | `curl_cffi` is in system python3 and absent from `.venv`, so the two run different branches of `_fetch_robots`. C12. |
