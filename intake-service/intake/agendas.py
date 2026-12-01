"""agendas: read the daily agendas not yet seen and move the rows they describe.

A deliverable block becomes an update line on its row when both the transaction
and the deliverable are sure; otherwise it goes to the tray with the best guess.
Timesheet rows become time suggestions for the person to confirm.
"""
import os
import re
import tempfile
from datetime import datetime

from . import actions, config, hub, repeats, rowsort
from .agenda import parse_agenda, parse_file_name
from .db import in_list
from .log import log, warn
from .match import Matcher, name_key
from .projects import propose_project, ready_matcher


def run_agendas(db, folder=None, use_sharepoint=False, since=None, dry_run=False, rows_sheet=None, ai=None):
    """ai: let Claude sort the lines the plain matcher is not sure of (None: intake_settings.ai_sort_rows)."""
    # The YAML with the Hub's project names laid over it, after any project decisions made in the tray.
    matcher = ready_matcher(db, dry_run=dry_run)
    tz = config.tz()
    people = hub.People(db)
    settings = config.settings()['agendas']
    auto_create = bool(db.setting('auto_create_rows', False))
    rows = hub.rows_from_sheet(rows_sheet, matcher) if rows_sheet else hub.load_rows(db)
    seen_names, seen_hashes = _already_read(db)
    sorter = _sorter(db, ai)

    files = _files(folder, use_sharepoint, since, seen_names)
    run_id = hub.start_run(db, 'agendas')
    summary = {'files_seen': len(files), 'files_read': 0, 'files_failed': 0, 'files_skipped_dup': 0, 'blocks': 0,
               'internal_blocks': 0, 'matched': 0, 'unsure': 0, 'no_row': 0, 'created': 0, 'time_lines': 0,
               'time_trayed': 0, 'projects_proposed': 0, 'versions_replaced': 0, 'repeats_skipped': 0, 'sorted_lines': 0, 'sorted_parts': 0, 'ai_usd': 0.0,
               'unresolved_transactions': {}, 'matches': [], 'dry_run': dry_run}
    proposed = set()             # Transaction strings already put forward as a missing project in this run
    try:
        for path in files:
            name = os.path.basename(path)
            try:
                agenda = parse_agenda(path)
            except Exception as e:
                summary['files_failed'] += 1
                db.insert('intake_tray', {'kind': 'agenda_unreadable', 'payload': {'file': name, 'error': repr(e)}})
                warn('%s: unreadable: %r', name, e)
                continue
            # the date in the file name is the agenda's date: people copy old agendas and forget the date inside
            fd = repeats.file_date(name)
            if fd and agenda['agenda_date'] != fd:
                log('%s: the agenda inside says %s; the file name\'s %s is used', name, agenda['agenda_date'], fd)
                agenda['agenda_date'] = fd
            if agenda['sha256'] in seen_hashes:
                summary['files_skipped_dup'] += 1
                db.insert('intake_agendas', _agenda_record(agenda, people, matcher, 0, 0, 0))
                continue
            seen_hashes.add(agenda['sha256'])
            # a later version of the same person's agenda for the same day replaces the earlier ones
            if parse_file_name(name)[2] in ('agenda', 'revised'):
                others = repeats.same_day_agendas(db, matcher.person(agenda['person'] or '') or '', agenda['agenda_date'], name)
                if any(repeats.version_rank(o) > repeats.version_rank(name) for o in others):
                    log('%s: a later version of this agenda was already read; this one is left out', name)
                    summary['versions_replaced'] += 1
                    db.insert('intake_agendas', _agenda_record(agenda, people, matcher, 0, 0, 0))
                    continue
                if others:
                    hidden, dropped = repeats.replace_versions(db, others, name)
                    summary['versions_replaced'] += len(others)
                    log('%s replaces %s: %d line(s) hidden, %d open hour(s) dropped', name, ', '.join(others), hidden, dropped)
            counts = _one_agenda(db, agenda, rows, matcher, people, settings, auto_create, tz, summary, proposed, sorter)
            db.insert('intake_agendas', _agenda_record(agenda, people, matcher, *counts))
            summary['files_read'] += 1
        if sorter:
            summary['ai_usd'] = round(sorter.judge.usd, 4)
        hub.finish_run(db, run_id, True, _trim(summary))
    except Exception as e:
        hub.finish_run(db, run_id, False, _trim(summary), repr(e))
        raise
    return summary


