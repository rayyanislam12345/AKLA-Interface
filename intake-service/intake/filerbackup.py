"""A nightly copy of the WhatsApp Filer's record into the Hub's database (audit, 30 Nov 2026).

    python -m intake filer-backup [--dry-run]

The Filer's filed.sqlite on the VM is the only record of what was filed where; without it a rebuilt Filer would
file everything again. Every row is copied whole into public.filer_record_backup (service role only), new and
changed rows only. Phone numbers in the sender and chat text are masked first: none are kept in the Hub.
"""
import re
import sqlite3

from . import hub
from .filer import DEFAULT_PATH
from .log import log

_NUMBER = re.compile(r'\+?\d[\d\s\-]{7,}\d')
BATCH = 200


def mask(value):
    return _NUMBER.sub('<number>', value) if isinstance(value, str) else value


def read_all(path):
    conn = sqlite3.connect(f'file:{path}?mode=ro', uri=True, timeout=10)
    try:
        conn.row_factory = sqlite3.Row
        return [dict(r) for r in conn.execute('SELECT * FROM files ORDER BY id')]
    finally:
        conn.close()


def run_backup(db, path=None, dry_run=False):
    import os
    rows = read_all(path or os.environ.get('FILER_DB') or DEFAULT_PATH)
    known = {int(r['filer_id']): r.get('action') for r in db.select('filer_record_backup', {}, 'filer_id,action')}
    fresh = [r for r in rows if int(r['id']) not in known or known[int(r['id'])] != r.get('action')]
    run_id = None if dry_run else hub.start_run(db, 'filer_backup')
    for start in range(0, len(fresh), BATCH):
        chunk = [{'filer_id': r['id'], 'action': r.get('action'), 'sha256': r.get('sha256'), 'filed_name': r.get('filed_name'),
                  'folder': r.get('folder'), 'created': r.get('created'), 'data': {k: mask(v) for k, v in r.items()},
                  'backed_up_at': hub.now_iso()} for r in fresh[start:start + BATCH]]
        db.upsert('filer_record_backup', chunk, on_conflict='filer_id')
    summary = {'rows': len(rows), 'copied': len(fresh), 'dry_run': dry_run}
    if run_id:
        hub.finish_run(db, run_id, True, summary)
    else:
        log('filer backup (dry run): %s', summary)
    return summary
