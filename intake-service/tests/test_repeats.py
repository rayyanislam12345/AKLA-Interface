"""Repeated agenda lines, replaced agenda versions and agenda dates (intake/repeats.py and the agendas)."""
import os
import tempfile
import unittest

from helpers import write_docx
from intake import repeats
from intake.agendas import run_agendas
from test_agendas_actions import HEAD, TAIL, block, hub

TASK = '(a) Discussion with ADB team on the second working draft request for proposal (the Finalised RFP).'


def head(day):
    return ['Daily Agenda', f'Date: {day}', 'Associate: Test Person', 'Deliverables']


def tail(day):
    return ['Daily Timesheet', f'Date: {day}', 'Associate: Test Person']


class HelpersTest(unittest.TestCase):
    def test_split_norm_and_versions(self):
        self.assertEqual(repeats.split_body('Work. Day deliverable: The RFP.'), ('Work.', 'The RFP.'))
        self.assertEqual(repeats.split_body('Day deliverable: The RFP.'), ('', 'The RFP.'))
        self.assertEqual(repeats.norm("Row created from A's agenda: (a) The RFP."), repeats.norm('The RFP'))
        self.assertEqual(repeats.version_rank('Daily Agenda - X [November 25, 2026].docx'), 1)
        self.assertEqual(repeats.version_rank('Daily Agenda - X [November 25, 2026] [Version 2].docx'), 2)
        self.assertEqual(repeats.version_rank('Revised Daily Agenda - X [November 18, 2026].docx'), 2)


class AgendaRepeatsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.db = hub()

    def agenda(self, name, day, lines):
        write_docx(os.path.join(self.tmp, name), head(day) + lines + tail(day))

    def lines(self):
        return [(u['at'][:10], u['body']) for u in sorted(self.db.rows('transaction_updates'), key=lambda u: u['at'])
                if not u.get('hidden_at')]

    def test_a_task_copied_forward_adds_only_its_new_day_deliverable_or_nothing(self):
        rfp = 'The Finalised M6 Concession Agreement.'
        self.agenda('Daily Agenda - Test Person [November 24, 2026].docx', 'November 24, 2026', block('ADB – M6', rfp, scope=TASK))
        self.agenda('Daily Agenda - Test Person [November 25, 2026].docx', 'November 25, 2026', block('ADB – M6', rfp, scope=TASK))
        self.agenda('Daily Agenda - Test Person [November 26, 2026].docx', 'November 26, 2026',
                    ['Transaction: ADB – M6', f'Scope of Task: {TASK}', f'Complete Deliverable: {rfp}',
                     'Day Deliverable: Make amendments to the draft.', 'Current Deliverable Status: In progress.'])
        run_agendas(self.db, folder=self.tmp, ai=False)
        self.assertEqual(self.lines(), [('2026-11-24', TASK), ('2026-11-26', 'Day deliverable: Make amendments to the draft.')])

    def test_a_later_version_replaces_the_earlier_whatever_order_the_names_sort_in(self):
        self.agenda('Daily Agenda - Test Person [November 25, 2026].docx', 'November 25, 2026',
                    block('ADB – M6', 'The Finalised M6 Concession Agreement.', scope='First version of the day.'))
        self.agenda('Daily Agenda - Test Person [November 25, 2026] [Version 2].docx', 'November 25, 2026',
                    block('ADB – M6', 'The Finalised M6 Concession Agreement.', scope='Second version of the day.'))
        summary = run_agendas(self.db, folder=self.tmp, ai=False)
        self.assertEqual(summary['versions_replaced'], 1)
        self.assertEqual([b for _, b in self.lines()], ['Second version of the day.'])
        hidden = [u for u in self.db.rows('transaction_updates') if u.get('hidden_at')]
        self.assertEqual([u['body'] for u in hidden], ['First version of the day.'])

    def test_the_file_names_date_wins_over_a_stale_date_inside(self):
        self.agenda('Daily Agenda - Test Person [November 16, 2026].docx', 'November 13, 2026',
                    block('ADB – M6', 'Term Sheet', scope='Monday work.'))
        run_agendas(self.db, folder=self.tmp, ai=False)
        self.assertEqual(self.lines()[0][0], '2026-11-16')


class TidyTest(unittest.TestCase):
    def test_what_is_already_there_is_hidden_shortened_and_the_latest_update_follows(self):
        db = hub()
        def line(i, day, body, ref='a.docx'):
            return {'id': f'u{i}', 'row_id': 'r2', 'at': f'2026-11-{day}T03:00:00+00:00', 'author': 'Ahmed', 'author_id': None,
                    'body': body, 'source': 'agenda', 'source_ref': ref, 'created_at': f'2026-11-{day}', 'hidden_at': None}
        db.tables['transaction_updates'] = [
            line(1, 17, TASK), line(2, 19, f'{TASK} Day deliverable: Address points with Kiran.'),
            line(3, 24, f'{TASK} Day deliverable: Make amendments.'), line(4, 25, f'{TASK} Day deliverable: Make amendments.'),
            line(5, 26, 'Something else entirely.')]
        db.tables['intake_agendas'] = []
        summary = repeats.tidy(db)
        self.assertEqual((summary['repeats_hidden'], summary['repeats_shortened']), (1, 2))
        visible = sorted((u['at'][:10], u['body']) for u in db.rows('transaction_updates') if not u.get('hidden_at'))
        self.assertEqual(visible, [('2026-11-17', TASK), ('2026-11-19', 'Day deliverable: Address points with Kiran.'),
                                   ('2026-11-24', 'Day deliverable: Make amendments.'), ('2026-11-26', 'Something else entirely.')])
        self.assertEqual(db.rows('transaction_rows', id='r2')[0]['latest_update'], 'Something else entirely.')
