"""A second Anthropic key for when the first one's credit runs out (Python side).

The same idea as anthropicFallback.js, for the firm's Python services (the
law monitor, the email watch, the intake, the WhatsApp filer's reader): a
request to api.anthropic.com that is refused with "credit balance is too
low" is sent again with the backup key, and the backup is used for the next
half hour before the main key is tried again.

It is loaded by a one-line .pth file in each service's Python environment
(see install-anthropic-fallback.sh), so no service's own code changes. It
patches the libraries those services call Anthropic with: httpx or httpx2
(under the `anthropic` package) and `requests`. The backup key is read from
ANTHROPIC_API_KEY_BACKUP, or from the chat service's settings file, which is
the one place the key is kept. Any failure in here leaves the service
exactly as it was without it.
"""
import os
import re
import sys
import time

HOST = "api.anthropic.com"
OUT_OF_CREDIT = re.compile(r"credit balance is too low", re.I)
STAY_SECONDS = 30 * 60
ENV_FILE = os.environ.get("ANTHROPIC_ENV_FILE", "/opt/chat-service/.env")

_state = {"backup_until": 0.0, "key": None, "looked": False}


def backup_key():
    if not _state["looked"]:
        _state["looked"] = True
        key = os.environ.get("ANTHROPIC_API_KEY_BACKUP", "").strip()
        if not key:
            try:
                with open(ENV_FILE, encoding="utf-8") as fh:
                    for line in fh:
                        m = re.match(r"\s*ANTHROPIC_API_KEY_BACKUP\s*=\s*(.*?)\s*$", line)
                        if m:
                            key = m.group(1).strip("'\"")
            except OSError:
                key = ""
        _state["key"] = key or None
    return _state["key"]


def _log(line):
    print(f"[anthropic] {line}", file=sys.stderr, flush=True)


def _set_key(headers, key):
    if "authorization" in headers and "x-api-key" not in headers:
        headers["authorization"] = f"Bearer {key}"
    else:
        headers["x-api-key"] = key


def _send(host, headers, send, error_text, resend=True):
    """One request through the fallback. `send()` sends it with the headers
    as they now stand; `error_text(resp)` gives a refused response's text."""
    key = backup_key()
    if not key or host != HOST:
        return send()

    def refused(resp):
        if resp.status_code not in (400, 401, 402, 403):
            return False
        try:
            return bool(OUT_OF_CREDIT.search(error_text(resp) or ""))
        except Exception:
            return False

    if time.time() < _state["backup_until"]:
        _set_key(headers, key)
        resp = send()
        if refused(resp):
            _state["backup_until"] = 0.0
            _log("the backup key is out of credit too")
        return resp
    resp = send()
    if not refused(resp):
        return resp
    _state["backup_until"] = time.time() + STAY_SECONDS
    _log(f"the main key is out of credit; using the backup key for the next {STAY_SECONDS // 60} minutes")
    if not resend:
        return resp
    _set_key(headers, key)
    second = send()
    if refused(second):
        _state["backup_until"] = 0.0
        _log("the backup key is out of credit too")
    return second


def _patch_httpx(name):
    import importlib

    httpx = importlib.import_module(name)
    if getattr(httpx.Client.send, "_anthropic_fallback", False):
        return
    original = httpx.Client.send

    def send(self, request, **kwargs):
        def text(resp):
            resp.read()
            return resp.text

        return _send(request.url.host, request.headers, lambda: original(self, request, **kwargs), text)

    send._anthropic_fallback = True
    httpx.Client.send = send


def _patch_requests():
    import requests
    from urllib.parse import urlsplit

    if getattr(requests.Session.send, "_anthropic_fallback", False):
        return
    original = requests.Session.send

    def send(self, request, **kwargs):
        host = urlsplit(request.url or "").hostname or ""
        # A body that is a stream has been used up by the first try.
        resend = request.body is None or isinstance(request.body, (bytes, str))
        return _send(host, request.headers, lambda: original(self, request, **kwargs), lambda r: r.text, resend)

    send._anthropic_fallback = True
    requests.Session.send = send


def install():
    if not backup_key():
        return
    # The `anthropic` package sits on httpx in its older versions and on httpx2 in its newer ones.
    for patch in (lambda: _patch_httpx("httpx2"), lambda: _patch_httpx("httpx"), _patch_requests):
        try:
            patch()
        except Exception:
            pass  # the library is not in this environment, or has changed shape


try:
    install()
except Exception:
    pass
