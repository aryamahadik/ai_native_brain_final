"""The plan catalog — the SINGLE SOURCE OF TRUTH for tier limits (like auth/roles.py).

`None` = unlimited. Numbers come straight from the owner's pricing table. Definitions live here in
code; the DB only stores which plan an account is on. Change a limit = edit here + redeploy.
"""

UNLIMITED = None


class Plan:
    def __init__(self, key, name, **kw):
        self.key = key
        self.name = name
        self.blurb = kw.get("blurb", "")
        # hard limits (None = unlimited)
        self.max_workspaces = kw.get("max_workspaces")
        self.max_seats = kw.get("max_seats")
        self.signals_per_day = kw.get("signals_per_day")
        # economics (informational + Phase-3 Stripe)
        self.platform_fee = kw.get("platform_fee", 0)
        self.signal_overage_per_m = kw.get("signal_overage_per_m")
        self.chat_seat_mo = kw.get("chat_seat_mo", 0)
        self.power_seat_mo = kw.get("power_seat_mo", 0)
        # storage (GB included + per-GB overage; None = unlimited storage, never metered)
        self.storage_included_gb = kw.get("storage_included_gb")
        self.storage_overage_per_gb = kw.get("storage_overage_per_gb", 0)
        # feature flags
        self.scraping = kw.get("scraping", "payg")            # 'payg' | 'unlimited'
        self.custom_integrations = kw.get("custom_integrations", False)
        self.sso = kw.get("sso", False)
        # support tier (display only)
        self.sla = kw.get("sla", "")
        self.support = kw.get("support", "")
        self.csm = kw.get("csm", "")
        # behavior
        self.billable = kw.get("billable", True)              # internal/test plan is not billed
        self.selectable = kw.get("selectable", True)          # internal is not user-selectable
        self.highlight = kw.get("highlight", False)           # "most popular" in the picker

    def limit(self, key):
        return getattr(self, key, None)

    def to_public(self):
        """Shape for the frontend plan picker + Plan & usage pane."""
        def lim(v):
            return None if v is None else v
        return {
            "key": self.key, "name": self.name, "blurb": self.blurb,
            "max_workspaces": lim(self.max_workspaces),
            "max_seats": lim(self.max_seats),
            "signals_per_day": lim(self.signals_per_day),
            "platform_fee": self.platform_fee,
            "signal_overage_per_m": self.signal_overage_per_m,
            "chat_seat_mo": self.chat_seat_mo,
            "power_seat_mo": self.power_seat_mo,
            "storage_included_gb": lim(self.storage_included_gb),
            "storage_overage_per_gb": self.storage_overage_per_gb,
            "scraping": self.scraping,
            "custom_integrations": self.custom_integrations,
            "sso": self.sso,
            "sla": self.sla, "support": self.support, "csm": self.csm,
            "billable": self.billable, "selectable": self.selectable, "highlight": self.highlight,
        }


PLANS = {
    "starter": Plan(
        "starter", "Starter",
        blurb="For a solo PM getting started.",
        max_workspaces=1, max_seats=1, signals_per_day=100_000,
        platform_fee=199, signal_overage_per_m=50, chat_seat_mo=0, power_seat_mo=0,
        storage_included_gb=250, storage_overage_per_gb=0.25,
        scraping="payg", custom_integrations=False, sso=False,
        sla="Best effort", support="In-app · 24h", csm="None",
    ),
    "growth": Plan(
        "growth", "Growth",
        blurb="For a growing product team.",
        max_workspaces=2, max_seats=50, signals_per_day=1_000_000,
        platform_fee=899, signal_overage_per_m=40, chat_seat_mo=200, power_seat_mo=10,
        storage_included_gb=500, storage_overage_per_gb=0.25,
        scraping="payg", custom_integrations=False, sso=False,
        sla="99%", support="Priority · 6h", csm="None", highlight=True,
    ),
    "build": Plan(
        "build", "Build",
        blurb="For scaling orgs with multiple squads.",
        max_workspaces=3, max_seats=100, signals_per_day=5_000_000,
        platform_fee=2199, signal_overage_per_m=30, chat_seat_mo=200, power_seat_mo=10,
        storage_included_gb=1500, storage_overage_per_gb=0.0,
        scraping="payg", custom_integrations=False, sso=False,
        sla="99.5%", support="Priority + CSM", csm="Dedicated",
    ),
    "enterprise": Plan(
        "enterprise", "Enterprise",
        blurb="Custom scale, security, and support.",
        max_workspaces=UNLIMITED, max_seats=UNLIMITED, signals_per_day=UNLIMITED,
        platform_fee=11000, signal_overage_per_m=None, chat_seat_mo=200, power_seat_mo=10,
        storage_included_gb=4000, storage_overage_per_gb=0.0,
        scraping="unlimited", custom_integrations=True, sso=True,
        sla="99.9%+ credits", support="24/7 custom", csm="TAM",
    ),
    # Testing / bypass plan (§2.6) — granted ONLY via BILLING_BYPASS_EMAILS or an admin flag.
    # Unlimited everything, never metered, never charged, not shown in the picker.
    "internal": Plan(
        "internal", "Internal · unlimited (test)",
        blurb="Testing account — all limits bypassed.",
        max_workspaces=UNLIMITED, max_seats=UNLIMITED, signals_per_day=UNLIMITED,
        platform_fee=0, signal_overage_per_m=None, chat_seat_mo=0, power_seat_mo=0,
        storage_included_gb=UNLIMITED, storage_overage_per_gb=0.0,
        scraping="unlimited", custom_integrations=True, sso=True,
        sla="—", support="—", csm="—",
        billable=False, selectable=False,
    ),
}

# Display / upgrade order (cheapest → priciest). `internal` excluded (not selectable).
ORDER = ["starter", "growth", "build", "enterprise"]
DEFAULT_PLAN = None   # None = a new account must CHOOSE a plan (the post-login picker)


def get(key):
    return PLANS.get(key)


def selectable_plans():
    return [PLANS[k] for k in ORDER if PLANS[k].selectable]


def is_unlimited(value):
    return value is None
