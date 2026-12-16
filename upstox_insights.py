"""Owner research, calculated from existing data. Never submit or promote a signal."""
from datetime import date
from math import isfinite
import numpy as np
import pandas as pd

MODEL_VERSION = 'owner-score-logit-v1'

SECTORS = {'bank':'Banks','it':'IT','auto':'Auto','pharma':'Pharma','fmcg':'FMCG',
           'metal':'Metals','realty':'Real estate','energy':'Energy'}


def change(a,b):
    return round(100*(float(a)/float(b)-1),3) if b>0 else None


def bars_view(frame, resistance, atr, intraday):
    """Input is already clipped to the scan boundary. No partial higher bars."""
    if not {'open','high','low','close','volume'}<=set(frame.columns):
        return {}
    o,h,l,c,v = (frame[k].to_numpy(dtype=float) for k in ('open','high','low','close','volume'))
    n=len(c)
    if not n or not (np.isfinite([o[-1],h[-1],l[-1],c[-1],atr,resistance]).all()
                     and min(atr,resistance,c[-1])>0):
        return {}
    result={}
    def direction(a,b):
        return 'Up' if a>b else 'Down' if a<b else 'Flat'
    if intraday:
        for count in (1,3,6):
            end=n//count*count
            if end:
                result[str(5*count)+'m']=direction(c[end-1],o[end-count])
    else:
        for count in (1,5,20):
            if n>count:
                result[str(count)+'d']=change(c[-1],c[-count-1])
    span=h[-1]-l[-1]
    body=abs(c[-1]-o[-1])
    upper=h[-1]-max(c[-1],o[-1])
    lower=min(c[-1],o[-1])-l[-1]
    result['candle']=('Flat' if span==0 else 'Doji' if body<=.1*span else
        'Lower wick' if lower>=2*body and upper<body else
        'Upper wick' if upper>=2*body and lower<body else
        'Bullish engulfing' if n>1 and o[-1]<=c[-2]<o[-2]<=c[-1] and c[-1]>o[-1] else
        'Bearish engulfing' if n>1 and c[-1]<=o[-2]<c[-2]<=o[-1] and c[-1]<o[-1] else
        direction(c[-1],o[-1]))
    result['atr_pct']=round(float(100*atr/c[-1]),3)
    if not intraday or n>=3:
        result['zone']=[round(float(resistance),2),round(float(resistance+(.5 if intraday else .75)*atr),2)]
        result['extension']=round(float((c[-1]-resistance)/atr),3)
    if not intraday or n>3:
        failed=bool(np.any(c[3:-1]>resistance)) if intraday else False
        if not intraday and n>=22:
            # Was yesterday's close above its preceding resistance before falling back?
            failed=c[-2]>max(h[-22:-2]) and c[-1]<=max(h[-22:-2])
        result['breakout']=('Extended' if c[-1]>result['zone'][1] else 'Above resistance' if c[-1]>resistance
             else 'Failed close' if failed else 'Wick rejection' if h[-1]>resistance else 'Below resistance')
    if n>=5:
        k=min(n,20)
        hi,lo,px,vol=h[-k:],l[-k:],c[-k:],v[-k:]
        if vol.sum()>0:
            mult=np.divide(2*px-hi-lo,hi-lo,out=np.zeros_like(px),where=hi>lo)
            result['cmf']=round(float(np.dot(mult,vol)/vol.sum()),3)
            result['flow_bars']=k
            result['obv_delta']=int(np.dot(np.sign(np.diff(px)),vol[1:]))
    return result


def sector_row(raw, day, intraday):
    sample=raw.loc[raw.index.date<=day]
    if sample.empty or sample.index[-1].date()!=day:
        return {}
    prices=sample.close.to_numpy()
    if intraday:
        prices=sample.loc[sample.index.date==day].close.to_numpy()
        if len(prices)<6:
            return {}
        return dict(recent=change(prices[-1],prices[-4]),previous=change(prices[-4],
                    prices[-7] if len(prices)>=7 else sample.loc[sample.index.date==day].open.iloc[0]))
    if len(prices)<11:
        return {}
    return dict(recent=change(prices[-1],prices[-6]),previous=change(prices[-6],prices[-11]))


