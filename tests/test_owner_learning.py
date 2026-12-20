"""Synthetic owner-state fixtures. No feed, archive or RPC calls."""
from datetime import date
from pathlib import Path
import runpy
import unittest
from unittest.mock import Mock, patch

import learning_report as lr
import provider_insights as insights
import provider_quality as quality


DAY = date(2026, 1, 5)
PAPER = dict(version="owner-v1", state="closed", first="stop",
             opened="2026-01-05T09:25:00+05:30", ended="2026-01-05T09:30:00+05:30",
             fill=100., exit=98., fees=.198, net=-2.198, pct=-2.198)
ROW = dict(session=DAY.isoformat(), sym="TEST", time="09:21:00", score=80,
           result="Target 1 hit", entry=100, stop=98, t1=102, paper=PAPER)


def intraday(*rows):
    return {"outcome_sessions": {DAY.isoformat(): list(rows)}}


class OwnerLearningTests(unittest.TestCase):
    def test_replay_and_other_sources_cannot_become_learning_evidence(self):
        row = dict(ROW, screen_v1=dict(version=quality.VERSION, decision="Kept"))
        for marker in (dict(replay=True), dict(hypothetical=True), dict(provider="other"),
                       dict(data_source="other"), dict(kind="research"), dict(source="replay")):
            with self.subTest(marker=marker):
                state = dict(intraday(row), **marker)
                self.assertEqual(lr.owner_history(state, "intraday", DAY), ([], 1))
                for rejected in (dict(row, **marker), dict(row, paper=dict(PAPER, **marker))):
                    self.assertEqual(lr.owner_history(intraday(rejected), "intraday", DAY), ([], 1))
                    info = insights.evidence([rejected], str(DAY))
                    self.assertEqual(info["closed"], 0)
                    self.assertNotIn("risk", info)
                    self.assertEqual(info["comparison"]["groups"]["All tracked"]["count"], 0)

    def test_real_record_is_not_displaced_by_a_replay_of_the_same_symbol(self):
        real = dict(ROW, data_source="Upstox V3 OHLCV", paper=dict(PAPER, provider="upstox"))
        replay = dict(ROW, hypothetical=True, score=1)
        for batch in ([real, replay], [replay, real]):
            rows, total = lr.owner_history(intraday(*batch), "intraday", DAY)
            self.assertEqual(([r.score for r in rows], total), ([80], 2))
            self.assertEqual(list(insights.settled_trades(batch, str(DAY))), [real])

    def test_conflicting_copies_are_excluded_in_either_order(self):
        original = dict(ROW, screen_v1=dict(version=quality.VERSION, decision="Kept"))
        changed = dict(original, sym=" test ", paper=dict(PAPER, first="target", exit=102.,
                                                            fees=.202, net=1.798, pct=1.798))
        for batch in ([original, changed, original], [changed, original, original]):
            info = insights.evidence(batch, str(DAY))
            self.assertEqual(info["closed"], 0)
            self.assertNotIn("risk", info)
            self.assertEqual(info["comparison"]["groups"]["All tracked"]["closed"], 0)
            self.assertEqual(lr.owner_history(intraday(*batch), "intraday", DAY), ([], 3))
        alias = dict(original, sym=" test ")
        same = insights.evidence([alias, original, dict(original)], str(DAY))
        self.assertEqual(alias["sym"], " test ")
        self.assertEqual(same["closed"], 1)
        self.assertEqual(same["comparison"]["groups"]["All tracked"]["closed"], 1)

    def test_delivery_requires_owner_evidence_through_maturity(self):
        when = "2026-01-06T00:00:00+05:30"
        hit = dict(horizon=20, maturity_session="2026-02-03")
        row = dict(ROW, price_hit=hit, paper=dict(PAPER, opened=when, ended=when))
        for invalid in (dict(row, price_hit=dict(hit, hypothetical=True)),
                        dict(row, price_hit=dict(hit, provider="other")),
                        dict(row, paper=dict(row["paper"], replay=True))):
            state = {"outcomes": [invalid]}
            self.assertEqual(lr.owner_history(state, "delivery", date(2026, 2, 3)), ([], 1))
            self.assertEqual(insights.evidence([invalid], "2026-02-03")["closed"], 0)

    def test_owner_reports_never_turn_unfilled_hits_into_wins(self):
        root = Path(__file__).resolve().parents[1]
        for folder in (root, root / "ops/research-engine"):
            learning = runpy.run_path(str(folder / "provider_owner_research.py"))["learning"]
            job = Mock()
            job.state.side_effect = [intraday(dict(ROW, paper=dict(PAPER, state="no fill"))), {}]
            with patch.object(lr, "external_context", return_value=None), \
                    patch.object(lr, "evaluate", wraps=lr.evaluate) as evaluate:
                result = learning(job, DAY)
                self.assertEqual(evaluate.call_args_list[0].args[:2], ([], 1))
                self.assertEqual(result["evidence"]["intraday"], "Collecting evidence")

    def test_settled_exit_overrides_price_hit_without_double_charging(self):
        rows, total = lr.owner_history(intraday(ROW), "intraday", DAY)
        self.assertEqual((len(rows), total), (1, 1))
        pairs = [(rows[0], True)]
        base = lr.summarize(pairs, lr.BASE_COST)
        self.assertEqual(base["hit"], 0)
        self.assertAlmostEqual(base["trade_bp"], -219.8)
        self.assertAlmostEqual(lr.summarize(pairs, lr.STRESS_COST)["trade_bp"],
                               quality.stress(PAPER) * 100)
        self.assertEqual(lr.summarize([(rows[0], False)], lr.BASE_COST)["day_bp"], 0)

    def test_duplicate_or_unverifiable_exits_stay_out(self):
        self.assertEqual(lr.owner_history(intraday(ROW, dict(ROW, sym=" test ")), "intraday", DAY), ([], 2))
        for changes in (dict(state="pending"), dict(state="ambiguous"), dict(version="other"),
                        dict(ended=None), dict(ended="2026-01-05T09:20:00+05:30"),
                        dict(opened="2026-01-05T09:25:00"), dict(ended="2026-01-06T09:30:00+05:30"),
                        dict(pct=float("nan")), dict(fees=None), dict(fill=0)):
            row = dict(ROW, paper=dict(PAPER, **changes))
            self.assertEqual(lr.owner_history(intraday(row), "intraday", DAY), ([], 1))
        for row in (dict(ROW, provider="Yahoo"), dict(ROW, time=None), dict(ROW, time="09:26:00")):
            self.assertEqual(lr.owner_history(intraday(row), "intraday", DAY), ([], 1))

    def test_delivery_early_stop_waits_for_full_window(self):
        stamp = "2026-01-06T00:00:00+05:30"
        maturity = date(2026, 2, 3)
        row = dict(ROW, paper=dict(PAPER, opened=stamp, ended=stamp),
                   price_hit=dict(horizon=20, maturity_session=maturity.isoformat()))
        state = {"outcomes": [row]}
        self.assertEqual(lr.owner_history(state, "delivery", date(2026, 2, 2)), ([], 1))
        rows, total = lr.owner_history(state, "delivery", maturity)
        self.assertEqual((rows[0].known, total), (maturity, 1))
        row["paper"] = PAPER
        self.assertEqual(lr.owner_history(state, "delivery", maturity), ([], 1))

    def test_inconsistent_paper_amounts_do_not_enter_either_sample(self):
        # Keep rejected rows in the coverage denominator. A price hit cannot rescue them.
        for changes in (dict(pct=8.5), dict(net=0.7), dict(fees=0.), dict(exit=110.),
                        dict(fill=100.5), dict(fees=0., net=-2., pct=-2.)):
            with self.subTest(changes=changes):
                paper = dict(PAPER, **changes)
                row = dict(ROW, paper=paper)
                self.assertEqual(lr.owner_history(intraday(row), "intraday", DAY), ([], 1))
                stamp = "2026-01-06T00:00:00+05:30"
                mature = date(2026, 2, 3)
                delivery = dict(row, paper=dict(paper, opened=stamp, ended=stamp),
                                price_hit=dict(horizon=20, maturity_session=mature.isoformat()))
                self.assertEqual(lr.owner_history({"outcomes": [delivery]}, "delivery", mature), ([], 1))

    def test_independent_four_decimal_rounding_of_fills_and_returns(self):
        for price, stop in ((10.01, 9.87), (102.57, 99.31), (1533.50, 1501.95)):
            buy, sell = price * 1.0005, stop * .9995
            fees = (buy + sell) * .001
            net = sell - buy - fees
            paper = dict(PAPER, fill=round(buy, 4), exit=round(sell, 4),
                         fees=round(fees, 4), net=round(net, 4), pct=round(100 * net / buy, 4))
            rows, total = lr.owner_history(intraday(dict(ROW, paper=paper)), "intraday", DAY)
            self.assertEqual((len(rows), total), (1, 1))
            self.assertAlmostEqual(rows[0].net_bp, 100 * paper["pct"])
