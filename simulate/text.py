"""WHOOP prose provider — UNIQUENESS-FIRST. Every human-authored signal gets DISTINCT text.

Two sources: (1) a big LLM pool (prose_llm.py), dispensed WITHOUT REPLACEMENT (each item used
once); (2) a deterministic combinatorial generator that injects row-unique specifics (a specific
member, metric, build, date, symptom) so the space is huge. A `_seen` guard per surface re-rolls
on any collision and, as a last resort, weaves in a unique specific — so NO two signals share text
(which also stops the brain's dedup stage from collapsing them). Call PROSE.reset() before a run.
"""
from __future__ import annotations

import random

from . import world as w

# ── vocab ─────────────────────────────────────────────────────────────────────────
_VERB = ["Fix", "Investigate", "Improve", "Refactor", "Reduce", "Debug", "Handle", "Optimize",
         "Instrument", "Mitigate", "Roll out", "Harden", "Tune", "Resolve", "Track down",
         "Root-cause", "Stabilize", "Rework", "Guard against", "Profile", "Backfill", "Audit"]
_AREAS = ["sleep-staging", "recovery-engine", "sync pipeline", "onboarding", "membership flow",
          "coach service", "labs ingest", "firmware OTA", "notifications", "settings screen",
          "journal", "activity detection", "data export", "auth", "HR sampling", "strain model",
          "BLE reconnect", "battery telemetry", "PowerPack charging", "ECG calibration",
          "step counting", "VO2 max model", "hormonal cycle model", "body-comp import"]
_LIBS = ["Kotlin coroutines", "SwiftNIO", "grpc", "protobuf", "Kafka client", "Retrofit", "Alamofire",
         "pandas", "numpy", "Room", "CoreData", "OkHttp", "pydantic", "Arrow", "TensorFlow Lite",
         "CoreBluetooth", "WorkManager", "SQLDelight", "Combine", "RxJava"]
# unique-ish specifics that naturally distinguish two otherwise similar texts
_METRICS = ["error rate up 3x", "affecting ~{n}% of sessions", "{n} affected members", "p99 latency {n}ms",
            "{n} events/min", "seen on {n} devices", "{n} support tickets in 24h", "recovery off by {n} pts",
            "HR under by {n} bpm", "battery drain {n}%/hr", "{n} failed syncs", "success rate {n}%"]
_DEVICES2 = ["WHOOP 5.0", "WHOOP MG", "4.0 hardware", "5.0 + MG", "iOS build", "Android build"]


def _n(rng, lo=2, hi=40):
    return rng.randint(lo, hi)