def environment(indices, breadth, bias):
    def pct(k):
        q=indices.get(k,{})
        return q.get('session_change') if not q.get('delayed') else None
    ref=pct('nifty')
    vix=pct('vix')
    total=sum(breadth.get(k,0) for k in ('up','down','flat'))
    advancing=round(100*breadth['up']/total,1) if total else None
    label='Insufficient data'
    if ref is not None and total:
        label=('Broad uptrend' if bias in ('LONG','BULLISH') and advancing>=60
               else 'Broad downtrend' if bias in ('SHORT','BEARISH') and advancing<=40 else 'Mixed')
    rows=[]
    for key,name in SECTORS.items():
        x=pct(key)
        if x is None or ref is None:
            continue
        data=indices[key]
        row=dict(name=name,edge=round(x-ref,3))
        if data.get('recent') is not None and data.get('previous') is not None:
            row.update(recent=data['recent'],previous=data['previous'],
                       acceleration=round(data['recent']-data['previous'],3))
        rows.append(row)
    return dict(regime=label,advancing=advancing,vix_change=vix,
                sectors=sorted(rows,key=lambda x:-x['edge']))


def daily_rows(result,frames,benchmark,day):
    ref=benchmark.loc[benchmark.index.date<=day].close
    if len(ref)<22 or ref.index[-1].date()!=day:
        return
    for r in result['lookup']:
        sym=r['symbol']
        if sym not in frames or not r.get('breakout') or not r.get('atr'):
            continue
        daily=frames[sym]
        bars=daily.loc[daily.index.date<=day].tail(22)
        if len(bars)!=22 or not np.array_equal(bars.index.date,ref.index[-22:].date):
            continue
        features=bars_view(bars,r['breakout'],r['atr'],False)
        if '20d' in features:
            features['edge']=round(features['20d']-change(ref.iloc[-1],ref.iloc[-21]),3)
            r['research']=features
    eligible=sorted([r for r in result['lookup'] if 'research' in r],key=lambda r:-r['research']['edge'])
    for i,r in enumerate(eligible,1):
        r['research']['rank']=i


def fit(rows):
    """Regularized one-feature logistic model for net-positive simulated trades."""
    x=np.array([r[1] for r in rows],float)
    y=np.array([r[2] for r in rows],float)
    if len(x)<60 or len(set(r[0] for r in rows))<20 or min(y.sum(),len(y)-y.sum())<10 or x.std()<1e-8:
        return None
    z=np.column_stack((np.ones(len(x)),np.clip((x-x.mean())/x.std(),-4,4)))
    w=np.zeros(2)
    penalty=np.diag([0.,2.])
    for _ in range(12):
        p=1/(1+np.exp(-np.clip(z@w,-20,20)))
        w-=np.linalg.solve((z.T*(p*(1-p)))@z+penalty,z.T@(p-y)+penalty@w)
    return dict(center=float(x.mean()),scale=float(x.std()),intercept=float(w[0]),slope=float(w[1]),
                base=float(y.mean()),trained=len(rows),through=max(r[3] for r in rows))


def estimate(model,score):
    z=np.clip((float(score)-model['center'])/model['scale'],-4,4)
    return float(1/(1+np.exp(-np.clip(model['intercept']+model['slope']*z,-20,20))))


