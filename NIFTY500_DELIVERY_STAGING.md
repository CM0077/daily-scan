# Nifty 500 Delivery staging

This branch does not modify scheduled jobs, the live website, or Intraday. The normal Delivery command still uses the Nifty 100. The new option uses the official NSE Indices constituent list, evaluates eligible EQ shares with the same signals and liquidity requirements, and keeps every constituent searchable. Non-EQ and unscorable entries show WAIT without an invented score.

After a completed trading session run from this branch:

    python -m pip install -r requirements.txt
    python -m unittest discover -s tests -v
    python delivery_screener.py --nifty500 --date YYYY-MM-DD --out ./staging

Look in staging/delivery_nifty500_validation/YYYY-MM-DD for the report and snapshot. This is research-only and does not send alerts, update the live snapshot, or refresh GitHub Pages. The current official constituent list is not a historical membership reconstruction.

Before changing production: validate the expected date and fresh Nifty benchmark; verify all 500 lookup entries, healthy Retired feed data intake for at least 95% of EQ constituents, completed daily/weekly inputs for at least 95% of the liquidity-qualified shortlist, and generation of the PDF within the existing 30-minute Delivery step budget. Repeat after a second session to check reliability. Keep the Nifty 100 default if either run falls short. No changes to Intraday are required.
