"""The WHOOP world model — the single ground truth every tool draws from.

Built once, deterministically (seeded). Holds: the company timeline, the employee roster
(with per-tool handles), the member/customer pool, the app-version timeline, feature flags,
error types, Sentry/Jira projects, Slack channels, the ~24 initiatives (5-6 hero storylines +
BAU workstreams), and the WHOOP behavioral-event vocabulary. Nothing here is invented at
generation time — builders only reference these facts, which is what keeps the data coherent.
"""
from __future__ import annotations

import hashlib
import random
from datetime import datetime, timedelta, timezone

from . import config

# ── time helpers ──────────────────────────────────────────────────────────────────
_UTC = timezone.utc


def _d(s: str) -> datetime:
    return datetime.fromisoformat(s).replace(tzinfo=_UTC)


WSTART = _d(config.WINDOW_START)
WEND = _d(config.WINDOW_END)
_SPAN = (WEND - WSTART).total_seconds()


def iso(dt: datetime) -> str:
    return dt.astimezone(_UTC).isoformat()


def epoch(dt: datetime) -> int:
    return int(dt.astimezone(_UTC).timestamp())


def clamp(dt: datetime) -> datetime:
    return max(WSTART, min(WEND, dt))


def rand_dt(rng: random.Random, start: datetime | None = None, end: datetime | None = None,
            business: bool = True) -> datetime:
    """Uniform datetime in [start,end] (defaults to the whole window), nudged toward business
    hours + weekdays so distributions look organic, not flat."""
    start = start or WSTART
    end = end or WEND
    if end <= start:
        end = start + timedelta(hours=1)
    span = (end - start).total_seconds()
    dt = start + timedelta(seconds=rng.uniform(0, span))
    if business:
        # pull the hour toward 8-19 local-ish, and weekends get fewer events
        hour = int(min(23, max(0, rng.gauss(13.5, 3.4))))
        dt = dt.replace(hour=hour, minute=rng.randint(0, 59), second=rng.randint(0, 59),
                        microsecond=rng.randint(0, 999999))
        if dt.weekday() >= 5 and rng.random() < 0.7:
            dt -= timedelta(days=rng.randint(1, 2))
    return clamp(dt)


def cluster_dt(rng: random.Random, center: datetime, spread_days: float = 21.0,
               business: bool = True) -> datetime:
    """A datetime near `center` (gaussian), for launch/incident spikes."""
    dt = center + timedelta(days=rng.gauss(0, spread_days))
    if business:
        hour = int(min(23, max(0, rng.gauss(13.0, 3.6))))
        dt = dt.replace(hour=hour, minute=rng.randint(0, 59), second=rng.randint(0, 59),
                        microsecond=rng.randint(0, 999999))
    return clamp(dt)


# ── app-version timeline ──────────────────────────────────────────────────────────
# (effective_date, app_version). version_at(dt) returns the version live at that date.
VERSION_TIMELINE = [
    ("2025-01-06", "4.9.2"), ("2025-02-10", "4.9.3"), ("2025-03-17", "4.9.4"),
    ("2025-05-08", "5.0.0"), ("2025-05-20", "5.0.1"), ("2025-06-16", "5.0.2"),
    ("2025-07-14", "5.0.3"), ("2025-08-11", "5.1.0"), ("2025-09-30", "5.2.0"),
    ("2025-11-13", "5.2.1"), ("2025-12-15", "5.2.2"), ("2026-01-19", "5.2.3"),
    ("2026-02-28", "5.3.0"), ("2026-04-13", "5.3.1"), ("2026-05-18", "5.4.0"),
    ("2026-06-15", "5.4.1"), ("2026-07-13", "5.4.2"),
]
_VT = [(_d(x), v) for x, v in VERSION_TIMELINE]


def version_at(dt: datetime) -> str:
    v = _VT[0][1]
    for d, ver in _VT:
        if dt >= d:
            v = ver
        else:
            break
    return v


FIRMWARE_VERSIONS = ["fw-4.9.11", "fw-5.0.04", "fw-5.0.09", "fw-5.0.14", "fw-mg-1.0.03",
                     "fw-mg-1.0.08", "fw-5.1.02", "fw-5.2.05", "fw-5.3.01"]

