"""Which years are safe to publish as annual means."""

import datetime

FIRST_YEAR = 1900


def latest_complete_year(today=None):
    """The most recent year whose twelve months have had time to be reported.

    December values keep arriving through January, so the previous year only
    counts as complete from February onwards.
    """
    today = today or datetime.date.today()
    return today.year - 1 if today.month >= 2 else today.year - 2
