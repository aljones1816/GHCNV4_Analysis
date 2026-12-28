"""Which months and years are safe to publish."""

import datetime

FIRST_YEAR = 1900


def latest_complete_year(today=None):
    """The most recent year whose twelve months have had time to be reported.

    December values keep arriving through January, so the previous year only
    counts as complete from February onwards.
    """
    today = today or datetime.date.today()
    return today.year - 1 if today.month >= 2 else today.year - 2


def latest_finished_month(today=None):
    """(year, month) of the last calendar month that has ended."""
    today = today or datetime.date.today()
    return (today.year, today.month - 1) if today.month > 1 else (today.year - 1, 12)


def month_index(year, month):
    """Position of a month in a series that starts in January of FIRST_YEAR."""
    return (year - FIRST_YEAR) * 12 + month - 1


def month_count(today=None):
    """Length of a monthly series that runs to the end of the current year."""
    today = today or datetime.date.today()
    return (today.year - FIRST_YEAR + 1) * 12
