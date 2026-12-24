"""Private file archive. Each scan is a new directory. No retention policy or network."""
import csv
import hashlib
import io
import json
import os
import shutil
import tempfile
from datetime import date,datetime
from pathlib import Path
from zoneinfo import ZoneInfo

IST=ZoneInfo('Asia/Kolkata')
COLUMNS=('symbol','status','score','price','time_ist','reason','checklist','news','entry','stop','target1','target2','breakout','rvol','details')
KEEP=('metrics','session','mode','status','time_ist','data_source','candle_end','receipt','cost_study','outcomes','paper_summary','timing','operations')
FIELDS='price current_price score reason checklist news news_headline entry enter stop t1 target1 t2 target2 session signal_time time_ist breakout rvol rsi atr adx ema9 ema20 ema50 ema200 turnover_cr move edge vwap bias side setup observed_regime'.split()


def encode(v):
    return json.dumps(v,sort_keys=True,ensure_ascii=False,allow_nan=False,separators=(',',':'),
                      default=lambda t:t.item() if hasattr(t,'item') else t.isoformat())


def cell(v):
    if v is None:
        return ''
    if isinstance(v,(list,dict)):
        return encode(v)
    if isinstance(v,str) and v.lstrip().startswith(('=','+','-','@')):
        return "'"+v
    return v


def stock_rows(snapshot):
    """Retain original signal and diagnostic records even if one symbol appears in both."""
    rows={}
    for group in ('lookup','technical_rows','watches','signals'):
        for r in snapshot.get(group,[]):
            sym=r.get('symbol') or r.get('sym')
            if not sym:
                raise ValueError('Cannot archive anonymous stock')
            row=rows.setdefault(sym,dict(symbol=sym,time_ist=snapshot['time_ist'],details={}))
            if group in row['details']:
                if row['details'][group]=={k:r[k] for k in FIELDS if k in r}:
                    continue
                raise ValueError('Conflicting stock records')
            raw={k:r[k] for k in FIELDS if k in r}
            row['details'][group]=raw
            for k in COLUMNS[2:-1]:
                if k in r:
                    row[k]=r[k]
            for src,dst in [('enter','entry'),('t1','target1'),('t2','target2'),('current_price','price'),('signal_time','time_ist')]:
                if src in r:
                    row[dst]=r[src]
            status={'signals':'BUY','watches':'WATCH'}.get(group,r.get('status'))
            row['status']=status or ('WAIT' if r.get('reason','').startswith('WAIT') else 'DO NOT BUY')
            if group in ('signals','watches') and 'reason' not in r:
                row['reason']=None
    return list(rows.values())


def bundle(root,day,mode,files):
    """Publish only after all files are flushed. Rerunning identical input is idempotent."""
    path=Path(root).resolve()
    if date.fromisoformat(day).isoformat()!=day or mode not in ('intraday','delivery','review','history'):
        raise ValueError('Invalid archive identity')
    if any((d/'.git').exists() for d in [path,*path.parents]):
        raise ValueError('Archive outside Git only')
    if any(not k or Path(k).name!=k or k in ('.','..','manifest.json') for k in files):
        raise ValueError('Invalid file')
    parent=path/day/mode
    parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    if not parent.resolve().is_relative_to(path):
        raise ValueError('Archive path escaped')
    manifest={k:hashlib.sha256(v).hexdigest() for k,v in files.items()}
    stamp=encode(manifest).encode()
    dst=parent/hashlib.sha256(stamp).hexdigest()
    tmp=Path(tempfile.mkdtemp(dir=parent,prefix='.pending-'))
    try:
        for name,data in {**files,'manifest.json':stamp}.items():
            with (tmp/name).open('xb') as f:
                f.write(data)
                f.flush()
                os.fsync(f.fileno())
            (tmp/name).chmod(0o400)
        try:
            tmp.rename(dst)
        except OSError:
            if not dst.is_dir() or dst.is_symlink():
                raise
        if (dst/'manifest.json').read_bytes()!=stamp or any(
            hashlib.sha256((dst/k).read_bytes()).hexdigest()!=v for k,v in manifest.items()):
            raise ValueError('Archive content changed')
        return dst
    finally:
        if tmp.exists():
            shutil.rmtree(tmp)


def save(root,snapshot):
    stamp=datetime.fromisoformat(snapshot['time_ist'])
    if stamp.tzinfo is None:
        raise ValueError('Missing scan timezone')
    d=snapshot.get('session') or str(stamp.astimezone(IST).date())
    rows=stock_rows(snapshot)
    obj={k:snapshot[k] for k in KEEP if k in snapshot}
    obj.update(rows=rows,session=d,format=1)
    table=io.StringIO(newline='')
    out=csv.writer(table)
    out.writerow(['session','mode','scan_ist',*COLUMNS])
    for row in rows:
        out.writerow([d,obj['mode'],obj['time_ist'],*[cell(row.get(k)) for k in COLUMNS]])
    return bundle(root,d,obj['mode'],{'stocks.csv':table.getvalue().encode('utf-8-sig'),
                                    'scan.json':encode(obj).encode()})


def capture(snapshot):
    """Only a configured isolated runner can enable durable file export."""
    root=os.getenv('DAILY_SCAN_ARCHIVE')
    if root:
        if not Path(root).is_absolute():
            raise ValueError('Use an absolute archive path')
        save(root,snapshot)