def _already_read(db):
    names, hashes = set(), set()
    for a in db.select('intake_agendas', {}, 'file_name,sha256'):
        names.add(a['file_name'])
        hashes.add(a['sha256'])
    return names, hashes


def _files(folder, use_sharepoint, since, seen_names):
    """Local paths of the agenda files to read, newest last."""
    if use_sharepoint:
        from .graph import Graph
        g = Graph()
        rel = config.settings()['sharepoint']['agendas_folder']
        tmp = tempfile.mkdtemp(prefix='intake-agendas-')
        paths = []
        for item in g.children(rel):
            if not item['name'].lower().endswith('.docx') or item['name'] in seen_names or item['name'].startswith('~$'):
                continue
            if since and not _on_or_after(item['name'], since):
                continue
            data, _ = g.download(f'{rel}/{item["name"]}')
            local = os.path.join(tmp, item['name'])
            with open(local, 'wb') as fh:
                fh.write(data)
            paths.append(local)
        return sorted(paths, key=_sort_key)
    paths = []
    for name in os.listdir(folder):
        if not name.lower().endswith('.docx') or name.startswith('~$') or name in seen_names:
            continue
        if since and not _on_or_after(name, since):
            continue
        paths.append(os.path.join(folder, name))
    return sorted(paths, key=_sort_key)


def _on_or_after(name, since):
    _, d, _ = parse_file_name(name)
    return d is None or d >= since


def _sort_key(path):
    _, d, _ = parse_file_name(os.path.basename(path))
    # an original before its "Revised" / "[Version 2]", whatever the names' alphabetical order
    return (d or datetime.min.date(), repeats.version_rank(os.path.basename(path)), os.path.basename(path))


def _agenda_record(agenda, people, matcher, matched, trayed, time_lines):
    person = matcher.person(agenda['person'] or '') or ''
    return {'file_name': agenda['file_name'], 'person_name': person, 'person_id': people.id_for(person),
            'agenda_date': agenda['agenda_date'].isoformat() if agenda['agenda_date'] else None,
            'timesheet_date': agenda['timesheet_date'].isoformat() if agenda['timesheet_date'] else None,
            'sha256': agenda['sha256'], 'blocks': len(agenda['blocks']), 'matched': matched,
            'trayed': trayed, 'time_lines': time_lines}


def _propose(db, matcher, transaction, name, person, day, summary, proposed):
    """A Transaction string nothing answers to may be a project the Hub lacks: one tray item per
    name (projects.propose_project), and each distinct string is put forward once per run."""
    key = name_key(transaction)
    if not key or key in proposed:
        return
    proposed.add(key)
    done = propose_project(db, matcher, name=transaction, source='agenda',
                           seen={'where': name, 'person': person, 'date': day.isoformat() if day else None})
    if done.get('action') in ('proposed', 'updated', 'created'):
        summary['projects_proposed'] += 1


class _Sorter:
    """Claude's judge for the lines the matcher cannot settle, with the rows' recent lines cached for the run."""

    def __init__(self, db, judge):
        self.db, self.judge, self._lines = db, judge, {}

    def updates(self, rows):
        missing = [r['id'] for r in rows if r['id'] not in self._lines]
        if missing and not self.db.offline:
            got = hub.updates_for(self.db, missing)
            for rid in missing:
                self._lines[rid] = list(reversed(got.get(rid) or []))       # newest first
        return {r['id']: self._lines.get(r['id'], []) for r in rows}


def _sorter(db, ai):
    if ai is None:
        ai = bool(db.setting('ai_sort_rows', False))
    if not ai:
        return None
    from .judge import Judge
    judge = Judge(db)
    if not judge.ready:
        warn('Claude is not available (no key or no package): lines are matched without it')
        return None
    return _Sorter(db, judge)


def _project_label(entry):
    pairs = (entry or {}).get('pairs') or []
    return ' · '.join(p for p in pairs[0] if p) if pairs else (entry or {}).get('name') or ''


