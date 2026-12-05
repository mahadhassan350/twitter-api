import tempfile
import unittest
from pathlib import Path

from rapidapi_follow_collector import Client, StopCollection, open_db, record, export, infer_api_type


class CollectorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db = open_db(Path(self.temp.name) / 'test.sqlite')

    def tearDown(self):
        self.db.close()
        self.temp.cleanup()

    def test_empty_and_unavailable_are_different(self):
        self.assertEqual(record(self.db, 'user:a', {'id':'1', 'username':'a', 'followedApis':[]}), 'verified')
        self.assertEqual(record(self.db, 'user:b', None), 'unavailable')
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM accounts').fetchone()[0], 1)
        self.assertEqual(self.db.execute('SELECT follow_count FROM accounts').fetchone()[0], 0)

    def test_unknown_api_and_refresh(self):
        profile = {'id':'1', 'username':'a', 'followedApis':[
            {'api':{'id':'api1','name':'Example','apiCategory':{'name':'Social'}}}, {'api':None}]}
        record(self.db, 'user:a', profile)
        self.assertEqual(self.db.execute('SELECT follow_count,unknown_api_count FROM accounts').fetchone(), (2,1))
        export(self.db, Path(self.temp.name) / 'export')
        self.assertIn('Social', (Path(self.temp.name) / 'export/follows-by-category.jsonl').read_text())
        record(self.db, 'user:a', dict(profile, followedApis=[]))
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM follows').fetchone()[0], 0)

    def test_identity_mismatch_does_not_checkpoint(self):
        with self.assertRaises(StopCollection):
            record(self.db, 'id:2', {'id':'1','username':'a','followedApis':[]}, expected_id=2)
        self.assertEqual(self.db.execute('SELECT COUNT(*) FROM checkpoints').fetchone()[0], 0)

    def test_numeric_preflight_fails_closed(self):
        class UnavailableResolver:
            def profile(self, username):
                return {'id':'1','username':username}
            def resolve(self, account_id):
                return None
        with self.assertRaisesRegex(StopCollection, 'NUMERIC LOOKUP UNAVAILABLE'):
            Client.check_numeric_lookup(UnavailableResolver(), 'known')

    def test_inferred_types(self):
        self.assertEqual(infer_api_type('Twttr API'), 'Twitter-X')
        self.assertEqual(infer_api_type('YTStream - Download YouTube Videos'), 'YouTube')
        self.assertEqual(infer_api_type('Unknown product'), 'Other-or-unknown')


if __name__ == '__main__':
    unittest.main()
