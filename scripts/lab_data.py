"""Numbers for the Lab: what the result looks like when one decision is made differently.

The site's series make each choice one way. The functions here make it other
ways, on the same data, so the Lab can show what the choice changes. Anything
the browser can work out for itself from the published boxes (dropping boxes,
moving the years of a trend) is done there and not here.
"""

import numpy as np

from scripts.ghcn_grid import BASELINE, GRID_SIZE, N_LAT, N_LON, grid_release, station_anomalies
from scripts.periods import FIRST_YEAR
from scripts.regions import Region, coverage_fraction, region_parts, regional_mean

# Reference periods to recompute the anomalies against. Each is thirty years.
BASELINES = [(1931, 1960), (1951, 1980), (1961, 1990), (1971, 2000), (1981, 2010), (1991, 2020)]

# Bands of latitude for comparing where the stations are with where the land is.
BAND_EDGES = [-90, -60, -30, 0, 30, 60, 90]
BAND_NAMES = ['90\u201360\u00b0S', '60\u201330\u00b0S', '30\u20130\u00b0S',
              '0\u201330\u00b0N', '30\u201360\u00b0N', '60\u201390\u00b0N']

WHOLE_GLOBE = Region('whole', 'Whole globe as one')
BY_HEMISPHERE = Region('halves', 'Each hemisphere, then both', by_hemisphere=True)


def annual(monthly, n_years):
    """Mean of each of the first n_years calendar years; NaN unless all twelve months are there."""
    return monthly[:n_years * 12].reshape(n_years, 12).mean(axis=1)


def station_mean(release, anomalies, last_year):
    """Monthly mean of every station's anomaly, each station counting once wherever it stands."""
    n_months = (last_year - FIRST_YEAR + 1) * 12
    rows = (release.year >= FIRST_YEAR) & (release.year <= last_year)
    month = (release.year[rows] - FIRST_YEAR)[:, None] * 12 + np.arange(12)[None, :]
    values = anomalies[rows]
    valid = np.isfinite(values)
    totals = np.bincount(month[valid], weights=values[valid], minlength=n_months)
    counts = np.bincount(month[valid], minlength=n_months)
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(counts > 0, totals / counts, np.nan)


def weighting_methods(release, anomalies, gridded, weights, last_year):
    """The global land series averaged four ways, as annual values.

    stations     every station counts once
    boxes        stations averaged into 5-degree boxes, every box counts once
    area         boxes weighted by their land area, the globe averaged as one
    hemispheres  boxes weighted by land area, each hemisphere averaged on its
                 own and the two combined (what the site does)
    """
    n_years = last_year - FIRST_YEAR + 1
    has_land = (weights > 0).astype(float)
    return {
        'stations': annual(station_mean(release, anomalies, last_year), n_years),
        'boxes': annual(regional_mean(gridded, region_parts(WHOLE_GLOBE, has_land)), n_years),
        'area': annual(regional_mean(gridded, region_parts(WHOLE_GLOBE, weights)), n_years),
        'hemispheres': annual(regional_mean(gridded, region_parts(BY_HEMISPHERE, weights)), n_years),
    }


def shares_by_band(release, anomalies, weights, last_year):
    """Where the stations are against where the land is, by band of latitude, in percent.

    Returns (area share per band, station share per year and band). A station
    counts in a year if it has an anomaly in any month of it.
    """
    n_years = last_year - FIRST_YEAR + 1
    lat_of_box = -90 + GRID_SIZE / 2 + GRID_SIZE * np.arange(N_LAT)
    by_row = weights.reshape(N_LAT, N_LON).sum(axis=1)
    box_band = np.digitize(lat_of_box, BAND_EDGES) - 1
    area = np.bincount(box_band, weights=by_row, minlength=len(BAND_NAMES))

    rows = (release.year >= FIRST_YEAR) & (release.year <= last_year) & np.isfinite(anomalies).any(axis=1)
    station_band = np.clip(np.digitize(np.nan_to_num(release.lat), BAND_EDGES) - 1, 0, len(BAND_NAMES) - 1)
    located = np.isfinite(release.lat)[release.station[rows]]
    year = (release.year[rows] - FIRST_YEAR)[located]
    band = station_band[release.station[rows]][located]
    counts = np.bincount(year * len(BAND_NAMES) + band, minlength=n_years * len(BAND_NAMES))
    counts = counts.reshape(n_years, len(BAND_NAMES)).astype(float)
    with np.errstate(invalid='ignore', divide='ignore'):
        stations = 100 * counts / counts.sum(axis=1, keepdims=True)
    return 100 * area / area.sum(), stations


def baseline_variants(release, weights, last_year, baselines=BASELINES):
    """The global series with the station anomalies recomputed against each of several periods.

    A station is used only if it has enough years inside the period, so each
    period lets a different set of stations in. For each: the annual series
    (as differences from that period), how many stations qualified, and the
    share of the area covered year by year.
    """
    n_years = last_year - FIRST_YEAR + 1
    parts = region_parts(BY_HEMISPHERE, weights)
    variants = []
    for baseline in baselines:
        grid = grid_release(release, station_anomalies(release, baseline), last_year)
        variants.append({
            'baseline': list(baseline),
            'stations': grid.n_stations,
            'series': annual(regional_mean(grid.anomalies, parts), n_years),
            'coverage': 100 * annual(coverage_fraction(grid.anomalies, parts), n_years),
        })
    return variants


def agreement(first, second, weights, last_year, region=BY_HEMISPHERE):
    """How closely two gridded records of the same thing agree, as annual regional means.

    Both are put on BASELINE first. Returned for all the boxes each has, and
    again for only the boxes and months that both have.
    """
    n_years = last_year - FIRST_YEAR + 1
    years = FIRST_YEAR + np.arange(n_years)
    in_baseline = (years >= BASELINE[0]) & (years <= BASELINE[1])
    parts = region_parts(region, weights)

    def series(gridded):
        values = annual(regional_mean(gridded, parts), n_years)
        return values - np.nanmean(values[in_baseline])

    def compare(a, b):
        both = np.isfinite(a) & np.isfinite(b)
        gap = a[both] - b[both]
        return {
            'years': int(both.sum()),
            'rms': float(np.sqrt(np.mean(gap ** 2))),
            'largest': float(np.max(np.abs(gap))),
            'correlation': float(np.corrcoef(a[both], b[both])[0, 1]),
        }

    shared = np.isfinite(first) & np.isfinite(second)
    return {
        'all_boxes': compare(series(first), series(second)),
        'shared_boxes': compare(series(np.where(shared, first, np.nan)), series(np.where(shared, second, np.nan))),
        'box_months': {
            'first': int(np.isfinite(first[:n_years * 12]).sum()),
            'second': int(np.isfinite(second[:n_years * 12]).sum()),
            'shared': int(shared[:n_years * 12].sum()),
        },
    }