def _one_agenda(db, agenda, rows, matcher, people, settings, auto_create, tz, summary, proposed=None, sorter=None):
    proposed = set() if proposed is None else proposed
    name = agenda['file_name']
    person = matcher.person(agenda['person'] or '') or (agenda['person'] or '')
    person_id = people.id_for(person)
    day = agenda['agenda_date']
    at = datetime(day.year, day.month, day.day, settings['update_hour'], 0, tzinfo=tz) if day else None
    matched = trayed = 0
    for block in agenda['blocks']:
        if matcher.is_internal(block['transaction']) or matcher.is_internal(block['complete']):
            summary['internal_blocks'] += 1
            continue
        summary['blocks'] += 1
        entry, t_score = matcher.resolve_transaction(block['transaction'])
        candidates = matcher.candidate_rows(rows, entry) if entry else []
        row, d_score, ranked = matcher.match_row([block['complete'], block['day'], block['scope']], candidates, block['transaction'])
        grade = matcher.grade(t_score, d_score) if row else ('none' if entry is None or t_score < matcher.th['transaction_high'] else 'no_row')
        known = entry is not None and t_score >= matcher.th['transaction_high']
        if entry is None:
            summary['unresolved_transactions'][block['transaction']] = summary['unresolved_transactions'].get(block['transaction'], 0) + 1
            _propose(db, matcher, block['transaction'], name, person, day, summary, proposed)
        # code and transaction_known tell the tray whether accepting this line should also teach the
        # Hub the name (a project_names row), so the same string is never asked about again
        payload = {'person': person, 'person_id': person_id, 'transaction': block['transaction'],
                   'deliverable': block['complete'], 'day_deliverable': block['day'], 'scope': block['scope'],
                   'file': name, 'date': day.isoformat() if day else None,
                   'code': entry['code'] if entry else None, 'transaction_known': known}
        record = {'file': name, 'person': person, 'date': payload['date'], 'transaction': block['transaction'],
                  'code': entry['code'] if entry else None, 'transaction_score': round(t_score, 3),
                  'complete': block['complete'], 'day': block['day'], 'row_id': row['id'] if row else None,
                  'row_deliverable': row['deliverable'] if row else None, 'deliverable_score': round(d_score, 3),
                  'result': grade}
        if sorter and known and candidates is not None and (grade != 'high' or rowsort.needs_sorting(block)):
            done = _sort_block(db, sorter, block, entry, candidates, rows, ranked, payload, person, person_id, at,
                               name, settings, auto_create, matcher, summary, record)
            if done is not None:
                matched += done[0]
                trayed += done[1]
                summary['matches'].append(record)
                continue
        if grade == 'high':
            _apply_block(db, row, block, person, person_id, at, name, settings)
            summary['matched'] += 1
            matched += 1
        elif grade == 'unsure':
            db.insert('intake_tray', {'kind': 'agenda_line_unsure', 'payload': payload,
                                      'guess': {'row_id': row['id'], 'confidence': f'{d_score:.2f}',
                                                'row_deliverable': row['deliverable'],
                                                'others': [{'row_id': r['id'], 'deliverable': r['deliverable'], 'confidence': f'{s:.2f}'}
                                                           for s, r in ranked[1:]]}})
            summary['unsure'] += 1
            trayed += 1
        else:
            new_row = _new_row(entry, block, person, matcher)
            # a meeting or a nameless "The Note" is never made a row without a person (Claude, above, places it)
            if (auto_create and entry is not None and t_score >= matcher.th['transaction_high'] and not db.offline
                    and not rowsort.needs_sorting({'complete': new_row['deliverable']})):
                created = _create_row(db, rows, new_row, block, person, person_id, at, name)
                record['row_id'], record['result'] = created['id'], 'created'
                summary['created'] += 1
                matched += 1
            else:
                db.insert('intake_tray', {'kind': 'agenda_line_no_row', 'payload': payload,
                                          'guess': {'new_row': new_row, 'confidence': f'{t_score:.2f}'}})
                summary['no_row'] += 1
                trayed += 1
        summary['matches'].append(record)
    time_lines = _time_rows(db, agenda, rows, matcher, person, person_id, summary, proposed)
    return matched, trayed, time_lines


