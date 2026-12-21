"""Staged PC/cloud supervisor. Never use the uncoordinated publisher in this mode."""
from __future__ import annotations
import argparse, json, os, re, sys, threading, time, urllib.request, urllib.error
from pathlib import Path
from datetime import datetime, timedelta, timezone
from tempfile import NamedTemporaryFile
import subprocess

PIN="0f5b8eecfbad114bb15662a7e92226e82df70613"
IST=timezone(timedelta(hours=5,minutes=30))
MODES=("intraday","close","delivery")

class Denied(Exception): pass
class LeaseLost(BaseException): pass
class FeedResponse(Exception): pass

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs): return None

class Client:
    def __init__(self,actor,origin,key):
        if actor not in ("pc","cloud") or not re.fullmatch(r"https://[a-z0-9.-]+\.(?:workers|pages)\.dev",origin) or not re.fullmatch(r"[A-Za-z0-9_-]{43,}",key):
            raise ValueError("Coordinator not configured")
        self.actor,self.origin,self.key=actor,origin,key
        self.opener=urllib.request.build_opener(NoRedirect())
        self._pause_lock=threading.Lock()
        self._pause_until=0.0
        self._pause_reason=""
    def send(self,op,**body):
        route=body.get("path")
        payload=body.get("payload")
        candle=(op=="bridge" and route=="read" and isinstance(payload,dict)
                and not payload.get("resource")
                and str(payload.get("path","")).startswith("/v3/historical-candle/"))
        if candle:
            with self._pause_lock:
                # Let the coordinator handle the last seconds, including
                # HTTP rounding and transit time, before any upstream read.
                if time.monotonic()+3<self._pause_until:
                    raise FeedResponse(self._pause_reason)
        req=urllib.request.Request(self.origin+"/coordinate",method="POST",headers={"Authorization":"Bearer "+self.key,"Content-Type":"application/json","User-Agent":"DailyScanHybrid/1.0"},data=json.dumps({"actor":self.actor,"op":op,**body},allow_nan=False,separators=(",",":")).encode())
        try:
            with self.opener.open(req,timeout=25) as res:
                expected = 204 if op == "bridge" and body.get("path") == "result" else 200
                if res.status != expected:
                    raise Denied("Missing coordinator acknowledgement")
                if expected == 204:return None
                raw=res.read(4_000_001)
                if len(raw)>4_000_000:raise Denied("Oversized response")
                return json.loads(raw)
        except urllib.error.HTTPError as exc:
            # An upstream feed outage should use the engine's rate-limit and WAIT handling.
            # Never retry an expired or unauthorized lease.
            exc.close()
            if op == 'bridge' and exc.code in (401,429,500,502,503,504):
                label = 'Owner feed'
                if exc.code == 429:
                    headers=exc.headers or {}
                    source=headers.get("X-Scan-Pause")
                    seconds=headers.get("Retry-After","")
                    # The pinned engine stops a batch on HTTP 429. Its separate
                    # exponential timer only applies to uncoordinated responses.
                    if (candle and source in ("provider","cooldown","budget")
                            and re.fullmatch(r"[1-9][0-9]{0,8}",seconds)):
                        reason=("Shared request budget" if source=="budget" else "Upstox candle pause")+" HTTP 429"
                        with self._pause_lock:
                            until=time.monotonic()+int(seconds)
                            if until>self._pause_until:
                                self._pause_until,self._pause_reason=until,reason
                            raise FeedResponse(self._pause_reason) from None
                    label = 'Upstox rate limit' if candle else {
                        'result': 'Publication rate limit', 'state': 'State rate limit',
                        'read': 'Supplemental feed rate limit'
                    }.get(route, 'Bridge rate limit')
                raise FeedResponse(f"{label} HTTP {exc.code}") from None
            raise Denied("Coordinator rejected the request") from None
        except (OSError,ValueError,urllib.error.URLError):
            raise Denied("Coordinator request failed") from None

class Lease:
    def __init__(self,client,mode):
        self.client,self.mode=client,mode
        self.record=None
        self.stop=threading.Event()
        self.lost=threading.Event()
    def __enter__(self):
        self.record=self.client.send("claim",mode=self.mode)
        if not self.record or not self.record.get("id"):raise Denied("No lease")
        self.worker=threading.Thread(target=self.heartbeat,daemon=True)
        self.worker.start();return self
    def heartbeat(self):
        while not self.stop.wait(20):
            try:self.client.send("renew",mode=self.mode,id=self.record["id"])
            except Denied:self.lost.set();return
    def bridge(self,path,payload):
        if self.lost.is_set():raise LeaseLost("Lease lost")
        try:
            return self.client.send("bridge",mode=self.mode,id=self.record["id"],path=path,payload=payload)
        except Denied:
            self.lost.set();raise LeaseLost("Bridge unavailable") from None
    def __exit__(self,*exc):
        self.stop.set();self.worker.join(timeout=26)
        try:self.client.send("release",mode=self.mode,id=self.record["id"])
        except Denied:pass

