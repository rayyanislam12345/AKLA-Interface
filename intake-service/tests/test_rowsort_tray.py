"""Claude's row sorting (intake/rowsort.py, in the agendas) and the Needs a look helper (intake/tray_helper.py).

Claude is replaced by FakeJudge, which hands back queued answers and records the prompts it was given.
Made-up rows and lines only, in the shape tests/test_agendas_actions.py already uses.
"""
import os
import tempfile
import unittest
from unittest import mock

from helpers import write_docx
from intake import rowsort, tray_helper
from intake.agendas import run_agendas
from test_agendas_actions import HEAD, TAIL, block, hub, row


class FakeJudge:
    ready = True
    usd = 0.0
    capped = False

    def __init__(self, *answers):
        self.answers = list(answers)
        self.prompts = []

    def ask(self, system, user, schema):
        self.prompts.append(user)
        return (self.answers.pop(0) if self.answers else None), 0.0


def part(text, row, confidence='high', document='', new=''):
    return {'document': document or text[:20], 'text': text, 'row': row, 'new_row_name': new,
            'confidence': confidence, 'why': 'test'}


ROWS = [row('r1', 'Term Sheet'), row('r2', 'Complete RFP for Section 1'),
        row('r4', 'Concession Agreement for Section 1 and Section 2')]


class NeedsSortingTest(unittest.TestCase):
    def test_several_documents_or_a_name_that_says_nothing(self):
        self.assertTrue(rowsort.needs_sorting({'complete': '(a) The Finalised RFP; (b) The Finalised TSPA'}))
        self.assertTrue(rowsort.needs_sorting({'complete': 'The Note.'}))
        self.assertTrue(rowsort.needs_sorting({'complete': 'Subject to the meeting'}))
        self.assertFalse(rowsort.needs_sorting({'complete': 'The Finalised Escrow Agreement', 'scope': 'Finalise it (with Boss).'}))


class SortLineTest(unittest.TestCase):
    def test_answers_are_read_back_by_key_and_unknown_keys_name_no_row(self):
        judge = FakeJudge({'parts': [part('RFP work', 'R2'), part('TSPA work', 'NEW', new='Tolling Service Provider Agreement.'),
                                     part('mystery', 'R99'), part('more RFP work', 'r2', 'medium')]})
        parts = rowsort.sort_line(judge, {'scope': 'x'}, ROWS, {})
        self.assertEqual([(p['row'] or {}).get('id') for p in parts], ['r2', None, None])
        self.assertEqual(parts[0]['text'], 'RFP work more RFP work')            # two parts on one row: one line
        self.assertEqual(parts[0]['confidence'], 'medium')                       # and the less sure of the two
        self.assertEqual(parts[1]['new_name'], 'Tolling Service Provider Agreement')
        self.assertEqual((parts[2]['row'], parts[2]['new_name']), (None, ''))
        self.assertIn('R2. Complete RFP for Section 1', judge.prompts[0])

    def test_no_new_rows_when_not_allowed_and_none_when_claude_cannot_be_asked(self):
        parts = rowsort.sort_line(FakeJudge({'parts': [part('x', 'NEW', new='Escrow Agreement')]}), {}, ROWS, {}, allow_new=False)
        self.assertEqual(parts[0]['new_name'], '')
        self.assertIsNone(rowsort.sort_line(FakeJudge(), {}, ROWS, {}))


class AgendaSortingTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()

    def run_with(self, judge, lines, auto_create=True):
        db = hub(auto_create_rows=auto_create)
        write_docx(os.path.join(self.tmp, 'Daily Agenda - Test Person [October 30, 2026].docx'), HEAD + lines + TAIL)
        with mock.patch('intake.agendas._sorter', lambda db, ai: _with(db, judge)):
            summary = run_agendas(db, folder=self.tmp)
        return db, summary

    def test_a_line_about_three_documents_goes_on_two_rows_and_one_new_row(self):
        judge = FakeJudge({'parts': [part('Discussion with ADB on the RFP.', 'R2'), part('Review the TSPA.', 'NEW',
                                                                                         new='Tolling Service Provider Agreement'),
                                     part('Review the opinion.', 'R1')]})
        db, summary = self.run_with(judge, block('ADB – M6', '(a) The Finalised RFP; (b) The Finalised TSPA; and (c) The Finalised Opinion.'))
        self.assertEqual((summary['sorted_lines'], summary['sorted_parts'], summary['created'], summary['matched']), (1, 3, 1, 2))
        new = db.rows('transaction_rows', deliverable='Tolling Service Provider Agreement')
        self.assertEqual(len(new), 1)
        lines = {u['row_id']: u['body'] for u in db.rows('transaction_updates')}
        self.assertEqual(lines['r2'], 'Discussion with ADB on the RFP.')
        self.assertEqual(lines['r1'], 'Review the opinion.')
        self.assertIn('Review the TSPA.', lines[new[0]['id']])
        self.assertEqual(db.rows('intake_tray'), [])
        self.assertNotIn('(a) The Finalised RFP; (b)', ' '.join(lines.values()))  # nothing lumped together

    def test_a_part_claude_is_not_sure_of_goes_to_needs_a_look_with_its_reasoning(self):
        judge = FakeJudge({'parts': [part('Work on the note.', 'UNSURE', 'low', document='The Note')]})
        db, summary = self.run_with(judge, block('ADB – M6', 'The Note.'))
        self.assertEqual((summary['matched'], summary['created']), (0, 0))
        tray = db.rows('intake_tray')
        self.assertEqual(len(tray), 1)
        self.assertEqual(tray[0]['payload']['ai'], {'why': 'test', 'confidence': 'low'})
        self.assertEqual(db.rows('transaction_updates'), [])

    def test_without_an_answer_the_plain_matcher_decides_as_before(self):
        db, summary = self.run_with(FakeJudge(), block('ADB – M6', 'The Finalised M6 Concession Agreement.'))
        self.assertEqual((summary['sorted_lines'], summary['matched']), (0, 1))


def _with(db, judge):
    from intake.agendas import _Sorter
    return _Sorter(db, judge)


def tray_db(*items, **more):
    db = hub(auto_create_rows=True)
    db.tables.setdefault('intake_settings', []).append({'id': 's-t', 'key': 'tray_helper_enabled', 'value': True})
    for i, (kind, payload, guess) in enumerate(items, 1):
        db.tables['intake_tray'].append({'id': f'tray-{i}', 'kind': kind, 'payload': payload, 'guess': guess,
                                         'status': 'open', 'resolution': None, 'created_at': f'2026-11-2{i}'})
    for table, rows in more.items():
        db.tables[table] = rows
    return db


KEEP = {'project': 'P1', 'confidence': 'medium', 'why': 'as filed'}     # the project check: no change

AGENDA_ITEM = {'person': 'Test Person', 'person_id': 'u-test', 'transaction': 'ADB – M6', 'code': 'ADB',
               'deliverable': '(a) The Finalised RFP; (b) The Term Sheet', 'scope': 'RFP and term sheet work.',
               'file': 'Daily Agenda - Test Person [November 11, 2026].docx', 'date': '2026-11-11', 'transaction_known': True}