def _sort_block(db, sorter, block, entry, candidates, rows, ranked, payload, person, person_id, at, name, settings,
                auto_create, matcher, summary, record):
    """Claude splits the line into its documents and puts each on its row, on a new row, or in Needs a look.
    Returns (matched, trayed), or None when Claude could not be asked (the plain matcher then decides)."""
    line = {'via': 'agenda', 'person': person, 'date': payload['date'], 'transaction': block['transaction'],
            'project': _project_label(entry), 'deliverable': block['complete'], 'day_deliverable': block['day'],
            'scope': block['scope'], 'status': block['status']}
    candidates = list(candidates)
    parts = rowsort.sort_line(sorter.judge, line, candidates, sorter.updates(candidates),
                              allow_new=auto_create and not db.offline)
    if not parts:
        return None
    summary['sorted_lines'] += 1
    record['result'], record['parts'] = 'sorted', []
    matched = trayed = 0
    for part in parts:
        summary['sorted_parts'] += 1
        sure = part['confidence'] == 'high'
        if sure and part['row']:
            # a split line's "Day deliverable" belongs to one of its parts, so it is not repeated on each
            _apply_text(db, part['row'], part['text'], block if len(parts) == 1 else dict(block, day=''),
                        person, person_id, at, name, settings)
            summary['matched'] += 1
            matched += 1
            outcome = f"row: {part['row']['deliverable']}"
        elif sure and part['new_name']:
            new_row = dict(_new_row(entry, block, person, matcher), deliverable=part['new_name'])
            created = _create_row(db, rows, new_row, {'scope': part['text'], 'complete': part['new_name']},
                                  person, person_id, at, name)
            candidates.append(rows[-1])
            summary['created'] += 1
            matched += 1
            outcome = f"new row: {part['new_name']}"
            part = dict(part, row=created)
        else:
            item = dict(payload, deliverable=part['document'] or payload['deliverable'], scope=part['text'],
                        ai={'why': part['why'], 'confidence': part['confidence'],
                            **({'new_name': part['new_name']} if part['new_name'] else {})})
            guess_row = part['row'] or (ranked[0][1] if ranked else None)
            if guess_row is not None:
                others = [{'row_id': r['id'], 'deliverable': r['deliverable'], 'confidence': f'{s:.2f}'}
                          for s, r in ranked if r['id'] != guess_row['id']][:2]
                db.insert('intake_tray', {'kind': 'agenda_line_unsure', 'payload': item,
                                          'guess': {'row_id': guess_row['id'], 'row_deliverable': guess_row['deliverable'],
                                                    'confidence': part['confidence'], 'others': others}})
                summary['unsure'] += 1
            else:
                draft = _new_row(entry, block, person, matcher)
                if part['new_name']:
                    draft['deliverable'] = part['new_name']
                db.insert('intake_tray', {'kind': 'agenda_line_no_row', 'payload': item,
                                          'guess': {'new_row': draft, 'confidence': part['confidence']}})
                summary['no_row'] += 1
            trayed += 1
            outcome = 'Needs a look' + (f" (maybe {part['row']['deliverable']})" if part['row'] else
                                        f" (maybe new: {part['new_name']})" if part['new_name'] else '')
        record['parts'].append({'document': part['document'], 'outcome': outcome, 'confidence': part['confidence']})
        log('  sorted %s / %s: %s -> %s [%s]', person, block['transaction'], part['document'], outcome, part['confidence'])
    return matched, trayed


def _apply_block(db, row, block, person, person_id, at, name, settings):
    _apply_text(db, row, block['scope'] or block['complete'], block, person, person_id, at, name, settings)


def _apply_text(db, row, text, block, person, person_id, at, name, settings):
    body = re.sub(r'\s+', ' ', text or block['complete'] or '').strip()
    day, complete = (block.get('day') or '').strip(), (block.get('complete') or '').strip()
    if day and complete and day.lower() != complete.lower() and day.lower() not in body.lower():
        body = f'{body} Day deliverable: {day}'
    # a task copied forward from the person's last agenda is not a new line: at most its new day deliverable
    body = repeats.repeat_body(db, row, person, at.isoformat() if at else None, body)
    if body is None:
        return
    status = (block.get('status') or '').lower()
    # the writer says the deliverable sits with them; the row's status is never changed from an agenda
    changes = {'currently_with': person} if any(phrase in status for phrase in settings['pending_with_me']) else None
    # the line and the move go through actions, so both are logged and a person can undo them
    actions.add_row_update(db, row, body, source='agenda', source_ref=name, at=at.isoformat() if at else None,
                           author=person, author_id=person_id, changes=changes,
                           detail={'from': person, 'via': 'agenda', 'file': name})


