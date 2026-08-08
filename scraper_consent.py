"""Consent walls — dismiss the cookie interstitial before the page is read.

THE GAP THIS CLOSES, AND WHY NO EXISTING CHECK SEES IT.

On an EU/UK site the first response is frequently not the page. It is a consent interstitial, and
it is invisible to every diagnostic the scraper owns because it fails NONE of them:

    HTTP status        200            → the block detector sees nothing
    body length        ~60 KB         → the empty-page guard sees nothing
    extracted text     ~950 words     → THIN_CONTENT_WORD_THRESHOLD (600) is cleared comfortably
    language           real English   → the gibberish/soft-404 heuristics see nothing

`informative_page_text` therefore returns 950 words of genuine, well-formed prose about retention
periods and legitimate interest, and hands it downstream as the page. Worse, it is a SILENT YIELD
failure rather than a loud one: the "no real items → stop paginating" gate reads a page with zero
items and concludes the list is exhausted, so a 40-page review corpus is recorded as finished at
page 1 with every log line green. `tools/fixtures/scraper/consent_wall.html` is that exact document,
declared `data-expect-items="0"` against `data-real-items-behind-gate="16"`.

WHERE THIS RUNS. Same placement argument as `scraper_exhaust`: `scrape()` returns an HTML STRING,
so a wall can only be clicked while the driver is still on the page. It must run BEFORE `exhaust`,
because a wall suppresses the list that `exhaust` exists to drive — exhausting a consent notice
finds nothing and reports `exhausted` truthfully about the wrong document.

WHAT IS DELIBERATELY NOT DONE — the safety rule that shapes everything below.

    A negative match WINS OUTRIGHT over an affirmative one, and is checked first.

"Continue without accepting", "Accept only necessary" and "Manage and accept" all contain an
affirmative token. Clicking any of them either leaves the wall standing or buries the content one
dialog deeper, and a settings centre is strictly worse than the banner it replaced because it is
larger, it is modal, and it has no single control that closes it. So the vocabulary is asymmetric
on purpose: the affirmative list is scored and the negative list is absolute. A control we cannot
confidently read as "accept" is not clicked at all — a page that resists must still be scraped.

FOUR PLACES A CMP CAN HIDE, and what reaches each one:

    top document              plain query                    OneTrust, Cookiebot, Didomi,
                                                             Quantcast, Osano, CookieYes
    open shadow root          .shadowRoot traversal          Usercentrics
    SAME-ORIGIN iframe        .contentDocument traversal     self-hosted banners, some TrustArc
    CROSS-ORIGIN iframe       unreachable from page JS       Sourcepoint, hosted TrustArc

The fourth is the honest limit of a page-side script, and it is the reason the vendor JS APIs are
tried at all: `OneTrust.AllowAll()`, `Didomi.setUserAgreeToAll()`, `UC_UI.acceptAllConsents()`,
`Osano.cm.acceptAll()` and `truste.eu.clickListener()` live on the TOP window even when the UI they
drive is painted in a frame we may not touch. Each is that vendor's own documented affirmative
action, so this is not a blind click — and it is verified afterwards like any other route.

⚠️ WHAT IS REFUSED, RATHER THAN GUESSED. For a cross-origin frame with no such API the obvious
trick is `Input.dispatchMouseEvent` at the frame's rectangle, since synthetic input crosses an
origin boundary that DOM access cannot. It is not implemented, because the top document can see the
frame's position and NOTHING of its contents — so the coordinate chosen would be a guess, and the
control it lands on is as likely to be "Reject all" or "Manage" as "Accept". Consenting on a user's
behalf by clicking blind into an opaque box is worse than reporting honestly that a wall was found
and not dismissed, which is what `how="cross_origin:<host>"` says.

DRIVER-AGNOSTIC. Everything here goes through `execute_script` alone — the only evaluation
primitive `scraper_patchright.PatchrightChrome` and `selenium_driverless` both expose. There is one
capability-detected extra (`_oopif_dismiss`) that uses selenium_driverless's per-iframe CDP targets
to reach a cross-origin frame properly; it is skipped silently on any driver lacking it, so it can
add coverage and can never subtract it.

⚠️ Patchright's `execute_script` CATCHES every exception and returns `None`. A failed evaluation is
therefore indistinguishable from a script that returned nothing, so every result here is
`isinstance(..., dict)`-checked before it is read — the same discipline `scraper_exhaust` uses.
"""
from __future__ import annotations

import asyncio
import json
import os
import threading
import time

# ── budgets ──────────────────────────────────────────────────────────────────
# Every one of these nests inside the caller's page budget. This codebase has hit the "inner cap
# smaller than the work it contains" defect five times (CLAUDE.md §0ba/§0bb/§0bc), so the ordering
# is asserted at import rather than discovered in production.
CONSENT_ENABLED = os.getenv("SCRAPER_CONSENT", "1") not in ("0", "", "false", "False")
CONSENT_MAX_ATTEMPTS = int(os.getenv("SCRAPER_CONSENT_MAX_ATTEMPTS", "3"))
CONSENT_MAX_SEC = float(os.getenv("SCRAPER_CONSENT_MAX_SEC", "12"))
CONSENT_SETTLE_MS = int(os.getenv("SCRAPER_CONSENT_SETTLE_MS", "700"))
# A second settle only for the case that actually needs one: the wall is gone but the content it
# was hiding is still being fetched, so the word count has not moved yet.
CONSENT_CONTENT_WAIT_MS = int(os.getenv("SCRAPER_CONSENT_CONTENT_WAIT_MS", "900"))
CONSENT_FRAME_DEPTH = int(os.getenv("SCRAPER_CONSENT_FRAME_DEPTH", "3"))
# Cross-origin frames via per-iframe CDP targets. Off-by-driver, not off-by-default: it simply does
# not exist on Patchright, and `_oopif_dismiss` reports that rather than failing.
CONSENT_OOPIF = os.getenv("SCRAPER_CONSENT_OOPIF", "1") not in ("0", "", "false", "False")
# D9 — remove an UNDISMISSED wall's own text from the DOM so it cannot be extracted as page
# content. ON by default: shipping a cookie banner as a scraped record is worse than shipping
# nothing, because downstream nothing can tell it apart from real content. Set 0 to restore the
# old behaviour (the wall's text reaches the extractor) — the receipt still says a wall was
# blocked either way, so turning this off does not make the run less honest, only less useful.
CONSENT_STRIP = os.getenv("SCRAPER_CONSENT_STRIP", "1") not in ("0", "", "false", "False")

_MIN_ATTEMPT_SEC = (CONSENT_SETTLE_MS + CONSENT_CONTENT_WAIT_MS) / 1000.0
if CONSENT_MAX_ATTEMPTS * _MIN_ATTEMPT_SEC > CONSENT_MAX_SEC:
    # Not fatal — the wall clock simply wins — but say so, because a silently unreachable attempt
    # budget is how "why did it only try once?" becomes an afternoon.
    print(f"[consent] note: {CONSENT_MAX_ATTEMPTS} attempts x {_MIN_ATTEMPT_SEC:.1f}s settle "
          f"exceeds the {CONSENT_MAX_SEC:.0f}s wall clock — the clock will bind first")

# Markers the three ops use to hand elements to each other across separate evaluations, mirroring
# `scraper_exhaust`'s `data-atmos-more`. They are removed on the way out.
_BOX_ATTR = "data-atmos-consent-box"
_OK_ATTR = "data-atmos-consent-ok"


# ── THE RUN LEDGER (D13) ─────────────────────────────────────────────────────────────────────────
# `dismiss()` returns a PER-PAGE receipt and a per-page receipt dies with the page. Every sibling in
# this pipeline — llm, dedup, grounding, exhaust, clearance — accumulates a per-RUN ledger into
# `<output>_status.json`; consent was the one that did not, so a run in which a consent wall was
# never dismissed was, downstream, byte-indistinguishable from one with no walls at all. Modelled
# on `scraper_exhaust._LEDGER` deliberately: same lock, same never-raise contract, same
# invariants-by-construction discipline.
#
# ⚠️ THE INVARIANTS HOLD BY CONSTRUCTION, NOT BY HOPE (the rule `scraper_exhaust` records):
#     attempted + blocked == walls <= pages
#     confirmed + unconfirmed + failed == attempted
# `walls` is incremented on exactly the pages that then increment exactly ONE of attempted/blocked,
# and the three outcomes partition `attempted`. A reader can therefore treat a violation as
# corruption rather than as a case it has to interpret.
#
# ⚠️ THE COLUMNS ARE NAMED FOR THE ACT AND THE OUTCOME SEPARATELY, because collapsing them is the
# defect one level down (D13). There is deliberately no column called `dismissed`: on the
# cross-origin path we frequently cannot know, and a count that answers "did it work?" with "we
# clicked" is the number that made 6437 → 6437 read as a success.
#     attempted    we clicked something
#     confirmed    …and OBSERVED the wall gone, or content that was not there before
#     unconfirmed  …and could observe nothing either way — attempted, not confirmed
#     failed       …and a wall is demonstrably STILL standing
#     blocked      a wall was in play and we clicked nothing at all
_LEDGER_LOCK = threading.Lock()