# ── feature flags ─────────────────────────────────────────────────────────────────
FEATURE_FLAGS = [
    "healthspan", "whoop_age", "vo2_max", "daily_outlook", "advanced_labs",
    "blood_pressure_insights", "heart_screener_ecg", "womens_hormonal_insights",
    "whoop_coach_v2", "stress_monitor_v2", "body_composition_withings", "strength_trainer",
    "wireless_powerpack", "membership_tiers_v2",
]

# ── error / exception vocabulary (Sentry / logs) ──────────────────────────────────
ERROR_TYPES = [
    "HeartRateSyncError", "BluetoothConnectionTimeout", "SyncFailedError", "PowerPackChargeError",
    "ECGCalibrationError", "BloodPressureCalibrationError", "LabsResultParseError", "CoachTimeoutError",
    "RecoveryComputeError", "SleepStagingError", "DevicePairingError", "FirmwareOTAFailure",
    "TokenRefreshError", "NullPointerException", "APIRateLimitExceeded", "PaymentDeclinedError",
    "WithingsSyncError", "StrainCalculationError", "SessionExpiredError", "DataUploadTimeout",
]

# ── services / sentry projects / repos ────────────────────────────────────────────
SENTRY_PROJECTS = [
    ("whoop-ios", "WHOOP iOS", "cocoa"), ("whoop-android", "WHOOP Android", "java"),
    ("sync-service", "Sync Service", "go"), ("coach-service", "Coach Service", "python"),
    ("labs-service", "Advanced Labs Service", "python"), ("recovery-engine", "Recovery Engine", "python"),
    ("firmware-ota", "Firmware OTA", "c"), ("membership-api", "Membership API", "java"),
    ("api-gateway", "API Gateway", "go"), ("data-pipeline", "Data Pipeline", "python"),
]
REPOS = ["whoop-ios", "whoop-android", "whoop-backend", "sync-service", "recovery-ml",
         "firmware", "labs-service", "coach-service", "membership-api", "data-platform"]

# ── Jira / Linear projects (by team) ──────────────────────────────────────────────
JIRA_PROJECTS = {
    "Firmware": ("FW", "Firmware"), "SIG": ("SIG", "Sensor Intelligence"),
    "DataScience": ("ML", "Data Science & ML"), "iOS": ("IOS", "iOS App"),
    "Android": ("AND", "Android App"), "Backend": ("BE", "Backend Platform"),
    "Membership": ("MEM", "Membership & Growth"), "Growth": ("GRW", "Growth"),
    "Coaching": ("COACH", "Coaching"), "Hardware": ("HW", "Hardware & Quality"),
    "WHOOPLabs": ("LABS", "WHOOP Labs"), "SRE": ("SRE", "Reliability"),
    "Design": ("DES", "Design"), "QA": ("QA", "Quality Assurance"), "Product": ("PROD", "Product"),
}
# Linear = the secondary tracker for the ML/Data Science team.
LINEAR_TEAMS = [("ML", "Data Science"), ("PLAT", "Data Platform"), ("COACH", "Coaching")]

# ── Slack channels ────────────────────────────────────────────────────────────────
SLACK_CHANNELS = [
    ("eng-firmware", "Firmware"), ("eng-ios", "iOS"), ("eng-android", "Android"),
    ("eng-backend", "Backend"), ("data-science", "DataScience"), ("ml-models", "DataScience"),
    ("incident", None), ("incident-hr", None), ("on-call", "SRE"), ("releases", None),
    ("membership", "Membership"), ("growth", "Growth"), ("support-escalations", "Support"),
    ("hardware-quality", "Hardware"), ("whoop-labs", "WHOOPLabs"), ("product", "Product"),
    ("design", "Design"), ("regulatory", None), ("general", None), ("random", None),
]

# ── geography (US-heavy, realistic) ───────────────────────────────────────────────
GEO = [
    ("United States", "Boston"), ("United States", "Austin"), ("United States", "Denver"),
    ("United States", "New York"), ("United States", "Los Angeles"), ("United States", "Chicago"),
    ("United States", "Seattle"), ("United States", "Miami"), ("United States", "San Francisco"),
    ("United Kingdom", "London"), ("Canada", "Toronto"), ("Australia", "Sydney"),
    ("Germany", "Berlin"), ("United States", "Dallas"), ("United States", "Phoenix"),
]
PLATFORMS = ["iOS", "iOS", "iOS", "Android", "Android"]   # iOS-heavy
DEVICES = ["4.0", "5.0", "5.0", "5.0", "MG"]              # weighted toward 5.0
TIERS = [("One", 0.35, 19900), ("Peak", 0.45, 23900), ("Life", 0.20, 35900)]  # (name, weight, annual cents)

