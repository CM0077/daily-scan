import unittest
from engine.risk_manager import position_size
class RiskTests(unittest.TestCase):
    def test_capital(self):
        self.assertEqual(position_size(100,95,1000,100),10)
    def test_daily_limit(self):
        self.assertEqual(position_size(100,95,10000,100,0,200,200),0)
    def test_exposure(self):
        self.assertEqual(position_size(100,95,1000,100,900),1)
    def test_invalid(self):
        self.assertEqual(position_size(100,105,1000,100),0)