def _blank_consent_ledger() -> dict:
    return {"pages": 0, "walls": 0, "attempted": 0, "confirmed": 0, "unconfirmed": 0,
            "failed": 0, "blocked": 0, "cross_origin": 0, "words_gained": 0,
            # ── D9 ── pages on which an undismissed wall's text was REMOVED from the DOM rather
            # than shipped as content, and how many words that removed in total. A removal nobody
            # can count is a silent removal, and this pipeline's whole doctrine is that those do
            # not exist. `stripped <= walls <= pages` by construction: it is incremented at most
            # once per page, inside the branch that has just incremented `walls`.
            #
            # ⚠️ `stripped` DOES NOT IMPLY `blocked`, and the ECB run is why. A page can have a
            # wall removed and STILL end up confirmed-dismissed: `detect()` returns the SMALLEST
            # matching container, so an 11-word consent paragraph offering only reject/manage
            # MASKED the real `#cookieConsent` behind it, whose "I understand and I accept" button
            # was reachable all along. Removing the decoy let the next pass find and dismiss the
            # real wall. Both facts are true of that page and both are recorded.
            "stripped": 0, "stripped_words": 0, "hows": {}}


_LEDGER: dict = _blank_consent_ledger()


def _wall_state(info: dict) -> tuple:
    """(a wall was IN PLAY, we DISMISSED it) — the ONE predicate, read by the ledger and the strip.

    ⚠️ ONE FUNCTION BECAUSE TWO COPIES DRIFT. The ledger uses this to decide whether a page carried
    a wall; `dismiss()` uses it to decide whether an undismissed wall's text must be removed from
    the DOM. Those two must never be able to disagree about what "blocked" means — a page counted
    as `blocked` in the receipt while its banner is shipped as a record is exactly the defect D9
    closes, and re-deriving the same rule in two places is how that comes back.

    A wall is IN PLAY when we clicked something, or when the page reported one it could not
    dismiss. `no_wall` and the probe failures are neither. DISMISSED is `verified` — the OUTCOME we
    observed, never `clicked`, the act we performed (D13).
    """
    how = str((info or {}).get("how") or "")
    blocked_how = how.startswith(("cross_origin:", "no_affirmative_control", "still_walled",
                                  "wall_clock"))
    in_play = bool((info or {}).get("clicked")) or blocked_how
    return in_play, bool((info or {}).get("verified"))


def record_page(info: dict) -> None:
    """Fold ONE page's consent receipt into the run ledger. Never raises — a malformed receipt must
    cost a statistic, never a page."""
    try:
        if not info:
            # `dismiss` threw, or was never reached. A page we failed to probe is NOT a page with
            # no wall, and counting it as one would quietly inflate the denominator every other
            # number here is read against.
            return
        how = str(info.get("how") or "")
        if how == "disabled":
            return                      # the knob is off; there is nothing to account for
        with _LEDGER_LOCK:
            _LEDGER["pages"] += 1
            if info.get("cross_origin"):
                _LEDGER["cross_origin"] += 1
            # A WALL WAS IN PLAY when something was clicked, or when the page reported a wall it
            # could not dismiss. `no_wall` and the probe failures are neither. Read from the ONE
            # predicate `dismiss()` also strips on — see `_wall_state`.
            in_play, _dismissed = _wall_state(info)
            if not in_play:
                return
            _LEDGER["walls"] += 1
            if info.get("stripped"):
                _LEDGER["stripped"] += 1
                _LEDGER["stripped_words"] += max(0, int(info.get("stripped_words") or 0))
            if info.get("clicked"):
                _LEDGER["attempted"] += 1
                # Ordered worst-evidence-first so the three outcomes PARTITION `attempted` even if
                # a future path ever set both flags: a wall we can still see outranks any claim.
                if "still_walled" in how:
                    _LEDGER["failed"] += 1
                elif info.get("verified"):
                    _LEDGER["confirmed"] += 1
                else:
                    _LEDGER["unconfirmed"] += 1
                _LEDGER["words_gained"] += max(
                    0, int(info.get("words_after") or 0) - int(info.get("words_before") or 0))
            else:
                _LEDGER["blocked"] += 1
            _LEDGER["hows"][how] = _LEDGER["hows"].get(how, 0) + 1
    except Exception:                                                  # noqa: BLE001
        pass


def consent_ledger() -> dict:
    """A DEEP copy — this is serialised into the status file and handed to callers, and handing out
    the live dict lets any consumer corrupt the run's own accounting (`llm_ledger`'s rule)."""
    with _LEDGER_LOCK:
        out = dict(_LEDGER)
        out["hows"] = dict(_LEDGER["hows"])
        return out


def reset_consent_ledger() -> None:
    """Zero it PER RUN. A long-lived process shares module globals across runs, so a cumulative
    ledger would report the PREVIOUS run's unconfirmed dismissals against this one — which is worse
    than a missing receipt, because a summed number reads exactly like one run's total."""
    global _LEDGER
    with _LEDGER_LOCK:
        _LEDGER = _blank_consent_ledger()