# ── name pools ────────────────────────────────────────────────────────────────────
_FIRST = ["Will", "Sarah", "Marcus", "Priya", "Diego", "Aisha", "Liam", "Emma", "Noah", "Olivia",
          "Kenji", "Maya", "Tom", "Nina", "Andre", "Sofia", "Ethan", "Zoe", "Raj", "Hannah",
          "Lucas", "Ava", "Omar", "Grace", "Ben", "Isla", "Carlos", "Leah", "Sam", "Chloe",
          "David", "Mia", "Jack", "Ruby", "Nathan", "Ivy", "Aaron", "Elena", "Ryan", "Talia",
          "Chris", "Naomi", "Peter", "Yuki", "Jamal", "Freya", "Victor", "Lena", "Sean", "Amara",
          "Adam", "Nora", "Felix", "Kira", "Hugo", "Dana", "Marco", "Rhea", "Cole", "Sana"]
_LAST = ["Ahmed", "Chen", "Torres", "Patel", "OBrien", "Rahman", "Nguyen", "Fischer", "Kapoor",
         "Silva", "Kim", "Novak", "Rossi", "Weber", "Johansson", "Mehta", "Larsen", "Cohen",
         "Diaz", "Walsh", "Park", "Ivanov", "Costa", "Muller", "Reyes", "Bauer", "Sato", "Khan",
         "Lindqvist", "Anderson", "Green", "Bianchi", "Petrov", "Yamamoto", "Okafor", "Brandt",
         "Moreau", "Vargas", "Holt", "Nair"]

TEAM_ROLES = {
    "Firmware": ["Firmware Engineer", "Embedded Engineer", "Signal Processing Engineer"],
    "SIG": ["Sensor Scientist", "Firmware Engineer"],
    "DataScience": ["ML Engineer", "Data Scientist", "Research Scientist"],
    "iOS": ["iOS Engineer", "Senior iOS Engineer"],
    "Android": ["Android Engineer"],
    "Backend": ["Backend Engineer", "Platform Engineer", "Staff Engineer"],
    "Membership": ["Growth PM", "Membership PM"],
    "Growth": ["Growth Engineer", "Growth Analyst"],
    "Coaching": ["Coaching PM", "ML Engineer"],
    "Hardware": ["Hardware Engineer", "Quality Engineer"],
    "WHOOPLabs": ["Research Scientist", "Clinical Program Manager"],
    "SRE": ["Site Reliability Engineer", "DevOps Engineer"],
    "Design": ["Product Designer", "UX Researcher"],
    "QA": ["QA Engineer"],
    "Product": ["Product Manager", "Group PM"],
}
TEAM_SIZES = {"Firmware": 6, "SIG": 3, "DataScience": 7, "iOS": 6, "Android": 5, "Backend": 7,
              "Membership": 3, "Growth": 4, "Coaching": 3, "Hardware": 4, "WHOOPLabs": 3,
              "SRE": 4, "Design": 4, "QA": 3, "Product": 4}


def _slug(name: str) -> str:
    return name.lower().replace(" ", "").replace("'", "")


def _build_employees() -> list[dict]:
    rng = random.Random(config.SEED + 11)
    used = set()
    emps = []
    eid = 900
    for team, size in TEAM_SIZES.items():
        for _ in range(size):
            for _try in range(40):
                fn, ln = rng.choice(_FIRST), rng.choice(_LAST)
                if (fn, ln) not in used:
                    used.add((fn, ln))
                    break
            name = f"{fn} {ln}"
            login = _slug(fn) + (str(rng.randint(2, 89)) if rng.random() < 0.3 else "")
            eid += 1
            emps.append({
                "name": name, "first": fn, "last": ln,
                "email": f"{fn.lower()}.{ln.lower()}@whoop.com",
                "team": team, "role": rng.choice(TEAM_ROLES[team]),
                "gh_login": login, "gh_id": eid,
                "slack_id": "U" + str(rng.randint(10000, 99999)),
                "jira_account": "712020:" + hashlib.md5(name.encode()).hexdigest()[:20],
                "linear_id": hashlib.md5((name + "lin").encode()).hexdigest()[:8]
                             + "-" + hashlib.md5(name.encode()).hexdigest()[8:12],
                "notion_id": hashlib.md5((name + "not").encode()).hexdigest()[:8],
                "figma_handle": fn,
                "user_num": eid,
            })
    # give the CEO a fixed identity
    emps[0].update({"name": "Will Ahmed", "first": "Will", "last": "Ahmed",
                    "email": "will.ahmed@whoop.com", "team": "Product", "role": "CEO / Founder",
                    "gh_login": "willahmed", "figma_handle": "Will"})
    return emps


