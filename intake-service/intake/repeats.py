"""Agenda lines that say nothing new: repeats, replaced agenda versions, and the date an agenda belongs to.

Agendas copy the same task forward day after day ("(a) Discussion with ADB team on the second working draft
request for proposal ..."), only the "Day deliverable" changing; people also post a revised agenda for the
same day ("[Version 2]", "Revised ..."). Rayyan, 30 Nov 2026: a repeat is not a new line, and a later version
replaces the earlier one. Nothing is deleted: a line is hidden (transaction_updates.hidden_at), which takes it
off every page and out of the row's latest update; clearing hidden_at brings it back.

    repeat_body(db, row, person, at, body)  the line to add instead: body, "Day deliverable: ..." or None (add nothing)
    version_rank(file_name)                 1 for an agenda, 2 for "Revised ..." or "[Version 2]", 3 for "[Version 3]" ...
    replace_versions(db, files)             hide the row lines and drop the open hours of the agendas a later version replaced
    tidy(db, dry_run)                       apply all of it to what is already on the sheet
"""
import re
from datetime import datetime, timedelta

from . import hub
from .agenda import parse_file_name
from .db import in_list
from .log import log

DAY = ' Day deliverable: '
_CREATED = re.compile(r"^Row created from [^:]*'s agenda:\s*", re.I)
_LETTER = re.compile(r'^\s*\(?[a-z]\)\s*', re.I)
_VERSION = re.compile(r'\[\s*version\s*(\d+)\s*\]|\bv(\d+)\b', re.I)
LOOK_BACK = 10


def split_body(body):
    """(core, day deliverable) of an agenda line."""
    text = ' '.join(str(body or '').split())
    if text.lower().startswith('day deliverable:'):
        return '', text.split(':', 1)[1].strip()
    if DAY.lower() in text.lower():
        i = text.lower().index(DAY.lower())
        return text[:i].strip(), text[i + len(DAY):].strip()
    return text, ''


def norm(text):
    text = _LETTER.sub('', _CREATED.sub('', str(text or '')))
    return ' '.join(re.sub(r'[^\w]+', ' ', text.lower()).split())


def version_rank(file_name):
    m = _VERSION.search(str(file_name or ''))
    n = int(m.group(1) or m.group(2)) if m else 1
    _, _, variant = parse_file_name(file_name or '')
    return max(n, 2) if variant == 'revised' else n


def file_date(file_name):
    return parse_file_name(file_name or '')[1]


def _previous(db, row_id, person, at):
    filters = {'row_id': f'eq.{row_id}', 'source': 'eq.agenda', 'hidden_at': 'is.null'}
    if person:
        filters['author'] = f'eq.{person}'
    if at:
        filters['at'] = f'lt.{at}'
    return db.select('transaction_updates', filters, 'id,at,body', order='at.desc', limit=LOOK_BACK)


def repeat_body(db, row, person, at, body):
    """What to add for this agenda line given the person's earlier lines on the row:
    the body itself; only "Day deliverable: ..." when the task repeats but the day's deliverable is new;
    None when it says nothing new."""
    core, day = split_body(body)
    if not core or db.offline:
        return body
    earlier = _previous(db, row['id'], person, at)
    if not earlier:
        return body
    last_day = split_body(earlier[0]['body'])[1]
    last_full = next((split_body(u['body'])[0] for u in earlier if split_body(u['body'])[0]), '')
    if norm(core) != norm(last_full):
        return body
    if day and norm(day) != norm(last_day):
        return f'Day deliverable: {day}'
    return None


def hide(db, ids, reason):
    if ids:
        for start in range(0, len(ids), 100):
            db.patch('transaction_updates', {'id': in_list(ids[start:start + 100])},
                     {'hidden_at': hub.now_iso(), 'hidden_reason': reason})


def refresh_latest(db, row_ids):
    """A row's latest update is its newest line still showing."""
    for row_id in set(row_ids):
        newest = db.select('transaction_updates', {'row_id': f'eq.{row_id}', 'hidden_at': 'is.null'},
                           'body,at,source', order='at.desc,created_at.desc', limit=1)
        data = ({'latest_update': newest[0]['body'], 'latest_update_at': newest[0]['at']} if newest
                else {'latest_update': None, 'latest_update_at': None})
        db.patch('transaction_rows', {'id': f'eq.{row_id}'}, data)


def replace_versions(db, files, by):
    """The agendas in `files` were replaced by a later version (`by`): their row lines are hidden and
    their hours suggestions still open are dropped. Returns (lines hidden, hours dropped)."""
    if not files:
        return 0, 0
    lines = db.select('transaction_updates', {'source': 'eq.agenda', 'source_ref': in_list(files), 'hidden_at': 'is.null'},
                      'id,row_id')
    hide(db, [u['id'] for u in lines], f'replaced by a later version of the same agenda ({by})')
    refresh_latest(db, [u['row_id'] for u in lines])
    dropped = 0
    for f in files:
        open_hours = db.select('transaction_time_suggestions', {'source_ref': f'like.{f}#*', 'status': 'eq.open'}, 'id')
        if open_hours:
            db.patch('transaction_time_suggestions', {'id': in_list([h['id'] for h in open_hours])}, {'status': 'dropped'})
            dropped += len(open_hours)
    return len(lines), dropped


