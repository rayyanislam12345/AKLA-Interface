"""The nightly copy of the Filer's record (intake/filerbackup.py)."""
import os
import sqlite3
import tempfile
import unittest

from intake import filerbackup
from test_names import FakeDb


class FilerBackupTest(unittest.TestCase):
    def test_new_and_changed_rows_are_copied_once_with_numbers_masked(self):
        path = os.path.join(tempfile.mkdtemp(), 'filed.sqlite')
        c = sqlite3.connect(path)
        c.execute('create table files (id integer primary key, action text, sha256 text, filed_name text, folder text, created text, sender text)')
        c.execute("insert into files values (1,'filed','aa','A.docx','Inbox','2026-11-01','Usama (923001234567)')")
        c.execute("insert into files values (2,'review','bb','B.docx',null,'2026-11-02','Ahmed')")
        c.commit(); c.close()
        db = FakeDb(filer_record_backup=[], intake_runs=[])
        self.assertEqual(filerbackup.run_backup(db, path=path)['copied'], 2)
        kept = {r['filer_id']: r for r in db.rows('filer_record_backup')}
        self.assertEqual(kept[1]['data']['sender'], 'Usama (<number>)')
        self.assertEqual(filerbackup.run_backup(db, path=path)['copied'], 0)
        c = sqlite3.connect(path); c.execute("update files set action='filed' where id=2"); c.commit(); c.close()
        self.assertEqual(filerbackup.run_backup(db, path=path)['copied'], 1)
