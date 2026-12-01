"""The monthly ADB (M-6) billing timesheet, from the Daily Agendas.

    python3 scripts/adb_timesheet/build.py --team team.json extract --agendas <folder> --month 2026-11 --out draft.json
    python3 scripts/adb_timesheet/build.py --team team.json render  --draft draft.json --sample <last month's .docx> --out <new .docx>

extract  reads every Daily Agenda in the folder and keeps the timesheet rows whose Transaction is ADB / M6:
         one entry per person per working day for the billing team, and one per day for Mr. Ali Asgher Khan,
         whose hours are the "AK Billable Hours" the associates record against the same work. The draft is a
         JSON file to read and edit (the narratives are the associates' own words until someone rewrites them).
render   copies last month's timesheet and replaces its rows, so the layout, fonts and colours are the firm's.

Nothing here writes to the Hub or to SharePoint.
"""
import argparse
import copy
import glob
import json
import os
import re
import sys
from datetime import date

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', '..', 'intake-service'))
from intake.agenda import parse_agenda, parse_file_name  # noqa: E402

ADB = re.compile(r'\bADB\b|\bM-?\s?6\b', re.I)
PARTNER = 'Mr. Ali Asgher Khan'
# Who is billed, as what and at what rate, comes from a file kept out of git (--team, default team.json beside
# the agendas): {"partner": {"designation": "...", "rate": 0}, "team": {"<name on the agenda>": {"name": "Mr. ...",
# "designation": "...", "rate": 0}}}. A rate of null is one still to be given.
TEAM = {}
PARTNER_ROLE = (None, None)


def load_team(path):
    global PARTNER_ROLE
    with open(path, encoding='utf8') as f:
        data = json.load(f)
    TEAM.clear()
    for agenda_name, m in data['team'].items():
        TEAM[agenda_name] = (m['name'], m.get('designation'), m.get('rate'))
    PARTNER_ROLE = (data['partner'].get('designation'), data['partner'].get('rate'))


def _member(name):
    first = str(name or '').split()[0].lower() if str(name or '').split() else ''
    return next((k for k in TEAM if k.split()[0].lower() == first), None)


def extract(folder, month, hours_from='hours', ak_rule='max'):
    year, mon = (int(x) for x in month.split('-'))
    entries, ak, seen, problems = [], {}, set(), []
    for path in sorted(glob.glob(os.path.join(folder, '*.docx'))):
        name = os.path.basename(path)
        if 'weekly' in name.lower() or name.startswith('~$'):
            continue
        try:
            agenda = parse_agenda(path)
        except Exception as e:
            problems.append(f'{name}: could not be read ({e})')
            continue
        person = _member(agenda.get('person') or (parse_file_name(name) or [''])[0])
        day = agenda.get('timesheet_date')
        for t in agenda.get('time_rows') or []:
            when = t.get('date') or day
            if not when or (when.year, when.month) != (year, mon) or not ADB.search(t.get('transaction') or ''):
                continue
            if t.get('ak_billable'):
                ak.setdefault(when, []).append({'hours': t['ak_billable'], 'from': name, 'narrative': t.get('narrative') or ''})
            if not person:
                continue
            key = (person, when, t.get('narrative'))
            if key in seen:                              # a revised agenda repeats the day
                continue
            seen.add(key)
            own = t.get(hours_from) if hours_from == 'billable' else t.get('hours')
            if hours_from == 'billable' and own is None:
                problems.append(f'{name}: no Billable Hours for "{t.get("transaction")}" ({t.get("hours")} hours worked)')
            entries.append({'date': when.isoformat(), 'person': person, 'hours': own, 'hours_worked': t.get('hours'),
                            'billable_on_agenda': t.get('billable'), 'narrative': t.get('narrative') or '', 'from': name})
    for when, items in sorted(ak.items()):
        hours = max(i['hours'] for i in items) if ak_rule == 'max' else sum(i['hours'] for i in items)
        entries.append({'date': when.isoformat(), 'person': PARTNER, 'hours': hours,
                        'narrative': '', 'recorded_by': items, 'from': '; '.join(sorted({i['from'] for i in items}))})
    order = list(TEAM) + [PARTNER]
    entries.sort(key=lambda e: (e['date'], order.index(e['person'])))
    return {'month': month, 'hours_from': hours_from, 'ak_rule': ak_rule, 'entries': entries, 'problems': problems}


def _who(person):
    if person == PARTNER:
        return (PARTNER,) + PARTNER_ROLE
    return TEAM[person]


