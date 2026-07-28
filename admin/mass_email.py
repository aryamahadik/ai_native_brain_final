"""admin/mass_email.py — deliver an admin-composed campaign to a resolved audience.

Structurally this is `admin/broadcast.py` for email instead of the in-app inbox, and it inherits
that module's doctrine: it runs OFF the request on a daemon thread, it NEVER raises, and every
recipient is attempted independently so one bad address cannot end a campaign.

FOUR THINGS EMAIL NEEDS THAT THE INBOX BROADCAST DID NOT
--------------------------------------------------------
1. IDEMPOTENCY. `broadcast.py` gets this free from the inbox's `dedup_key`. Email has no such thing
   — once a message leaves the relay it cannot be recalled — so a per-recipient receipt row is
   written and the sender skips anyone already attempted. This matters concretely here: the dev
   server watches the whole repo and restarts on any file save, killing the thread mid-fan-out; on
   resume, the already-mailed must not be mailed twice.

2. PACING. Resend allows ~10 requests/second per team and the same quota carries password resets and
   verification codes; the SMTP relay has its own per-connection and per-day limits. An unthrottled
   loop would either get 429s or starve transactional mail. A token bucket keeps a deliberate margin.

3. RETRY THAT KNOWS WHY IT FAILED. `Mailer.send` returns a structured error so a 429/5xx is retried
   with backoff while a permanent 4xx (bad address, unverified domain) is recorded and skipped —
   retrying that would be a loop that never ends and never succeeds.

4. A REUSED CONNECTION. `send_email` opens a fresh TCP+STARTTLS+LOGIN per message; over a campaign
   that is the dominant cost. `auth.email.Mailer` holds one session open.

The BODY is written by a platform admin but is escaped by the template (`templates.broadcast`), the
same doctrine `broadcast.py` states for the inbox: admin-authored text is still rendered in someone
else's client, so it is never treated as markup.
"""
from __future__ import annotations

import datetime
import os
import threading
import time


def _year():
    return str(datetime.date.today().year)

# Bounds — a runaway fan-out is the one way this could genuinely hurt.
MAX_RECIPIENTS = int(os.environ.get("ADMIN_EMAIL_MAX_RECIPIENTS", "5000"))
SEND_RPS = float(os.environ.get("ADMIN_EMAIL_RPS", "5"))         # margin under Resend's ~10/s
MAX_ATTEMPTS = int(os.environ.get("ADMIN_EMAIL_MAX_ATTEMPTS", "3"))
BACKOFF_BASE = float(os.environ.get("ADMIN_EMAIL_BACKOFF", "1.5"))

# Campaigns an operator asked to stop. Checked between recipients so a stop takes effect promptly
# without killing the thread mid-message.
#
# THE FLAG IS STICKY AND IS NEVER AUTO-CLEARED. An earlier version cleared it when the send began,
# to drop a stale request from a previous run — which lost the one request that matters most. The
# route returns as soon as the campaign row is written and the fan-out starts a moment later on its
# own thread, so an operator who hits Stop immediately lands in exactly that window: the flag was
# set, then wiped by the very run it was meant to stop, and the campaign mailed everybody. For an
# action that cannot be undone once the relay accepts it, "stop" must be permanent for that
# campaign; the set is bounded by the number of campaigns stopped in this process's lifetime.
_STOP = set()
_STOP_LOCK = threading.Lock()


def request_stop(campaign_id):
    with _STOP_LOCK:
        _STOP.add(str(campaign_id))


def _stopped(campaign_id):
    with _STOP_LOCK:
        return str(campaign_id) in _STOP


def clear_stop(campaign_id):
    """Lift a stop. The ONLY caller is an explicit operator resume — nothing clears this
    automatically, which is what makes a stop trustworthy (see the note above)."""
    with _STOP_LOCK:
        _STOP.discard(str(campaign_id))


# Campaigns with a LIVE fan-out thread in THIS process.
#
# `campaign_state == 'sending'` is not the same question. The state is a database row; the thread is
# a daemon that dies with the process. After a restart every interrupted campaign still reads
# 'sending' with nothing running — which is exactly the state an operator needs to resume. This set
# is empty on boot, so it answers the question that actually matters ("is something sending RIGHT
# NOW, here?") and lets resume refuse only when a second thread would genuinely double-send.
_RUNNING = set()


def is_running(campaign_id):
    with _STOP_LOCK:
        return str(campaign_id) in _RUNNING


