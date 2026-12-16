"""Opt-in private Upstox link notices. Never export quotes, signals or reports."""
from datetime import datetime, timedelta
from email.headerregistry import Address
from email.message import EmailMessage
import os
import re
import smtplib
import ssl
from zoneinfo import ZoneInfo

import requests

IST = ZoneInfo("Asia/Kolkata")
ORIGIN = "https://scan-k7m4q9.pages.dev"
SUBJECT = "A private Daily Scan update is ready"
SOURCE = "Upstox V3 OHLCV"


class Disabled(Exception):
    """Missing or unverified private delivery configuration."""


def _get(env, name):
    return str(env.get("UPSTOX_ALERT_" + name, "")).strip()


def _alert_kind(result, now):
    if result.get("data_source") != SOURCE or result.get("replay") or result.get("scoped"):
        return None
    mode = result.get("mode")
    if mode not in ("intraday", "delivery"):
        return None
    try:
        timestamp = datetime.fromisoformat(result.get("time_ist", ""))
        if timestamp.tzinfo is None:
            return None
        timestamp = timestamp.astimezone(IST)
    except (TypeError, ValueError):
        return None
    age = now - timestamp
    if timestamp.date() != now.date() or not timedelta(0) <= age <= timedelta(minutes=15):
        return None
    day = now.date().isoformat()
    pdf = result.get("private_pdf")
    if result.get("session") == day and isinstance(pdf, dict) and pdf.get("name") == f"upstox_{mode}_{day}.pdf":
        return mode, "report"
    if mode == "intraday" and result.get("status") == "BUY" and result.get("signals") and result.get("candle_end"):
        return mode, "first_setup"
    return None


def _telegram(env, text):
    token, dest = _get(env, "TELEGRAM_BOT_TOKEN"), _get(env, "TELEGRAM_CHAT_ID")
    if not re.fullmatch(r"\d{6,16}:[A-Za-z0-9_-]{20,90}", token) or not re.fullmatch(r"[1-9]\d{0,15}", dest):
        raise Disabled()
    base = f"https://api.telegram.org/bot{token}/"
    response = requests.post(base + "getChat", json={"chat_id": dest}, timeout=5, allow_redirects=False)
    info = response.json() if response.status_code == 200 else {}
    chat = info.get("result") or {}
    if info.get("ok") is not True or chat.get("type") != "private" or str(chat.get("id")) != dest:
        raise Disabled()
    response = requests.post(base + "sendMessage", json={"chat_id": dest, "text": text,
        "link_preview_options": {"is_disabled": True}, "protect_content": True}, timeout=5, allow_redirects=False)
    if response.status_code != 200 or response.json().get("ok") is not True:
        raise RuntimeError("Telegram delivery failed")


def _email(env, text):
    sender, recipient = _get(env, "SMTP_FROM"), _get(env, "SMTP_TO")
    host, user, password = (_get(env, "SMTP_" + key) for key in ("HOST", "USERNAME", "PASSWORD"))
    if not re.fullmatch(r"[A-Za-z0-9.-]{1,253}", host) or not (user and password):
        raise Disabled()
    try:
        sender, recipient = (Address(addr_spec=value).addr_spec for value in (sender, recipient))
        port = int(_get(env, "SMTP_PORT") or "465")
        if not (1 <= port <= 65535 and all("@" in value for value in (sender, recipient))):
            raise Disabled()
    except (TypeError, ValueError):
        raise Disabled() from None
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = sender, recipient, SUBJECT
    message.set_content(text)
    with smtplib.SMTP_SSL(host, port, timeout=5, context=ssl.create_default_context()) as relay:
        relay.login(user, password)
        refused = relay.send_message(message, from_addr=sender, to_addrs=[recipient])
        if refused:
            raise RuntimeError("Email delivery failed")


class OwnerNotices:
    """Instantiate once per runner job. Call only after private publishing succeeds."""

    SENDERS = {"telegram": _telegram, "email": _email}

    def __init__(self, env=None, *, clock=None):
        self.env = os.environ if env is None else env
        self.clock = clock or (lambda: datetime.now(IST))
        self.sent = set()

    def after_publish(self, result):
        enabled = [channel for channel in self.SENDERS if _get(self.env, channel.upper() + "_ENABLED").lower() == "true"]
        if not enabled:
            return {}
        now = self.clock().astimezone(IST)
        kind = _alert_kind(result, now)
        if not kind:
            return {}
        mode, which = kind
        url = f"{ORIGIN}/owner?data=upstox-scan&mode={mode}" + ("#reports" if which == "report" else "")
        plain = f"{SUBJECT}. Sign in to view it:\n{url}"
        outcomes = {}
        for channel in enabled:
            key = (channel, now.date(), mode, which)
            if key in self.sent:
                continue
            try:
                self.SENDERS[channel](self.env, plain)
            except Exception:
                # No provider exception text, credentials, destination or message in CI logs.
                outcomes[channel] = False
                continue
            self.sent.add(key)
            outcomes[channel] = True
        return outcomes