class TrayHelperTest(unittest.TestCase):
    def test_off_until_switched_on(self):
        db = hub()
        self.assertEqual(tray_helper.run_tray(db, judge=FakeJudge()), {'off': True})

    def test_a_sure_answer_places_each_part_and_is_logged_in_one_group(self):
        db = tray_db(('agenda_line_unsure', AGENDA_ITEM, {'row_id': 'r2'}))
        judge = FakeJudge({'parts': [part('RFP work.', 'R2'), part('Term sheet work.', 'R1')]})
        summary = tray_helper.run_tray(db, judge=judge)
        self.assertEqual((summary['answered'], summary['lines_added']), (1, 2))
        item = db.rows('intake_tray')[0]
        self.assertEqual(item['status'], 'accepted')
        self.assertEqual(item['resolution']['by'], tray_helper.HELPER)
        acts = db.rows('intake_actions')
        self.assertEqual(sorted(a['kind'] for a in acts), ['row_update', 'row_update', 'tray_answered'])
        self.assertEqual(len({a['group_id'] for a in acts}), 1)                   # Undo takes all of it back
        answered = next(a for a in acts if a['kind'] == 'tray_answered')
        self.assertEqual(answered['detail']['tray_id'], 'tray-1')
        bodies = sorted(u['body'] for u in db.rows('transaction_updates'))
        self.assertEqual(bodies, ['RFP work.', 'Term sheet work.'])
        self.assertTrue(all(u['at'].startswith('2026-11-11T') for u in db.rows('transaction_updates')))

    def test_one_unsure_part_leaves_the_whole_question_with_a_note(self):
        db = tray_db(('agenda_line_unsure', AGENDA_ITEM, {'row_id': 'r2'}))
        judge = FakeJudge({'parts': [part('RFP work.', 'R2'), part('Term sheet work.', 'R1', 'low')]})
        summary = tray_helper.run_tray(db, judge=judge)
        self.assertEqual((summary['answered'], summary['skipped']), (0, 1))
        item = db.rows('intake_tray')[0]
        self.assertEqual(item['status'], 'open')
        self.assertIn('looked_at', item['payload']['helper'])
        self.assertEqual(db.rows('transaction_updates'), [])
        # looked at: not asked again on the next run
        again = FakeJudge({'parts': [part('RFP work.', 'R2')]})
        tray_helper.run_tray(db, judge=again)
        self.assertEqual(again.prompts, [])

    def test_an_undone_answer_is_never_looked_at_again(self):
        payload = dict(AGENDA_ITEM, helper={'undone': True})
        db = tray_db(('agenda_line_unsure', payload, {'row_id': 'r2'}))
        judge = FakeJudge({'parts': [part('RFP work.', 'R2')]})
        tray_helper.run_tray(db, judge=judge)
        self.assertEqual(judge.prompts, [])

    def test_an_email_with_nothing_to_record_is_set_aside(self):
        email = {'person': 'someone@client.example', 'subject': 'FW: Letter', 'scope': 'Forwards the letter.', 'via': 'email',
                 'matter_id': 'm-1', 'date': '2026-11-27T05:53:12+00:00', 'message_key': '<k@x>', 'transaction': 'ADB – M6'}
        db = tray_db(('message_unsure', email, {'row_id': 'r4'}))
        summary = tray_helper.run_tray(db, judge=FakeJudge(KEEP, {'parts': []}))
        self.assertEqual(summary['set_aside'], 1)
        self.assertEqual(db.rows('intake_tray')[0]['status'], 'dropped')
        self.assertEqual(db.rows('intake_actions')[0]['detail']['set_aside'], True)

    def test_a_document_is_answered_as_the_next_version_of_one_on_the_project(self):
        payload = {'intake_document_id': 'idoc-1', 'file': 'Letter v2.docx', 'title': 'Letter to the Authority', 'via': 'whatsapp',
                   'matter_id': 'm-1', 'transaction': 'ADB – M6'}
        db = tray_db(('document_unsure', payload, {'document_id': 'd-2'}),
                     matter_documents=[{'id': 'd-1', 'matter_id': 'm-1', 'title': 'Term Sheet', 'last_version_number': 1},
                                       {'id': 'd-2', 'matter_id': 'm-1', 'title': 'Letter to Authority', 'last_version_number': 2}],
                     document_versions=[{'matter_document_id': 'd-2', 'version_number': 2, 'file_name': 'Letter.docx'}],
                     intake_documents=[{'id': 'idoc-1', 'title': 'Letter to the Authority'}])
        judge = FakeJudge({'decision': 'existing', 'target': 'D2', 'confidence': 'high', 'why': 'same letter'})
        summary = tray_helper.run_tray(db, judge=judge)
        self.assertEqual(summary['answered'], 1)
        item = db.rows('intake_tray')[0]
        self.assertEqual((item['status'], item['resolution']['matter_id'], item['resolution']['document_id']), ('accepted', 'm-1', 'd-2'))
        self.assertIn('Letter to Authority', judge.prompts[0])

    def test_a_document_answer_that_is_not_high_is_left(self):
        payload = {'intake_document_id': 'idoc-1', 'file': 'x.docx', 'via': 'email', 'matter_id': 'm-1'}
        db = tray_db(('document_unsure', payload, {}),
                     matter_documents=[{'id': 'd-1', 'matter_id': 'm-1', 'title': 'Term Sheet', 'last_version_number': 1}],
                     document_versions=[], intake_documents=[{'id': 'idoc-1'}])
        tray_helper.run_tray(db, judge=FakeJudge({'decision': 'existing', 'target': 'D1', 'confidence': 'medium', 'why': 'maybe'}))
        self.assertEqual(db.rows('intake_tray')[0]['status'], 'open')
        self.assertEqual(db.rows('intake_actions'), [])


