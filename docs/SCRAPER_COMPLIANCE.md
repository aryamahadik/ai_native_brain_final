# Web scraper — compliance position

**What this document is.** An honest statement of what the scraper does, what legal footing it
stands on, and — the part most such documents omit — **what it does that a compliance page cannot
launder**. It is written to be read by someone deciding whether to trust us, including a site
operator who has just found us in their logs.

**Source of truth.** The machine-readable half lives in `scraper_policy.retention_policy()`, and
`tools/verify_robots.py` (G8) asserts that this file and that function agree. If they ever diverge,
**the code is right and this file is stale** — a compliance statement that describes an intention
rather than a behaviour is worse than none, because it is quotable.

**Verify:** `python3 -m tools.verify_robots` · plan: `docs/SCRAPER_REBUILD.md` (Track G).

---

## 1. What we do NOT do — read this section first

Everything below this line is the part a compliance document is usually written to obscure. It is
first here on purpose.

| | |
|---|---|
| **We bypass bot challenges.** | The scraper runs a real Chrome with a coherent desktop fingerprint (P1), and once a Cloudflare challenge is passed it reuses the resulting `cf_clearance` cookie to fetch the rest of that domain cheaply (P6, `scraper_clearance.py`). A challenge is an operator saying "prove you are not automated". We are automated, and we pass it anyway. **Honouring robots.txt does not cancel this out**, and nothing in this document should be read as claiming it does. |
| **Honouring robots.txt is not consent.** | robots.txt is a voluntary convention (RFC 9309), not a contract, not a licence, and not permission. A site that has no robots.txt has not agreed to anything; it has merely not objected in the one channel we check. Absence of a Disallow is absence of a refusal — nothing more. |
| **Robots compliance is not a defence to anything else.** | It says nothing about copyright, database rights, a site's terms of service, or the CFAA/Computer Misuse-style questions that attach to access controls. Those are separate, and a green robots check does not touch them. |
| **Our compliance is partial, and we know where.** | A robots.txt we cannot **read** is not obeyed: a 401/403/5xx/timeout all fail **open**, so a site that refuses to serve us its rules is crawled as though it published none. That is deliberate (RFC 9309 §2.3.1.3) and it is the largest remaining hole. See §5. |
| **A robots.txt change takes up to an hour to bite.** | Results are cached per origin for `SCRAPER_ROBOTS_TTL` (default 3600s). An operator who adds a Disallow will still see us for up to that long. |

**We do not scrape behind logins.** No credential is ever supplied to a scraped site, no login form
is submitted, no session is established, and no paywall, age gate, or access control is circumvented.
The one interstitial we dismiss is a **cookie/consent banner** (`scraper_consent.py`), which is a
GDPR-mandated overlay on content that is already public, not an access control. If a page requires an
account to see it, we do not see it.

---

## 2. What we collect

From publicly reachable pages only:

- the page's text content and title;
- the source URL and the timestamp we fetched it;
- structured data the page itself publishes for machines (schema.org JSON-LD, `rel=next`,
  `rel=canonical`);
- for a prompt-driven run, only the fields the run's extraction schema names.

**Data minimisation is structural, not a policy.** The extraction step returns a fixed item shape
(`text, title, type, rating, scale, sentiment, confidence, date`) or the operator's own named fields
— and the **raw HTML is not persisted as a scraped record**. What reaches the knowledge graph is the
projection, not the page.

### What we do not collect

- content behind a login, a paywall, or any access control;
- credentials, session cookies, or any personal data belonging to the site's own users;
- GDPR Article 9 special-category data as a target. We do not seek it. We cannot promise a public
  forum post never contains it — see §4.

---

## 3. Retention

| | |
|---|---|
| default retention | **90 days** (`SCRAPER_RETENTION_DAYS`) |
| what expires | the scraped records and their derived KG signals |
| removal request | via the contact URL in `SCRAPER_UA_CONTACT` |
| self-service | a `Disallow` in robots.txt stops future collection within `SCRAPER_ROBOTS_TTL` (default 1 hour), with no action required from us |

⚠️ **`SCRAPER_RETENTION_DAYS` is a declared policy, not yet an enforced sweep.** A scheduled deletion
job is not part of Track G part 1. Until it exists, this row states an intention, and this warning is
here so nobody quotes the number as a guarantee. See §6.

