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


class Readiness(unittest.TestCase):
    def setUp(self):
        from datetime import datetime
        from hybrid_runner import IST
        self.now = datetime(2026, 12, 20, 20, 30, tzinfo=IST)
        self.tasks = []
        for mode, times in host.TASK_TIMES.items():
            starts = ""
            for at in reversed(times):
                repeat = "<Repetition><Interval>PT5M</Interval><Duration>PT5H11M</Duration></Repetition>" if at == "09:20" else ""
                starts += (f"<CalendarTrigger>{repeat}<StartBoundary>2026-12-18T{at}:00</StartBoundary>"
                           "<ScheduleByWeek><DaysOfWeek><Monday/><Tuesday/><Wednesday/><Thursday/><Friday/>"
                           "</DaysOfWeek><WeeksInterval>1</WeeksInterval></ScheduleByWeek></CalendarTrigger>")
            if mode != "sync":
                starts += "<LogonTrigger/>"
            task = Mock(Enabled=True, State=3, Xml=f'<Task xmlns="urn:task"><Triggers>{starts}</Triggers></Task>',
                        NextRunTime=datetime.fromisoformat("2026-12-21T"+times[0]+":00"))
            task.Definition.Settings.MultipleInstances = 2
            task.Definition.Settings.ExecutionTimeLimit = "PT360M"
            self.tasks.append(task)

    def test_monday_schedule_and_retries(self):
        for task, mode in zip(self.tasks,host.MODES):
            self.assertEqual(host.verify_schedule(mode,task,self.now),"2026-12-21 "+host.TASK_TIMES[mode][0])
        self.assertEqual(host.minutes("PT311M"),311)

    def test_reject_task_drift(self):
        for before, after in [("PT5M","PT10M"),("PT5H11M","PT1H"),("08:49","08:59"),("<Monday/>","")]:
            with patch.object(self.tasks[0],"Xml",self.tasks[0].Xml.replace(before,after)):
                with self.assertRaises(ValueError):
                    host.verify_schedule("intraday",self.tasks[0],self.now)
        for name,value in [("Enabled", False),("State",4),("NextRunTime", self.now.replace(day=22))]:
            with patch.object(self.tasks[0],name,value):
                with self.assertRaises(ValueError):
                    host.verify_schedule("intraday",self.tasks[0],self.now)

    def test_out_of_hours_logon_runs_no_child(self):
        with tempfile.TemporaryDirectory() as d, patch.object(host,"STATE",Path(d)), \
                patch.object(host,"scan_window",return_value=False), patch.object(host,"read_config") as read, \
                patch.object(host.subprocess,"call") as launch:
            (Path(d)/"HYBRID-ENABLED").touch()
            for mode in ("intraday","close","delivery"):
                self.assertEqual(host.run(mode),0)
            read.assert_not_called()
            launch.assert_not_called()

    def test_activated_job_retains_coordinated_path(self):
        with tempfile.TemporaryDirectory() as d, patch.object(host,"STATE",Path(d)), \
                patch.object(host,"scan_window",return_value=True), \
                patch.object(host,"read_config",return_value=dict(origin="demo", key="fixture", archive="mock")), \
                patch.object(host.subprocess,"call",return_value=0) as call:
            (Path(d)/"HYBRID-ENABLED").touch()
            for mode in host.MODES:
                self.assertEqual(host.run(mode),0)
                argv=call.call_args.args[0]
                self.assertEqual(Path(argv[2]).name,"nightly_sync.py" if mode=="sync" else "hybrid_runner.py")
                self.assertNotIn("fixture",argv)
            self.assertEqual(call.call_count,4)

    def test_preflight_never_changes_activation_or_takes_lease(self):
        client=Mock()
        status=dict(enabled=True, ready=True, preference="AUTO", active=None)
        with tempfile.TemporaryDirectory() as d, patch.object(host,"STATE",Path(d)), \
                patch.object(host,"check_setup",return_value=(self.tasks,client,status)), \
                patch.object(host,"verify_schedule",return_value="2026-12-21"), \
                patch.object(host.subprocess,"check_output",side_effect=["yes","2026-12-21"]*3):
            self.assertEqual(host.ready(),2)
            (Path(d)/"HYBRID-ENABLED").touch()
            self.assertEqual(host.ready(),0)
            status["ready"]=False
            self.assertEqual(host.ready(),2)
            status.update(ready=True,preference="CLOUD")
            self.assertEqual(host.ready(),2)
            client.send.assert_not_called()