EMPLOYEES = _build_employees()
_EMP_BY_TEAM: dict[str, list[dict]] = {}
for e in EMPLOYEES:
    _EMP_BY_TEAM.setdefault(e["team"], []).append(e)


def emp_for_team(rng: random.Random, team: str | None = None) -> dict:
    if team and _EMP_BY_TEAM.get(team):
        return rng.choice(_EMP_BY_TEAM[team])
    return rng.choice(EMPLOYEES)


# ── members / customers ───────────────────────────────────────────────────────────
_MFIRST = _FIRST + ["Michael", "Jessica", "Brandon", "Ashley", "Tyler", "Megan", "Justin",
                    "Rachel", "Kevin", "Lauren", "Brian", "Nicole", "Jason", "Amanda", "Eric",
                    "Stephanie", "Derek", "Brittany", "Trevor", "Kayla"]
_MLAST = _LAST + ["Smith", "Brown", "Wilson", "Taylor", "Martin", "Lee", "Thompson", "White",
                  "Harris", "Clark", "Lewis", "Young", "King", "Wright", "Hill", "Scott",
                  "Adams", "Baker", "Nelson", "Carter"]
_EMAIL_HOSTS = ["gmail.com", "gmail.com", "gmail.com", "outlook.com", "icloud.com", "yahoo.com",
                "hotmail.com", "proton.me"]


def _build_members() -> list[dict]:
    rng = random.Random(config.SEED + 22)
    members = []
    tier_names = [t[0] for t in TIERS]
    tier_w = [t[1] for t in TIERS]
    for i in range(config.N_MEMBERS):
        fn, ln = rng.choice(_MFIRST), rng.choice(_MLAST)
        n = 5000 + i
        tier = rng.choices(tier_names, weights=tier_w)[0]
        device = "MG" if tier == "Life" else rng.choice(DEVICES)
        country, city = rng.choice(GEO)
        h = rng.random()
        email = f"{fn.lower()}.{ln.lower()}{rng.randint(1, 998)}@{rng.choice(_EMAIL_HOSTS)}"
        joined = rand_dt(rng, WSTART - timedelta(days=540), WEND, business=False)
        members.append({
            "user_id": f"u_{n}", "device_id": f"d_{n}", "amplitude_id": 100000 + n,
            "distinct_id": f"u_{n}", "name": f"{fn} {ln}", "email": email,
            "tier": tier, "device": device, "country": country, "city": city,
            "platform": rng.choice(PLATFORMS), "joined": joined,
            "stripe_customer": "cus_" + hashlib.md5(f"cus{n}".encode()).hexdigest()[:20],
            "zendesk_id": 50000 + n, "intercom_id": str(80000 + n),
            "num": n,
        })
    return members


MEMBERS = _build_members()


def member(rng: random.Random) -> dict:
    return rng.choice(MEMBERS)


