"""Windows-native private storage and host for the staged hybrid runner.

No PowerShell scripts or changes to Windows execution policy are required.
No market scan may run without the existing explicit activation marker.
"""
from pathlib import Path
import argparse
import ctypes
import getpass
import json
import os
import stat
import subprocess
import sys
import tempfile

ROOT = Path(os.environ.get("LOCALAPPDATA", ".")) / "DailyScanHybrid"
STATE = ROOT / "state"
HERE = Path(__file__).resolve().parent

def windows():
    if sys.platform != "win32":
        raise RuntimeError("Windows required")
    import win32api, win32security, ntsecuritycon
    token = win32security.OpenProcessToken(win32api.GetCurrentProcess(), ntsecuritycon.TOKEN_QUERY)
    try:
        owner = win32security.GetTokenInformation(token, win32security.TokenUser)[0]
    finally:
        token.Close()
    system = win32security.ConvertStringSidToSid("S-1-5-18")
    return win32security, ntsecuritycon, owner, system

def reparse(path):
    return bool(os.lstat(path).st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)

def assert_private(path):
    w, n, owner, system = windows()
    if not path.is_dir() or reparse(path):
        raise ValueError("Unsafe state directory")
    info = w.GetNamedSecurityInfo(str(path), w.SE_FILE_OBJECT,
        w.OWNER_SECURITY_INFORMATION | w.DACL_SECURITY_INFORMATION)
    if info.GetSecurityDescriptorOwner() != owner:
        raise ValueError("Unexpected state owner")
    if not info.GetSecurityDescriptorControl()[0] & 0x1000:
        raise ValueError("State permissions must not inherit")
    acl = info.GetSecurityDescriptorDacl()
    if acl is None or acl.GetAceCount() != 2:
        raise ValueError("Unexpected state access rules")
    seen = set()
    for i in range(acl.GetAceCount()):
        (typ, flags), rights, sid = acl.GetAce(i)
        if typ != 0 or flags != 3 or rights != n.FILE_ALL_ACCESS or sid not in (owner, system):
            raise ValueError("Unexpected state access rule")
        seen.add(w.ConvertSidToStringSid(sid))
    if len(seen) != 2:
        raise ValueError("Missing access rule")

def make_private(path):
    w, n, owner, system = windows()
    path.mkdir(parents=True, exist_ok=True)
    if reparse(path):
        raise ValueError("Unsafe state directory")
    if any(path.iterdir()):
        # Never overwrite or silently weaken existing data permissions.
        assert_private(path)
        return
    acl = w.ACL()
    for sid in (owner, system):
        acl.AddAccessAllowedAceEx(w.ACL_REVISION, 3, n.FILE_ALL_ACCESS, sid)
    w.SetNamedSecurityInfo(str(path), w.SE_FILE_OBJECT,
        ctypes.c_int32(w.OWNER_SECURITY_INFORMATION | w.DACL_SECURITY_INFORMATION | 0x80000000).value,
        owner, None, acl, None)
    assert_private(path)

def test_private():
    w, n, owner, system = windows()
    with tempfile.TemporaryDirectory(prefix="DailyScan-test-") as d:
        state = Path(d) / "state"
        make_private(state)
        file = state / "fixture.json"
        file.write_text('{"mock":true}')
        acl = w.GetNamedSecurityInfo(str(file), w.SE_FILE_OBJECT,
            w.DACL_SECURITY_INFORMATION).GetSecurityDescriptorDacl()
        if acl is None or acl.GetAceCount() != 2:
            raise ValueError("File did not inherit private permissions")
        for i in range(2):
            (typ, flags), rights, sid = acl.GetAce(i)
            if typ != 0 or not flags & 0x10 or sid not in (owner, system) or rights != n.FILE_ALL_ACCESS:
                raise ValueError("Incorrect inherited access")
        make_private(state)
    print("Windows private state ACL test passed.")

