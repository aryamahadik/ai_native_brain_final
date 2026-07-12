"""One-time, explicit migration for plans created before company-domain accounts existed.

It never guesses from an email address alone: a candidate needs an existing non-empty subscription,
a verified non-free work mailbox, and no pre-existing company for that exact domain. Run dry by
default; applying requires both flags:

  python3 -m auth.migrate_company_from_plans --apply --confirm MIGRATE_COMPANY_ACCOUNTS
"""
import sys

from . import db, store


CONFIRM = "MIGRATE_COMPANY_ACCOUNTS"


def candidates():
    rows = db.aq("SELECT user_id, plan, status, created_at FROM subscriptions LIMIT 50000") or []
    # A legacy database can contain more than one individual subscription for the same work domain
    # from before company accounts existed. Reconstruct the same rule as the new flow: earliest
    # eligible plan wins deterministically; never whichever row the database happens to return first.
    by_domain = {}
    for subscription in rows:
        if not subscription.get("plan") or subscription.get("status") not in (None, "active", "trialing"):
            continue
        user = store.get_user_by_id(subscription.get("user_id"))
        domain = store.corporate_domain_for_user(user)
        if not user or not user.get("email_verified") or not domain:
            continue
        if store.get_company_by_domain(domain):
            continue
        candidate = (user, subscription, domain)
        prior = by_domain.get(domain)
        key = ((subscription.get("created_at") or "9999-12-31T23:59:59"), user.get("id") or "")
        prior_key = (((prior[1].get("created_at") or "9999-12-31T23:59:59"), prior[0].get("id") or "")
                     if prior else None)
        if prior is None or key < prior_key:
            by_domain[domain] = candidate
    return [by_domain[domain] for domain in sorted(by_domain)]


def main():
    apply = "--apply" in sys.argv
    confirmed = "--confirm" in sys.argv and CONFIRM in sys.argv
    rows = candidates()
    print(f"eligible existing-plan company migrations: {len(rows)}")
    for user, subscription, domain in rows:
        print(f"  @{domain} · owner={user.get('id', '')[:10]} · plan={subscription.get('plan')}")
    if not apply:
        print("dry run only; use --apply --confirm MIGRATE_COMPANY_ACCOUNTS to perform this migration")
        return
    if not confirmed:
        raise SystemExit("refusing to apply without --confirm MIGRATE_COMPANY_ACCOUNTS")
    for user, _subscription, domain in rows:
        company = store.claim_company_for_verified_user(user["id"])
        if not company or company.get("owner_id") != user["id"]:
            raise RuntimeError(f"domain ownership changed while migrating @{domain}")
        db.ac("UPDATE companies SET established_via='existing_active_plan_migration' WHERE id=:id",
              {"id": company["id"]})
    print(f"migrated {len(rows)} company account(s)")


if __name__ == "__main__":
    main()
