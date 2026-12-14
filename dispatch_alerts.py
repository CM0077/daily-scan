"""Optional delivery to explicitly configured Telegram/email destinations."""
import argparse
import os
import smtplib
import ssl
from datetime import datetime
from email.message import EmailMessage
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
from screener_status import EVENTS, read_json, write_json

STATE = Path("alert_delivery.json")


def telegram(text):
    response = requests.post(f"https://api.telegram.org/bot{os.environ['TELEGRAM_BOT_TOKEN']}/sendMessage",
                             json={"chat_id":os.environ["TELEGRAM_CHAT_ID"],"text":text[:3900]}, timeout=12)
    if response.status_code != 200 or not response.json().get("ok"):
        raise RuntimeError("Telegram delivery failed")


def email(event, text):
    m = EmailMessage()
    m["Subject"], m["From"], m["To"] = f"NSE Screener: {event['type']}", os.environ["SMTP_FROM"], os.environ["SMTP_TO"]
    m.set_content(text)
    with smtplib.SMTP_SSL(os.environ["SMTP_HOST"], int(os.environ.get("SMTP_PORT", 465)),
                          timeout=12, context=ssl.create_default_context()) as smtp:
        smtp.login(os.environ["SMTP_USERNAME"], os.environ["SMTP_PASSWORD"])
        smtp.send_message(m)


def deliver(today, channels, *, events_path=EVENTS, state_path=STATE, mode=None):
    events = read_json(events_path, []) or []
    state = read_json(state_path, {}) or {}
    if state.get("date") != today:
        state = {"date": today}
    for channel, sender in channels.items():
        done = state.setdefault(channel, [])
        for event in events:
            if str(event.get("time_ist", ""))[:10] != today or event["id"] in done:
                continue
            label = f"NSE PRO SCREENER ({mode})" if mode else "NSE PRO SCREENER"
            text = f"{label} | {event['title']}\n{event['message']}\n{event['time_ist']} (IST)"
            try:
                sender(event, text)
            except Exception as exc:
                # Never echo provider response, recipient or token into a public Actions log.
                print(f"{channel} delivery failed ({type(exc).__name__}); will retry.")
                break
            done.append(event["id"])
            write_json(state_path, state)


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--delivery", action="store_true")
    args = cli.parse_args()
    channels = {}
    if all(os.environ.get(x) for x in ("TELEGRAM_BOT_TOKEN","TELEGRAM_CHAT_ID")):
        channels["telegram"] = lambda e, text: telegram(text)
    if all(os.environ.get(x) for x in ("SMTP_HOST","SMTP_USERNAME","SMTP_PASSWORD","SMTP_FROM","SMTP_TO")):
        channels["email"] = email
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date().isoformat()
    if args.delivery:
        deliver(today, channels, events_path=Path("delivery_events.json"),
                state_path=Path("delivery_alert_delivery.json"), mode="Delivery")
    else:
        deliver(today, channels)
