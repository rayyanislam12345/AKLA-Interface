"""The hourly check (intake/watch.py): a stopped part is said in plain words."""
import json
import os
import tempfile
import unittest
from datetime import datetime, timezone

from intake import watch
from test_names import FakeDb

NOW = datetime(2026, 12, 1, 8, 0, tzinfo=timezone.utc)          # Tuesday 13:00 in Pakistan


def db(**over):
    runs = [{'kind': k, 'ok': True, 'finished_at': '2026-12-01T07:50:00+00:00', 'started_at': '2026-12-01T07:49:00+00:00'}
            for k in ('agendas', 'documents', 'tray', 'chats')]
    tables = dict(
        intake_runs=runs, intake_health=[],
        intake_settings=[{'key': 'chats_enabled', 'value': True}, {'key': 'tray_helper_enabled', 'value': True},
                         {'key': 'mail_enabled', 'value': True}],
        intake_mail_state=[{'updated_at': '2026-12-01T07:55:00+00:00'}],
        intake_agendas=[{'agenda_date': '2026-12-01', 'person_name': n} for n in ('A', 'B', 'C')],
        intake_documents=[], intake_usage=[])
    tables.update(over)
    return FakeDb(**tables)


class WatchTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        os.makedirs(os.path.join(self.dir, '2026-12-01'))
        with open(os.path.join(self.dir, '2026-12-01', 'm.json'), 'w') as fh:
            json.dump({'sent': '2026-12-01T06:30:00Z'}, fh)
        self.aside = os.path.join(self.dir, 'set_aside.jsonl')

    def check(self, d, chat_dir=None):
        return watch.check(d, now=NOW, chat_dir=chat_dir or self.dir, set_aside=self.aside, disk_path=None)

    def test_all_well_says_nothing_and_is_recorded(self):
        d = db()
        self.assertEqual(self.check(d), [])
        watch.run_watch(d, now=NOW, chat_dir=self.dir, set_aside=self.aside, disk_path=None)
        self.assertEqual((d.rows('intake_health')[0]['ok'], d.rows('intake_health')[0]['problems']), (True, []))

    def test_a_silent_whatsapp_a_stopped_job_and_missing_agendas_are_each_said(self):
        empty = tempfile.mkdtemp()
        d = db(intake_agendas=[{'agenda_date': '2026-12-01', 'person_name': 'A'}])
        d.tables['intake_runs'][1]['finished_at'] = '2026-12-01T05:00:00+00:00'      # documents: three hours ago
        problems = ' '.join(self.check(d, chat_dir=empty))
        self.assertIn('Nothing has arrived from the WhatsApp groups', problems)
        self.assertIn('Document filing has not run', problems)
        self.assertIn('Only 1 daily agenda arrived', problems)

    def test_documents_given_up_on_and_spending_near_the_cap(self):
        with open(self.aside, 'w') as fh:
            fh.write(json.dumps({'at': '2026-12-01T03:00:00.000Z', 'file': 'x'}) + '\n' + json.dumps({'at': '2026-11-01T03:00:00.000Z'}) + '\n')
        d = db(intake_usage=[{'day': '2026-12-01', 'calls': 5, 'usd': 20}])
        problems = ' '.join(self.check(d))
        self.assertIn('1 WhatsApp document could not be fetched', problems)
        self.assertIn('$20.00 of this month', problems)