# ── the page-side script ──────────────────────────────────────────────────────
# ONE expression, four ops (`probe` · `click` · `api` · `verify`). One expression rather than four
# because all four need the same vocabulary, the same frame walk and the same word count, and three
# copies of a consent word list is three chances for them to disagree about what "accept" means.
#
# ⚠️ SYNCHRONOUS THROUGHOUT. An `async` arrow returns a JSPromise that `execute_script` cannot
# await; that exact mistake in the sibling XHR-discovery work presented as JSEvalException and was
# reported as "nothing found", which is indistinguishable from a page that genuinely has no wall.
_CONSENT_JS = r"""
(op, cfg) => {
  const norm = s => (s || '').replace(/\s+/g, ' ').trim();
  const low  = s => norm(s).toLowerCase();
  const MAX_NODES = 30000;          // bound: a consent scan must never dominate a page fetch

  // ── VOCABULARY ─────────────────────────────────────────────────────────────
  // NEGATIVE IS ABSOLUTE AND IS TESTED FIRST. Every entry here either leaves the wall standing or
  // records a decision the user did not make. An affirmative token in the same label cannot
  // override it: "continue without accepting", "accept only necessary" and "manage and accept" are
  // exactly the strings that make the naive matcher dangerous.
  const NEG = [
    'reject','decline','refuse','deny','disagree','disable','opt out','opt-out',
    'do not sell','do not share','necessary only','only necessary','essential only',
    'only essential','strictly necessary','without accepting','manage','settings','preference',
    'customi','configure','options','choices','choose','learn more','more info',
    'more information','purposes','vendors','partners','withdraw','legitimate interest',
    'privacy policy','cookie policy','privacy notice','read more','show details','more details',
    // de
    'ablehnen','einstellungen','verwalten','anpassen','mehr erfahren','weitere informationen',
    'nur notwendige','nur erforderliche','auswahl bestätigen','details anzeigen',
    // fr
    'refuser','gérer','gerer','paramètres','parametres','personnaliser','en savoir plus',
    'sans accepter','continuer sans','préférences','plus d',
    // es
    'rechazar','gestionar','configurar','ajustes','más información','mas informacion',
    'solo necesarias','sólo necesarias','personalizar',
    // it
    'rifiuta','gestisci','impostazioni','personalizza','maggiori informazioni','solo necessari',
    // pt
    'rejeitar','recusar','gerir','definições','definicoes','configurações','configuracoes',
    'mais informações','mais informacoes','apenas necessários',
    // nl
    'weigeren','beheren','instellingen','aanpassen','meer informatie','alleen noodzakelijke',
    // sv / da / no
    'avvisa','neka','hantera','inställningar','installningar','afvis','indstillinger',
    'administrer','avvis','tilpass',
    // pl
    'odrzuć','odrzuc','zarządzaj','zarzadzaj','ustawienia','dostosuj','więcej informacji',
    'wiecej informacji',
    // fi
    'hylkää','hylkaa','asetukset','vain välttämättömät',
    // cs
    'odmítnout','odmitnout','nastavení','nastaveni','spravovat'
  ];

  // AFFIRMATIVE, SCORED BY SPECIFICITY. "Accept all cookies" is unambiguous; a bare "OK" is only
  // affirmative BECAUSE it sits inside a consent dialog, which is why nothing here is ever matched
  // outside a container that already read as one. Highest score on the page wins.
  const POS = [
    [3, ['accept all','accept all cookies','allow all','allow all cookies','agree to all',
         'accept cookies','allow cookies','accept and close','accept & close','yes, i agree',
         'alle akzeptieren','alles akzeptieren','allen zustimmen','alle cookies akzeptieren',
         'tout accepter','accepter tout','accepter tous','tout autoriser',
         'aceptar todo','aceptar todas','permitir todas','aceptar todas las cookies',
         'accetta tutto','accetta tutti','consenti tutti',
         'aceitar todos','aceitar tudo','aceitar todas',
         'godkänn alla','acceptera alla','tillad alle','accepter alle','godta alle','tillat alle',
         'alles accepteren','alle cookies accepteren',
         'zaakceptuj wszystko','akceptuję wszystkie','zgadzam się','zgadzam sie',
         'hyväksy kaikki','přijmout vše','prijmout vse','souhlasím se všemi']],
    [2, ['i accept','i agree','i consent','accept','agree','allow',
         'akzeptieren','zustimmen','einverstanden','ich stimme zu',
         'accepter','autoriser',"j'accepte",'jaccepte',
         'aceptar','permitir','acepto','accetta','accetto','consenti',
         'aceitar','concordo','godkänn','acceptera','accepteren','akkoord','ik ga akkoord',
         'toestaan','akceptuj','akceptuję','zgadzam','hyväksy','souhlasím','přijmout',
         'godta','tillat','tillad']],
    // Dismissal words. Affirmative ONLY inside a consent dialog — never searched anywhere else.
    [1, ['ok','okay','got it','ok, got it','i understand','understood','fine','close','continue',
         "d'accord",'daccord','de acuerdo','alles klar','verstanden','compris','entendido',
         'ho capito','begrepen','rozumiem','forstået','ymmärrän']]
  ];

  // Consent language, for the generic detector. Stems rather than whole words so that inflections
  // ("Einwilligung"/"einwilligen", "consentement"/"consentir") are covered without a word list per
  // language. Matching one of these is NECESSARY, never SUFFICIENT — see `looksLikeWall`.
  const CONSENT_RX = new RegExp([
    'cookie','consent','gdpr','privacy','personal data',
    'einwillig','zustimm','datenschutz','datenverarbeitung',
    'consentement','confidentialit','témoins','donnees personnelles','données personnelles',
    'consentimiento','privacidad','datos personales',
    'consenso','riservatezza','dati personali',
    'consentimento','privacidade','dados pessoais',
    'toestemming','privacyverklaring','persoonsgegevens',
    'samtycke','integritet','kakor','samtykke',
    'zgod','prywatno','ciasteczk','pliki cookie',
    'evästeet','suostumus',
    'souhlas','soubory cookie'
  ].join('|'), 'i');

  // ── the nine named CMPs ────────────────────────────────────────────────────
  // `sel` identifies the wall, `btn` is that vendor's own accept control, `api` is its documented
  // affirmative call. A `btn` hit is STILL name-checked against NEG before it is clicked: a vendor
  // can and does reorder its own buttons, and a stale selector that now points at "Manage" must
  // fail closed rather than opt a user out under a familiar id.
  const CMPS = [
    {n:'onetrust',
     sel:['#onetrust-consent-sdk','#onetrust-banner-sdk','#ot-sdk-container','#onetrust-pc-sdk'],
     btn:['#onetrust-accept-btn-handler','#accept-recommended-btn-handler'],
     api:() => (window.OneTrust && typeof OneTrust.AllowAll === 'function')
               ? (OneTrust.AllowAll(), true) : false},
    {n:'cookiebot',
     sel:['#CybotCookiebotDialog','#CybotCookiebotDialogBodyUnderlay','#cookiebanner'],
     btn:['#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll',
          '#CybotCookiebotDialogBodyButtonAccept',
          '#CybotCookiebotDialogBodyLevelButtonAccept'],
     api:() => (window.Cookiebot && typeof Cookiebot.submitCustomConsent === 'function')
               ? (Cookiebot.submitCustomConsent(true, true, true), true) : false},
    {n:'quantcast',
     sel:['.qc-cmp2-container','#qc-cmp2-container','.qc-cmp-cleanslate','.qc-cmp2-persistent-link'],
     btn:['button[mode=primary]','.qc-cmp2-summary-buttons button:last-child'],
     api:null},
    {n:'didomi',
     sel:['#didomi-host','#didomi-popup','.didomi-popup-container','.didomi-notice-banner'],
     btn:['#didomi-notice-agree-button','.didomi-continue-without-agreeing ~ button'],
     api:() => (window.Didomi && typeof Didomi.setUserAgreeToAll === 'function')
               ? (Didomi.setUserAgreeToAll(), true) : false},
    {n:'usercentrics',
     sel:['#usercentrics-root','#usercentrics-cmp-ui','[data-testid=uc-container]','#uc-center-container'],
     btn:['[data-testid=uc-accept-all-button]','#uc-btn-accept-banner'],
     api:() => (window.UC_UI && typeof UC_UI.acceptAllConsents === 'function')
               ? (UC_UI.acceptAllConsents(), true) : false},
    {n:'sourcepoint',
     sel:['[id^=sp_message_container]','.sp_veil','[class^=sp_message]','#sp_privacy_manager_container'],
     btn:['button[title="Accept all"]','button[title="Accept All"]','.sp_choice_type_11'],
     api:null},
    {n:'trustarc',
     sel:['#truste-consent-track','.truste_box_overlay','#consent_blackbar','.truste_popframe',
          '.trustarc-banner-container'],
     btn:['#truste-consent-button','.trustarc-agree-btn'],
     api:() => (window.truste && truste.eu && typeof truste.eu.clickListener === 'function')
               ? (truste.eu.clickListener(), true) : false},
    {n:'osano',
     sel:['.osano-cm-window','.osano-cm-dialog','.osano-cm-widget'],
     btn:['.osano-cm-accept-all','.osano-cm-accept'],
     api:() => (window.Osano && Osano.cm && typeof Osano.cm.acceptAll === 'function')
               ? (Osano.cm.acceptAll(), true) : false},
    {n:'cookieyes',
     sel:['.cky-consent-container','.cky-overlay','.cky-modal','#cookieyes'],
     btn:['.cky-btn-accept','[data-cky-tag=accept-button]'],
     api:null}
  ];

  // The hosts CMPs actually serve their iframes from. Used only to decide whether an opaque frame
  // is worth NAMING as a possible wall — never to decide what to click.
  const CMP_HOST_RX = new RegExp(
    'sp-prod\\.net|sourcepoint|trustarc|truste|quantcast|onetrust|cookielaw|usercentrics|' +
    'didomi|cookiebot|consensu|cookieyes|osano|iubenda|termly|civiccomputing', 'i');

  // ── frame + shadow traversal ───────────────────────────────────────────────
  // A cross-origin `contentDocument` is `null` in Chrome rather than a throw, but a sandboxed frame
  // CAN throw — both are the same fact ("not ours") and both are recorded, never raised.
  const crossOrigin = [];
  const docs = () => {
    const out = [document];
    const walk = (doc, depth) => {
      if (depth >= (cfg.frameDepth || 3)) return;
      let frames;
      try { frames = doc.querySelectorAll('iframe,frame'); } catch (e) { return; }
      for (const fr of frames) {
        let d = null;
        try { d = fr.contentDocument; } catch (e) { d = null; }
        if (d && d.body) { out.push(d); walk(d, depth + 1); }
        else {
          // ⚠️ A FLAT STRING, never an object. MEASURED on selenium_driverless: a returned object
          // containing an array OF OBJECTS does not survive the trip — it deserialises to an opaque
          // JSObject handle (at max_depth 2 AND 5), so the whole receipt is lost, or the nested
          // field silently arrives empty. Either way the caller is told there are no cross-origin
          // frames on a page whose entire consent UI is inside one. Every value returned from this
          // script is therefore a scalar or an array of scalars.
          // ONLY a frame that plausibly IS a consent UI. Most pages carry cross-origin frames —
          // video embeds, ads, analytics pixels — and naming all of them would report a consent
          // wall on every page that embeds a YouTube video, which is both noise and a false alarm
          // in the direction that matters (it would imply content is being withheld when it is
          // not). Two signals are available from outside without reading in: a KNOWN CMP host, or
          // a frame large enough to be an overlay rather than a pixel.
          const src = fr.getAttribute('src') || '';
          let host = '';
          try { host = src ? new URL(src, location.href).host : ''; } catch (e) { host = ''; }
          if (!host) continue;
          let r; try { r = fr.getBoundingClientRect(); } catch (e) { continue; }
          const vw = Math.max(window.innerWidth || 0, 1), vh = Math.max(window.innerHeight || 0, 1);
          const big = r.width >= vw * 0.35 && r.height >= vh * 0.2;
          if (!CMP_HOST_RX.test(host) && !big) continue;
          if (crossOrigin.indexOf(host) === -1) crossOrigin.push(host);
        }
      }
    };
    walk(document, 0);
    return out;
  };

  // Every element in every reachable document, descending through OPEN shadow roots. A CLOSED
  // shadow root is unreachable by construction — no traversal fixes that, and pretending otherwise
  // would just move the failure somewhere less legible.
  const eachEl = (fn) => {
    let n = 0;
    const roots = docs().slice();
    while (roots.length) {
      const r = roots.shift();
      let els;
      try { els = r.querySelectorAll('*'); } catch (e) { continue; }
      for (const el of els) {
        if (++n > MAX_NODES) return;
        if (el.shadowRoot) roots.push(el.shadowRoot);
        if (fn(el) === false) return;
      }
    }
  };

  const queryAll = (sel) => {
    const hits = [];
    eachEl(el => { try { if (el.matches && el.matches(sel)) hits.push(el); } catch (e) {} });
    return hits;
  };
  const findMarked = (attr) => {
    let hit = null;
    eachEl(el => { if (el.hasAttribute && el.hasAttribute(attr)) { hit = el; return false; } });
    return hit;
  };

  // ⚠️ BOTH dimensions, not either. `width < 1 && height < 1` calls a 1900x0 element visible, and
  // that is exactly the shape a CMP leaves behind: nearly every vendor EMPTIES its container on
  // accept rather than removing it, so `#onetrust-consent-sdk` survives as a full-width, zero-HIGH
  // block. Under the `&&` test that emptied shell still matched the vendor selector, so a
  // successful dismissal verified as "a wall is still up", the loop burned a retry, and the receipt
  // came back `clicked: False` on a page whose content had already been revealed. Measured on the
  // Usercentrics shape; OneTrust, the most widely deployed CMP there is, behaves the same way.
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    try {
      const r = el.getBoundingClientRect();
      if (r.width < 1 || r.height < 1) return false;
      const cs = (el.ownerDocument.defaultView || window).getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return false;
      if (parseFloat(cs.opacity || '1') < 0.05) return false;
      return true;
    } catch (e) { return false; }
  };
  // A wall has to be big enough to actually block something. A container too small to read is not
  // an interstitial, whatever its id says — this is the second half of the emptied-shell guard, for
  // a vendor that collapses its container to a sliver instead of to nothing.
  const isWallBox = (el) => {
    if (!visible(el)) return false;
    try {
      const r = el.getBoundingClientRect();
      return r.width >= 60 && r.height >= 24;
    } catch (e) { return false; }
  };

  // ── the measurement that separates a dismissal from a settings dialog ──────
  // Words the reader can actually SEE, EXCLUDING the consent container. That exclusion is the whole
  // point: counting the whole body would fall when a 950-word cookie notice is replaced by 300
  // words of reviews, and "the content shrank" is exactly backwards. Excluding the wall, the number
  // can only rise when content is revealed — and it does NOT rise when a banner is merely swapped
  // for a preference centre, which is the failure this guards.
  const contentWords = () => {
    let n = 0, seen = 0;
    const walk = (node) => {
      if (!node || seen > MAX_NODES) return;
      if (node.nodeType === 3) {
        const t = norm(node.nodeValue);
        if (t) n += t.split(' ').length;
        return;
      }
      if (node.nodeType !== 1) return;
      seen++;
      const tag = node.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE') return;
      if (node.hasAttribute && node.hasAttribute(cfg.boxAttr)) return;   // the wall itself
      if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return;
      if (!visible(node)) return;
      for (const c of node.childNodes) walk(c);
      if (node.shadowRoot) for (const c of node.shadowRoot.childNodes) walk(c);
    };
    for (const d of docs()) { if (d.body) walk(d.body); }
    return n;
  };

  // ── control scoring ────────────────────────────────────────────────────────
  const nameOf = (el) => {
    let s = '';
    try {
      s = el.innerText || el.textContent || '';
      if (!norm(s)) s = el.getAttribute('aria-label') || el.value || el.title || '';
    } catch (e) { s = ''; }
    return low(s).replace(/[’ʼ]/g, "'");
  };
  const isNegative = (name) => {
    for (const bad of NEG) if (name.indexOf(bad) !== -1) return bad;
    return '';
  };

  // A control that offers a consent DECISION — affirmative, refusal, or "let me choose". This is
  // what identifies a wall, and it is DELIBERATELY WIDER than what identifies something clickable.
  //
  // ⚠️ The two were the same predicate once, and the bug that produced was the worst one available:
  // a wall offering only "Reject all" and "Manage settings" was NOT DETECTED AT ALL and reported as
  // `no_wall`. That is the silent-yield failure this module exists to prevent, reintroduced one
  // layer down — the caller is told the page is clean while a wall stands over it. Detection asks
  // "is this a consent wall?"; clicking asks "is there something safe to press?". Conflating them
  // makes an UNDISMISSABLE wall INVISIBLE, which is strictly worse than failing to dismiss it.
  //
  // Refusal/management words only — never the informational ones ('learn more', 'privacy policy'),
  // which appear in ordinary page footers and would widen detection into noise.
  const NEG_DECISION = [
    'reject','decline','refuse','deny','disagree','opt out','opt-out','do not sell','do not share',
    'necessary only','only necessary','essential only','only essential','without accepting',
    'manage','settings','preference','customi','configure',
    'ablehnen','einstellungen','verwalten','anpassen','nur notwendige','nur erforderliche',
    'refuser','gérer','gerer','paramètres','parametres','personnaliser','sans accepter',
    'continuer sans','préférences',
    'rechazar','gestionar','configurar','ajustes','solo necesarias','personalizar',
    'rifiuta','gestisci','impostazioni','personalizza','solo necessari',
    'rejeitar','recusar','gerir','definições','configurações','apenas necessários',
    'weigeren','beheren','instellingen','aanpassen','alleen noodzakelijke',
    'avvisa','neka','hantera','inställningar','afvis','indstillinger','administrer','avvis',
    'odrzuć','odrzuc','zarządzaj','zarzadzaj','ustawienia','dostosuj',
    'hylkää','hylkaa','asetukset','odmítnout','odmitnout','nastavení','spravovat'
  ];
  const isDecision = (name) => {
    if (!name || name.length > 70) return false;
    for (const w of NEG_DECISION) if (name.indexOf(w) !== -1) return true;
    for (const [score, words] of POS) for (const w of words) if (name.indexOf(w) !== -1) return true;
    return false;
  };
  const scoreOf = (name) => {
    // NEGATIVE FIRST, AND IT IS FINAL.
    if (!name || name.length > 70) return 0;
    if (isNegative(name)) return 0;
    for (const [score, words] of POS) for (const w of words) if (name.indexOf(w) !== -1) return score;
    return 0;
  };

  const CLICKABLE = 'button,[role=button],input[type=button],input[type=submit],a,[onclick],' +
                    '[class*=btn],[class*=button]';
  // ⚠️ MEASURED: `host.querySelectorAll('*')` returns the host's LIGHT-DOM descendants only — a
  // shadow root is not reachable from its own host's query, only from `host.shadowRoot`. A walk
  // that checks the shadow roots of DESCENDANTS but not of the ROOT ITSELF therefore finds nothing
  // in exactly the shape this exists for: `#usercentrics-root` is an empty div whose entire banner,
  // buttons included, lives in its own open shadow root.
  const bestControl = (root) => {
    let best = null, bestScore = 0, bestName = '', anyDecision = false;
    const consider = (el) => {
      try { if (!el.matches || !el.matches(CLICKABLE)) return; } catch (e) { return; }
      if (el.disabled) return;
      if (!visible(el)) return;
      const name = nameOf(el);
      if (name && name.length <= 70 && isDecision(name)) anyDecision = true;
      const s = scoreOf(name);
      if (s > bestScore) { bestScore = s; best = el; bestName = name; }
    };
    const roots = [root];
    let guard = 0;
    while (roots.length && ++guard < 200) {
      const r = roots.shift();
      if (r.shadowRoot) roots.push(r.shadowRoot);     // the ROOT's own shadow, not just children's
      let els;
      try { els = r.querySelectorAll('*'); } catch (e) { continue; }
      let n = 0;
      for (const el of els) {
        if (++n > 4000) break;
        if (el.shadowRoot) roots.push(el.shadowRoot);
        consider(el);
      }
    }
    return {el: best, score: bestScore, name: bestName, decision: anyDecision};
  };

  // ── wall detection ─────────────────────────────────────────────────────────
  // A container is a consent wall only when it reads like one AND offers an affirmative control.
  // The conjunction is what stops a recipe page that mentions cookies from being clicked at.
  const looksLikeWall = (el) => {
    let txt = '';
    try { txt = norm(el.innerText || el.textContent || ''); } catch (e) { return false; }
    if (txt.length < 40 || txt.length > 12000) return false;
    return CONSENT_RX.test(txt);
  };
  const modalish = (el) => {
    try {
      if (el.getAttribute('role') === 'dialog' || el.getAttribute('role') === 'alertdialog') return true;
      if (el.getAttribute('aria-modal') === 'true') return true;
      const idc = ((el.id || '') + ' ' + (typeof el.className === 'string' ? el.className : '')).toLowerCase();
      if (/cookie|consent|gdpr|\bcmp\b|privacy|banner|notice/.test(idc)) return true;
      const cs = (el.ownerDocument.defaultView || window).getComputedStyle(el);
      if ((cs.position === 'fixed' || cs.position === 'sticky') && parseInt(cs.zIndex || '0', 10) >= 100) return true;
    } catch (e) {}
    return false;
  };

  const detect = () => {
    // 1 — a named CMP. Cheapest and most reliable: these are stable, published container ids.
    for (const c of CMPS) {
      for (const s of c.sel) {
        const hits = queryAll(s).filter(isWallBox);
        if (!hits.length) continue;
        return {box: hits[0], cmp: c.n, spec: c};
      }
    }
    // 2 — generic. The smallest modal-ish element that reads like consent copy AND owns an
    // affirmative control. SMALLEST, because <body> also "contains" the banner and marking <body>
    // as the wall would exclude the entire page from the word count and make every verdict absurd.
    let best = null, bestLen = Infinity;
    eachEl(el => {
      const tag = el.tagName;
      if (tag === 'BODY' || tag === 'HTML' || tag === 'SCRIPT' || tag === 'STYLE') return;
      if (!isWallBox(el)) return;
      if (!modalish(el)) return;
      if (!looksLikeWall(el)) return;
      // A consent DECISION control, not necessarily an acceptable one — see NEG_DECISION. This is
      // still a conjunction (modal-ish AND consent language AND a decision control), which is what
      // keeps a recipe page that merely mentions cookies out of the candidate set: it has no
      // "Reject all" either.
      const ctrl = bestControl(el);
      if (!ctrl.decision) return;
      let len = 0;
      try { len = norm(el.innerText || el.textContent || '').length; } catch (e) { len = 0; }
      if (len && len < bestLen) { bestLen = len; best = el; }
    });
    if (best) return {box: best, cmp: 'generic', spec: null};
    return null;
  };

  // ── ops ────────────────────────────────────────────────────────────────────
  const clearMarks = () => {
    eachEl(el => {
      if (el.removeAttribute) {
        if (el.hasAttribute(cfg.boxAttr)) el.removeAttribute(cfg.boxAttr);
        if (el.hasAttribute(cfg.okAttr)) el.removeAttribute(cfg.okAttr);
      }
    });
  };

  if (op === 'probe') {
    clearMarks();
    const words = contentWords();            // measured with no box marked = whole visible page
    const hit = detect();
    if (!hit) {
      return {found: false, cmp: '', label: '', score: 0, words: words,
              crossOrigin: crossOrigin, hasApi: false, docs: docs().length};
    }
    hit.box.setAttribute(cfg.boxAttr, '1');
    // Re-measure now that the wall is excluded: THIS is the baseline a dismissal must beat.
    const wordsBehind = contentWords();

    let ctrl = {el: null, score: 0, name: ''};
    let via = '';
    if (hit.spec) {
      for (const s of hit.spec.btn || []) {
        const cands = queryAll(s).filter(visible);
        for (const el of cands) {
          const name = nameOf(el);
          // A vendor selector still has to survive the negative check — see the CMPS note.
          const bad = isNegative(name);
          if (bad) continue;
          ctrl = {el: el, score: 3, name: name}; via = 'vendor_selector'; break;
        }
        if (ctrl.el) break;
      }
    }
    if (!ctrl.el) {
      const g = bestControl(hit.box);
      if (g.el && g.score >= 1) { ctrl = g; via = 'accessible_name'; }
    }
    if (ctrl.el) ctrl.el.setAttribute(cfg.okAttr, '1');

    return {found: true, cmp: hit.cmp, label: (ctrl.name || '').slice(0, 60), score: ctrl.score,
            control: !!ctrl.el, via: via, words: wordsBehind, wordsTotal: words,
            hasApi: !!(hit.spec && hit.spec.api), crossOrigin: crossOrigin, docs: docs().length};
  }

  if (op === 'click') {
    const b = findMarked(cfg.okAttr);
    if (!b) return {ok: false, why: 'no_marked_control'};
    const name = nameOf(b);
    // CHECKED AGAIN AT THE MOMENT OF THE CLICK. The DOM can be re-rendered between probe and click
    // (CMPs re-mount constantly), and the element under a marker is not necessarily the element the
    // marker was put on. A relabelled control fails closed.
    const bad = isNegative(name);
    if (bad) return {ok: false, why: 'negative_at_click:' + bad, label: name.slice(0, 60)};
    if (scoreOf(name) < 1) return {ok: false, why: 'not_affirmative_at_click', label: name.slice(0, 60)};
    try { b.removeAttribute(cfg.okAttr); } catch (e) {}
    try { b.scrollIntoView({block: 'center'}); } catch (e) {}
    try { b.click(); } catch (e) { return {ok: false, why: 'click_threw:' + e.name}; }
    return {ok: true, label: name.slice(0, 60)};
  }

  if (op === 'api') {
    // The vendor's own documented accept-all, for a wall whose UI we cannot reach. Verified after,
    // exactly like a click — a wrong signature simply does nothing and is reported as not dismissed.
    for (const c of CMPS) {
      if (!c.api) continue;
      if (cfg.cmp && cfg.cmp !== c.n) continue;
      let ok = false;
      try { ok = !!c.api(); } catch (e) { ok = false; }
      if (ok) return {ok: true, cmp: c.n};
    }
    return {ok: false};
  }

  if (op === 'verify') {
    const box = findMarked(cfg.boxAttr);
    const gone = !box || !visible(box);
    const words = contentWords();
    // RE-DETECT. "The element I marked is gone" is not the same as "the wall is gone": clicking
    // Manage removes the banner and mounts a preference centre in its place, which satisfies the
    // first and fails the second. Only a fresh detection distinguishes them.
    const still = detect();
    return {gone: gone, words: words, stillWalled: !!still,
            stillCmp: still ? still.cmp : '', crossOrigin: crossOrigin};
  }

  if (op === 'strip') {
    // ── D9 ── AN UNDISMISSED WALL'S OWN TEXT IS NOT PAGE CONTENT. Remove it, so the extractor
    // downstream cannot read the interstitial as the page.
    //
    // MEASURED, ecb.europa.eu/press: the receipt correctly said walls:1 blocked:1
    // no_affirmative_control — and the page still yielded exactly ONE record, "We use functional
    // cookies to store user preferences…". Downstream nothing can tell that apart from real
    // content: it has a title, a body, a sentiment and a source url like any other record.
    //
    // ⚠️ RE-DETECTED, NEVER TRUSTED FROM THE PROBE. The marked box can be stale — a CMP that
    // re-mounts, or a click that removed the banner and put a preference centre in its place — so
    // this removes only a wall that `detect()` can STILL SEE at this moment. That makes the op
    // self-guarding: called on a page with no wall it is a no-op, and it can never remove
    // something whose wall-ness has stopped being true.
    //
    // ⚠️ NOT display:none. `page_source` serialises the DOM, and BeautifulSoup computes no styles —
    // a hidden banner is still in the bytes the extractor parses, so hiding it would change
    // nothing at all while looking like a fix.
    let box = findMarked(cfg.boxAttr);
    let via = 'marked';
    if (!box || !box.isConnected || !visible(box)) {
      const h = detect();
      box = h ? h.box : null; via = 'redetect';
    }
    if (!box) return {ok: false, why: 'no_wall'};
    // The generic branch of `detect()` already refuses BODY/HTML and takes the SMALLEST matching
    // container. This repeats the structural half of that here because the NAMED-CMP branch does
    // not: a vendor selector is a published container id, and removing the document because one
    // matched is not a defensible failure mode.
    if (box === document.body || box === document.documentElement ||
        box.tagName === 'BODY' || box.tagName === 'HTML' || box.tagName === 'HEAD') {
      return {ok: false, why: 'box_is_document'};
    }
    const wc = (el) => {
      let t = '';
      try { t = norm(el.innerText || el.textContent || ''); } catch (e) { t = ''; }
      return t ? t.split(' ').length : 0;
    };
    const removed = wc(box);
    const tag = box.tagName, id = (box.id || '').slice(0, 60);
    const cls = (typeof box.className === 'string' ? box.className : '').slice(0, 60);
    try { box.remove(); } catch (e) { return {ok: false, why: 'remove_threw:' + e.name}; }
    // `contentWords()` skips the marked box; the box is gone, so this is the whole page that
    // remains. Reported so a reader can see BOTH halves — what left and what is left — and judge
    // whether the page is now empty rather than being told it is fine.
    return {ok: true, removed_words: removed, remaining_words: contentWords(),
            tag: tag, id: id, cls: cls, via: via};
  }

  if (op === 'cleanup') { clearMarks(); return {ok: true}; }

  return {error: 'unknown_op'};
}
"""

