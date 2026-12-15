import json
from pathlib import Path
import tempfile
import unittest
from publish_private import publish, restore, state, transfer


class PrivatePublisherTests(unittest.TestCase):
    def test_only_allowlisted_state_and_atomic_restore(self):
        with tempfile.TemporaryDirectory() as a, tempfile.TemporaryDirectory() as b:
            src, dest = Path(a), Path(b)
            (src / "signals_log.csv").write_text("test results")
            (src / "unrelated.txt").write_text("do not copy")
            restore(dest, state(src))
            self.assertEqual((dest / "signals_log.csv").read_text(), "test results")
            self.assertFalse((dest / "unrelated.txt").exists())
            with self.assertRaises(ValueError):
                restore(dest, b'{"schema":1,"files":{"../outside":"eA=="}}')

    def test_publish_state_and_report_before_snapshot(self):
        with tempfile.TemporaryDirectory() as a:
            root = Path(a)
            (root / "reports").mkdir()
            (root / "reports/one.pdf").write_bytes(b"%PDF- test")
            (root / "snapshot.json").write_text('{"example": true}')
            requests = []
            publish(root, root, lambda k,v: requests.append((k,v)), include_reports=True)
            self.assertEqual([k for k,_ in requests],
                             ["reports/one.pdf","runtime/state.json","snapshot.json"])
            self.assertTrue(json.loads(requests[-1][1])["example"])
            (root / "snapshot.json").write_text("{}")
            with self.assertRaises(ValueError):
                publish(root, root, lambda *_: self.fail("should not publish empty data"))

    def test_rejects_other_origins_before_credentialed_request(self):
        for origin in ("https://example.com", "http://x.pages.dev", "https://x.pages.dev/other"):
            with self.assertRaises(ValueError):
                transfer(origin, "x"*43, "PUT", "snapshot.json", b"{}")


if __name__ == "__main__":
    unittest.main()