def walk(rows,asof):
    """Exclude same-day exits from each training window. Freeze for each 5-date fold."""
    data=[]
    for r in rows:
        p=r.get('paper',{})
        end=str(p.get('ended',''))[:10]
        if (p.get('state')!='closed' or p.get('version')!='owner-v1' or r.get('score') is None
              or not r.get('session') or not r['session']<=end<=asof or p.get('net') is None):
            continue
        try:
            score, net = float(r['score']), float(p['net'])
            if date.fromisoformat(r['session']) > date.fromisoformat(end):
                continue
        except (TypeError, ValueError, OverflowError):
            continue
        if isfinite(score) and isfinite(net):
            data.append((r['session'],score,int(net>0),end))
    dates=sorted({r[0] for r in data})
    predictions=[]
    folds=0
    for i in range(20,len(dates)-4,5):
        model=fit([r for r in data if r[3]<dates[i]])
        if model is None:
            continue
        folds+=1
        for session,score,y,_ in data:
            if dates[i]<=session<=dates[i+4]:
                predictions.append(((estimate(model,score)-y)**2,(model['base']-y)**2))
    info=dict(closed=len(data),tested=len(predictions),folds=folds,
              stage='Collecting settled trades',asof=asof)
    if predictions:
        brier,base=np.mean(predictions,axis=0)
        info.update(brier=round(float(brier),5),baseline=round(float(base),5),stage='Insufficient later tests')
        if folds>=3 and len(predictions)>=60:
            info['stage']='No validation advantage'
            model=fit(data)
            if model and brier<base:
                info.update(stage='Paper estimates only',model=model)
    return info


def predict(signals,info,session):
    model=info.get('model')
    if not model or model['through']>=session:
        return
    for row in signals:
        if row.get('side')=='BUY' and row.get('score') is not None:
            row['paper_probability']=round(estimate(model,row['score']),4)
            row['model_through']=model['through']
            row['model_version']=MODEL_VERSION
            row['base_probability']=round(model['base'],4)


def forecast(row):
    return {k:row[k] for k in ('paper_probability','model_through','model_version','base_probability','observed_regime') if k in row}


def evidence(rows,asof):
    info=walk(rows,asof)
    settled=[r for r in rows if r.get('paper',{}).get('state')=='closed'
             and r['paper'].get('version')=='owner-v1' and r['paper'].get('ended')
             and str(r['paper']['ended'])[:10]<=asof]
    if settled:
        values=np.array([r['paper']['pct'] for r in settled if r['paper'].get('pct') is not None])
        if len(values):
            info['risk']=dict(n=len(values),win_pct=round(float(np.mean(values>0)*100),2),
                              median=round(float(np.median(values)),3),worst=round(float(min(values)),3),
                              downside=round(float(np.sqrt(np.mean(np.minimum(values,0)**2))),3))
    info['by_regime']=[]
    for regime in ('Broad uptrend','Broad downtrend','Mixed'):
        subset=[r['paper']['pct'] for r in settled if r.get('observed_regime')==regime and r['paper'].get('pct') is not None]
        if subset:
            info['by_regime'].append(dict(name=regime,n=len(subset),avg=round(float(np.mean(subset)),3)))
    measured=[]
    other_versions=0
    for r in settled:
        through, session = r.get('model_through'), r.get('session')
        try:
            if not date.fromisoformat(through)<date.fromisoformat(session)<=date.fromisoformat(str(r['paper']['ended'])[:10]):
                continue
            prediction,base,net=float(r['paper_probability']),float(r['base_probability']),float(r['paper']['net'])
        except (KeyError, TypeError, ValueError, OverflowError):
            continue
        if isfinite(net) and 0<=prediction<=1 and 0<=base<=1:
            if r.get('model_version')!=MODEL_VERSION:
                other_versions+=1
                continue
            outcome=int(net>0)
            measured.append(((prediction-outcome)**2,(base-outcome)**2))
    info['prospective']=len(measured)
    info['prospective_other_versions']=other_versions
    if measured:
        error,baseline=np.mean(measured,axis=0)
        info['paper_probability_error']=round(float(error),5)
        info['base_probability_error']=round(float(baseline),5)
        if len(measured)>=30 and error>=baseline:
            info.pop('model',None)
            info['stage']='Paused · forward results below baseline'
    return info


def compact(payload):
    """Keep the primary scan available under the private bridge upload limit."""
    import json
    def size():
        return len(json.dumps(payload,separators=(',',':'),allow_nan=False).encode())
    if size()<=1450000:
        return
    payload['research_trimmed']=True
    payload.pop('charts',None)
    if size()>1450000:
        payload.pop('price_history',None)
    if size()>1450000:
        for r in payload.get('lookup',[]):
            r.pop('research',None)