# Evaluated inside a cross-origin iframe's OWN target — see `_oopif_dismiss`. Deliberately a
# separate, much smaller script: inside the CMP frame the document IS the dialog, so there is no
# container to identify and no page behind it to measure. Only the safety rule carries over, and it
# carries over verbatim.
_FRAME_JS = r"""
() => {
  const low = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[’ʼ]/g, "'");
  const NEG = ['reject','decline','refuse','deny','disagree','manage','settings','preference',
               'customi','configure','options','choices','learn more','more info','purposes',
               'vendors','partners','without accepting','necessary only','only necessary',
               'essential only','ablehnen','einstellungen','verwalten','nur notwendige',
               'refuser','gérer','paramètres','sans accepter','continuer sans','rechazar',
               'gestionar','configurar','rifiuta','gestisci','impostazioni','rejeitar','recusar',
               'weigeren','beheren','instellingen','avvisa','neka','hantera','odrzuć','zarządzaj',
               'ustawienia','hylkää','asetukset','odmítnout','nastavení'];
  const POS = [[3, ['accept all','allow all','agree to all','accept cookies','allow cookies',
                    'alle akzeptieren','alles akzeptieren','tout accepter','aceptar todo',
                    'accetta tutto','aceitar todos','godkänn alla','alles accepteren',
                    'zaakceptuj wszystko','hyväksy kaikki','přijmout vše']],
               [2, ['i accept','i agree','accept','agree','allow','akzeptieren','zustimmen',
                    'einverstanden','accepter','autoriser','aceptar','permitir','accetta',
                    'aceitar','godkänn','accepteren','akkoord','akceptuj','hyväksy','souhlasím']],
               [1, ['ok','okay','got it','i understand','understood','continue','close']]];
  let best = null, bestScore = 0, bestName = '';
  let els;
  try { els = document.querySelectorAll('button,[role=button],input[type=button],input[type=submit],a,[onclick]'); }
  catch (e) { return {ok: false, why: 'query_failed'}; }
  let n = 0;
  for (const el of els) {
    if (++n > 3000) break;
    if (el.disabled) continue;
    let r; try { r = el.getBoundingClientRect(); } catch (e) { continue; }
    if (r.width < 1 && r.height < 1) continue;
    let name = low(el.innerText || el.textContent || '');
    if (!name) name = low(el.getAttribute('aria-label') || el.value || el.title || '');
    if (!name || name.length > 70) continue;
    let bad = false;
    for (const b of NEG) if (name.indexOf(b) !== -1) { bad = true; break; }
    if (bad) continue;                                  // negative wins, same rule as the top doc
    let s = 0;
    for (const [sc, words] of POS) { for (const w of words) if (name.indexOf(w) !== -1) { s = sc; break; } if (s) break; }
    if (s > bestScore) { bestScore = s; best = el; bestName = name; }
  }
  if (!best) return {ok: false, why: 'no_affirmative_control'};
  try { best.scrollIntoView({block: 'center'}); } catch (e) {}
  try { best.click(); } catch (e) { return {ok: false, why: 'click_threw:' + e.name}; }
  return {ok: true, label: bestName.slice(0, 60)};
}
"""

