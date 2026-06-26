"""security — shared hardening primitives used across the app.

These are ADDITIVE, defensive helpers (SSRF guards, at-rest secret encryption, an
in-memory rate limiter). They never change product data flow; call sites opt in.

  - net_guard   : SSRF protection (block fetches to private/loopback/link-local/metadata hosts,
                  with redirect-chain re-validation).
  - secretbox   : transparent AES-256-GCM encryption of secrets at rest (creds, tokens), with
                  legacy-plaintext passthrough so turning it on never corrupts existing rows.
  - ratelimit   : a process-local sliding-window limiter + a FastAPI dependency factory.
"""
