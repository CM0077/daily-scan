import unittest
from datetime import timedelta
from unittest.mock import patch
import pandas as pd
from provider_delivery_preview_runner import run, CAP
from provider_delivery_preview import IST

class RunnerTest(unittest.TestCase):
    def test_runs_all_six_exact_slots_without_confirmed_publication(self):
        class Job:
            def __init__(self): self.writes=[]
            def state(self, mode):
                assert mode=='delivery'
                return {'opening_liquidity_session':'2026-12-17',
                        'opening_liquidity_symbols':[f'ABC{i}' for i in range(35)]}
            def _post(self,path,payload,expect):
                assert (path,expect)==('result',204)
                assert payload['kind']=='delivery_preview' and payload['provisional']
                self.writes.append(payload)
        class Feed:
            calls=0
            def instruments(self): return {f'ABC{i}':f'KEY{i}' for i in range(35)}
            def candles(self,*_): self.calls+=1; return []
        current=pd.Timestamp('2026-12-18 09:18',tz=IST)
        def pause(sec):
            nonlocal current
            current+=timedelta(seconds=sec)
        def preview(slot, holidays, figures, bench):
            assert len(figures)==CAP
            return dict(kind='delivery_preview', provisional=True, state='ready',
                        evaluated=CAP, as_of=slot.isoformat())
        job,feed=Job(),Feed()
        with patch('provider_delivery_preview_runner.daily_bars',return_value=None),              patch('provider_delivery_preview_runner.build_preview',side_effect=preview):
            self.assertEqual(run(job, feed, {'2026-12-25':'Christmas'}, lambda:current,pause),6)
        self.assertEqual([x['as_of'][11:16] for x in job.writes],['09:30','09:35','09:45','10:05','10:45','12:05'])
        self.assertEqual(feed.calls, 6 * (CAP + 1))
