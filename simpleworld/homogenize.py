"""Find and remove steps in station records by comparing each station with its neighbours.

A simplified pairwise method, in the spirit of Menne and Williams (2009),
whose algorithm NOAA applies to Earth's stations. The idea is theirs; this
version is far shorter and does much less.

  1. For every station and each of its nearest neighbours, take the yearly
     difference between the two records. Climate that both share cancels.
  2. Look for steps in each difference series with the standard normal
     homogeneity test (Alexandersson 1986), splitting again on either side
     of each step found.
  3. A step in a difference series belongs to one of the two stations. It is
     given to the station that shows a step in the same year against most of
     its neighbours, starting with the clearest case; the steps that explains
     are then set aside.
  4. The size of each step is the median, over the neighbours, of the change
     in the difference series across it. The record before the step is
     shifted by that amount, so that the whole record is on the footing of
     its latest part.

Where a station's own history records a change (a move, a new instrument),
the date is taken from the history, and the step is measured and removed
whether or not it would have been found. NOAA's algorithm also uses station
histories, by asking for less evidence at a documented date.

It knows nothing of the true sizes of the changes or of the climate. It
deals in steps only: a slow drift at one station (a town growing around it)
is not what it looks for. Steps are located to the year, not the month.
"""

import functools

import numpy as np

from simpleworld.geography import distance_km

NEIGHBOURS = 8             # stations each station is compared with: those whose records follow its own most closely
REACH_KM = 1000            # and how far away they may be
MIN_COMMON_YEARS = 15      # years two stations must share to be compared
MIN_SEGMENT_YEARS = 5      # shortest stretch allowed on either side of a step
WINDOW_YEARS = 20          # years on each side of a step used to measure it
CONFIDENCE = 0.95
MIN_MONTHS = 10            # months a year needs for a yearly value


def snht(values):
    """The most likely place for one step in a series, and how strongly the series supports it.

    Returns (k, statistic): the step is between values[k - 1] and values[k],
    with at least MIN_SEGMENT_YEARS on each side.
    """
    n = len(values)
    spread = values.std(ddof=1)
    if n < 2 * MIN_SEGMENT_YEARS or spread == 0:
        return None, 0.0
    z = (values - values.mean()) / spread
    k = np.arange(MIN_SEGMENT_YEARS, n - MIN_SEGMENT_YEARS + 1)
    before = np.cumsum(z)[k - 1]
    statistic = before ** 2 / k + before ** 2 / (n - k)     # the later part sums to minus the earlier
    best = int(np.argmax(statistic))
    return int(k[best]), float(statistic[best])


@functools.lru_cache(maxsize=None)
def critical_value(n):
    """The value the test statistic exceeds by chance 5% of the time in a series of n values with no step.

    Found by trying it on random series (with a fixed seed, so it is the same every time).
    """
    series = np.random.default_rng(n).standard_normal((4000, n))
    z = (series - series.mean(axis=1, keepdims=True)) / series.std(axis=1, ddof=1, keepdims=True)
    k = np.arange(MIN_SEGMENT_YEARS, n - MIN_SEGMENT_YEARS + 1)
    before = np.cumsum(z, axis=1)[:, k - 1]
    return float(np.quantile((before ** 2 / k + before ** 2 / (n - k)).max(axis=1), CONFIDENCE))


def steps_in(values):
    """Positions of every step found in a series, by testing it and then each side of what is found."""
    k, statistic = snht(values)
    if k is None or statistic <= critical_value(len(values)):
        return []
    return steps_in(values[:k]) + [k] + [k + each for each in steps_in(values[k:])]


def yearly_departures(monthly):
    """years x stations: each station's values minus its own average for the calendar month, averaged by year."""
    by_year = monthly.reshape(-1, 12, monthly.shape[1])
    with np.errstate(invalid='ignore'):
        departures = by_year - np.nanmean(by_year, axis=0, keepdims=True)
        counts = np.isfinite(departures).sum(axis=1)
        return np.where(counts >= MIN_MONTHS, np.nansum(departures, axis=1) / np.where(counts > 0, counts, 1), np.nan)


def year_of(month):
    """The first year (index from 0) that lies mostly after a change made in the given month."""
    return (int(month) + 6) // 12