def send_campaign(campaign_id, *, subject, heading, body, recipients, from_addr,
                  button_label=None, button_url=None, retry_failed=False,
                  template_html=None):
    """Deliver to every recipient. Returns {recipients, sent, failed, skipped}. Never raises."""
    from auth import email as auth_email, unsubscribe as unsub
    from . import store
    from . import email_html

    cid = str(campaign_id)
    recipients = list(recipients or [])[:MAX_RECIPIENTS]
    with _STOP_LOCK:
        _RUNNING.add(cid)

    # Honour a stop requested BEFORE this thread got scheduled (the common case: the route returns
    # instantly and the operator clicks Stop while the fan-out is still starting up).
    if _stopped(cid):
        print(f"[mass_email] {cid}: stopped before any send", flush=True)
        try:
            store.set_campaign_state(cid, "stopped", sent_count=0, failed_count=0)
        except Exception:                                              # noqa: BLE001
            pass
        return {"recipients": len(recipients), "sent": 0, "failed": 0,
                "skipped": len(recipients), "stopped": True}

    # Resume: skip anyone already attempted — or, on an operator-driven resume, only those actually
    # DELIVERED, so failures are genuinely retried once the cause is fixed.
    try:
        done = store.already_sent_ids(cid, delivered_only=retry_failed)
    except Exception:                                                  # noqa: BLE001
        done = set()
    pending = [r for r in recipients if r.get("id") not in done]
    skipped = len(recipients) - len(pending)

    sent = failed = 0
    interval = 1.0 / SEND_RPS if SEND_RPS > 0 else 0.0
    try:
        store.set_campaign_state(cid, "sending", recipients_total=len(recipients))
    except Exception:                                                  # noqa: BLE001
        pass

    with auth_email.Mailer() as mailer:
        if mailer.mode == "development":
            # Fail LOUDLY rather than reporting a fully-successful campaign that sent nothing.
            print(f"[mass_email] {cid}: NO MAIL TRANSPORT CONFIGURED — nothing will be delivered.",
                  flush=True)
        for i, rcpt in enumerate(pending):
            if _stopped(cid):
                print(f"[mass_email] {cid}: stopped by operator after {sent} sent", flush=True)
                try:
                    store.set_campaign_state(cid, "stopped", sent_count=sent, failed_count=failed)
                except Exception:                                      # noqa: BLE001
                    pass
                return {"recipients": len(recipients), "sent": sent, "failed": failed,
                        "skipped": skipped, "stopped": True}

            email_addr, uid = rcpt.get("email"), rcpt.get("id")
            greeting = None
            first = (rcpt.get("name") or "").strip().split(" ")[0]
            if first and "@" not in first:
                greeting = f"Hi {first},"

            unsub_url = unsub.link_for(uid)
            html_over = text_over = None
            if template_html:
                # Rendered PER RECIPIENT: the variables and the unsubscribe link differ per person,
                # so a single pre-rendered body would send everyone the same name and the same
                # opt-out link — which would unsubscribe whoever the first recipient happened to be.
                html_over, text_over = email_html.build_message(template_html, {
                    "first_name": first or (rcpt.get("name") or "").strip(),
                    "name": rcpt.get("name") or "",
                    "email": email_addr,
                    "company": rcpt.get("company") or "",
                    "plan": rcpt.get("plan") or "",
                    "unsubscribe_url": unsub_url,
                    "year": _year(),
                }, unsub_url)

            delivered, err = False, "not_attempted"
            for attempt in range(1, MAX_ATTEMPTS + 1):
                delivered, err = auth_email.send_broadcast(
                    email_addr, subject, heading, body,
                    button_label=button_label, button_url=button_url,
                    unsubscribe_url=unsub_url, greeting=greeting,
                    from_addr=from_addr, mailer=mailer,
                    html_override=html_over, text_override=text_over)
                # Ask the mailer in hand, not the module-level class: the decision about what is
                # worth retrying belongs to whatever transport is actually sending.
                if delivered or not mailer.is_retryable(err) or attempt == MAX_ATTEMPTS:
                    break
                time.sleep(BACKOFF_BASE ** attempt)

            # Record BEFORE counting: the receipt is what makes a resume correct, and a crash
            # between the send and the receipt must lose the receipt, not duplicate the send.
            try:
                store.record_send(cid, uid, email_addr, "sent" if delivered else "failed", err)
            except Exception as e:                                     # noqa: BLE001
                print(f"[mass_email] receipt failed for {uid}: {type(e).__name__}", flush=True)
            if delivered:
                sent += 1
            else:
                failed += 1

            # Persist progress as we go so a restart resumes from the truth, not from zero.
            if (i + 1) % 25 == 0:
                try:
                    store.set_campaign_state(cid, "sending", sent_count=sent, failed_count=failed)
                except Exception:                                      # noqa: BLE001
                    pass
            if interval and i + 1 < len(pending):
                time.sleep(interval)

    # Settle from the RECEIPTS, not from this run's local counters: on a resume the earlier run's
    # deliveries are not in `sent`, so using the local number would file a fully-delivered campaign
    # as failed (or vice-versa).
    try:
        _attempted, delivered, failed_total = store.campaign_outcome(cid)
        store.set_campaign_state(cid, "sent" if delivered else "failed",
                                 sent_count=delivered, failed_count=failed_total)
    except Exception:                                                  # noqa: BLE001
        pass
    print(f"[mass_email] {cid}: {sent} sent, {failed} failed, {skipped} already-done "
          f"of {len(recipients)}", flush=True)
    return {"recipients": len(recipients), "sent": sent, "failed": failed, "skipped": skipped}


def send_campaign_async(campaign_id, **kw):
    """Fan out off-request — the admin gets an immediate response, delivery continues behind it."""
    def _run():
        try:
            send_campaign(campaign_id, **kw)
        except Exception as e:                                         # noqa: BLE001
            print(f"[mass_email] campaign {campaign_id} failed: {type(e).__name__}: {e}", flush=True)
            try:
                from . import store
                store.set_campaign_state(str(campaign_id), "failed")
            except Exception:                                          # noqa: BLE001
                pass
        finally:
            # Drop the live-thread marker on EVERY exit, including a crash — otherwise one failed
            # run would make the campaign permanently un-resumable in this process.
            with _STOP_LOCK:
                _RUNNING.discard(str(campaign_id))
    threading.Thread(target=_run, name=f"masssend-{campaign_id}", daemon=True).start()
