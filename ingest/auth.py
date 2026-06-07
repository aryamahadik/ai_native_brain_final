"""Credential + base-URL resolution for sources.

`auth_config` (per connection) holds the raw secrets; `auth_type` (per integration) names the
shape. Because the SAME `auth_type` maps to different request mechanics per API (a `pat` is a
Bearer header for GitHub, a `PRIVATE-TOKEN` header for GitLab, an `X-Figma-Token` for Figma),
this module gives sources the CREDENTIALS + reusable header builders; the per-integration header
specifics live in each source module.
"""
import base64
from dataclasses import dataclass


@dataclass
class Auth:
    auth_type: str
    config: dict

    def get(self, *keys, default=None):
        for k in keys:
            v = self.config.get(k)
            if v not in (None, ""):
                return v
        return default

    def token(self):
        """Best-guess single-token credential across the common field names."""
        return self.get("access_token", "api_token", "api_key", "token", "secret_key",
                         "pat", "bot_token", "auth_token", "personal_access_token")

    def bearer_headers(self, token=None, scheme="Bearer"):
        t = token or self.token()
        return {"Authorization": f"{scheme} {t}"} if t else {}

    def header(self, name, value=None):
        v = value or self.token()
        return {name: v} if v else {}

    def basic_headers(self, user=None, pwd=None):
        u = user if user is not None else self.get("email", "username", "user", "api_key", "client_id", default="")
        p = pwd if pwd is not None else self.get("api_token", "api_key", "secret_key", "password", "token", default="")
        raw = f"{u}:{p}".encode("utf-8")
        return {"Authorization": "Basic " + base64.b64encode(raw).decode("ascii")}

    def rest_api_auth(self):
        """A dlt rest_api `auth` config dict for the common cases (sources may override)."""
        at = (self.auth_type or "").lower()
        if at in ("basic_token", "api_secret_key", "service_account"):
            return {"type": "http_basic",
                    "username": self.get("email", "username", "user", "api_key", default=""),
                    "password": self.get("api_token", "secret_key", "api_key", "password", default="")}
        return {"type": "bearer", "token": self.token() or ""}


def build_auth(integration_row, connection):
    return Auth(auth_type=(integration_row.get("auth_type") or ""),
                config=(connection.get("auth_config") or {}))


_PLACEHOLDERS = ("subdomain", "cloud_id", "domain", "workspace", "region",
                 "project_id", "account", "org", "team_id", "shop")


def resolve_base_url(integration_row, connection):
    """Region-resolved, placeholder-filled base URL. Sources may further refine from auth_config."""
    url = connection.get("api_base_url") or integration_row.get("api_base_url") or ""
    region = connection.get("region")
    opts = integration_row.get("api_base_url_options") or []
    if region and opts:
        for o in opts:
            if o.get("label") == region or o.get("url") == region:
                url = o.get("url") or url
                break
    cfg = connection.get("auth_config") or {}
    for ph in _PLACEHOLDERS:
        token = "{" + ph + "}"
        if token in url and cfg.get(ph):
            val = str(cfg[ph]).replace("https://", "").replace("http://", "").rstrip("/")
            # the seed sometimes stores a full host in 'subdomain'; avoid doubling the domain
            host_tail = url.split(token, 1)[1].split("/", 1)[0]  # e.g. '.atlassian.net'
            if host_tail and val.endswith(host_tail.lstrip(".")):
                val = val[: -len(host_tail.lstrip("."))].rstrip(".")
            url = url.replace(token, val)
    return url.rstrip("/")