# ── WHOOP behavioral-event vocabulary ─────────────────────────────────────────────
# (canonical_name, weight, category, kind)  kind ∈ core|success|failure|health|labs|membership
EVENTS = [
    ("App Opened", 14, "core", "core"), ("Recovery Viewed", 10, "recovery", "core"),
    ("Sleep Logged", 9, "sleep", "core"), ("Strain Viewed", 7, "strain", "core"),
    ("Sleep Coach Viewed", 5, "sleep", "core"), ("Workout Started", 6, "workout", "core"),
    ("Workout Ended", 6, "workout", "core"), ("Journal Entry Added", 5, "journal", "core"),
    ("Daily Outlook Opened", 6, "outlook", "core"), ("WHOOP Coach Message Sent", 4, "coach", "core"),
    ("Weekly Assessment Viewed", 3, "recovery", "core"), ("Strength Trainer Workout", 2, "workout", "core"),
    ("Stress Monitor Viewed", 3, "stress", "core"), ("Breathwork Session Started", 2, "stress", "core"),
    ("Menstrual Cycle Logged", 2, "women", "core"), ("Healthspan Viewed", 3, "health", "health"),
    ("WHOOP Age Viewed", 2, "health", "health"), ("VO2 Max Viewed", 2, "health", "health"),
    ("ECG Reading Taken", 2, "health", "health"), ("Blood Pressure Reading Taken", 2, "health", "health"),
    ("Advanced Labs Booked", 1, "labs", "labs"), ("Advanced Labs Results Viewed", 1, "labs", "labs"),
    ("Body Composition Synced", 2, "health", "core"), ("Sync Completed", 8, "sync", "success"),
    ("Sync Failed", 2, "sync", "failure"), ("Device Paired", 2, "device", "success"),
    ("Device Pairing Failed", 1, "device", "failure"), ("Onboarding Completed", 2, "onboarding", "success"),
    ("Band Added to Cart", 3, "checkout", "core"), ("Checkout Started", 3, "checkout", "core"),
    ("Checkout Completed", 2, "checkout", "success"), ("Checkout Failed", 1, "checkout", "failure"),
    ("Membership Upgraded", 2, "membership", "membership"), ("Membership Renewed", 2, "membership", "membership"),
    ("Membership Canceled", 1, "membership", "membership"),
]
_EV_NAMES = [e[0] for e in EVENTS]
_EV_W = [e[1] for e in EVENTS]
_EV_META = {e[0]: {"cat": e[2], "kind": e[3]} for e in EVENTS}


def event_choice(rng: random.Random) -> tuple[str, dict]:
    n = rng.choices(_EV_NAMES, weights=_EV_W)[0]
    return n, _EV_META[n]


def snake(name: str) -> str:
    return name.lower().replace(" ", "_")


