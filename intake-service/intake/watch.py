"""The hourly check: is every part of the intake still doing its job? (audit, 30 Nov 2026)

    python -m intake watch [--dry-run]

Until now a part that stopped looked like a quiet day: the WhatsApp reader was unlinked for four weeks and
nobody knew. This writes one row to intake_health each hour: ok, or the plain-language problems found.
The Transactions page shows them to everyone as a strip, and shows its own warning when this check itself
has not run. It reads only; it restarts nothing.

Checks: each job ran recently; mail cursors are moving; something arrived from WhatsApp on a working day
(chat text or a document: a silent day means a phone has lost its link); enough daily agendas by late
morning; documents the readers gave up on in the last day; documents the Hub could not file; Claude
spending against the caps; disk space.
"""
import glob
import json
import os
import shutil
from datetime import datetime, timedelta, timezone

from . import config, hub, usage
from .log import log

CHAT_DIR = os.environ.get('FILER_CHAT_DIR', '/opt/whatsapp-filer/state/chat')
SET_ASIDE = os.environ.get('FILER_SET_ASIDE', '/opt/whatsapp-filer/state/set_aside.jsonl')
# how long each job may go without a finished run before it is called stopped
MAX_AGE = {'agendas': timedelta(hours=26), 'documents': timedelta(minutes=45), 'tray': timedelta(hours=2, minutes=30),
           'chats': timedelta(hours=26)}
MAIL_MAX_AGE = timedelta(minutes=60)
QUIET_WHATSAPP = timedelta(hours=20)
MIN_AGENDAS, AGENDA_HOUR = 3, 11          # by 11:00 Pakistan time on a working day
SPEND_WARN = 0.7


def _parse(text):
    try:
        return datetime.fromisoformat(str(text).replace('Z', '+00:00'))
    except (TypeError, ValueError):
        return None


def _ago(delta):
    hours = delta.total_seconds() / 3600
    return f'{int(hours * 60)} minutes' if hours < 2 else (f'{int(hours)} hours' if hours < 48 else f'{int(hours / 24)} days')


def _working_day(day):
    return day.weekday() < 5              # Monday to Friday


def _last_working_moment(now_local):
    """The most recent moment inside a working day, for judging silence across a weekend."""
    t = now_local
    while not _working_day(t.date()):
        t = (t - timedelta(days=1)).replace(hour=23, minute=59)
    return t


def newest_whatsapp(chat_dir=None):
    """When the newest kept chat message was sent (the readers write one file per message)."""
    newest = None
    days = sorted(glob.glob(os.path.join(chat_dir or CHAT_DIR, '*')))[-3:]
    for day in days:
        for path in glob.glob(os.path.join(day, '*.json')):
            try:
                with open(path, encoding='utf8') as fh:
                    sent = _parse(json.load(fh).get('sent'))
            except (OSError, ValueError):
                continue
            if sent and (newest is None or sent > newest):
                newest = sent
    return newest


def given_up_lately(path=None, now=None, within=timedelta(hours=24)):
    now = now or datetime.now(timezone.utc)
    count = 0
    try:
        with open(path or SET_ASIDE, encoding='utf8') as fh:
            for line in fh:
                try:
                    at = _parse(json.loads(line).get('at'))
                except ValueError:
                    continue
                if at and now - at <= within:
                    count += 1
    except OSError:
        pass
    return count


def check(db, now=None, chat_dir=None, set_aside=None, disk_path='/'):
    """The list of problems, each one plain sentence. Empty means all is well."""
    now = now or datetime.now(timezone.utc)
    local = now.astimezone(config.tz())
    problems = []

    for kind, limit in MAX_AGE.items():
        if kind == 'chats' and not db.setting('chats_enabled', False):
            continue
        if kind == 'tray' and not db.setting('tray_helper_enabled', False):
            continue
        runs = db.select('intake_runs', {'kind': f'eq.{kind}', 'ok': 'eq.true'}, 'finished_at', order='finished_at.desc', limit=1)
        last = _parse(runs[0]['finished_at']) if runs else None
        if last is None or now - last > limit:
            names = {'agendas': 'The daily agendas have', 'documents': 'Document filing has', 'tray': 'The Needs a look helper has',
                     'chats': 'The WhatsApp chat reading has'}
            problems.append(f"{names[kind]} not run for {_ago(now - last) if last else 'a long time'}.")
        failed = db.select('intake_runs', {'kind': f'eq.{kind}', 'ok': 'eq.false'}, 'started_at', order='started_at.desc', limit=1)
        bad = _parse(failed[0]['started_at']) if failed else None
        if bad and now - bad <= timedelta(hours=24) and (last is None or bad > last):
            problems.append(f'The last {kind} run failed.')

    if db.setting('mail_enabled', False):
        state = db.select('intake_mail_state', {}, 'updated_at', order='updated_at.desc', limit=1)
        moved = _parse(state[0]['updated_at']) if state else None
        if moved is None or now - moved > MAIL_MAX_AGE:
            problems.append(f"No mailbox has been read for {_ago(now - moved) if moved else 'a long time'}.")

    newest = newest_whatsapp(chat_dir)
    reference = _last_working_moment(local).astimezone(timezone.utc)
    if newest is None or reference - newest > QUIET_WHATSAPP:
        problems.append('Nothing has arrived from the WhatsApp groups since '
                        + (f'{newest.astimezone(config.tz()):%A %d %B, %H:%M}' if newest else 'the check began')
                        + '. A phone has probably lost its link.')

    if _working_day(local.date()) and local.hour >= AGENDA_HOUR:
        today = db.select('intake_agendas', {'agenda_date': f'eq.{local.date().isoformat()}'}, 'person_name')
        people = {a.get('person_name') for a in today if a.get('person_name')}
        if len(people) < MIN_AGENDAS:
            problems.append(f"Only {len(people)} daily agenda{'s' if len(people) != 1 else ''} arrived for today.")

    gone = given_up_lately(set_aside, now)
    if gone:
        problems.append(f"{gone} WhatsApp document{'s' if gone != 1 else ''} could not be fetched in the last day and need{'s' if gone == 1 else ''} posting again.")
    stuck = db.select('intake_documents', {'outcome': 'eq.error'}, 'id')
    if stuck:
        problems.append(f"{len(stuck)} document{'s' if len(stuck) != 1 else ''} could not be filed into the Hub.")

    spent = usage.spent(db, now)
    if spent['monthly_usd'] and spent['usd_month'] >= SPEND_WARN * spent['monthly_usd']:
        problems.append(f"Claude spending is at ${spent['usd_month']:.2f} of this month's ${spent['monthly_usd']:.0f} limit; reading stops at the limit.")
    if spent['daily_calls'] and spent['calls_today'] >= 0.9 * spent['daily_calls']:
        problems.append("Today's limit on Claude reads is nearly used up; reading pauses until tomorrow.")

    try:
        if disk_path is None:
            raise OSError('not checked')
        disk = shutil.disk_usage(disk_path)
        if disk.used / disk.total > 0.85:
            problems.append(f'The server disk is {disk.used * 100 // disk.total}% full.')
    except OSError:
        pass
    return problems


def run_watch(db, dry_run=False, **kw):
    problems = check(db, **kw)
    for p in problems:
        log('  problem: %s', p)
    log('watch: %s', 'all is well' if not problems else f'{len(problems)} problem(s)')
    if not dry_run:
        db.insert('intake_health', {'checked_at': hub.now_iso(), 'ok': not problems, 'problems': problems})
    return problems
