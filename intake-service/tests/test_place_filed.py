"""Documents already filed get their line on a row (documents.place_filed)."""
import unittest

from intake import documents
from intake.match import Matcher
from test_agendas_actions import hub
from test_rowsort_tray import FakeJudge, part


class PlaceFiledTest(unittest.TestCase):
    def test_claude_places_a_filed_document_and_the_line_joins_the_filings_undo_group(self):
        db = hub()
        db.tables['intake_documents'] = [{
            'id': 'idoc-1', 'filer_id': 7, 'title': 'TSPA comments', 'doc_status': 'Mark-up', 'source': 'email',
            'chat': 'Outlook', 'sender': 'Kiran Fatima', 'sender_id': None, 'sent_at': '2026-11-12T06:00:00+00:00',
            'filed_name': 'ADB-A9 - TSPA [Mark-up].docx', 'original_name': 'TSPA comments.docx', 'transaction_name': 'ADB',
            'matter_id': 'm-1', 'outcome': 'filed', 'row_id': None}]
        db.tables['intake_actions'] = [{'id': 'a1', 'kind': 'version_filed', 'intake_document_id': 'idoc-1', 'group_id': 'g-1', 'undone_at': None}]
        summary = documents.place_filed(db, matcher=Matcher(db), judge=FakeJudge({'parts': [part('x', 'R5')]}))
        self.assertEqual((summary['placed'], summary['by_claude']), (1, 1))
        line = db.rows('transaction_updates')[0]
        self.assertEqual((line['row_id'], line['at'], line['source_ref']), ('r5', '2026-11-12T06:00:00+00:00', 'filer:7'))
        self.assertIn('Mark-up received from Kiran Fatima by email', line['body'])
        self.assertEqual(next(a for a in db.rows('intake_actions') if a['kind'] == 'row_update')['group_id'], 'g-1')
        self.assertEqual(db.rows('intake_documents')[0]['row_id'], 'r5')
        self.assertEqual(documents.place_filed(db, matcher=Matcher(db), judge=FakeJudge())['looked'], 0)   # done once
