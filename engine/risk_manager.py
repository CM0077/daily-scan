"""Hypothetical long position sizing; never submits orders."""
import math

def position_size(entry, stop, capital, risk_budget, exposure=0, realized_loss=0, daily_limit=0):
    values = (entry, stop, capital, risk_budget, exposure, realized_loss, daily_limit)
    if not all(math.isfinite(x) for x in values) or min(values) < 0 or not 0 < stop < entry:
        return 0
    remaining = max(0, capital-exposure)
    budget = min(risk_budget, max(0, daily_limit-realized_loss)) if daily_limit else risk_budget
    return max(0, min(int(remaining//entry), int(budget//(entry-stop))))