def _new_row(entry, block, person, matcher):
    if entry and entry.get('new_row'):
        client, project = entry['new_row']
    elif entry and entry['pairs']:
        client, project = entry['pairs'][0]
    else:
        client, project = block['transaction'], ''
    return {'client': client, 'project': project, 'deliverable': (block['complete'] or block['day']).strip(' .'),
            'team': [person] if person else [], 'matter_id': matcher.matter_for(client, project, block['complete'])}


def _create_row(db, rows, new_row, block, person, person_id, at, name, group=None):
    sort_order = max((r['sort_order'] for r in rows), default=0) + 1
    created = db.insert('transaction_rows', {
        'sort_order': sort_order, 'client': new_row['client'], 'project': new_row['project'],
        'deliverable': new_row['deliverable'], 'team': new_row['team'], 'currently_with': person,
        'status': 'In Progress', 'matter_id': new_row['matter_id'], 'updated_source': 'agenda', 'updated_by': person_id})[0]
    rows.append(dict(created, archived_at=None))
    body = re.sub(r'\s+', ' ', block['scope'] or block['complete']).strip()
    # the new row and its first line are one arrival: logged together, each of them undoable
    group = group or actions.new_group()
    detail = {'from': person, 'via': 'agenda', 'file': name}
    actions.record(db, 'row_created', 'agenda', f"{new_row['deliverable']} \u00b7 new row", source_ref=name,
                   detail=dict(detail, client=new_row['client'], project=new_row['project']), group_id=group,
                   matter_id=new_row['matter_id'], row_id=created['id'])
    actions.add_row_update(db, created, f"Row created from {person}'s agenda: {body}", source='agenda', source_ref=name,
                           at=at.isoformat() if at else None, author=person, author_id=person_id, detail=detail,
                           group_id=group)
    return created


def _time_rows(db, agenda, rows, matcher, person, person_id, summary, proposed=None):
    proposed = set() if proposed is None else proposed
    work_date = agenda['timesheet_date']
    count = 0
    suggestions = []
    for t in agenda['time_rows']:
        if matcher.is_internal(t['transaction']) or t['hours'] is None:
            continue
        date = t['date'] or work_date
        if not date:
            continue
        entry, t_score = matcher.resolve_transaction(t['transaction'])
        row, d_score = None, 0.0
        matter_id = None
        if entry and t_score >= matcher.th['transaction_high']:
            row, d_score, _ = matcher.match_row([t['narrative']], matcher.candidate_rows(rows, entry), t['transaction'])
            if row and d_score < matcher.th['deliverable_high']:
                row = None
            matter_id = row['matter_id'] if row else (entry.get('matter_id') if len({p for p in entry['pairs']}) <= 2 else None)
        source_ref = f'{agenda["file_name"]}#{t["index"]}'
        suggestions.append({'person_id': person_id, 'person_name': person, 'work_date': date.isoformat(),
                            'transaction': t['transaction'], 'narrative': t['narrative'] or t['transaction'],
                            'hours': t['hours'], 'billable_hours': t['billable'], 'ak_billable_hours': t.get('ak_billable'), 'row_id': row['id'] if row else None,
                            'matter_id': matter_id, 'source_ref': source_ref})
        count += 1
        if entry is None:
            summary['unresolved_transactions'][t['transaction']] = summary['unresolved_transactions'].get(t['transaction'], 0) + 1
            db.insert('intake_tray', {'kind': 'time_no_row', 'guess': None,
                                      'payload': {'person': person, 'person_id': person_id, 'date': date.isoformat(),
                                                  'hours': f'{t["hours"]:.1f}', 'transaction': t['transaction'],
                                                  'narrative': t['narrative'], 'file': agenda['file_name'],
                                                  'code': None, 'transaction_known': False}})
            _propose(db, matcher, t['transaction'], agenda['file_name'], person, date, summary, proposed)
            summary['time_trayed'] += 1
    if suggestions:
        db.upsert('transaction_time_suggestions', suggestions, on_conflict='source_ref')
    summary['time_lines'] += count
    return count


def _trim(summary):
    """The run record keeps the match list (the Agenda Log is built from it) but not more than it needs."""
    out = dict(summary)
    out['matches'] = summary['matches'][:2000]
    return out