def task_definition(service, mode):
    from datetime import datetime
    import win32api, win32con
    task = service.NewTask(0)
    task.RegistrationInfo.Description = "Daily Scan staged hybrid runner"
    task.Principal.UserId = win32api.GetUserNameEx(win32con.NameSamCompatible)
    task.Principal.LogonType = 3  # interactive token, no stored password
    task.Principal.RunLevel = 0
    task.Settings.Enabled = False
    task.Settings.StartWhenAvailable = True
    task.Settings.MultipleInstances = 2  # ignore overlapping instances
    task.Settings.ExecutionTimeLimit = "PT6H"
    if mode == "sync":
        task.Settings.RestartInterval = "PT15M"
        task.Settings.RestartCount = 3
    task.Settings.DisallowStartIfOnBatteries = False
    task.Settings.StopIfGoingOnBatteries = False
    modes = {"intraday": ("08:49", "09:20"), "close": ("15:34", "15:44", "15:54"),
             "delivery": ("16:10", "16:20", "16:35", "16:45"), "sync": ("22:00",)}
    for time in modes[mode]:
        trigger = task.Triggers.Create(3)  # weekly
        hour, minute = map(int, time.split(":"))
        trigger.StartBoundary = datetime.now().replace(hour=hour, minute=minute, second=0, microsecond=0).isoformat()
        trigger.DaysOfWeek = 62 # Monday-Friday
        trigger.WeeksInterval = 1
        trigger.Enabled = True
        if mode == "intraday" and time == "09:20":
            trigger.Repetition.Interval = "PT5M"
            trigger.Repetition.Duration = "PT5H11M"
    if mode != "sync":
        trigger = task.Triggers.Create(9)  # logon
        trigger.UserId = task.Principal.UserId
        trigger.Enabled = True
    action = task.Actions.Create(0)
    action.Path = sys.executable
    action.Arguments = subprocess.list2cmdline(["-B", str(HERE / "windows_host.py"), mode])
    action.WorkingDirectory = str(ROOT)
    return task

def task_service():
    import win32com.client
    service = win32com.client.Dispatch("Schedule.Service")
    service.Connect()
    return service

def register_tasks(test=False):
    import uuid
    if not test:
        assert_private(STATE)
        if (STATE / "HYBRID-ENABLED").exists():
            raise ValueError("Disable scanner before registering tasks")
    service = task_service()
    folder = service.GetFolder("\\")
    created = []
    try:
        for mode in ("intraday", "close", "delivery", "sync"):
            name = ("DailyScan-ACL-test-" + uuid.uuid4().hex if test else "Daily Scan Hybrid - " + mode)
            definition = task_definition(service, mode)
            # Register disabled; no password and no elevation.
            registered = folder.RegisterTaskDefinition(name, definition, 6, definition.Principal.UserId, None, 3)
            created.append(name)
            if registered.Enabled or registered.Definition.Settings.Enabled:
                registered.Enabled = False
                raise ValueError("Task was not registered disabled")
        print("Disabled Windows tasks test passed." if test else "Automatic tasks installed disabled; no scans started.")
    finally:
        if test:
            for name in created:
                folder.DeleteTask(name, 0)

def bootstrap():
    """Provision only dormant coordinator credentials; no scan or live cutover."""
    import secrets
    import win32crypt
    from cryptography.fernet import Fernet
    make_private(STATE)
    if (STATE / "HYBRID-ENABLED").exists():
        raise ValueError("Stop active scanner before provisioning")
    cfg_path = STATE / "config.dpapi"
    pending = STATE / "bootstrap.pending.dpapi"
    # Validate the exact private repository before any GitHub write.
    repo = json.loads(subprocess.check_output(
        ["gh", "api", "repos/CM0077/daily-scan"], encoding="utf-8", errors="strict", timeout=60))
    if not repo.get("private") or repo.get("id") != 1495913792:
        raise ValueError("Wrong private repository")
    if cfg_path.exists():
        raise ValueError("Configuration already exists")
    if pending.exists():
        cfg = json.loads(win32crypt.CryptUnprotectData(pending.read_bytes(), None, None, None, 1)[1])
    else:
        cfg = {"origin": "https://scan-k7m4q9.pages.dev",
               "key": secrets.token_urlsafe(32),
               "cloud": secrets.token_urlsafe(32),
               "archive": Fernet.generate_key().decode()}
        pending.write_bytes(win32crypt.CryptProtectData(json.dumps(cfg).encode(), "Daily Scan bootstrap", None, None, None, 1))
    def put(command, value, cwd=None):
        result = subprocess.run(command, input=value.encode("utf-8"), cwd=cwd,
                                capture_output=True, timeout=180)
        if result.returncode:
            raise RuntimeError("Credential provisioning failed; existing pending credentials retained")
    for name, key in (("PC_KEY", "key"), ("CLOUD_KEY", "cloud")):
        put(["npx.cmd", "--yes", "wrangler@latest", "secret", "put", name, "--config", "wrangler.jsonc"], cfg[key], HERE)
    put(["gh", "secret", "set", "DAILY_SCAN_CLOUD_KEY", "--repo", "CM0077/daily-scan"], cfg["cloud"])
    # GitHub origin is not secret; no active flag is set.
    put(["gh", "variable", "set", "DAILY_SCAN_COORDINATOR_ORIGIN", "--repo", "CM0077/daily-scan"], cfg["origin"])
    del cfg["cloud"]
    tmp = STATE / "config.dpapi.tmp"
    tmp.write_bytes(win32crypt.CryptProtectData(json.dumps(cfg).encode(), "Daily Scan", None, None, None, 1))
    tmp.replace(cfg_path)
    pending.unlink()
    print("Dormant coordinator credentials provisioned; no scanning activated.")