_CFG = {"boxAttr": _BOX_ATTR, "okAttr": _OK_ATTR, "frameDepth": CONSENT_FRAME_DEPTH}


async def _js(driver, op: str, main_world: bool = False, **extra):
    """Run one op. Returns {} on any failure — never raises, never returns a non-dict.

    ⚠️ Patchright's `execute_script` swallows exceptions and returns None, so "the script failed"
    and "the script returned nothing" arrive identically. Both become {} here, and every caller
    reads with `.get`, so neither can be mistaken for a finding.

    ⚠️ MAIN WORLD vs ISOLATED WORLD — measured, and the reason the vendor-API route existed but
    could never fire. selenium_driverless evaluates in an ISOLATED context by default
    (`unique_context=True`): it shares the DOM but NOT the page's `window`, so `typeof
    window.Didomi` is `'undefined'` there and `'object'` in the page. Every documented CMP
    accept-all (`OneTrust.AllowAll`, `Didomi.setUserAgreeToAll`, `UC_UI.acceptAllConsents`,
    `Osano.cm.acceptAll`, `truste.eu.clickListener`) is a page global, so that whole path was dead
    on arrival while the DOM path worked — which is exactly why it looked fine.

    The isolated world is kept for everything else ON PURPOSE: DOM work does not need page globals,
    and staying out of the page's context means a page cannot observe or shadow the functions this
    script calls. Only the `api` op crosses over, because it fundamentally must.

    Playwright's `evaluate` already runs in the main world and takes no such argument, so
    `PatchrightChrome.execute_script(script, *args)` raises TypeError on the keyword — caught, and
    the plain call is correct there anyway.
    """
    cfg = dict(_CFG)
    cfg.update(extra)
    expr = f"return ({_CONSENT_JS})({json.dumps(op)}, {json.dumps(cfg)})"
    out = None
    try:
        if main_world:
            try:
                out = await driver.execute_script(expr, unique_context=False)
            except TypeError:
                out = await driver.execute_script(expr)
        else:
            out = await driver.execute_script(expr)
    except Exception:                                                  # noqa: BLE001
        return {}
    return out if isinstance(out, dict) else {}