def _set(cell, text):
    """Puts text in a cell and keeps the look of what was there: the first run's formatting, one paragraph per line."""
    lines = str(text).split('\n')
    first = cell.paragraphs[0]
    for extra in cell.paragraphs[1:]:
        extra._p.getparent().remove(extra._p)
    model = copy.deepcopy(first._p)
    for i, line in enumerate(lines):
        p = first._p if i == 0 else copy.deepcopy(model)
        if i:
            cell._tc.append(p)
        runs = [r for r in p.iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}r')]
        for r in runs[1:]:
            r.getparent().remove(r)
        if runs:
            for t in list(runs[0].iter('{http://schemas.openxmlformats.org/wordprocessingml/2006/main}t')):
                t.text = line
                t.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
                break


def _cells(row):
    out, seen = [], set()
    for c in row.cells:
        if id(c._tc) not in seen:
            seen.add(id(c._tc))
            out.append(c)
    return out


def render(draft, sample, out):
    import docx
    doc = docx.Document(sample)
    month = date(*(int(x) for x in draft['month'].split('-')), 1)
    table = doc.tables[0]
    rows = list(table.rows)
    title, model, total = rows[0], rows[2], rows[-1]
    for p in doc.paragraphs:
        if 'Timesheet For' in p.text and p.runs:
            p.runs[0].text = f'Timesheet For M-6 {month:%B} - ADB'
            for r in p.runs[1:]:
                r.text = ''
    _set(_cells(title)[0], f'M-6 Sukkur–Hyderabad Motorway Timesheet\nFor The Month Of {month:%B %Y}')
    for r in rows[3:-1]:
        r._tr.getparent().remove(r._tr)
    entries = [e for e in draft['entries'] if e.get('hours')]
    hours = bill = 0.0
    missing = set()
    for i, e in enumerate(entries, 1):
        name, role, rate = _who(e['person'])
        if rate is None:
            missing.add(name)
        tr = model._tr if i == 1 else copy.deepcopy(model._tr)
        if i > 1:
            total._tr.addprevious(tr)
        row = docx.table._Row(tr, table)
        amount = (rate or 0) * float(e['hours'])
        hours += float(e['hours'])
        bill += amount
        values = [str(i), f"{date.fromisoformat(e['date']):%B %d, %Y}", name, role or '[designation]',
                  e.get('text') or e.get('narrative') or '', f"{float(e['hours']):.1f}" if float(e['hours']) * 2 % 1 == 0 else f"{float(e['hours']):g}",
                  f'USD {rate}/hr' if rate else '[rate]', (f'USD {amount:,.0f}' if amount == int(amount) else f'USD {amount:,.2f}') if rate else '[rate]']
        for cell, value in zip(_cells(row), values):
            _set(cell, value)
    people = []
    for e in entries:
        name = _who(e['person'])[0]
        if name not in people:
            people.append(name)
    people.sort(key=lambda n: n != PARTNER)
    label = 'Total Billable Hours Of ' + (', '.join(people[:-1]) + ' & ' + people[-1] if len(people) > 1 else (people or [''])[0])
    cells = _cells(total)
    _set(cells[0], label)
    _set(cells[1], f'{hours:.1f}' if round(hours * 10) == round(hours * 10, 6) else f'{hours:.2f}')
    _set(cells[2], f'USD {bill:,.0f}')
    doc.save(out)
    return {'rows': len(entries), 'hours': hours, 'bill': bill, 'no_rate': sorted(missing)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--team', required=True)
    sub = ap.add_subparsers(dest='cmd', required=True)
    a = sub.add_parser('extract')
    a.add_argument('--agendas', required=True)
    a.add_argument('--month', required=True)
    a.add_argument('--out', required=True)
    a.add_argument('--hours-from', choices=['hours', 'billable'], default='hours')
    a.add_argument('--ak-rule', choices=['max', 'sum'], default='max')
    b = sub.add_parser('render')
    b.add_argument('--draft', required=True)
    b.add_argument('--sample', required=True)
    b.add_argument('--out', required=True)
    args = ap.parse_args()
    load_team(args.team)
    if args.cmd == 'extract':
        draft = extract(args.agendas, args.month, args.hours_from, args.ak_rule)
        with open(args.out, 'w', encoding='utf8') as f:
            json.dump(draft, f, indent=1, ensure_ascii=False)
        per = {}
        for e in draft['entries']:
            p = per.setdefault(e['person'], [0, 0.0, set()])
            p[0] += 1
            p[1] += float(e['hours'] or 0)
            p[2].add(e['date'])
        for person, (n, h, days) in per.items():
            print(f'{person:<22} {n:>3} rows  {h:>6.1f} hours  days: {" ".join(sorted(d[8:] for d in days))}')
        for p in draft['problems']:
            print('  !', p)
    else:
        with open(args.draft, encoding='utf8') as f:
            print(render(json.load(f), args.sample, args.out))


if __name__ == '__main__':
    main()
