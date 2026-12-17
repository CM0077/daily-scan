import unittest
from datetime import datetime
from unittest.mock import MagicMock, patch

from upstox_owner_notices import IST, OwnerNotices


class TestPrivateOwnerNotices(unittest.TestCase):
    def setUp(self):
        self.clock = lambda: datetime(2026, 12, 16, 9, 25, tzinfo=IST)
        self.result = {
            "data_source": "Upstox V3 OHLCV", "time_ist": "2026-12-16T09:24:00+05:30",
            "mode": "intraday", "status": "BUY", "candle_end": "2026-12-16T09:20:00+05:30",
            "signals": [{"sym": "DO-NOT-TRANSMIT", "price": 99.125}],
        }
        self.telegram = {
            "UPSTOX_ALERT_TELEGRAM_ENABLED": "true",
            "UPSTOX_ALERT_TELEGRAM_BOT_TOKEN": "123456789:" + "x" * 32,
            "UPSTOX_ALERT_TELEGRAM_CHAT_ID": "1234567890",
        }
        self.email = {
            "UPSTOX_ALERT_EMAIL_ENABLED": "true",
            "UPSTOX_ALERT_SMTP_HOST": "smtp.example.com",
            "UPSTOX_ALERT_SMTP_FROM": "scanner@example.com",
            "UPSTOX_ALERT_SMTP_TO": "owner@example.com",
            "UPSTOX_ALERT_SMTP_USERNAME": "test",
            "UPSTOX_ALERT_SMTP_PASSWORD": "test-only",
        }

    @patch("upstox_owner_notices.requests.post")
    @patch("upstox_owner_notices.smtplib.SMTP_SSL")
    def test_shared_config_never_activates(self, smtp, post):
        env = {"TELEGRAM_BOT_TOKEN": "old", "TELEGRAM_CHAT_ID": "group", "SMTP_TO": "shared@example.com"}
        self.assertEqual(OwnerNotices(env, clock=self.clock).after_publish(self.result), {})
        smtp.assert_not_called()
        post.assert_not_called()

    @patch("upstox_owner_notices.requests.post")
    def test_telegram_private_chat_with_no_leak_or_duplication(self, post):
        private = MagicMock(status_code=200)
        private.json.return_value = {"ok": True, "result": {"id": 1234567890, "type": "private"}}
        post.return_value = private
        n = OwnerNotices(self.telegram, clock=self.clock)
        self.assertEqual(n.after_publish(self.result), {"telegram": True})
        self.assertEqual(n.after_publish(self.result), {})
        self.assertEqual(post.call_count, 2)
        payload = post.call_args.kwargs["json"]
        self.assertEqual(payload["chat_id"], "1234567890")
        self.assertIn("/owner?data=upstox-scan&mode=intraday", payload["text"])
        self.assertNotIn("DO-NOT-TRANSMIT", payload["text"])
        self.assertNotIn("99.125", payload["text"])
        self.assertTrue(payload["protect_content"])
        self.assertTrue(payload["link_preview_options"]["is_disabled"])
        self.assertFalse(post.call_args.kwargs["allow_redirects"])

    @patch("upstox_owner_notices.requests.post")
    def test_group_blocked(self, post):
        for dest in ("-123456789", "@mygroup"):
            env = dict(self.telegram, UPSTOX_ALERT_TELEGRAM_CHAT_ID=dest)
            self.assertEqual(OwnerNotices(env, clock=self.clock).after_publish(self.result), {"telegram": False})
        post.assert_not_called()
        group = MagicMock(status_code=200)
        group.json.return_value = {"ok": True, "result": {"id": 1234567890, "type": "supergroup"}}
        post.return_value = group
        self.assertEqual(OwnerNotices(self.telegram, clock=self.clock).after_publish(self.result), {"telegram": False})
        self.assertEqual(post.call_count, 1)
        self.assertTrue(post.call_args.args[0].endswith("/getChat"))

    @patch("upstox_owner_notices.smtplib.SMTP_SSL")
    def test_email_has_one_recipient_and_no_attachment_or_quotes(self, smtp):
        relay = smtp.return_value.__enter__.return_value
        relay.send_message.return_value = {}
        n = OwnerNotices(self.email, clock=self.clock)
        result = dict(self.result, mode="delivery", session="2026-12-16",
            private_pdf={"name": "upstox_delivery_2026-12-16.pdf", "base64": "NO-PDF-TRANSMISSION"})
        self.assertEqual(n.after_publish(result), {"email": True})
        message = relay.send_message.call_args.args[0]
        self.assertEqual(relay.send_message.call_args.kwargs["to_addrs"], ["owner@example.com"])
        self.assertIn("#reports", message.get_content())
        self.assertNotIn("DO-NOT-TRANSMIT", str(message))
        self.assertNotIn("NO-PDF-TRANSMISSION", str(message))
        self.assertFalse(message.is_multipart())
        self.assertEqual(n.after_publish(result), {})
        smtp.assert_called_once()

    @patch("upstox_owner_notices.smtplib.SMTP_SSL")
    def test_multi_recipient_rejected(self, smtp):
        env = dict(self.email, UPSTOX_ALERT_SMTP_TO="owner@example.com,other@example.com")
        self.assertEqual(OwnerNotices(env, clock=self.clock).after_publish(self.result), {"email": False})
        smtp.assert_not_called()

    @patch("upstox_owner_notices.requests.post", side_effect=RuntimeError("bad private token data"))
    def test_no_alerts_for_late_replay_or_ineligible_and_retry_is_possible(self, post):
        n = OwnerNotices(self.telegram, clock=self.clock)
        for x in (
            {"data_source": "Retired feed"}, {"replay": True}, {"scoped": True}, {"status": "WAIT"},
            {"time_ist": "2026-12-16T09:05:00+05:30"}, {"time_ist": "2026-12-16T09:23:00"},
            {"time_ist": "2026-12-16T09:28:00+05:30"}, {"candle_end": None},
        ):
            self.assertEqual(n.after_publish(dict(self.result, **x)), {})
        post.assert_not_called()
        for _ in range(2):
            self.assertEqual(n.after_publish(self.result), {"telegram": False})
        self.assertEqual(post.call_count, 2)