def configure():
    from hybrid_runner import Client
    from cryptography.fernet import Fernet
    import win32crypt
    make_private(STATE)
    if (STATE / "HYBRID-ENABLED").exists():
        raise ValueError("Stop active scanner before configuration")
    origin = input("Private coordinator URL: ").strip()
    key = getpass.getpass("Independent PC coordinator key: ").strip()
    Client("pc", origin, key).send("status")
    archive = getpass.getpass("Archive encryption key: ").strip()
    Fernet(archive.encode())
    blob = json.dumps({"origin": origin, "key": key, "archive": archive}).encode()
    if (STATE / "config.dpapi").exists():
        raise ValueError("Configuration already exists; do not overwrite archive key")
    (STATE / "config.dpapi").write_bytes(win32crypt.CryptProtectData(blob, "Daily Scan", None, None, None, 1))
    print("Configuration saved; tasks remain disabled.")

MODES = ("intraday", "close", "delivery", "sync")


def read_config():
    assert_private(STATE)
    import win32crypt
    cfg = json.loads(win32crypt.CryptUnprotectData((STATE / "config.dpapi").read_bytes(), None, None, None, 1)[1])
    if cfg.get("origin") != "https://scan-k7m4q9.pages.dev":
        raise ValueError("Unexpected coordinator address")
    return cfg


def installed_tasks():
    folder = task_service().GetFolder("\\")
    tasks = []
    security, _, current, _ = windows()
    for mode in MODES:
        task = folder.GetTask("Daily Scan Hybrid - " + mode)
        name = task.Definition.Principal.UserId
        sid = (security.ConvertStringSidToSid(name) if name.startswith("S-1-")
               else security.LookupAccountName(None, name)[0])
        if sid != current:
            raise ValueError("Unexpected task user")
        actions = task.Definition.Actions
        action = actions.Item(1)
        expected = subprocess.list2cmdline(["-B", str(HERE / "windows_host.py"), mode])
        if (actions.Count != 1 or action.Type != 0 or Path(action.Path) != Path(sys.executable)
                or action.Arguments != expected or Path(action.WorkingDirectory) != ROOT
                or task.Definition.Principal.RunLevel != 0 or task.Definition.Principal.LogonType != 3):
            raise ValueError("Unexpected scheduled task")
        tasks.append(task)
    return tasks


def check_setup():
    """Check the existing installation. Do not acquire a lease or start a scanner."""
    from hybrid_runner import Client, engine_check
    from nightly_sync import check_archive
    phase = "Windows configuration"
    try:
        if subprocess.check_output(["tzutil", "/g"], text=True, timeout=10).strip() != "India Standard Time":
            raise ValueError("Use India Standard Time")
        if (ROOT.parent / "DailyScanRunner" / "state" / "LIVE-ENABLED").exists():
            raise ValueError("Old runner enabled")
        cfg = read_config()
        phase = "pinned engine and dependencies"
        engine_check(ROOT / "engine")
        subprocess.run([sys.executable, "-B", "-c",
                        "import provider_owner_scan, provider_schedule, provider_owner_report"],
                       cwd=ROOT / "engine", check=True, capture_output=True, timeout=60)
        print("PASS  Windows private configuration and pinned engine")
        phase = "scheduled task definitions"
        tasks = installed_tasks()
        print("PASS  Four Windows tasks verified. Enabled:", sum(bool(t.Enabled) for t in tasks))
        phase = "coordinator status"
        client = Client("pc", cfg["origin"], cfg["key"])
        status = client.send("status")
        print("Coordinator", json.dumps({k: status.get(k) for k in ("enabled","preference","active","mode","ready")}))
        phase = "private archive round trip"
        check_archive(cfg["archive"].encode())
        print("PASS  Encrypted test record verified on private pc-archive")
        return tasks, client, status
    except Exception:
        print("CHECK FAILED  " + phase, file=sys.stderr)
        raise


