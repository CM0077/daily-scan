"""Upload only encrypted, acknowledged PC snapshots to the dedicated private branch."""
import argparse, base64, json, os, subprocess, sys, hashlib
from pathlib import Path
from cryptography.fernet import Fernet
REPO='CM0077/daily-scan'
REPO_ID=1495913792
BRANCH='pc-archive'
def gh(*args, input=None):
    result=subprocess.run(['gh','api',*args],input=input,text=True,capture_output=True,check=True,timeout=90)
    return json.loads(result.stdout)
def sync(state, key, api=gh):
    f=Fernet(key)
    repo=api('repos/'+REPO)
    if not repo.get('private') or repo.get('id')!=REPO_ID:raise ValueError('Wrong archive destination')
    api('repos/'+REPO+'/branches/'+BRANCH)
    for day in sorted((state/'archive').glob('????-??-??')):
        if not day.is_dir():continue
        for p in sorted(day.glob('*.json')):
            if not p.is_file():continue
            raw=json.dumps({p.name:json.loads(p.read_text())},sort_keys=True,separators=(',',':'),allow_nan=False).encode()
            # Immutable keyed content identifier avoids duplicate uploads on retry.
            import hmac
            ident=hmac.new(base64.urlsafe_b64decode(key),raw,hashlib.sha256).hexdigest()
            path=f'repos/{REPO}/contents/pc-archive/{day.name}/{ident}.fernet'
            marker=state/'synced'/day.name/ident
            if marker.exists():continue
            enc=f.encrypt(raw)
            payload={'message':'Encrypted PC archive','branch':BRANCH,'content':base64.b64encode(enc).decode()}
            try:api('-X','PUT',path,'--input','-',input=json.dumps(payload))
            except subprocess.CalledProcessError:
                # Verify a previous acknowledged upload without overwriting it.
                existing=api(path+'?ref='+BRANCH)
                if not existing.get('content') or f.decrypt(base64.b64decode(existing['content']))!=raw:raise ValueError('Archive conflict')
            marker.parent.mkdir(parents=True,exist_ok=True);marker.touch()

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--state',type=Path,required=True);args=parser.parse_args()
    try:sync(args.state,os.environ['DAILY_SCAN_ARCHIVE_KEY'].encode())
    except Exception:print('Encrypted archive sync failed safely',file=sys.stderr);sys.exit(1)