async def _oopif_dismiss(driver, hosts=None, log=None) -> tuple:
    """Click accept inside a CROSS-ORIGIN consent iframe, when the driver can reach one.

    Capability-detected, never required. selenium_driverless gives every out-of-process iframe its
    own CDP target with its own `execute_script`, which is the only honest way into a frame that
    page JS cannot touch. `scraper_patchright.PatchrightChrome` exposes no equivalent (its surface
    is `get` / `page_source` / `execute_script` / `execute_cdp_cmd`), so on that driver this reports
    "unavailable" and the caller falls back to the vendor JS API or to an honest non-dismissal.

    Returns (clicked, how).
    """
    if not CONSENT_OOPIF:
        return False, ""
    get_targets = getattr(driver, "get_targets_for_iframes", None)
    find_elements = getattr(driver, "find_elements", None)
    if not callable(get_targets) or not callable(find_elements):
        return False, ""
    try:
        from selenium_driverless.types.by import By                    # driver-specific, guarded
    except Exception:                                                  # noqa: BLE001
        return False, ""
    try:
        iframes = await find_elements(By.TAG_NAME, "iframe", timeout=1)
        if not iframes:
            return False, ""
        targets = await get_targets(iframes)
    except Exception as e:                                             # noqa: BLE001
        if log:
            log.info(f"   ·  cross-origin frame access unavailable ({type(e).__name__})")
        return False, ""
    want = set(hosts or ())
    for tgt in (targets or []):
        # Prefer the frames the top document already flagged as CMP-plausible. A target whose URL
        # cannot be read is still tried — `_FRAME_JS` clicks nothing it cannot read as affirmative,
        # and the negative list applies there verbatim.
        if want:
            url = str(getattr(tgt, "url", "") or "")
            if url and not any(h in url for h in want):
                continue
        try:
            res = await tgt.execute_script(f"return ({_FRAME_JS})()")
        except Exception:                                              # noqa: BLE001
            continue
        if isinstance(res, dict) and res.get("ok"):
            return True, f"cross_origin_frame:{(res.get('label') or '')[:40]}"
    return False, ""