# ── INITIATIVES (the narrative backbone) ──────────────────────────────────────────
# hero=True → a fully-traced cross-tool storyline. peak = when the arc is hottest.
INITIATIVES = [
    # ── 6 HERO storylines ──
    {"id": "hr_regression", "hero": True, "kind": "flagship", "team": "DataScience",
     "title": "WHOOP 5.0/MG heart-rate accuracy regression & algorithm re-architecture",
     "launch": "2025-05-08", "peak": "2025-08-20", "resolve": "2026-02-28",
     "versions": ["5.0.0", "5.0.1", "5.3.0"], "flags": [],
     "errors": ["HeartRateSyncError", "RecoveryComputeError", "StrainCalculationError"],
     "jira_team": "DataScience", "sentry_projects": ["recovery-engine", "whoop-ios", "firmware-ota"],
     "repos": ["recovery-ml", "firmware", "whoop-ios"],
     "keywords": ["heart rate", "HR accuracy", "workout HR", "undercounting", "recovery score",
                  "sensor", "algorithm", "10-30 bpm"]},
    {"id": "upgrade_policy", "hero": True, "kind": "growth", "team": "Membership",
     "title": "Membership tier restructure (One/Peak/Life) & upgrade-policy backlash + refunds",
     "launch": "2025-05-08", "peak": "2025-05-15", "resolve": "2025-06-10",
     "versions": ["5.0.0", "5.0.1"], "flags": ["membership_tiers_v2"],
     "errors": ["PaymentDeclinedError"], "jira_team": "Membership",
     "sentry_projects": ["membership-api"], "repos": ["membership-api", "whoop-backend"],
     "keywords": ["upgrade fee", "$49", "$79", "free upgrade", "refund", "subscription extension",
                  "membership", "One Peak Life", "pricing"]},
    {"id": "mg_clasp", "hero": True, "kind": "quality", "team": "Hardware",
     "title": "WHOOP MG clasp / band-detachment field failure & RMA program",
     "launch": "2025-05-08", "peak": "2025-07-01", "resolve": "2025-10-01",
     "versions": ["5.0.0"], "flags": [], "errors": [], "jira_team": "Hardware",
     "sentry_projects": [], "repos": [],
     "keywords": ["clasp", "band coming loose", "detach", "RMA", "replacement", "hardware failure",
                  "sensor dying", "won't sync"]},
    {"id": "advanced_labs", "hero": True, "kind": "flagship", "team": "WHOOPLabs",
     "title": "Advanced Labs — Quest Diagnostics in-app blood testing",
     "launch": "2025-09-30", "peak": "2025-10-15", "resolve": "2025-11-13",
     "versions": ["5.2.0", "5.2.1"], "flags": ["advanced_labs"], "errors": ["LabsResultParseError"],
     "jira_team": "WHOOPLabs", "sentry_projects": ["labs-service"], "repos": ["labs-service", "whoop-backend"],
     "keywords": ["Advanced Labs", "Quest Diagnostics", "blood test", "biomarker", "clinician",
                  "65-biomarker panel", "HSA FSA", "lab results"]},
    {"id": "blood_pressure", "hero": True, "kind": "flagship", "team": "DataScience",
     "title": "Blood Pressure Insights (Beta) & FDA remediation",
     "launch": "2025-05-08", "peak": "2025-07-20", "resolve": "2026-01-15",
     "versions": ["5.0.0", "5.2.0"], "flags": ["blood_pressure_insights", "heart_screener_ecg"],
     "errors": ["BloodPressureCalibrationError", "ECGCalibrationError"], "jira_team": "DataScience",
     "sentry_projects": ["recovery-engine"], "repos": ["recovery-ml", "firmware"],
     "keywords": ["blood pressure", "FDA", "warning letter", "cuff calibration", "systolic",
                  "medical device", "ECG", "AFib"]},
    {"id": "bt_sync", "hero": True, "kind": "platform", "team": "iOS",
     "title": "Bluetooth connectivity & background-sync reliability",
     "launch": "2025-01-06", "peak": "2025-06-01", "resolve": "2026-04-01",
     "versions": ["4.9.4", "5.0.2", "5.3.1"], "flags": [],
     "errors": ["BluetoothConnectionTimeout", "SyncFailedError", "DataUploadTimeout", "SessionExpiredError"],
     "jira_team": "iOS", "sentry_projects": ["sync-service", "whoop-ios", "whoop-android"],
     "repos": ["sync-service", "whoop-ios", "whoop-android"],
     "keywords": ["bluetooth", "won't sync", "background sync", "missing data", "sync failure",
                  "connectivity", "reconnect"]},
    # ── BAU / feature / platform initiatives (correlated-lite, no full arc) ──
    {"id": "daily_outlook", "hero": False, "kind": "feature", "team": "iOS",
     "title": "Daily Outlook morning-brief experience", "launch": "2025-01-24", "peak": "2025-02-10",
     "resolve": "2025-04-01", "versions": ["4.9.3", "4.9.4"], "flags": ["daily_outlook"],
     "errors": ["NullPointerException"], "jira_team": "iOS", "sentry_projects": ["whoop-ios"],
     "repos": ["whoop-ios", "whoop-android"], "keywords": ["Daily Outlook", "morning brief", "home screen"]},
    {"id": "healthspan", "hero": False, "kind": "flagship", "team": "DataScience",
     "title": "Healthspan / WHOOP Age / Pace of Aging modeling", "launch": "2025-05-08",
     "peak": "2025-07-15", "resolve": "2025-08-11", "versions": ["5.0.0", "5.1.0"],
     "flags": ["healthspan", "whoop_age", "vo2_max"], "errors": ["RecoveryComputeError"],
     "jira_team": "DataScience", "sentry_projects": ["recovery-engine"], "repos": ["recovery-ml"],
     "keywords": ["Healthspan", "WHOOP Age", "biological age", "VO2 Max", "Pace of Aging", "longevity"]},
    {"id": "womens_insights", "hero": False, "kind": "feature", "team": "DataScience",
     "title": "Women's / Hormonal Insights cycle & pregnancy coaching", "launch": "2025-05-08",
     "peak": "2025-06-15", "resolve": "2025-07-15", "versions": ["5.0.0", "5.0.2"],
     "flags": ["womens_hormonal_insights"], "errors": [], "jira_team": "DataScience",
     "sentry_projects": ["recovery-engine"], "repos": ["recovery-ml"],
     "keywords": ["hormonal insights", "menstrual cycle", "pregnancy", "cycle phase"]},
    {"id": "coach_v2", "hero": False, "kind": "feature", "team": "Coaching",
     "title": "WHOOP Coach v2 (OpenAI grounding + Daily Outlook fusion)", "launch": "2025-08-11",
     "peak": "2025-09-01", "resolve": "2025-10-01", "versions": ["5.1.0", "5.2.0"],
     "flags": ["whoop_coach_v2"], "errors": ["CoachTimeoutError", "APIRateLimitExceeded"],
     "jira_team": "Coaching", "sentry_projects": ["coach-service"], "repos": ["coach-service"],
     "keywords": ["WHOOP Coach", "GPT", "AI coach", "grounding", "hallucination"]},
    {"id": "body_comp", "hero": False, "kind": "feature", "team": "Backend",
     "title": "Body Composition / Withings integration upkeep", "launch": "2025-03-17",
     "peak": "2025-04-10", "resolve": "2025-06-01", "versions": ["4.9.4", "5.0.1"],
     "flags": ["body_composition_withings"], "errors": ["WithingsSyncError"], "jira_team": "Backend",
     "sentry_projects": ["sync-service"], "repos": ["whoop-backend", "sync-service"],
     "keywords": ["body composition", "Withings", "weight", "lean body mass", "scale sync"]},
    {"id": "powerpack", "hero": False, "kind": "quality", "team": "Hardware",
     "title": "Wireless PowerPack charging defect triage", "launch": "2025-05-08", "peak": "2025-06-20",
     "resolve": "2025-08-15", "versions": ["5.0.0", "5.0.2"], "flags": ["wireless_powerpack"],
     "errors": ["PowerPackChargeError"], "jira_team": "Hardware", "sentry_projects": ["firmware-ota"],
     "repos": ["firmware"], "keywords": ["PowerPack", "charging", "battery", "won't charge"]},
    {"id": "ota_pipeline", "hero": False, "kind": "platform", "team": "Firmware",
     "title": "Firmware OTA update pipeline hardening", "launch": "2025-02-01", "peak": "2025-05-01",
     "resolve": "2025-09-01", "versions": ["4.9.4", "5.0.2"], "flags": [], "errors": ["FirmwareOTAFailure"],
     "jira_team": "Firmware", "sentry_projects": ["firmware-ota"], "repos": ["firmware"],
     "keywords": ["OTA", "firmware update", "rollout", "flash", "update pipeline"]},
    {"id": "mlops", "hero": False, "kind": "platform", "team": "DataScience",
     "title": "Data pipeline / MLOps platform scale-out (Kafka/Arrow)", "launch": "2025-01-06",
     "peak": "2025-05-15", "resolve": "2026-03-01", "versions": [], "flags": [],
     "errors": ["DataUploadTimeout", "APIRateLimitExceeded"], "jira_team": "DataScience",
     "sentry_projects": ["data-pipeline"], "repos": ["data-platform"],
     "keywords": ["Kafka", "Arrow", "model deployment", "pipeline", "MLOps", "throughput"]},
    {"id": "dev_api", "hero": False, "kind": "platform", "team": "Backend",
     "title": "Developer API & partner integrations (Strava/Apple Health/Peloton)", "launch": "2025-03-01",
     "peak": "2025-06-01", "resolve": "2026-02-01", "versions": [], "flags": [],
     "errors": ["TokenRefreshError", "APIRateLimitExceeded"], "jira_team": "Backend",
     "sentry_projects": ["api-gateway"], "repos": ["whoop-backend"],
     "keywords": ["developer API", "Strava", "Apple Health", "Peloton", "OAuth", "webhook"]},
    {"id": "slo_program", "hero": False, "kind": "platform", "team": "SRE",
     "title": "Observability / on-call SLO program (Datadog/PagerDuty)", "launch": "2025-02-15",
     "peak": "2025-07-01", "resolve": "2026-05-01", "versions": [], "flags": [],
     "errors": ["APIRateLimitExceeded", "SessionExpiredError"], "jira_team": "SRE",
     "sentry_projects": ["api-gateway", "sync-service"], "repos": ["data-platform", "whoop-backend"],
     "keywords": ["SLO", "on-call", "error budget", "latency", "p99", "alerting"]},
    {"id": "app_perf", "hero": False, "kind": "quality", "team": "iOS",
     "title": "App performance / cold-start / battery-drain optimization", "launch": "2025-04-01",
     "peak": "2025-08-01", "resolve": "2026-01-01", "versions": ["5.0.3", "5.2.1"], "flags": [],
     "errors": ["NullPointerException", "SessionExpiredError"], "jira_team": "iOS",
     "sentry_projects": ["whoop-ios", "whoop-android"], "repos": ["whoop-ios", "whoop-android"],
     "keywords": ["cold start", "battery drain", "performance", "memory", "jank"]},
    {"id": "onboarding_funnel", "hero": False, "kind": "growth", "team": "Growth",
     "title": "Onboarding / activation funnel A/B experiments", "launch": "2025-03-01", "peak": "2025-09-01",
     "resolve": "2026-06-01", "versions": [], "flags": [], "errors": [], "jira_team": "Growth",
     "sentry_projects": [], "repos": ["whoop-ios"],
     "keywords": ["onboarding", "activation", "first week retention", "referral", "A/B test"]},
    {"id": "churn_save", "hero": False, "kind": "growth", "team": "Membership",
     "title": "Retention / churn-save cancellation-flow experiments", "launch": "2025-06-01",
     "peak": "2025-11-01", "resolve": "2026-05-01", "versions": [], "flags": [], "errors": [],
     "jira_team": "Membership", "sentry_projects": ["membership-api"], "repos": ["membership-api"],
     "keywords": ["churn", "cancellation", "retention", "win-back", "save offer"]},
    {"id": "hr_zones", "hero": False, "kind": "feature", "team": "DataScience",
     "title": "Heart Rate Zones & activity-detection tuning", "launch": "2025-04-01", "peak": "2025-05-15",
     "resolve": "2025-07-01", "versions": ["4.9.4", "5.0.1"], "flags": [], "errors": ["StrainCalculationError"],
     "jira_team": "DataScience", "sentry_projects": ["recovery-engine"], "repos": ["recovery-ml"],
     "keywords": ["heart rate zones", "activity detection", "steps", "auto-detect workout"]},
    {"id": "intl_expansion", "hero": False, "kind": "growth", "team": "Backend",
     "title": "International expansion / localization (Advanced Labs UAE)", "launch": "2025-11-01",
     "peak": "2026-02-01", "resolve": "2026-06-01", "versions": [], "flags": [], "errors": [],
     "jira_team": "Backend", "sentry_projects": ["api-gateway"], "repos": ["whoop-backend"],
     "keywords": ["localization", "international", "UAE", "Unilabs", "i18n", "currency"]},
    {"id": "health_report", "hero": False, "kind": "feature", "team": "iOS",
     "title": "Health Report / clinician-share PDF export enhancements", "launch": "2025-02-01",
     "peak": "2025-03-15", "resolve": "2025-05-01", "versions": ["4.9.3"], "flags": [],
     "errors": ["NullPointerException"], "jira_team": "iOS", "sentry_projects": ["whoop-ios"],
     "repos": ["whoop-ios"], "keywords": ["Health Report", "PDF export", "clinician", "share"]},
    {"id": "year_review", "hero": False, "kind": "growth", "team": "Growth",
     "title": "'The Locker' content + Year-in-Review data storytelling", "launch": "2025-12-01",
     "peak": "2025-12-20", "resolve": "2026-01-10", "versions": [], "flags": [], "errors": [],
     "jira_team": "Growth", "sentry_projects": [], "repos": ["data-platform"],
     "keywords": ["Year in Review", "The Locker", "content", "wrapped", "storytelling"]},
]
HERO_IDS = [i["id"] for i in INITIATIVES if i["hero"]]
INIT_BY_ID = {i["id"]: i for i in INITIATIVES}


def init_center(init: dict) -> datetime:
    return _d(init.get("peak") or init.get("launch") or config.WINDOW_START)


def initiatives_for_team(team: str) -> list[dict]:
    return [i for i in INITIATIVES if i["jira_team"] == team] or INITIATIVES


def pick_initiative(rng: random.Random, hero_bias: float = 0.5) -> dict:
    """Pick an initiative; hero storylines are over-weighted for the narrative pool."""
    if rng.random() < hero_bias:
        return INIT_BY_ID[rng.choice(HERO_IDS)]
    return rng.choice(INITIATIVES)


# ── stat / summary (for logs) ─────────────────────────────────────────────────────
def summary() -> dict:
    return {
        "employees": len(EMPLOYEES), "members": len(MEMBERS),
        "initiatives": len(INITIATIVES), "hero_storylines": len(HERO_IDS),
        "window": f"{config.WINDOW_START} → {config.WINDOW_END}",
        "versions": len(VERSION_TIMELINE), "events_vocab": len(EVENTS),
    }
