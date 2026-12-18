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