if __name__ == '__main__':
    unittest.main()


class RowTidyTest(unittest.TestCase):
    def setUp(self):
        from intake import rowtidy
        self.rowtidy = rowtidy
        combined = row('r9', '(a) The Finalised RFP; (b) The Finalised TSPA; and (c) The Finalised Legal Opinion')
        self.db = hub()
        self.db.tables['transaction_rows'].extend([dict(row('r7', 'Tolling Service Provider Agreement')), combined])
        self.db.tables['transaction_updates'] = [
            {'id': 'u1', 'row_id': 'r9', 'at': '2026-11-26T08:00:00+05:00', 'author': 'Ahmed', 'author_id': None,
             'body': '(a) RFP call with ADB; (b) TSPA review; (c) Riba opinion review.', 'source': 'agenda', 'source_ref': 'a.docx'}]
        self.db.tables['intake_actions'] = [{'id': 'a1', 'kind': 'row_created', 'row_id': 'r9', 'undone_at': None}]
        self.path = os.path.join(tempfile.mkdtemp(), 'plan.json')

    def test_the_combined_row_is_split_onto_its_documents_then_archived(self):
        # rows as shown: R1 Term Sheet, R2 RFP S1, R3 RFP S2, R4 CA, R5 O&M, R6 TSPA (r7), R7 the combined row (r9)
        judge = FakeJudge({'rows': [{'row': 'R7', 'action': 'split', 'new_name': '', 'into': '', 'confidence': 'high', 'why': 'three documents',
                                     'parts': [{'target': 'R2', 'new_name': '', 'lines': [{'line': 'L1', 'text': 'RFP call with ADB.'}]},
                                               {'target': 'R6', 'new_name': '', 'lines': [{'line': 'L1', 'text': 'TSPA review.'}]},
                                               {'target': 'NEW', 'new_name': 'Legal Opinion on Riba', 'lines': [{'line': 'L1', 'text': 'Riba opinion review.'}]}]}]})
        plan = self.rowtidy.plan_tidy(self.db, judge)
        self.assertIn('<- TO CHECK', judge.prompts[0])
        self.assertEqual(len(plan), 1)
        self.assertEqual((plan[0]['action'], plan[0]['approve'], plan[0]['problems']), ('split', True, []))
        self.rowtidy.write_plan(self.path, plan)
        done = self.rowtidy.apply_plan(self.db, self.path)
        self.assertEqual((done['split'], done['rows_created'], done['lines_moved']), (1, 1, 3))
        self.assertIsNotNone(self.db.rows('transaction_rows', id='r9')[0].get('archived_at'))
        opinion = self.db.rows('transaction_rows', deliverable='Legal Opinion on Riba')[0]
        moved = {u['row_id']: u for u in self.db.rows('transaction_updates') if u['id'] != 'u1'}
        self.assertEqual(moved['r2']['body'], 'RFP call with ADB.')
        self.assertEqual(moved['r7']['body'], 'TSPA review.')
        self.assertEqual((moved[opinion['id']]['body'], moved[opinion['id']]['at']), ('Riba opinion review.', '2026-11-26T08:00:00+05:00'))
        self.assertEqual(len(self.db.rows('transaction_updates', id='u1')), 1)          # the original stays, on the archived row
        # applied once: a second --apply changes nothing
        self.assertEqual(self.rowtidy.apply_plan(self.db, self.path)['split'], 0)

    def test_a_split_that_leaves_a_line_out_or_is_not_sure_is_not_approved(self):
        judge = FakeJudge({'rows': [{'row': 'R7', 'action': 'split', 'new_name': '', 'into': '', 'confidence': 'high', 'why': 'x',
                                     'parts': [{'target': 'R2', 'new_name': '', 'lines': []}]}]})
        plan = self.rowtidy.plan_tidy(self.db, judge)
        self.assertFalse(plan[0]['approve'])
        self.assertTrue(plan[0]['problems'])
        judge = FakeJudge({'rows': [{'row': 'R7', 'action': 'rename', 'new_name': 'Something', 'into': '', 'parts': [],
                                     'confidence': 'medium', 'why': 'x'}]})
        self.assertFalse(self.rowtidy.plan_tidy(self.db, judge)[0]['approve'])


