"""The one Claude call the sorting jobs share: the agenda rows (rowsort) and the Needs a look helper (tray_helper).

    judge = Judge(db)                          # None-safe: judge.ready is False without a key or the package
    answer, usd = judge.ask(system, user, schema)

`answer` is the parsed JSON the schema describes, or None (an API error, a refusal, a cut-off or an
unparsable answer: the caller then does what it did before there was a judge). Every call is counted
against the intake's own caps (intake/usage.py) before it is made and after it returns, so the sorting
can never spend more than the mail reader and the rest of the intake are allowed together.

The model is intake_settings.ai_model (default Claude Opus 5.5, effort medium, adaptive thinking).
A request Claude declines on safety grounds is re-run on the fallback model the API chooses
(server-side fallbacks); if that declines too, the answer is None. Nothing here logs a prompt.
"""
import json

from . import config, usage
from .log import warn

DEFAULT_MODEL = 'claude-opus-5-5'
EFFORT = 'medium'
MAX_TOKENS = 16000
FALLBACK_BETA = 'server-side-fallback-2026-07-01'


def _get(obj, name, default=None):
    return obj.get(name, default) if isinstance(obj, dict) else getattr(obj, name, default)


class Judge:
    def __init__(self, db, *, client=None, model=None):
        self.db = db
        self.model = model or (db.setting('ai_model', DEFAULT_MODEL) if db is not None else DEFAULT_MODEL) or DEFAULT_MODEL
        self._client = client
        self.calls = 0
        self.usd = 0.0
        self.failures = 0
        self.capped = False
        self._warned = False

    def _anthropic(self):
        if self._client is None:
            import anthropic          # only here: the rest of the intake runs without the package
            key = config.env().get('ANTHROPIC_API_KEY')
            self._client = anthropic.Anthropic(api_key=key, timeout=180.0) if key else anthropic.Anthropic(timeout=180.0)
        return self._client

    @property
    def ready(self):
        try:
            self._anthropic()
            return True
        except Exception:
            return False

    def ask(self, system, user, schema):
        """(answer dict or None, usd). `system` is frozen per job so it caches; `user` carries the case."""
        if self.db is not None and not getattr(self.db, 'offline', False) and not usage.allowed(self.db):
            self.capped = True
            return None, 0.0
        try:
            client = self._anthropic()
            response = client.beta.messages.create(
                model=self.model,
                max_tokens=MAX_TOKENS,
                betas=[FALLBACK_BETA],
                extra_body={'fallbacks': 'default'},
                system=[{'type': 'text', 'text': system, 'cache_control': {'type': 'ephemeral'}}],
                output_config={'effort': EFFORT, 'format': {'type': 'json_schema', 'schema': schema}},
                messages=[{'role': 'user', 'content': user}],
            )
        except Exception as e:        # the SDK has already retried what can be retried
            return self._failed('api', e)
        usd = usage.cost_usd(_get(response, 'model') or self.model, _get(response, 'usage'))
        self.calls += 1
        self.usd = round(self.usd + usd, 6)
        if self.db is not None and not getattr(self.db, 'dry_run', False) and not getattr(self.db, 'offline', False):
            usage.add(self.db, usd)
        stop = _get(response, 'stop_reason')
        if stop in ('refusal', 'max_tokens'):
            return self._failed(stop, usd=usd)
        # thinking blocks come first: read by type, never by position
        text = ''.join(_get(b, 'text') or '' for b in (_get(response, 'content') or []) if _get(b, 'type') == 'text')
        try:
            answer = json.loads(text)
        except (ValueError, TypeError):
            return self._failed('unparsable', usd=usd)
        return (answer if isinstance(answer, dict) else None), usd

    def _failed(self, kind, error=None, usd=0.0):
        self.failures += 1
        if kind != 'api' or not self._warned:
            # the kind and the error's class only: never the prompt, never the error's own text
            warn('Claude sorting call failed (%s%s)', kind, f': {type(error).__name__}' if error is not None else '')
            self._warned = self._warned or kind == 'api'
        return None, usd