---

## 4. GDPR position

**Lawful basis: legitimate interests, GDPR Article 6(1)(f).** Consent is not available for public web
content (there is no data subject to ask, and asking a site operator is not the same thing), and no
contract or legal obligation applies. The balancing test we rely on:

- **Our interest** — aggregating publicly published commentary about products and services, to
  answer a business question a customer has explicitly asked.
- **Necessity** — the data is already public and the alternative (manually reading the same pages)
  achieves the same result with the same data, only slower.
- **Balance** — we take public statements people chose to publish, retain a bounded projection of
  them for a bounded time, and do not build profiles of individuals or attempt to identify authors.
  We do not enrich, cross-reference, or link scraped content to any identity.

**Article 14 (notice when data is not collected from the subject)** applies where scraped text
contains personal data — a review signed with a name, for instance. Article 14(5)(b) exempts notice
where it "would prove impossible or involve a disproportionate effort", which is the position we take
for bulk public-web collection, as most operators in this space do. **This is the weakest point in
our position and is stated as such rather than asserted away.** The mitigations we actually apply are
retention limits, minimisation, and no attempt at identification or profiling.

**Jurisdiction note.** This section is written for GDPR/UK-GDPR. It has not been reviewed against
CCPA/CPRA, PIPEDA, or the Australian Privacy Act, and it is not legal advice.

---

## 5. robots.txt — exactly what we honour

Implemented in `scraper_policy.py`, called from `ai_web_scraper.scrape()` after the SSRF gate and
before **both** fetch tiers (so a domain that has earned a clearance is still checked).

**We parse robots.txt ourselves.** `urllib.robotparser` was dropped after it was measured discarding
**every rule in a file** whenever a blank line follows a `User-agent:` line before its first rule —
the shape MDN's own robots.txt has. It is a state machine, and at that point an empty line resets the
group; the directives after it attach to nothing, and `can_fetch` then returns *allow* for a path the
site explicitly disallowed. Four spellings of it were measured (blank line, blank line + comment, two
blank lines, the CRLF form) and all four lose the file. That cannot be patched around, so
`scraper_policy` now carries a small RFC 9309 matcher instead. Closing it also closed all three of
the narrower stdlib gaps this section used to list separately.

**Honoured**

- `Disallow` / `Allow` rules for `User-agent: *`, with **RFC 9309 §2.2.2 longest-match** semantics —
  so a narrow `Allow:` exception carved out of a broad `Disallow:` works, and a tie goes to `Allow`.
  (The stdlib took the first match in file order and could not express an exception at all.)
- `*` and `$` **path wildcards**: `Disallow: /*/private` and `Disallow: /*.pdf$` are matched. This
  was previously a declared open gap.
- `Disallow: /`, `Disallow: /*` and `Disallow: *` — the common spellings of "block everything".
- rules naming us (`User-agent: VernaisBot`) — **even when we are sending a browser User-Agent**. A
  robots `User-agent:` value addresses a product token, and a full browser UA reduces to `mozilla`,
  so a rule naming us would not otherwise apply. We evaluate both identities and take the more
  restrictive answer, **including before the browser has started** and the real UA is knowable.
- group **specificity** (a group naming us outranks `*`) and group **merging** for a repeated agent.
- `Crawl-delay`, including fractional values, capped at `SCRAPER_ROBOTS_MAX_DELAY` (10s) so one
  hostile file cannot stall a run.
- unknown directives (`Sitemap`, `Host`, `Content-signal`, …) and comments **between** rules, which
  neither split nor terminate a group.

**Not honoured — where we are still partial**

1. **A robots.txt we cannot read is not obeyed.** 404/410/401/403/429/5xx/timeout/unparseable all
   fail **open**. For a 404 that is plainly right — the server said the file is absent. For a
   **401/403 it is a real hole**: the server refused to *show* us the rules, which is the opposite of
   there being none, and the sites most likely to refuse are the most likely to be refusing us.
   We keep the fail-open default because RFC 9309 §2.3.1.3 classifies every 4xx as "Unavailable" and
   because a WAF that blanket-403s non-browser clients would otherwise take a whole site offline for
   us — but the reason string now says `unreadable … rules are UNKNOWN, not absent`, never
   "no robots.txt", `stats()["refused"]` counts those origins, and **`SCRAPER_ROBOTS_STRICT_REFUSAL=1`
   turns a 401/403 into a refusal** for an operator who wants the stricter reading.