def same_day_agendas(db, person, day, name):
    """The other agendas (not Founder's Desk ones) the same person wrote for the same day, already read."""
    if not person or not day:
        return []
    out = []
    for a in db.select('intake_agendas', {'person_name': f'eq.{person}', 'agenda_date': f'eq.{day.isoformat()}'}, 'file_name'):
        f = a['file_name']
        if f != name and parse_file_name(f)[2] in ('agenda', 'revised'):
            out.append(f)
    return out


# ---------------------------------------------------------------------------
# What is already on the sheet
# ---------------------------------------------------------------------------

def tidy(db, dry_run=False):
    summary = {'dates_fixed': 0, 'versions_replaced': 0, 'version_lines_hidden': 0, 'hours_dropped': 0,
               'repeats_hidden': 0, 'repeats_shortened': 0}
    touched = set()

    # 1. The date in the file name is the agenda's date, whatever the document itself says.
    agendas = db.select('intake_agendas', {}, 'id,file_name,person_name,agenda_date')
    for a in agendas:
        fd = file_date(a['file_name'])
        if not fd or not a.get('agenda_date') or str(a['agenda_date'])[:10] == fd.isoformat():
            continue
        was = datetime.fromisoformat(str(a['agenda_date'])[:10]).date()
        shift = fd - was
        log('  date: %s was read as %s, is %s', a['file_name'], was, fd)
        summary['dates_fixed'] += 1
        a['agenda_date'] = fd.isoformat()
        if dry_run:
            continue
        db.patch('intake_agendas', {'id': f"eq.{a['id']}"}, {'agenda_date': fd.isoformat()})
        for u in db.select('transaction_updates', {'source': 'eq.agenda', 'source_ref': f"eq.{a['file_name']}"}, 'id,at,row_id'):
            at = datetime.fromisoformat(str(u['at']).replace('Z', '+00:00')) + timedelta(days=shift.days)
            db.patch('transaction_updates', {'id': f"eq.{u['id']}"}, {'at': at.isoformat()})
            touched.add(u['row_id'])

    # 2. A later version of the same person's agenda for the same day replaces the earlier ones.
    groups = {}
    for a in agendas:
        if parse_file_name(a['file_name'])[2] in ('agenda', 'revised') and a.get('person_name') and a.get('agenda_date'):
            groups.setdefault((a['person_name'], str(a['agenda_date'])[:10]), []).append(a['file_name'])
    for (person, day), files in groups.items():
        if len(set(files)) < 2:
            continue
        files = sorted(set(files), key=lambda f: (version_rank(f), f))
        keep, older = files[-1], files[:-1]
        log('  %s %s: %s replaces %s', person, day, keep, ', '.join(older))
        summary['versions_replaced'] += len(older)
        if not dry_run:
            hidden, dropped = replace_versions(db, older, keep)
            summary['version_lines_hidden'] += hidden
            summary['hours_dropped'] += dropped

    # 3. A line that repeats the person's previous line on the row says nothing new.
    lines = db.select('transaction_updates', {'source': 'eq.agenda', 'hidden_at': 'is.null'},
                      'id,row_id,at,author,author_id,body,source,source_ref,created_at', order='at.asc,created_at.asc')
    live = {r['id'] for r in hub.load_rows(db)}
    by_thread = {}
    for u in lines:
        if u['row_id'] in live:
            by_thread.setdefault((u['row_id'], u.get('author') or ''), []).append(u)
    for (row_id, author), thread in by_thread.items():
        last_full = last_day = ''
        for u in thread:
            core, day = split_body(u['body'])
            if not core:
                if day and norm(day) == norm(last_day):
                    summary['repeats_hidden'] += 1
                    if not dry_run:
                        hide(db, [u['id']], 'repeats the day deliverable of the line before')
                        touched.add(row_id)
                last_day = day or last_day
                continue
            if norm(core) == norm(last_full):
                if day and norm(day) != norm(last_day):
                    summary['repeats_shortened'] += 1
                    if not dry_run:
                        hide(db, [u['id']], 'repeats the task of the line before; replaced by its day deliverable')
                        db.insert('transaction_updates', {'row_id': row_id, 'at': u['at'], 'author': u.get('author'),
                                                          'author_id': u.get('author_id'), 'body': f'Day deliverable: {day}',
                                                          'source': 'agenda', 'source_ref': u.get('source_ref')})
                        touched.add(row_id)
                    last_day = day
                else:
                    summary['repeats_hidden'] += 1
                    if not dry_run:
                        hide(db, [u['id']], 'repeats the line before word for word')
                        touched.add(row_id)
                continue
            last_full, last_day = core, day
    if not dry_run:
        refresh_latest(db, touched)
    return summary
