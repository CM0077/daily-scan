"""Fixed, prospective Upstox Owner paper experiment. Never modifies an order or a BUY."""
from datetime import date
from math import isfinite
from statistics import mean

VERSION = 'confirmation-1'
SLIP, FEE = 0.0005, 0.001


def finite(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and isfinite(value)


def day(value):
    try:
        return isinstance(value, str) and date.fromisoformat(value).isoformat() == value
    except ValueError:
        return False


def owner_source(record):
    """The private state route omits source tags on older Upstox records."""
    if not isinstance(record, dict):
        return False
    if record.get("replay") or record.get("hypothetical") or record.get("is_replay"):
        return False
    if any(str(record.get(key, "")).strip().lower() in {"replay", "research", "backtest", "historical replay"}
           for key in ("kind", "scope", "mode")):
        return False
    return all(str(record[key]).strip().lower() in {"upstox", "upstox v3", "upstox v3 ohlcv"}
               for key in ("provider", "source", "data_source") if key in record)


def owner_identity(row):
    """Validate provenance before grouping, so a replay cannot mask a live row."""
    if not owner_source(row):
        return None
    session, symbol = row.get("session"), row.get("sym")
    if not day(session) or not isinstance(symbol, str) or not symbol.strip():
        return None
    for key in ("paper", "price_hit", "screen_v1"):
        if row.get(key) is not None and not owner_source(row[key]):
            return None
    return session, symbol.strip().upper()


def unique_owner_rows(rows):
    """Collapse identical copies, quarantine conflicting copies in either order."""
    by_signal = {}
    for row in rows:
        key = owner_identity(row)
        if key is None:
            continue
        if row["sym"] != key[1]:
            row = dict(row, sym=key[1])
        if key not in by_signal:
            by_signal[key] = row
        elif by_signal[key] != row:
            by_signal[key] = None
    return (row for row in by_signal.values() if row is not None)


def payoff(entry, stop, target):
    """Indicative net reward per rupee at risk. Actual paper fills use the next bar."""
    if not all(map(finite, (entry, stop, target))) or not 0 < stop < entry < target:
        return {}
    ratios = []
    for multiplier in (1, 2):
        buy = entry * (1 + SLIP * multiplier) * (1 + FEE * multiplier)
        sell_factor = (1 - SLIP * multiplier) * (1 - FEE * multiplier)
        loss, gain = buy - stop * sell_factor, target * sell_factor - buy
        if not (loss > 0 and isfinite(loss) and isfinite(gain) and isfinite(gain/loss)):
            return {}
        ratios.append(gain/loss)
    return dict(net_rr=round(ratios[0], 3), stress_rr=round(ratios[1], 3),
                break_even=round(100/(1+ratios[0]), 2) if ratios[0] > 0 else None,
                robust=ratios[1] >= 1)


def assess(signal, features, context, intraday):
    cost = payoff(signal.get('enter'), signal.get('stop'), signal.get('t1'))
    missing, failed = [], []

    def check(label, value, valid, passed):
        if not valid(value):
            missing.append(label)
        elif not passed(value):
            failed.append(label)

    if intraday:
        for name in ('5m', '15m', '30m'):
            check(name, features.get(name), lambda x: x in ('Up', 'Flat', 'Down'), lambda x: x == 'Up')
    else:
        for name in ('5d', '20d'):
            check(name, features.get(name), finite, lambda x: x > 0)
    for key, label in [('edge','vs Nifty'), ('cmf','CMF'), ('obv_delta','OBV')]:
        check(label, features.get(key), finite, lambda x: x > 0)
    breakout = features.get('breakout_state' if intraday else 'breakout')
    check('breakout', breakout, lambda x: x in ('Above resistance', 'Extended', 'Failed close',
          'Wick rejection', 'Below resistance'), lambda x: x == 'Above resistance')
    check('breadth', context.get('advancing'), lambda x: finite(x) and 0 <= x <= 100, lambda x: x >= 50)
    if not cost:
        missing.append('trade levels')
    elif not cost.pop('robust'):
        failed.append('2× costs')
    return dict(version=VERSION, decision='Incomplete' if missing else 'Excluded' if failed else 'Kept',
                missing=missing, failed=failed, **cost)


def attach(result):
    intraday = result['mode'] == 'intraday'
    features = {r['symbol']: r if intraday else r.get('research', {})
                for r in result.get('technical_rows' if intraday else 'lookup', [])}
    for signal in result['signals']:
        if signal.get('side') == 'BUY':
            signal['screen_v1'] = assess(signal, features.get(signal['sym'], {}),
                                         result.get('context', {}), intraday)


def stress(paper):
    """Reprice the same simulated fills with double friction. No change in exit order."""
    buy, sell = paper.get('fill'), paper.get('exit')
    if not all(finite(x) and x > 0 for x in (buy, sell)):
        return None
    buy = buy / (1+SLIP) * (1+2*SLIP)
    sell = sell / (1-SLIP) * (1-2*SLIP)
    value = 100*(sell*(1-2*FEE)-buy*(1+2*FEE))/buy
    return value if isfinite(value) else None


def group(rows):
    closed = [r for r in rows if r['state'] == 'closed']
    values = [r['pct'] for r in closed]
    result = dict(count=len(rows), closed=len(values), days=len({r['day'] for r in closed}),
                  no_fill=sum(r['state']=='no fill' for r in rows),
                  ambiguous=sum(r['state']=='ambiguous' for r in rows))
    if values:
        result.update(positive=sum(v > 0 for v in values), avg=round(mean(values), 4),
                      worst=round(min(values), 4), stress=round(mean(r['stress'] for r in closed), 4))
    return result


def compare(rows, asof):
    """Use only frozen decisions. Never reconstruct a classification from later bars."""
    observations = []
    for r in unique_owner_rows(rows):
        if not isinstance(r.get('screen_v1'),dict):
            continue
        record = r['screen_v1']
        session = r['session']
        decision = record.get('decision')
        if (record.get('version') != VERSION or decision not in ('Kept','Excluded','Incomplete')
                or session > asof):
            continue
        paper = r['paper'] if isinstance(r.get('paper'),dict) else {}
        state, end = paper.get('state'), str(paper.get('ended',''))[:10]
        doubled = stress(paper)
        if (paper.get('version') != 'owner-v1' or state not in ('closed','ambiguous','no fill')
                or (state != 'no fill' and not (day(end) and session <= end <= asof))
                or (state == 'closed' and (not finite(paper.get('pct')) or not finite(paper.get('net')) or doubled is None))):
            state = 'unresolved'
        observations.append(dict(day=session, decision=decision, state=state, end=end,
                                 pct=paper.get('pct'), stress=doubled))
    result = dict(version=VERSION, stage='Collecting first 20 signal dates', groups={}, blocks=[])
    for label, choices in [('All tracked', ('Kept','Excluded','Incomplete')),
                           ('Complete inputs', ('Kept','Excluded')), ('Kept', ('Kept',)),
                           ('Excluded', ('Excluded',)), ('Incomplete', ('Incomplete',))]:
        result['groups'][label] = group([r for r in observations if r['decision'] in choices])
    after = ''
    for label in ('Validation','Later paper'):
        dates = sorted({r['day'] for r in observations if r['day'] > after})[:20]
        if len(dates) < 20:
            return result
        sample = [r for r in observations if r['day'] in dates and r['decision'] != 'Incomplete']
        if any(r['state'] == 'unresolved' for r in sample):
            result['stage'] = label + ' · waiting for outcomes'
            return result
        base = group(sample)
        kept = group([r for r in sample if r['decision']=='Kept'])
        result['blocks'].append(dict(name=label, start=dates[0], end=dates[-1], base=base, kept=kept))
        if (base['closed'] < 30 or kept['closed'] < 10 or kept['days'] < 5
                or base['closed'] - kept['closed'] < 10):
            result['stage'] = label + ' · insufficient comparable trades'
            return result
        if any(kept[key] <= max(0, base[key]) for key in ('avg','stress')):
            result['stage'] = label + ' · no consistent advantage'
            return result
        after = max([dates[-1]] + [r['end'] for r in sample if r['state'] != 'no fill'])
        result['stage'] = 'Collecting 20 later signal dates'
    result['stage'] = 'Eligible for manual review only'
    return result