async def _strip_wall(driver, info: dict, log=None) -> int:
    """Remove ONE undismissed wall from the DOM. Returns the words removed (0 = nothing removed).

    The single place a wall is ever removed, called from inside the attempt loop and once more
    after it, so the receipt is accumulated by one rule rather than two. Never raises: a page that
    resists must still be scraped.
    """
    if not CONSENT_STRIP:
        return 0
    try:
        st = await _js(driver, "strip")
    except Exception:                                                  # noqa: BLE001
        return 0
    if not st.get("ok"):
        if st.get("why") and st.get("why") != "no_wall" and log:
            # `no_wall` is the ordinary outcome of a self-guarding re-detect. Anything else is a
            # wall we found, refused, and could NOT remove — the one case where the banner still
            # reaches the extractor, so it is said out loud rather than swallowed.
            log.info(f"   ⚠️  An undismissed consent wall could not be removed ({st.get('why')}) "
                     f"— its text may be extracted as page content.")
        return 0
    removed = max(0, int(st.get("removed_words") or 0))
    info["stripped"] = True
    info["stripped_words"] = int(info.get("stripped_words") or 0) + removed
    info["words_remaining"] = int(st.get("remaining_words") or 0)
    if log:
        log.info(f"   🧹 An UNDISMISSED consent wall ({st.get('id') or st.get('tag') or '?'}) was "
                 f"removed from the DOM — {removed} words of interstitial that would otherwise be "
                 f"extracted as page content; {info['words_remaining']} words remain"
                 + (" (the page carried NOTHING ELSE — it yields no records, which is the honest "
                    "answer)" if not info["words_remaining"] else ""))
    return removed