class RowTidySelfTargetTest(RowTidyTest):
    def test_a_part_that_stays_on_the_split_row_becomes_a_new_row_under_its_name(self):
        judge = FakeJudge({'rows': [{'row': 'R7', 'action': 'split', 'new_name': '', 'into': '', 'confidence': 'high', 'why': 'x',
                                     'parts': [{'target': 'R2', 'new_name': '', 'lines': [{'line': 'L1', 'text': 'RFP call.'}]},
                                               {'target': 'R7', 'new_name': 'Legal Opinion on Riba', 'lines': [{'line': 'L1', 'text': 'Riba.'}]}]}]})
        entry = self.rowtidy.plan_tidy(self.db, judge)[0]
        self.assertEqual((entry['approve'], entry['parts'][1]['new_name']), (True, 'Legal Opinion on Riba'))
        judge = FakeJudge({'rows': [{'row': 'R7', 'action': 'split', 'new_name': '', 'into': '', 'confidence': 'high', 'why': 'x',
                                     'parts': [{'target': 'R7', 'new_name': '', 'lines': [{'line': 'L1', 'text': 'Riba.'}]}]}]})
        self.assertFalse(self.rowtidy.plan_tidy(self.db, judge)[0]['approve'])


class MeetingsAreNotRowsTest(unittest.TestCase):
    def test_a_meeting_is_never_a_new_row_even_when_claude_says_so(self):
        self.assertTrue(rowsort.is_activity('Discussion with Ms. Kiran Fatima'))
        self.assertTrue(rowsort.is_activity('Attend meeting on RFP with Ahmed'))
        self.assertFalse(rowsort.is_activity('Escrow Agreement'))
        self.assertTrue(rowsort.needs_sorting({'complete': 'Discussion with Ms. Kiran Fatima'}))
        parts = rowsort.sort_line(FakeJudge({'parts': [part('Discussion on the RFP.', 'NEW', new='Discussion with Ms. Kiran Fatima')]}),
                                  {}, ROWS, {})
        self.assertEqual((parts[0]['row'], parts[0]['new_name']), (None, ''))

    def test_without_claude_an_agenda_meeting_line_goes_to_a_person_not_a_new_row(self):
        db = hub(auto_create_rows=True)
        tmp = tempfile.mkdtemp()
        write_docx(os.path.join(tmp, 'Daily Agenda - Test Person [October 30, 2026].docx'),
                   HEAD + block('ADB – M6', 'Discussion with Ms. Kiran Fatima.', scope='Discussion on the draft RFP.') + TAIL)
        summary = run_agendas(db, folder=tmp, ai=False)
        self.assertEqual(summary['created'], 0)
        self.assertEqual([r['deliverable'] for r in db.rows('transaction_rows') if r['deliverable'].startswith('Discussion')], [])
        self.assertEqual(len(db.rows('intake_tray')), 1)


class EmailNewRowTest(unittest.TestCase):
    def test_an_email_naming_a_document_no_row_has_starts_a_row_without_the_sender_on_its_team(self):
        email = {'person': 'gc@client.example', 'subject': 'Escrow draft', 'ask': 'The client asks for the escrow draft by Friday.',
                 'via': 'email', 'matter_id': 'm-1', 'date': '2026-11-30T05:10:39+00:00', 'message_key': '<k@x>', 'transaction': 'ADB – M6'}
        db = tray_db(('message_unsure', email, {}))
        summary = tray_helper.run_tray(db, judge=FakeJudge(KEEP, {'parts': [part('Escrow draft asked for.', 'NEW', new='Escrow Agreement')]}))
        self.assertEqual((summary['answered'], summary['rows_created']), (1, 1))
        new = db.rows('transaction_rows', deliverable='Escrow Agreement')[0]
        self.assertEqual((new['team'], new['currently_with'], new['updated_source']), ([], None, 'email'))
        made = db.rows('intake_actions', kind='row_created')[0]
        self.assertEqual(made['source'], 'email')
        self.assertEqual(db.rows('transaction_updates', row_id=new['id'])[0]['body'], 'The client asks for the escrow draft by Friday.')