def atomic_json(path,doc):
    path.parent.mkdir(parents=True,exist_ok=True)
    temp=None
    try:
        with NamedTemporaryFile(mode="w",encoding="utf-8",dir=path.parent,delete=False) as f:
            temp=Path(f.name)
            json.dump(doc,f,allow_nan=False,separators=(",",":"));f.flush();os.fsync(f.fileno())
        os.replace(temp,path)
    finally:
        if temp is not None:temp.unlink(missing_ok=True)

def engine_check(engine):
    def git(*args):return subprocess.check_output(["git","-C",str(engine),*args],text=True,stderr=subprocess.DEVNULL).strip()
    if git("rev-parse","HEAD")!=PIN or git("status","--porcelain","--untracked-files=all"):raise ValueError("Engine revision or checkout is unexpected")

def allowed(mode,now,holidays):
    t=now.hour*60+now.minute
    day=now.date()
    if day.year!=2026 or day.weekday()>=5 or not holidays or day.isoformat() in holidays:return False
    return t<1020 and (525<=t<871 if mode=="intraday" else t>=(932 if mode=="close" else 970))

def run(mode,engine,state,client):
    engine=engine.resolve();state=state.resolve()
    if state.is_relative_to(engine):raise ValueError("State outside checkout required")
    if not (state/"HYBRID-ENABLED").is_file():print("Hybrid activation marker absent");return 0
    engine_check(engine)
    holidays=json.loads((engine/"calendar_dates.json").read_text())
    if not allowed(mode,datetime.now(IST),holidays):return 0
    sys.dont_write_bytecode=True
    os.chdir(engine)
    sys.path.insert(0,str(engine))
    import provider_owner_job as owner
    import provider_owner_scan as scanner
    import provider_schedule as schedule
    import pandas as pd
    with Lease(client,mode) as lease:
        class CoordinatedJob(owner.OwnerJob):
            def __init__(self):
                self._last_result=None
            def _post(self,path,payload,expect):
                try:
                    result=lease.bridge(path,payload)
                except FeedResponse as error:
                    raise owner.FeedError(str(error)) from None
                if path=="result":
                    # Acknowledge and preserve the actual published snapshot locally.
                    stamp=str(payload.get("time_ist",""))
                    day=str(payload.get("session") or stamp)[:10]
                    if re.fullmatch(r"\d{4}-\d{2}-\d{2}",day):
                        atomic_json(state/"archive"/day/(mode+"-"+re.sub(r"[^0-9]","",stamp[:19])+".json"),payload)
                return result
        owner.OwnerJob=CoordinatedJob
        schedule.OwnerJob=CoordinatedJob
        reason = schedule.skip_reason(mode,pd.Timestamp.now(tz="Asia/Kolkata"),holidays,CoordinatedJob())
        if reason:
            print("No scan started:", reason)
            return 0
        out=state/"latest"/(mode+".json");out.parent.mkdir(parents=True,exist_ok=True)
        sys.argv=["provider_owner_scan.py",mode,"--cloud-owner","--out",str(out)]+(["--watch"] if mode=="intraday" else [])
        rc=scanner.main()
        if rc==0 and mode!="intraday":
            result=json.loads(out.read_text(encoding="utf-8"));name=result.get("private_pdf",{}).get("name")
            if not name:return 2
            strategy="intraday" if mode=="close" else "delivery"
            for pause in (1,10,25,30):
                time.sleep(pause)
                if name in CoordinatedJob().state(strategy).get("report_files",[]):break
            else:return 2
        return rc

def main():
    p=argparse.ArgumentParser()
    p.add_argument("command",choices=(*MODES,"status","AUTO","PC","CLOUD"))
    p.add_argument("--engine",type=Path);p.add_argument("--state",type=Path)
    p.add_argument("--actor",choices=["pc","cloud"],default="pc")
    a=p.parse_args()
    try:
        client=Client(a.actor,os.environ.get("DAILY_SCAN_COORDINATOR_ORIGIN",""),os.environ.get("DAILY_SCAN_COORDINATOR_KEY",""))
        if a.command=="status":
            result=client.send("status")
            if a.actor=="cloud":
                result.update(client.send("probe"))
                if not result.get("connected"):
                    print("Coordinator reachable. Internal connections incomplete.",file=sys.stderr)
                    return 3
            print(json.dumps(result));return 0
        if a.command in ("AUTO","PC","CLOUD"):print(json.dumps(client.send("preference",preference=a.command)));return 0
        if a.engine is None or a.state is None:return 2
        return run(a.command,a.engine,a.state,client)
    except (Denied,LeaseLost,ValueError,OSError,subprocess.SubprocessError):
        print("Hybrid runner stopped safely; check coordinator and local setup",file=sys.stderr)
        return 3
if __name__=="__main__":raise SystemExit(main())