async def dismiss(driver, log=None) -> dict:
    """Dismiss a cookie/consent interstitial in place. Returns a receipt; NEVER raises.

    Contract: {"clicked": bool, "verified": bool, "how": str} — plus measurements, because a number
    nobody can check is a claim rather than a receipt.

    ⚠️ `clicked` AND `verified` ARE DIFFERENT FACTS AND MUST NOT BE COLLAPSED (D13). `clicked` is an
    ACT we performed; `verified` is an OUTCOME we OBSERVED — the wall re-examined and gone, or
    content that was not there before. On the top-document path both hold together. On the
    cross-origin path they can come apart and routinely do: the wall lives in a frame we may not
    read, so there is nothing to re-examine and only arriving content is evidence. A receipt that
    reported the act as the outcome is what let "Consent wall dismissed" print at 6437 → 6437 words
    with the wall still up.

    `how` is a mechanism, not a mood:

        disabled                 the knob is off
        no_wall                  probed, nothing there                       (the common case)
        onetrust / cookiebot /…  that CMP's own control was clicked
        generic                  a modal matched consent language in some language and had an
                                 affirmative control
        api:<cmp>                the vendor's documented accept-all was called
        cross_origin_frame:<x>   clicked inside an out-of-process CMP frame via its own target
        …(unconfirmed)           clicked, and NOTHING OBSERVABLE CHANGED — attempted, not confirmed
        …+still_walled           clicked, and a wall is demonstrably still standing
        cross_origin:<host>      a wall was found in a frame we may not touch and DID NOT dismiss
        no_affirmative_control   a wall was found and every control read as reject/manage
        still_walled             something was clicked and a wall is still standing
        error:<Type>             something threw; the page is still scraped

    The DOM is left in its final state, so the caller reads `page_source` afterwards exactly as it
    always has — the same contract `scraper_exhaust.exhaust` keeps.
    """
    info = {"clicked": False, "verified": False, "how": "disabled", "attempts": 0, "cmp": "",
            "label": "", "words_before": 0, "words_after": 0, "cross_origin": [], "capped": False,
            # D9 — set below only when an UNDISMISSED wall was removed from the DOM.
            "stripped": False, "stripped_words": 0, "words_remaining": None}
    if not CONSENT_ENABLED:
        return info

    def _log(msg):
        if log:
            log.info(msg)

    t0 = time.time()
    hows: list = []
    info["how"] = "no_wall"
    try:
        for attempt in range(CONSENT_MAX_ATTEMPTS):
            if time.time() - t0 > CONSENT_MAX_SEC:
                info["capped"] = True
                if not hows:
                    info["how"] = "wall_clock"
                break
            info["attempts"] = attempt + 1

            probe = await _js(driver, "probe")
            if not probe:
                info["how"] = hows and "+".join(hows) or "probe_unavailable"
                break

            # Flat host strings — see the note in the script. Only CMP-plausible frames are listed.
            xo = [h for h in (probe.get("crossOrigin") or []) if isinstance(h, str) and h]
            if xo:
                info["cross_origin"] = xo[:6]

            if not probe.get("found"):
                # Nothing standing. Either there never was a wall, or an earlier attempt cleared it.
                if attempt == 0:
                    info["words_before"] = info["words_after"] = int(probe.get("words") or 0)
                    info["how"] = "no_wall"
                    # A CMP whose UI lives entirely inside a cross-origin frame leaves NO trace in
                    # the top document, so "no wall" is only trustworthy when there is no such frame
                    # to hide in. Say which of the two it is instead of implying certainty.
                    if xo:
                        did, how = await _oopif_dismiss(driver, hosts=xo, log=log)
                        if did:
                            # ⚠️ THIS BRANCH USED TO ASSERT A DISMISSAL IT NEVER CHECKED (D13). It
                            # already CALLED `verify` — and read only `words` from it, throwing
                            # away `gone` and `stillWalled`, the two fields that say whether
                            # anything happened. So `clicked=True` and "Consent dismissed" were
                            # published on the strength of a click INSIDE an opaque frame, whose
                            # effect on the page nobody had looked at. MEASURED on go.dev/blog:
                            # "dismissed" at words 6437 → 6437, with the wall still standing.
                            #
                            # A click is an ACT; a dismissal is an OUTCOME. They are now separate
                            # fields, because on this path the outcome genuinely may not be
                            # knowable: the wall lives in a frame we cannot read, so "no wall in
                            # the top document" was already true before we clicked and proves
                            # nothing. Content arriving is the only positive evidence available.
                            await asyncio.sleep(CONSENT_SETTLE_MS / 1000.0)
                            after = await _js(driver, "verify")
                            if after.get("words") is not None and \
                                    int(after.get("words") or 0) <= info["words_before"]:
                                # Same second-settle the main path gets, and for the same reason:
                                # the content a CMP was gating is fetched only after consent is
                                # recorded, so one settle can read as a no-op on a real dismissal.
                                await asyncio.sleep(CONSENT_CONTENT_WAIT_MS / 1000.0)
                                after = await _js(driver, "verify")
                            info["clicked"] = True
                            info["words_after"] = int(after.get("words") or 0)
                            _gain = info["words_after"] - info["words_before"]
                            if after.get("stillWalled"):
                                # A wall is standing that was NOT there before we clicked, or the
                                # frame's wall reprojected into the top document. Either way this
                                # is not a dismissal, and the main loop's own vocabulary for it is
                                # `still_walled`.
                                info["how"] = f"{how}+still_walled"
                                _log(f"   ⚠️  Clicked accept in a cross-origin frame and a wall is "
                                     f"STILL standing ({after.get('stillCmp') or 'generic'}) — "
                                     f"NOT dismissed.")
                            elif _gain > 0:
                                info["verified"] = True
                                info["how"] = how
                                _log(f"   🍪 Consent dismissed in a cross-origin frame ({how}) — "
                                     f"confirmed by content: {info['words_before']} → "
                                     f"{info['words_after']} words")
                            else:
                                # The honest answer, and the one this branch could never give.
                                info["how"] = f"{how}(unconfirmed)"
                                _log(f"   ·  Clicked accept in a cross-origin frame ({how}); the "
                                     f"wall is not readable from here and no content appeared "
                                     f"({info['words_before']} → {info['words_after']} words) — "
                                     f"ATTEMPTED, NOT CONFIRMED.")
                            break
                        info["how"] = f"cross_origin:{xo[0]}"
                        _log(f"   ⚠️  An opaque cross-origin frame ({xo[0]}) may be a consent wall "
                             f"and could NOT be read. Nothing was clicked.")
                break

            if attempt == 0:
                info["words_before"] = int(probe.get("words") or 0)
            info["cmp"] = probe.get("cmp") or ""
            if probe.get("label"):
                info["label"] = probe.get("label")

            # ── act ────────────────────────────────────────────────────────────
            acted, how = False, ""
            if probe.get("control"):
                clicked = await _js(driver, "click")
                if clicked.get("ok"):
                    acted, how = True, info["cmp"] or "generic"
                elif clicked.get("why"):
                    # Deliberately loud: a control that read as affirmative at probe time and
                    # negative at click time is the exact case the double check exists for.
                    _log(f"   ·  consent control refused at click: {clicked.get('why')}")

            if not acted and probe.get("hasApi"):
                # main_world=True is load-bearing: the vendor's accept-all is a PAGE global and is
                # invisible from the isolated context every other op runs in. See `_js`.
                api = await _js(driver, "api", main_world=True, cmp=info["cmp"])
                if api.get("ok"):
                    acted, how = True, f"api:{api.get('cmp') or info['cmp']}"

            if not acted and xo:
                # Only when the page actually carries a CMP-plausible opaque frame. Reaching into
                # arbitrary third-party frames looking for something to click is not a fallback,
                # it is a different feature with a much worse failure mode.
                did, xhow = await _oopif_dismiss(driver, hosts=xo, log=log)
                if did:
                    acted, how = True, xhow

            if not acted:
                if info["cross_origin"]:
                    info["how"] = f"cross_origin:{info['cross_origin'][0]}"
                else:
                    info["how"] = "no_affirmative_control"
                _log(f"   ⚠️  Consent wall ({info['cmp'] or 'generic'}) found and NOT dismissed "
                     f"— {info['how']}. The page below it may not have loaded.")
                # ── D9 · REMOVE IT, THEN LOOK AGAIN ──────────────────────────
                # ⚠️ THIS BRANCH USED TO `break`, AND THAT IS WHY THE FIRST VERSION OF THIS FIX
                # REMOVED THE WRONG NODE. MEASURED on ecb.europa.eu/press: at this moment the page
                # held 162 visible words and the wall `detect()` could see was an 11-word fragment;
                # the real 193-word `#cookieConsent` had not rendered yet, and the page went on to
                # grow to 6455 words during the exhaust that follows. Stripping once and leaving
                # removed 11 words of nothing and shipped the banner anyway — the receipt said
                # `stripped: 1` and the record was still the cookie notice.
                #
                # So: strip what is standing, settle, and PROBE AGAIN. Re-detecting is also the
                # only thing that handles the shape the loop already documents — a second layer, an
                # age gate, a CMP that re-mounts — because `detect()` returns the SMALLEST matching
                # container, so with two walls in play one pass can only ever remove the smaller.
                # Bounded by the SAME attempt and wall-clock budget as everything else here, and
                # only continued when a strip actually removed something, so a wall that cannot be
                # removed costs one pass rather than the whole budget.
                if await _strip_wall(driver, info, log) > 0 \
                        and attempt + 1 < CONSENT_MAX_ATTEMPTS \
                        and time.time() - t0 <= CONSENT_MAX_SEC:
                    await asyncio.sleep(CONSENT_SETTLE_MS / 1000.0)
                    continue
                break

            # ── verify ─────────────────────────────────────────────────────────
            await asyncio.sleep(CONSENT_SETTLE_MS / 1000.0)
            ver = await _js(driver, "verify")
            words = int(ver.get("words") or 0)
            # A wall that is gone but whose content has not arrived yet is the normal case, not a
            # failure: the page fetches what it was hiding only after consent is recorded. Wait once
            # more before judging, rather than calling a real dismissal a no-op.
            if ver.get("gone") and not ver.get("stillWalled") and words <= info["words_before"]:
                await asyncio.sleep(CONSENT_CONTENT_WAIT_MS / 1000.0)
                ver = await _js(driver, "verify")
                words = int(ver.get("words") or 0)

            info["words_after"] = words
            if ver.get("stillWalled"):
                # Something is still standing. If it is a DIFFERENT wall (a second layer, an age
                # gate) the next attempt takes it; if it is the same one, the loop ends on attempts.
                hows.append(how)
                _log(f"   ·  {how} clicked, a wall is still up "
                     f"({ver.get('stillCmp') or 'generic'}) — retrying")
                continue
            if not ver.get("gone"):
                hows.append(how)
                info["how"] = "still_walled"
                continue

            info["clicked"] = True
            # POSITIVE EVIDENCE, not an assumption: `gone` is the marked box being absent AND a
            # FRESH `detect()` finding no wall, both read after the settle. That is the top
            # document actually re-examined, which is why this path — unlike the cross-origin one
            # above — can say "dismissed" and mean it.
            info["verified"] = True
            hows.append(how)
            info["how"] = "+".join(hows)
            gain = words - info["words_before"]
            if gain <= 0:
                # Honest, not silent: the wall really did go, and no more text became visible. That
                # is legitimate on a page whose content was already rendered behind an overlay, and
                # it is also what a cosmetic close button looks like. The caller gets both facts.
                info["how"] += "(no_content_gain)"
            _log(f"   🍪 Consent dismissed via {info['how']} "
                 f"[{info['label'] or '?'}] — visible words {info['words_before']} → {words}")
            break
        else:
            info["capped"] = True
            if not info["clicked"] and hows:
                info["how"] = "still_walled"
    except Exception as e:                                             # noqa: BLE001
        # A page that resists must still be scraped. This can never cost a page.
        info["how"] = f"error:{type(e).__name__}"
        _log(f"   ⚠️  consent dismissal stopped early ({type(e).__name__}: {str(e)[:80]})")

    # ── D9 · A WALL WE DID NOT DISMISS MUST NOT BE SHIPPED AS CONTENT ─────────────────────────────
    # The structural fact this module has ALREADY established — a wall was in play and we did not
    # verify a dismissal — is enough on its own. Deliberately NOT a keyword test on cookie
    # phrasing: this corpus already spans German, French, Japanese and Spanish, the phrasing set is
    # unbounded, and a page that merely DISCUSSES cookies would be caught by one. The wall is
    # identified by the same multilingual detector that decided to refuse it, and only that exact
    # container is removed.
    #
    # Runs on `blocked` and on `failed` (clicked, wall still standing) and on nothing else: a wall
    # we CONFIRMED gone leaves the page alone, which is what keeps the dismissed case — go.dev,
    # verified by content arriving — yielding its real content untouched.
    # THE BACKSTOP, for every blocked shape that does NOT pass through the in-loop strip above:
    # attempts exhausted with a wall still standing, the wall clock, and a wall that re-mounted
    # after the last probe. Re-detects, so on a page already cleaned it is a no-op.
    try:
        _in_play, _dismissed = _wall_state(info)
        if _in_play and not _dismissed:
            await _strip_wall(driver, info, log)
    except Exception:                                                  # noqa: BLE001
        # Same contract as everything else here: a page that resists must still be scraped.
        pass

    # Leave no markers on the DOM the extractor is about to read.
    try:
        await _js(driver, "cleanup")
    except Exception:                                                  # noqa: BLE001
        pass
    return info