# ── support complaint symptoms (member-facing) — big combinatorial bank ───────────
# theme -> (symptom phrases, detail phrases). Rendered subject+body carry a unique member + metric.
_SUPPORT = {
    "hr_regression": {
        "sym": ["heart rate reads {n} bpm too low in workouts", "HR flatlines during runs",
                "strain score artificially low", "recovery inflated after bad sleep",
                "HR doesn't spike on hard intervals", "workout HR lags my chest strap by {n} bpm"],
        "det": ["started right after the {v} update", "my {device} was accurate before",
                "compared against a Polar H10 chest strap", "happens on every HIIT session",
                "my Garmin shows {n} bpm higher on the same run", "recovery is now useless for my training"]},
    "mg_clasp": {
        "sym": ["MG band clasp keeps popping open", "sensor detached mid-workout", "clip won't stay latched",
                "new MG died after {n} days", "band comes loose and I nearly lost the sensor"],
        "det": ["almost lost it at the gym twice", "the SuperKnit clasp doesn't hold", "LEDs are off and it won't sync",
                "requesting an RMA / replacement clasp", "tried a reset, no luck"]},
    "upgrade_policy": {
        "sym": ["charged ${n} to upgrade — thought upgrades were free", "upgrade fee refund request",
                "membership tier change took away Health Monitor", "asked to extend {n} months to upgrade"],
        "det": ["I've been a member {n} years", "the free-upgrade-after-6-months promise", "renews next month",
                "per your reversal I should be eligible for a refund", "feels like a bait and switch"]},
    "bt_sync": {
        "sym": ["won't sync in the background", "{n}-hour gap in my sleep data after a sync drop",
                "app stuck on 'connecting'", "Bluetooth keeps dropping", "lost a full day of data"],
        "det": ["only syncs when I force-open the app", "reconnecting didn't recover the gap",
                "restarting Bluetooth sometimes helps", "iPhone {n}, latest app", "happens every night"]},
    "advanced_labs": {
        "sym": ["can't schedule my Advanced Labs blood test", "lab results not showing after {n} days",
                "is Advanced Labs HSA/FSA eligible?", "scheduling screen errors at the Quest location step",
                "paid for the panel but no test-kit email"],
        "det": ["got off the waitlist last week", "did the draw at Quest {n} days ago", "the 65-biomarker panel",
                "want to use my HSA card", "when should results appear?"]},
    "blood_pressure": {
        "sym": ["Blood Pressure Insights reads {n} points high", "ECG says calibration failed every time",
                "is the blood pressure feature FDA-approved?", "BP estimate way off vs my home cuff"],
        "det": ["even after recalibrating", "WHOOP MG, fingers on the clasp", "saw the FDA warning news",
                "my home cuff reads {n} lower", "should I recalibrate?"]},
    "powerpack": {
        "sym": ["Wireless PowerPack won't charge past {n}%", "PowerPack clicks on but battery stays flat",
                "charging stopped working after {v}"],
        "det": ["is my PowerPack faulty?", "tried a different cable", "battery drains in {n} days now"]},
    "coach_v2": {
        "sym": ["WHOOP Coach gives generic advice", "Coach timed out {n} times today", "Coach answer seems wrong"],
        "det": ["it ignored my recovery data", "the answer contradicted my strain", "worked fine last week"]},
}
# generic, DE-CORRELATED support (references no initiative)
_SUPPORT_GENERIC = {
    "sym": ["band too loose even on the tightest setting", "skin irritation under the band",
            "how do I export my data?", "charging pod won't go past {n}%", "wrong shipping address on my order",
            "cancel my membership", "journal behaviors not saving", "app crashes on the sleep screen",
            "Strava sync stopped working", "lost my band — replacement?", "double charged for membership",
            "sleep stages look wrong", "how do I pause my membership?", "which band size for a {n}mm wrist?",
            "Apple Health not syncing", "step count seems too low", "can I share data with my doctor?",
            "notification settings won't save", "how accurate is the SpO2 sensor?", "refund for a duplicate order"],
    "det": ["ordered a CloudKnit band", "been a member {n} months", "iPhone {n}", "Android {n}",
            "happens every morning", "since the last update", "my coach asked for a CSV", "please advise",
            "I travel a lot so this is annoying", "willing to try a reset if that helps"]}

# generic DEV backlog (noise) — combinatorial
_NOISE_DEV = ["Bump {lib} to latest", "Flaky test in {area}", "Migrate {area} to the new config format",
              "Add null check in {area}", "Improve error message for {err}", "Reduce log noise in {area}",
              "Upgrade CI runner image for {area}", "Add unit tests for {area}", "Deprecate legacy {area} endpoint",
              "Pin {lib} in the lockfile", "Refactor {area} for readability", "Cache {area} responses",
              "Fix race condition in {area}", "Document the {area} module", "Split the {area} service",
              "Add retry to {area}", "Rotate {area} credentials", "Tune {area} timeouts", "Lint {area}",
              "Remove dead code in {area}"]
_CHAT_NOISE = ["anyone else seeing CI flakiness in {area}?", "lunch order out in {n} min, drop requests",
               "great work shipping {area} 🎉", "sprint planning moved to {n}pm", "who owns the {area} dashboard?",
               "coffee machine on {n} is broken again ☕️", "prod freeze this Friday, heads up",
               "PR up for {area}, review when you can", "reminder: {area} demo at {n}pm",
               "the {area} runbook is out of date", "can someone approve my {area} deploy?",
               "{area} on-call handoff notes in the doc", "brown-bag on {area} tomorrow", "welcome the new {area} hire!",
               "retro action items for {area} are logged"]
_CHAT_WORK = ["seeing a spike in {err} after {v} — {metric}", "[incident] {kw} degraded in prod, {metric}",
              "customers reporting {kw}, {metric}", "PR up for the {kw} fix, review?", "rolled {v} to {n}% — watching {err}",
              "root cause on {kw} looks like {err}", "ETA on the {kw} fix? membership is asking",
              "dashboards show {kw} recovering after {v} 🙏", "{kw} repro'd on {device}, {metric}",
              "hotfix for {err} is in staging", "{kw} postmortem draft is up", "bumping {kw} to P1, {metric}",
              "{err} is back on {device} after {v}", "moving {kw} to the {area} team"]
