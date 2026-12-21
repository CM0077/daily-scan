import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from datetime import datetime
from unittest.mock import Mock
from hybrid_runner import *
class Tests(unittest.TestCase):
 def test_coordinator_identifies_runner(self):
    from contextlib import nullcontext
    for actor in ('pc','cloud'):
      c=Client(actor,'https://scan-example.pages.dev','x'*43)
      c.opener=Mock(); response=Mock(status=200)
      response.read.return_value=b'{"enabled":false}'
      c.opener.open.return_value=nullcontext(response)
      self.assertEqual(c.send('status'),{'enabled':False})
      req=c.opener.open.call_args.args[0]
      self.assertEqual(req.get_header('User-agent'),'DailyScanHybrid/1.0')
      self.assertEqual(req.get_header('Authorization'),'Bearer '+'x'*43)
      self.assertEqual(json.loads(req.data),{'actor':actor,'op':'status'})
 def test_time_gates(self):
    holidays={'2026-12-25':'holiday'}
    for mode in MODES:
      self.assertFalse(allowed(mode,datetime.fromisoformat('2026-12-21T17:00:00+05:30'),holidays))
      self.assertFalse(allowed(mode,datetime.fromisoformat('2026-12-25T16:30:00+05:30'),holidays))
    self.assertTrue(allowed('intraday',datetime.fromisoformat('2026-12-21T09:20:00+05:30'),holidays))
    self.assertFalse(allowed('intraday',datetime.fromisoformat('2026-12-21T14:31:00+05:30'),holidays))
 def test_fencing_failure_stops(self):
    c=Mock();c.send.side_effect=[{'id':'test'},Denied(),None]
    with Lease(c,'intraday') as l:
      with self.assertRaises(LeaseLost):l.bridge('result',{})
      self.assertTrue(l.lost.is_set())
      with self.assertRaises(LeaseLost):l.bridge('result',{})
    self.assertEqual(c.send.call_count,3)
 def test_no_activation(self):
    with TemporaryDirectory() as d:
      self.assertEqual(run('intraday',Path(d)/'engine',Path(d)/'state',Mock()),0)
 def test_atomic_archive(self):
    with TemporaryDirectory() as d:
      p=Path(d)/'archive'/'test.json'
      atomic_json(p,{'generation':1});atomic_json(p,{'generation':2})
      self.assertEqual(json.loads(p.read_text()),{'generation':2})
      self.assertEqual(list(p.parent.iterdir()),[p])
if __name__=='__main__':unittest.main()


class TransportTests(unittest.TestCase):
    def test_success_without_receipt_must_not_be_archived(self):
        from contextlib import nullcontext
        client=Client("pc","https://fixture.pages.dev","a"*43)
        client.opener=Mock()
        client.opener.open.return_value=nullcontext(Mock(status=200))
        with self.assertRaises(Denied):
            client.send("bridge",path="result",payload={})

    def test_preserve_feed_pause_but_fence_expired_lease(self):
        client=Client("pc","https://fixture.pages.dev","a"*43)
        client.opener=Mock()
        lease=Lease(client,"intraday")
        lease.record={"id":"mock"}
        for status,exc in ((429,FeedResponse),(409,LeaseLost)):
            client.opener.open.side_effect=urllib.error.HTTPError("https://fixture.pages.dev",status,"test",{},None)
            with self.assertRaises(exc):
                lease.bridge("read",{})
            self.assertEqual(lease.lost.is_set(),status==409)

    def test_rate_limit_labels_separate_candles_from_portal_writes(self):
        client=Client("cloud","https://fixture.pages.dev","a"*43)
        client.opener=Mock()
        for route,payload,label in (
            ("read",{"path":"/v3/historical-candle/intraday/test"},"Upstox"),
            ("read",{"resource":"quotes"},"Supplemental feed"),
            ("state",{},"State"),("result",{},"Publication"),
        ):
            client.opener.open.side_effect=urllib.error.HTTPError("https://fixture.pages.dev",429,"test",{},None)
            with self.assertRaisesRegex(FeedResponse,"^"+label+" rate limit HTTP 429$"):
                client.send("bridge",path=route,payload=payload)
