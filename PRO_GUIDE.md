# NSE PRO SCREENER
Research tool, not an order execution system. Yahoo data can be delayed or incomplete.

## Windows
Download the professional-upgrade branch, extract it, open CMD in the extracted folder and run:
```
python -m pip install -r requirements.txt
python -m unittest discover -s tests -v
```
Run RUN_NSE_PRO.bat during market hours. The local dashboard reads local signal history only.
After close run `python report.py`.

## Cloud
Use Actions > NSE intraday screener > Run workflow > professional-upgrade for a trial.
Scheduled execution applies to the default branch only. GitHub scheduling can be delayed and hosted jobs have time limits.

## Risk
Risk sizing is hypothetical; actual fills, exposure and losses require user input. No broker connection.