_DOC_TYPES = ["PRD", "RFC", "Postmortem", "Runbook", "Design Review", "Launch Plan", "Retro",
              "Weekly Update", "Experiment Readout", "Tech Spec", "Meeting Notes", "Incident Review"]
_FIGMA = ["does this cover the {kw} error state?", "how does {kw} look on {device}?",
          "can we surface {kw} in Daily Outlook?", "{kw} copy needs legal review", "nit: {n}px spacing off here",
          "use the accent token not hardcoded color", "empty state for {kw} needs a pass",
          "contrast fails AA in dark mode on {kw}", "align the {kw} icons to the grid", "love this {kw} direction 👏",
          "should the {kw} ring animate on load?", "the {kw} chart legend is cramped"]


class Prose:
    def __init__(self):
        self._llm: dict = {}
        self._seen: dict = {}

    def reset(self):
        self._seen = {}

    def set_llm_pool(self, pool: dict):
        idx: dict = {}
        for surface, items in (pool or {}).items():
            d = idx.setdefault(surface, {})
            for it in items:
                d.setdefault(it.get("init", "_noise"), []).append(it)
        self._llm = idx

    # -- fill helpers --
    def _v(self, ctx):
        i = ctx.init
        if i and i.get("versions"):
            return ctx.rng.choice(i["versions"])
        return w.version_at(ctx.dt)

    def _kw(self, ctx):
        if ctx.init and ctx.init.get("keywords"):
            return ctx.rng.choice(ctx.init["keywords"])
        return ctx.rng.choice(_AREAS)

    def _err(self, ctx):
        if ctx.init and ctx.init.get("errors"):
            return ctx.rng.choice(ctx.init["errors"])
        return ctx.rng.choice(w.ERROR_TYPES)

    def _metric(self, ctx):
        return ctx.rng.choice(_METRICS).replace("{n}", str(_n(ctx.rng)))

    def _fill(self, s, ctx, m=None):
        m = m or w.member(ctx.rng)
        return (s.replace("{v}", self._v(ctx)).replace("{device}", m["device"] if m else "5.0")
                 .replace("{tier}", m["tier"] if m else "Peak").replace("{name}", m["name"] if m else "a member")
                 .replace("{err}", self._err(ctx)).replace("{lib}", ctx.rng.choice(_LIBS))
                 .replace("{area}", ctx.rng.choice(_AREAS)).replace("{kw}", self._kw(ctx))
                 .replace("{metric}", self._metric(ctx)).replace("{n}", str(_n(ctx.rng)))
                 .replace("{v_month}", ctx.dt.strftime("%B")))

    # -- uniqueness core --
    def _seen_set(self, surface):
        return self._seen.setdefault(surface, set())

    def _fresh(self, surface, sig):
        return sig.strip().lower() not in self._seen_set(surface)

    def _register(self, surface, sig):
        self._seen_set(surface).add(sig.strip().lower())

    def _specific(self, ctx):
        m = w.member(ctx.rng)
        return ctx.rng.choice([
            f"Reported by {m['name']} ({m['tier']}, {m['device']}).",
            f"Affects {_n(ctx.rng, 3, 90)} members so far.", f"First seen on {ctx.dt.strftime('%b %d, %Y')}.",
            f"Tracked under {self._kw(ctx)}.", f"{self._metric(ctx).capitalize()}.",
            f"Owner: {w.emp_for_team(ctx.rng, (ctx.init or {}).get('team'))['name']}.",
            f"Repro on {ctx.rng.choice(_DEVICES2)}."])

    def _unique(self, surface, ctx, factory, sig_of, augment):
        """Call factory() (rng-varying) until the signature is fresh; else augment to force-unique."""
        cand = None
        for _ in range(7):
            cand = factory()
            sig = sig_of(cand)
            if self._fresh(surface, sig):
                self._register(surface, sig)
                return cand
        cand = augment(cand, self._specific(ctx))
        self._register(surface, sig_of(cand) + " " + str(ctx.seq))
        return cand

    @staticmethod
    def _pool_sig(it):
        """Signature of an LLM POOL ITEM (always {init,title,body}) — used for no-replacement + dedup."""
        return (str(it.get("title", "")) + " " + str(it.get("body", ""))).strip()

    def _pop(self, surface, ctx, sig_of=None):
        sig_of = sig_of or self._pool_sig
        buckets = self._llm.get(surface)
        if not buckets:
            return None
        key = (ctx.init or {}).get("id") if ctx.pool != "noise" else "_noise"
        order = [key, "_noise"] + [k for k in buckets if k not in (key, "_noise")]
        for k in order:
            lst = buckets.get(k)
            while lst:
                it = lst.pop()
                if self._fresh(surface, sig_of(it)):
                    self._register(surface, sig_of(it))
                    return it
        return None

    # -- surfaces --
    def work_item(self, ctx):
        sig = lambda c: (c["title"] + " " + c["body"])
        llm = self._pop("work_item", ctx, sig)
        if llm:
            return {"title": llm["title"], "body": llm["body"]}

        def factory():
            if ctx.pool == "noise":
                t = self._fill(ctx.rng.choice(_NOISE_DEV), ctx)
                b = self._fill(f"Routine {ctx.rng.choice(_AREAS)} work. {self._metric(ctx).capitalize()}. "
                               f"No customer impact expected.", ctx)
            else:
                init = ctx.init or {}
                t = self._fill(f"{ctx.rng.choice(_VERB)} {self._kw(ctx)} on {ctx.rng.choice(_DEVICES2)}", ctx)
                b = self._fill(f"Part of '{init.get('title','platform work')}'. "
                               f"{self._metric(ctx).capitalize()} — suspected {self._err(ctx)} after {self._v(ctx)}. "
                               f"Owner: {w.emp_for_team(ctx.rng, init.get('team'))['name']}.", ctx)
            return {"title": t[:120], "body": b}

        def augment(c, spec):
            c["body"] = (c["body"] + " " + spec)[:400]
            return c
        return self._unique("work_item", ctx, factory, sig, augment)

    def pull_request(self, ctx):
        sig = lambda c: (c["title"] + " " + c["body"])
        llm = self._pop("pull_request", ctx, sig)
        if llm:
            return {"title": llm["title"], "body": llm["body"]}

        def factory():
            kw = self._kw(ctx)
            if ctx.pool == "noise":
                t = self._fill(ctx.rng.choice(_NOISE_DEV), ctx)
            else:
                t = self._fill(f"{ctx.rng.choice(_VERB).lower()}({w.snake(kw)[:14]}): {kw} on {ctx.rng.choice(_DEVICES2)}", ctx)
            b = self._fill(f"What: adjusts {kw} in the {ctx.rng.choice(_AREAS)} path. "
                           f"Why: mitigates {self._err(ctx)} ({self._metric(ctx)}) after {self._v(ctx)}. "
                           f"Testing: replayed sessions; {self._metric(ctx)}.", ctx)
            return {"title": t[:110], "body": b}

        def augment(c, spec):
            c["body"] += " " + spec
            return c
        return self._unique("pull_request", ctx, factory, sig, augment)

    def commit(self, ctx):
        def factory():
            if ctx.pool == "noise":
                return self._fill(ctx.rng.choice(_NOISE_DEV), ctx).lower()
            return self._fill(f"{ctx.rng.choice(_VERB).lower()} {self._kw(ctx)} in {ctx.rng.choice(_AREAS)} "
                              f"({self._v(ctx)})", ctx)
        return self._unique("commit", ctx, factory, lambda s: s, lambda s, sp: f"{s} [{w.snake(sp)[:20]}]")

    def support(self, ctx):
        m = w.member(ctx.rng)
        sig = lambda c: (c["subject"] + " " + c["body"])
        llm = self._pop("support", ctx)   # pool items are {title,body} → use default _pool_sig
        if llm:
            return {"subject": llm["title"], "body": self._fill(llm["body"], ctx, m), "member": m}

        theme = (ctx.init or {}).get("id")
        bank = _SUPPORT.get(theme) if ctx.pool != "noise" else None
        bank = bank or _SUPPORT_GENERIC

        def factory():
            mm = w.member(ctx.rng)
            subj = self._fill(ctx.rng.choice(bank["sym"]), ctx, mm)
            body = self._fill(f"{ctx.rng.choice(bank['sym'])}. {ctx.rng.choice(bank['det'])}. "
                              f"I'm on {mm['tier']} with a {mm['device']}.", ctx, mm)
            return {"subject": subj[:120], "body": body, "member": mm}

        def augment(c, spec):
            c["body"] += " " + spec
            return c
        return self._unique("support", ctx, factory, sig, augment)

    def chat(self, ctx):
        llm = self._pop("chat", ctx)
        if llm:
            return llm["body"]
        bank = _CHAT_NOISE if ctx.pool == "noise" else _CHAT_WORK
        return self._unique("chat", ctx, lambda: self._fill(ctx.rng.choice(bank), ctx),
                            lambda s: s, lambda s, sp: f"{s} ({sp.lower()[:40]})")

    def sentry_title(self, ctx):
        err = self._err(ctx)
        culprits = {"HeartRateSyncError": "recovery.hr.sampleWindow", "BluetoothConnectionTimeout": "sync.ble.reconnect",
                    "SyncFailedError": "sync.pipeline.flush", "PowerPackChargeError": "firmware.power.charge",
                    "ECGCalibrationError": "ecg.calibration.run", "LabsResultParseError": "labs.results.parse",
                    "CoachTimeoutError": "coach.openai.complete", "RecoveryComputeError": "recovery.engine.compute",
                    "SleepStagingError": "sleep.staging.classify", "WithingsSyncError": "integrations.withings.sync"}
        culprit = culprits.get(err, f"{ctx.rng.choice(_AREAS).replace(' ', '_').replace('-', '.')}.handler")

        def factory():
            msg = self._fill(ctx.rng.choice([
                "failed on {device} after {v}", "dropped {n} samples during a workout", "timed out after {n}ms",
                "null payload from {area}", "{metric}", "unhandled in " + culprit, "retry exhausted ({n} attempts)",
                "schema mismatch in {area}"]), ctx)
            return {"title": f"{err}: {msg}"[:140], "culprit": culprit, "error_type": err}
        return self._unique("sentry_title", ctx, factory, lambda c: c["title"],
                            lambda c, sp: {**c, "title": c["title"] + " — " + sp[:30]})

    def figma(self, ctx):
        bank = _FIGMA
        return self._unique("figma", ctx, lambda: self._fill(ctx.rng.choice(bank), ctx),
                            lambda s: s, lambda s, sp: f"{s} ({sp.lower()[:30]})")

    def doc(self, ctx):
        sig = lambda c: (c["title"] + " " + c["body"])
        llm = self._pop("doc", ctx, sig)
        dt = ctx.rng.choice(_DOC_TYPES)
        if llm:
            return {"title": llm["title"], "body": llm["body"], "doc_type": dt}
        init = ctx.init or {}

        def factory():
            d = ctx.rng.choice(_DOC_TYPES)
            if ctx.pool == "noise":
                t = f"{d}: {ctx.rng.choice(_AREAS).title()} — {ctx.dt.strftime('%b %Y')}"
                b = self._fill(f"{d} for {ctx.rng.choice(_AREAS)}. {self._metric(ctx).capitalize()}. "
                               f"Owner {w.emp_for_team(ctx.rng)['name']}. Notes and next steps below.", ctx)
            else:
                owner = w.emp_for_team(ctx.rng, init.get("team"))
                t = f"{d}: {init.get('title', self._kw(ctx))} ({ctx.dt.strftime('%b %d')})"
                b = self._fill(f"{d} for {init.get('title','this initiative')}. "
                               f"Context: {self._kw(ctx)} hit by {self._err(ctx)} after {self._v(ctx)} — {self._metric(ctx)}. "
                               f"Owner {owner['name']} ({owner['team']}). "
                               f"Status {ctx.rng.choice(['in progress','shipped','under review','blocked'])}. "
                               f"Next: instrument, validate on {ctx.rng.choice(_DEVICES2)}, roll out behind a flag.", ctx)
            return {"title": t[:140], "body": b, "doc_type": d}

        def augment(c, spec):
            c["body"] += " " + spec
            return c
        return self._unique("doc", ctx, factory, sig, augment)


PROSE = Prose()