def homogenize(monthly, lat, lon, documented=()):
    """Remove the steps found in each station's record.

    `monthly` is months x stations, NaN where nothing was recorded.
    `documented` lists the changes the station histories record, as
    (station, month). Returns (adjusted, breaks): the adjusted values, and
    one entry per step removed, {station, year (index from 0 of the first
    year after the step), shift_c (how far the record stepped), pairs
    (neighbours it was measured against), documented}.
    """
    yearly = yearly_departures(monthly)
    n_years, n = yearly.shape
    has_year = np.isfinite(yearly)

    # Each station's neighbours: of the stations in reach with enough years in common, those
    # whose year-to-year changes are closest to its own. (Year-to-year changes, because a step
    # in either record adds almost nothing to them: one year in the whole series.)
    neighbours = []
    for s in range(n):
        distance = distance_km(lat[s], lon[s], lat, lon)
        distance[s] = np.inf
        scatter = {}
        for p in np.flatnonzero(distance <= REACH_KM):
            if (has_year[:, s] & has_year[:, p]).sum() < MIN_COMMON_YEARS:
                continue
            changes = np.diff(yearly[:, s] - yearly[:, p])
            changes = changes[np.isfinite(changes)]
            if len(changes) >= MIN_COMMON_YEARS - 1:
                scatter[int(p)] = float(np.median(np.abs(changes)))
        neighbours.append(sorted(scatter, key=lambda p: (scatter[p], p))[:NEIGHBOURS])

    # Steps in the difference series of every pair, as years.
    pair_steps = {}
    for s in range(n):
        for p in neighbours[s]:
            pair = (min(s, p), max(s, p))
            if pair in pair_steps:
                continue
            common = np.flatnonzero(has_year[:, pair[0]] & has_year[:, pair[1]])
            difference = yearly[common, pair[0]] - yearly[common, pair[1]]
            pair_steps[pair] = [int(common[k]) for k in steps_in(difference)]

    partners = {s: sorted({p for pair in pair_steps if s in pair for p in pair if p != s}) for s in range(n)}

    def steps_with(s, p):
        return pair_steps[(min(s, p), max(s, p))]

    def support(s, year):
        """The neighbours whose difference series with s has an unexplained step within a year of `year`."""
        return [p for p in partners[s] if any(abs(step - year) <= 1 for step in steps_with(s, p))]

    def could_show(s, year):
        """How many of s's pairs have enough years on both sides of `year` to show a step there."""
        total = 0
        for p in partners[s]:
            common = has_year[:, s] & has_year[:, p]
            total += common[:year].sum() >= MIN_SEGMENT_YEARS and common[year:].sum() >= MIN_SEGMENT_YEARS
        return total

    def clearest(s):
        """The year with the most support for a step at s, if at least two neighbours and half of those that could show it do."""
        best = None
        for year in sorted({step for p in partners[s] for step in steps_with(s, p)}):
            votes = len(support(s, year))
            if votes >= max(2, could_show(s, year) / 2) and (best is None or votes > best[0]):
                best = (votes, year)
        return best

    # Documented changes come first: their dates are known, and they explain
    # the steps near those dates in every pair the station is part of.
    found = {s: [] for s in range(n)}
    recorded_years = {(s, year_of(month)) for s, month in documented}
    for s, year in sorted(recorded_years):
        if MIN_SEGMENT_YEARS <= has_year[:year, s].sum() and has_year[year:, s].sum() >= MIN_SEGMENT_YEARS:
            found[s].append(year)
            for p in partners[s]:
                pair = (min(s, p), max(s, p))
                pair_steps[pair] = [step for step in pair_steps[pair] if abs(step - year) > 1]

    # Then give the remaining steps to stations, clearest first. Each step given explains the
    # steps it caused in the pairs, which changes what is left to explain at the neighbours.
    candidates = {s: clearest(s) for s in range(n)}
    while True:
        open_cases = [(votes_year[0], -s) for s, votes_year in candidates.items() if votes_year]
        if not open_cases:
            break
        s = -max(open_cases)[1]
        year = candidates[s][1]
        found[s].append(year)
        explained = support(s, year)
        for p in explained:
            pair = (min(s, p), max(s, p))
            pair_steps[pair] = [step for step in pair_steps[pair] if abs(step - year) > 1]
        for each in [s] + explained:
            candidates[each] = clearest(each)

    # Measure each step against the neighbours, away from other steps at either station.
    adjusted = monthly.copy()
    breaks = []
    for s in range(n):
        for year in sorted(found[s]):
            sizes = []
            for p in neighbours[s]:
                others = [step for step in found[s] if step != year] + found[p]
                start = max([step for step in others if step <= year] + [year - WINDOW_YEARS])
                end = min([step for step in others if step > year] + [year + WINDOW_YEARS])
                difference = yearly[:, s] - yearly[:, p]
                before, after = difference[start:year], difference[year:end]
                before, after = before[np.isfinite(before)], after[np.isfinite(after)]
                if len(before) >= 3 and len(after) >= 3:
                    sizes.append(after.mean() - before.mean())
            if len(sizes) < 2:
                continue
            shift = float(np.median(sizes))
            adjusted[:year * 12, s] += shift
            breaks.append({'station': s, 'year': int(year), 'shift_c': shift, 'pairs': len(sizes),
                           'documented': (s, year) in recorded_years})
    return adjusted, breaks


def score(breaks, events, n_months, tolerance_years=2):
    """Compare the steps found with the true ones.

    `events` are the true changes ({station, month, shift_c}). A true change
    is found if a step was removed at the same station within
    `tolerance_years`. Returns counts and, for the matched ones, the true
    and the estimated sizes.
    """
    unmatched = list(breaks)
    matches, missed = [], []
    for event in events:
        year = event['month'] / 12
        near = [each for each in unmatched if each['station'] == event['station'] and abs(each['year'] - year) <= tolerance_years]
        if near:
            best = min(near, key=lambda each: abs(each['year'] - year))
            unmatched.remove(best)
            matches.append((event, best))
        else:
            missed.append(event)
    return {'matches': matches, 'missed': missed, 'false': unmatched}