2. **A 5xx is fail-open too.** RFC 9309 permits treating a persistent 5xx as a full disallow; we
   deviate, deliberately, because it is overwhelmingly a CDN blip.
3. **We are stricter than the spec in one direction, and it can cost a site its own exception.**
   Because both identities are evaluated and any refusal wins, a file that disallows `*` while
   explicitly allowing `VernaisBot` by name is still not crawled.

**Failure behaviour.** Every outcome carries a reason string, and the reasons are kept
distinguishable on purpose — *permitted by a rule* · *the file contained no rules* · *it had rules
but none addressed us* · *absent (404/410)* · *the server refused to serve it (401/403)* ·
*unreachable (5xx)* · *could not fetch*. A decision taken before the browser existed also says which
identities it actually evaluated. These are different facts and must never render identically; the
old code answered a file whose rules it had discarded with "robots.txt contains no rules", which is
how a parser bug became a false statement about a site.

---

## 6. Identification — currently OFF

`SCRAPER_UA_IDENTIFY` (default **`0`**) appends `(+VernaisBot/1.0; +<contact>)` to the User-Agent so
an operator can identify us and reach a human.

**It is off, and turning it on is a real trade rather than a free improvement.** Appending the token
changes the UA *string* while the `Sec-CH-UA` client hints still report plain Chrome — and a UA that
disagrees with its own client hints is a **stronger** bot signal than either alone. It also breaks
the clearance contract in `scraper_clearance.py`, which requires the UA sent on the cheap tier to be
byte-identical to the one the browser held when `cf_clearance` was issued.

So enabling it requires, **in the same change**, updating `ai_web_scraper._apply_identity` so the
client hints carry the same token. Flipping the flag alone is a regression, not a compliance
improvement.

Being unable to identify ourselves without paying a block-rate penalty is an uncomfortable position,
and it is the honest one: the same mechanism that lets us pass a challenge is the mechanism that
makes announcing ourselves expensive.

---

## 7. If you operate a site we have scraped

1. **Block us** — add a `Disallow` for `User-agent: *` (or for `VernaisBot`). Effective within one
   hour, no contact needed.
2. **Slow us down** — `Crawl-delay: N`. Honoured up to 10s.
3. **Ask for removal** — via the contact URL in `SCRAPER_UA_CONTACT`. Tell us the domain or URLs; we
   will delete the stored records and add the domain to an exclusion list.
4. **Report a problem** — if we ignored a rule, hit you too hard, or reached something that should
   not have been public, we want to know. Several behaviours documented here were found by
   measurement rather than design, and an operator's report is the fastest version of that.

---

## 8. Open items

Stated rather than implied by absence, per this repo's rule that an ungated claim is not a shipped
one.

| # | item | status |
|---|---|---|
| 1 | `SCRAPER_RETENTION_DAYS` is declared but **no deletion job enforces it** | open |
| 2 | A robots.txt we cannot **read** (401/403/5xx/timeout) is not obeyed — we fail open (§5) | open, deliberate; `SCRAPER_ROBOTS_STRICT_REFUSAL=1` closes the 401/403 half |
| 3 | A `Disallow` takes up to `SCRAPER_ROBOTS_TTL` (1h) to take effect | by design |
| 4 | An operator exclusion list (§7.3) is a manual process, not a mechanism | open |
| 5 | The identifiable UA is off and cannot be turned on alone (§6) | open, blocked on the client-hints change |
| 6 | `robots_allowed` does not run its own SSRF check — it inherits the caller's, and is only wired at one call site where the gate runs first (asserted by `verify_robots` G4) | by design, and gated |
| 7 | robots.txt is consulted by **both** `scrape()` and `bypass_and_extract()` (the CAPTCHA path), via the shared `_robots_gate` | **closed** — asserted by `verify_robots` G4 for each entry point |
| 8 | Not reviewed against CCPA/CPRA or non-EU regimes; not legal advice | open |
