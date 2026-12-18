import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch, Mock
import windows_host as host

@unittest.skipUnless(sys.platform == "win32", "Windows DPAPI and ACL test")
class BootstrapTests(unittest.TestCase):
    def test_dormant_provisioning_and_secret_separation(self):
        import win32crypt
        from cryptography.fernet import Fernet
        with tempfile.TemporaryDirectory() as d:
            state = Path(d)/"state"
            with patch.object(host, "STATE", state), \
                 patch.object(host.subprocess, "check_output", return_value=json.dumps({"private":True,"id":1495913792})), \
                 patch.object(host.subprocess, "run", return_value=Mock(returncode=0)) as call:
                host.bootstrap()
                self.assertEqual(call.call_count,4)
                pc,cloud=call.call_args_list[:2]
                self.assertNotEqual(pc.kwargs["input"],cloud.kwargs["input"])
                self.assertEqual(cloud.kwargs["input"],call.call_args_list[2].kwargs["input"])
                cfg=json.loads(win32crypt.CryptUnprotectData((state/"config.dpapi").read_bytes(),None,None,None,1)[1])
                self.assertEqual(cfg["key"],pc.kwargs["input"].decode("utf-8"))
                self.assertNotIn("cloud",cfg)
                Fernet(cfg["archive"].encode())
                self.assertFalse((state/"HYBRID-ENABLED").exists())
                self.assertFalse((state/"bootstrap.pending.dpapi").exists())
                with self.assertRaises(ValueError):host.bootstrap()


class ActivationTests(unittest.TestCase):
    def setUp(self):
        import datetime
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.state = Path(temporary.name)
        self.marker = self.state / "HYBRID-ENABLED"
        self.tasks = [Mock(Enabled=False, State=1) for _ in range(4)]
        self.client = Mock()
        self.client.send.return_value = {"preference": "AUTO", "active": None}
        self.status = {"enabled": True, "ready": True, "active": None}
        self.enterContext(patch.object(host, "STATE", self.state))
        self.enterContext(patch.object(host, "check_setup", return_value=(self.tasks,self.client,self.status)))
        self.flag = self.enterContext(patch.object(host.subprocess, "check_output", return_value="yes"))
        clock = self.enterContext(patch("datetime.datetime", wraps=datetime.datetime))
        clock.now.return_value = datetime.datetime(2026,12,19,8)

    def test_requires_verified_cloud(self):
        self.status["ready"] = False
        self.assertEqual(host.activate(), 2)
        self.client.send.assert_not_called()
        self.assertFalse(self.marker.exists())
        self.assertFalse(any(t.Enabled for t in self.tasks))

    def test_github_gate(self):
        self.flag.return_value = "no"
        with self.assertRaises(ValueError):
            host.activate()
        self.assertFalse(self.marker.exists())
        self.assertFalse(any(t.Enabled for t in self.tasks))

    def test_all_tasks_and_rollback(self):
        self.assertEqual(host.activate(), 0)
        self.assertTrue(self.marker.exists())
        self.assertTrue(all(t.Enabled for t in self.tasks))
        with patch.object(host, 'assert_private'), patch.object(host, 'installed_tasks', return_value=self.tasks):
            host.deactivate()
        self.assertFalse(self.marker.exists())
        self.assertFalse(any(t.Enabled for t in self.tasks))

    def test_partial_enable_rolls_back(self):
        class Broken:
            State = 1
            @property
            def Enabled(self):
                return False
            @Enabled.setter
            def Enabled(self, value):
                if value:
                    raise RuntimeError("mock failure")
        self.tasks[2] = Broken()
        with self.assertRaises(RuntimeError):
            host.activate()
        self.assertFalse(self.marker.exists())
        self.assertFalse(any(t.Enabled for t in self.tasks))