class EmailProjectCheckTest(unittest.TestCase):
    EMAIL = {'person': 'kiran@adb.example', 'subject': 'M6 Concession Agreement comments', 'ask': 'Comments on the CA.',
             'via': 'email', 'matter_id': 'm-wrong', 'date': '2026-11-30T05:10:39+00:00', 'message_key': '<k@x>', 'transaction': 'SKIM'}

    def db(self):
        return tray_db(('message_unsure', dict(self.EMAIL), {}),
                       matters=[{'id': 'm-1', 'name': 'M6 Motorway', 'code': 'ADB', 'status': 'active', 'client_id': None},
                                {'id': 'm-wrong', 'name': 'Sialkot Kharian', 'code': 'SKM', 'status': 'active', 'client_id': None}],
                       project_names=[])

    def test_an_email_filed_under_the_wrong_project_is_moved_and_placed_there(self):
        db = self.db()
        judge = FakeJudge({'project': 'P1', 'confidence': 'high', 'why': 'it is the M6 CA'},
                          {'parts': [part('CA comments.', 'R4', 'medium')]})
        summary = tray_helper.run_tray(db, judge=judge)
        self.assertEqual(summary['answered'], 1)
        item = db.rows('intake_tray')[0]
        self.assertEqual((item['payload']['matter_id'], item['payload']['was_matter_id']), ('m-1', 'm-wrong'))
        self.assertEqual(db.rows('transaction_updates')[0]['row_id'], 'r4')       # a medium answer is acted on here

    def test_an_email_about_no_project_is_set_aside(self):
        db = self.db()
        summary = tray_helper.run_tray(db, judge=FakeJudge({'project': 'NONE', 'confidence': 'high', 'why': 'an invoice'}))
        self.assertEqual(summary['set_aside'], 1)

    def test_an_email_on_a_project_with_no_rows_can_start_its_first_row(self):
        db = self.db()
        db.tables['transaction_rows'] = []
        judge = FakeJudge(KEEP, {'parts': [part('Form-10 drafts.', 'NEW', 'high', new='Form-10')]})
        db.tables['intake_tray'][0]['payload']['matter_id'] = 'm-1'
        summary = tray_helper.run_tray(db, judge=judge)
        self.assertEqual(summary['rows_created'], 1)
        new = db.rows('transaction_rows')[0]
        self.assertEqual((new['deliverable'], new['project'], new['matter_id'], new['team']), ('Form-10', 'M6 Motorway', 'm-1', []))


class LikelyAnswersTest(unittest.TestCase):
    def test_a_likely_answer_adds_an_update_but_never_a_new_deliverable_and_the_confidence_is_kept(self):
        db = tray_db(('agenda_line_unsure', AGENDA_ITEM, {'row_id': 'r2'}))
        tray_helper.run_tray(db, judge=FakeJudge({'parts': [part('RFP work.', 'NEW', 'medium', new='Request for Proposal')]}))
        self.assertEqual(db.rows('intake_tray')[0]['status'], 'open')
        self.assertEqual([r for r in db.rows('transaction_rows') if r['deliverable'] == 'Request for Proposal'], [])
        db = tray_db(('agenda_line_unsure', AGENDA_ITEM, {'row_id': 'r2'}))
        tray_helper.run_tray(db, judge=FakeJudge({'parts': [part('RFP work.', 'R2', 'medium')]}))
        answered = next(a for a in db.rows('intake_actions') if a['kind'] == 'tray_answered')
        self.assertEqual(answered['detail']['confidence'], 'medium')
        self.assertEqual(db.rows('intake_tray')[0]['resolution']['confidence'], 'medium')