def activate():
    from datetime import datetime
    from hybrid_runner import IST
    if datetime.now(IST).weekday() < 5 and 8 <= datetime.now(IST).hour < 17:
        raise ValueError("Switch outside scan hours")
    tasks, client, status = check_setup()
    marker = STATE / "HYBRID-ENABLED"
    if marker.exists() or any(t.Enabled or t.State == 4 for t in tasks):
        raise ValueError("Tasks already active")
    if status.get("enabled") is not True or status.get("ready") is not True or status.get("active"):
        print("Cloud cutover pending. All local tasks remain disabled.")
        return 2
    flag = subprocess.check_output(["gh", "variable", "get", "DAILY_SCAN_HYBRID_ACTIVE",
                                   "--repo", "CM0077/daily-scan"], text=True, stderr=subprocess.DEVNULL, timeout=45)
    if flag.strip() != "yes":
        raise ValueError("GitHub cutover pending")
    result = client.send("preference", preference="AUTO")
    if result.get("preference") != "AUTO" or result.get("active"):
        raise ValueError("Coordinator not idle")
    try:
        for task in tasks:
            task.Enabled = True
            if not task.Enabled:
                raise RuntimeError("Task did not enable")
        # Write the marker last so a pending task cannot scan during setup.
        marker.touch(exist_ok=False)
    except BaseException:
        for task in tasks:
            task.Enabled = False
        raise
    print("AUTO enabled. Four Windows tasks ready for the next session.")
    return 0


def deactivate():
    assert_private(STATE)
    (STATE / "HYBRID-ENABLED").unlink(missing_ok=True)
    for task in installed_tasks():
        task.Enabled = False
    print("Local starts disabled. An active lease may finish.")


def run(mode):
    if mode in ("intraday", "close", "delivery", "sync"):
        if not (STATE / "HYBRID-ENABLED").is_file():
            print("Hybrid activation marker absent")
            return 0
        if (ROOT.parent / "DailyScanRunner" / "state" / "LIVE-ENABLED").exists():
            raise ValueError("Legacy PC runner is still enabled")
    cfg = read_config()
    env = os.environ.copy()
    if mode == "sync":
        env["DAILY_SCAN_ARCHIVE_KEY"] = cfg["archive"]
        command = [sys.executable, "-B", str(HERE / "nightly_sync.py"), "--state", str(STATE)]
    else:
        env.update(DAILY_SCAN_COORDINATOR_ORIGIN=cfg["origin"], DAILY_SCAN_COORDINATOR_KEY=cfg["key"])
        command = [sys.executable, "-B", str(HERE / "hybrid_runner.py"), mode, "--engine", str(ROOT / "engine"), "--state", str(STATE)]
    return subprocess.call(command, env=env)

def main():
    p = argparse.ArgumentParser()
    p.add_argument("command", choices=("check", "activate", "deactivate", "test", "test-tasks", "prepare", "register", "bootstrap", "configure", "status", "AUTO", "PC", "CLOUD", "intraday", "close", "delivery", "sync"))
    a = p.parse_args()
    try:
        if a.command == "check":
            check_setup()
        elif a.command == "activate":
            return activate()
        elif a.command == "deactivate":
            deactivate()
        elif a.command == "test":
            test_private()
        elif a.command == "test-tasks":
            register_tasks(test=True)
        elif a.command == "register":
            register_tasks()
        elif a.command == "prepare":
            make_private(STATE)
            print("Private state prepared; no scanning activated.")
        elif a.command == "bootstrap":
            bootstrap()
        elif a.command == "configure":
            configure()
        else:
            return run(a.command)
        return 0
    except Exception as exc:
        if a.command in ('test','test-tasks'):
            raise
        # Do not print secrets or private API responses.
        print(f"Windows host stopped safely ({type(exc).__name__}).", file=sys.stderr)
        return 3

if __name__ == "__main__":
    raise SystemExit(main())
