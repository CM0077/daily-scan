import base64
import json
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
import unittest

from cryptography.fernet import Fernet, InvalidToken
from nightly_sync import API, BRANCH, REPO_ID, check_archive, sync


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.state = Path(temporary.name)
        p = self.state / 'archive' / '2026-12-21' / 'intraday.json'
        p.parent.mkdir(parents=True)
        p.write_text('{"private":"secret"}')
        self.key = Fernet.generate_key()
        self.files = {}
        self.puts = 0
        self.timeout = False
        self.large = False

    def api(self, *args, input=None):
        if args[0] == API:
            return {'id': REPO_ID, 'private': True}
        if args[0] == API + '/branches/' + BRANCH:
            return {'name': BRANCH}
        if args[0] == '-X':
            doc = json.loads(input)
            self.assertEqual(doc['branch'], BRANCH)
            self.assertNotIn('secret', input)
            self.puts += 1
            if args[2] in self.files:
                raise subprocess.CalledProcessError(1, 'gh', stderr='HTTP 422')
            self.files[args[2]] = doc['content']
            if self.timeout:
                raise subprocess.TimeoutExpired('gh', 90)
            return {}
        if args[0] == API + '/git/blobs/' + 'a'*40:
            return {'content': next(iter(self.files.values())), 'encoding': 'base64'}
        self.assertTrue(args[0].endswith('?ref=' + BRANCH))
        path = args[0].split('?')[0]
        if path not in self.files:
            raise subprocess.CalledProcessError(1, 'gh', stderr='HTTP 404')
        if self.large:
            return {'encoding': 'none', 'sha': 'a'*40}
        return {'encoding': 'base64', 'content': self.files[path]}

    def test_private_only_encrypted_idempotent(self):
        self.assertEqual(sync(self.state, self.key, self.api), 1)
        self.assertEqual(sync(self.state, self.key, self.api), 0)
        self.assertEqual(self.puts, 1)
        enc = base64.b64decode(next(iter(self.files.values())))
        self.assertEqual(json.loads(Fernet(self.key).decrypt(enc)), {'intraday.json': {'private': 'secret'}})
        with self.assertRaises(ValueError):
            sync(self.state, self.key, lambda *a: {'id': REPO_ID, 'private': False})

    def test_lost_ack_and_large_content(self):
        self.timeout = self.large = True
        self.assertEqual(sync(self.state, self.key, self.api), 1)
        self.assertEqual(sync(self.state, self.key, self.api), 0)

    def test_failed_readback_never_marks_synced(self):
        def corrupt(*args, **kwargs):
            item = self.api(*args, **kwargs)
            if 'content' in item:
                item['content'] = base64.b64encode(b'corrupt')
            return item
        with self.assertRaises(InvalidToken):
            sync(self.state, self.key, corrupt)
        self.assertFalse((self.state / 'synced').exists())
        self.assertEqual(sync(self.state, self.key, self.api), 1)
        self.assertEqual(len(self.files), 1)

    def test_archive_check_is_isolated_and_detects_wrong_key(self):
        check_archive(self.key, self.api)
        check_archive(self.key, self.api)
        with self.assertRaises(InvalidToken):
            check_archive(Fernet.generate_key(), self.api)
        self.assertEqual(self.puts, 1)
        self.assertIn('/checks/', next(iter(self.files)))
        self.assertFalse((self.state / 'synced').exists())
