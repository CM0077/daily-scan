import unittest
from tempfile import TemporaryDirectory
from pathlib import Path
from datetime import datetime
from unittest.mock import Mock
from hybrid_runner import *
class Tests(unittest.TestCase):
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
