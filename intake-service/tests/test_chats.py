"""WhatsApp chat text into the rows (intake/chats.py). Made-up messages; Claude is FakeJudge."""
import json
import os
import tempfile
import unittest
from datetime import date

from intake import chats
from test_agendas_actions import hub
from test_rowsort_tray import FakeJudge, part


def message(i, text, sent, sender='Usama Siddiqui'):
    return {'id': f'ID{i}', 'chat_id': 'g@g.us', 'chat': 'AKLA TEAM - OFFICE', 'sender': sender, 'sent': sent, 'text': text}


class ChatsTest(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.mkdtemp()
        self.db = hub()
        self.db.tables['matters'] = [{'id': 'm-1', 'name': 'M6 Motorway', 'code': 'ADB', 'status': 'active', 'client_id': None}]
        self.db.tables['project_names'] = []
        self.db.tables['intake_chat_days'] = []
        self.db.tables['intake_settings'].append({'id': 's-c', 'key': 'chats_enabled', 'value': True})

    def put(self, *messages):
        for m in messages:
            d = os.path.join(self.dir, m['sent'][:10])
            os.makedirs(d, exist_ok=True)
            with open(os.path.join(d, m['id'] + '.json'), 'w') as fh:
                json.dump(m, fh)

    def run_with(self, judge, today=date(2026, 11, 2)):
        return chats.run_chats(self.db, judge=judge, chat_dir=self.dir, today=today)

    def test_a_sure_update_becomes_a_dated_line_and_the_day_is_read_once(self):
        self.put(message(1, 'Sent the revised CA to ADB for comments.', '2026-11-01T06:10:00Z'),
                 message(2, 'Thanks!', '2026-11-01T06:12:00Z', sender='Ahmed Yasin'))
        update = {'project': 'P1', 'document': 'Concession Agreement', 'update': 'Usama sent the revised CA to ADB for comments.',
                  'person': 'Usama', 'messages': ['M1'], 'confidence': 'high'}
        judge = FakeJudge({'updates': [update]}, {'parts': [part('Usama sent the revised CA to ADB for comments.', 'R4')]})
        summary = self.run_with(judge)
        self.assertEqual((summary['days'], summary['messages'], summary['lines_added']), (1, 2, 1))
        line = self.db.rows('transaction_updates')[0]
        self.assertEqual((line['row_id'], line['source'], line['source_ref'], line['at']), ('r4', 'whatsapp', 'wa:ID1', '2026-11-01T06:10:00Z'))
        self.assertEqual(self.db.rows('intake_actions')[0]['kind'], 'row_update')
        again = FakeJudge()
        self.run_with(again)
        self.assertEqual(again.prompts, [])                                     # read once
        self.assertIn('M1 11:10', judge.prompts[0])                             # Pakistan time

    def test_a_one_liner_is_shown_with_the_file_posted_before_it_and_yesterdays_tail(self):
        self.db.tables['intake_documents'] = [
            {'id': 'd1', 'source': 'whatsapp', 'chat': 'AKLA TEAM - OFFICE', 'sender': 'Usama Siddiqui', 'caption': None,
             'sent_at': '2026-11-01T06:09:00+00:00', 'filed_name': 'ADB-A9 - Concession Agreement [AKLA][Clean][November 01, 2026].docx'},
            {'id': 'd2', 'source': 'whatsapp', 'chat': 'Another group', 'sender': 'Usama Siddiqui', 'caption': None,
             'sent_at': '2026-11-01T06:09:30+00:00', 'filed_name': 'PTQ-A1 - Escrow Agreement.docx'}]
        self.db.tables['intake_chat_days'].append({'chat': 'AKLA TEAM - OFFICE', 'day': '2026-10-31'})
        self.put(message(0, 'Boss wants the CA clean by tomorrow morning.', '2026-10-31T15:00:00Z', sender='Ahmed Yasin'),
                 message(1, 'Sent to Boss', '2026-11-01T06:10:00Z'))
        judge = FakeJudge({'updates': []})
        self.run_with(judge)
        prompt = judge.prompts[0]
        self.assertIn('[FILE] 11:09 Usama Siddiqui posted: ADB-A9 - Concession Agreement', prompt)
        self.assertNotIn('PTQ-A1', prompt)                                      # another group's file
        self.assertLess(prompt.index('[FILE] 11:09'), prompt.index('M1 11:10'))  # in the order they were sent
        self.assertIn('EARLIER', prompt)
        self.assertIn('Boss wants the CA clean by tomorrow morning.', prompt)

    def test_a_private_message_never_reaches_claude_and_today_waits(self):
        self.put(message(1, 'Your salary slip and bonus for October are attached.', '2026-11-01T06:10:00Z'),
                 message(2, 'Drafting the escrow today.', '2026-11-02T06:10:00Z'))
        judge = FakeJudge({'updates': []})
        summary = self.run_with(judge)
        self.assertEqual((summary['private_dropped'], summary['messages']), (1, 0))
        self.assertNotIn('salary', ' '.join(judge.prompts))
        self.assertNotIn('escrow', ' '.join(judge.prompts))                     # 2 Nov is today: not read yet

    def test_an_unsure_update_goes_to_needs_a_look_as_whatsapp(self):
        self.put(message(1, 'Boss has some thoughts on the RFP.', '2026-11-01T06:10:00Z'))
        update = {'project': 'P1', 'document': 'RFP', 'update': 'The Boss commented on the RFP.', 'person': 'Usama',
                  'messages': ['M1'], 'confidence': 'high'}
        self.run_with(FakeJudge({'updates': [update]}, {'parts': [part('The Boss commented on the RFP.', 'R2', 'medium')]}))
        tray = self.db.rows('intake_tray')
        self.assertEqual((tray[0]['kind'], tray[0]['payload']['via'], tray[0]['payload']['matter_id']), ('message_unsure', 'whatsapp', 'm-1'))
        self.assertEqual(self.db.rows('transaction_updates'), [])

    def test_off_until_switched_on(self):
        self.db.tables['intake_settings'] = [s for s in self.db.tables['intake_settings'] if s['key'] != 'chats_enabled']
        self.assertEqual(chats.run_chats(self.db, chat_dir=self.dir), {'off': True})
