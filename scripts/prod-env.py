#!/usr/bin/env python3
"""Builds .env.prod (gitignored) without printing any secret. Not .env.production: Next.js loads that one on every local build.

1st run: fresh secrets, Upstash copied from Ops Agent (shared database, own REDIS_PREFIX), and a blank
DATABASE_URL_ADMIN for you to fill in with the Supabase *session pooler* string (port 5432).
2nd run, once it is filled in: derives the fd_app / fd_query pooler logins with fresh passwords."""
import os, re, secrets, sys
from urllib.parse import urlsplit, urlunsplit, quote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PROD = os.path.join(ROOT, ".env.prod")
OPS = os.path.expanduser("~/antigravity-demos/ops-agent/.env")

def read(path):
    out = {}
    if os.path.exists(path):
        for line in open(path):
            k, sep, v = line.rstrip("\n").partition("=")
            if sep and not k.startswith("#"): out[k.strip()] = v
    return out

env = read(PROD)
ops = read(OPS)
defaults = {
    "SCOPE_SECRET": secrets.token_hex(32),          # 64 chars, the schema's maximum
    "SESSION_SECRET": secrets.token_hex(32),
    "CRON_SECRET": secrets.token_hex(32),
    "UPSTASH_REDIS_REST_URL": ops.get("UPSTASH_REDIS_REST_URL", ""),
    "UPSTASH_REDIS_REST_TOKEN": ops.get("UPSTASH_REDIS_REST_TOKEN", ""),
    "REDIS_PREFIX": "ayd",
    "AI_MODE": "recorded",
    "DATABASE_URL_ADMIN": "",
    "TURNSTILE_SECRET_KEY": "",
    "NEXT_PUBLIC_TURNSTILE_SITE_KEY": "",
}
for k, v in defaults.items():
    if not env.get(k): env[k] = v

admin = env["DATABASE_URL_ADMIN"]
if admin and not env.get("DATABASE_URL_APP"):
    u = urlsplit(admin)
    user = u.username or ""
    ref = user.split(".", 1)[1] if "." in user else ""
    if not ref: sys.exit("DATABASE_URL_ADMIN should be the pooler string, with a login like postgres.<project-ref>")
    host = u.hostname
    for key, role in (("DATABASE_URL_APP", "fd_app"), ("DATABASE_URL_QUERY", "fd_query")):
        pw = secrets.token_urlsafe(32)
        # transaction pooler (6543): many short serverless connections
        env[key] = urlunsplit(("postgresql", f"{role}.{ref}:{quote(pw, safe='')}@{host}:6543", "/postgres", "sslmode=require", ""))
    if "sslmode=" not in admin: env["DATABASE_URL_ADMIN"] = admin + ("&" if "?" in admin else "?") + "sslmode=require"

with open(PROD, "w") as f:
    for k, v in env.items(): f.write(f"{k}={v}\n")
os.chmod(PROD, 0o600)
print("wrote .env.prod; filled:", ", ".join(k for k, v in env.items() if v))
print("still empty:", ", ".join(k for k, v in env.items() if not v) or "nothing")
