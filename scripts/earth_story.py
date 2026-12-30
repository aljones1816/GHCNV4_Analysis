"""Real station evidence for the two "On Earth" insets of the story.

Both come from the same GHCN-Monthly release, read by the same code, as the
site's land record. Nothing here is simulated or filled in: a year a station
did not fully report is left empty.
"""

import datetime
import glob
import os
from pathlib import Path

import numpy as np

from scripts.ghcn_grid import (BASELINE, GRID_SIZE, MIN_BASELINE_YEARS, grid_release, land_area_weights,
                               read_release, release_folder, station_anomalies)
from scripts.periods import FIRST_YEAR

EARTH_STORY_PATH = Path('public') / 'data' / 'earth-story.json'
SCHEMA = 1

# The two stations of the comparison: one warm and coastal, one cold and far
# north, both reporting every month of nearly every year since COMPARISON_FIRST_YEAR.
# "place" is how the story names them; the name NOAA gives is read from its inventory.
COMPARISON_STATIONS = [
    {'id': 'USW00012836', 'place': 'Key West, Florida'},
    {'id': 'NO000001026', 'place': 'Troms\u00f8, Norway'},
]
COMPARISON_FIRST_YEAR = 1950
# Fewer complete years than this since COMPARISON_FIRST_YEAR and the build
# stops, so that a station whose record has thinned is replaced, not shown with holes.
MIN_COMPLETE_SHARE = 0.9

# The network map marks squares of this many degrees that hold a reporting station.
NETWORK_DEGREES = 1


def inventory_names(kind='qcu'):
    """Station id to (name, elevation in metres or None), from the release's inventory file."""
    (inv_path,) = glob.glob(os.path.join(release_folder(kind), '*.inv'))
    found = {}
    with open(inv_path, encoding='utf-8', errors='replace') as lines:
        for line in lines:
            try:
                elevation = float(line[31:37])
            except ValueError:
                elevation = None
            if elevation is not None and elevation <= -999:
                elevation = None
            found.setdefault(line[:11], (line[38:68].strip(), elevation))
    return found


def annual_values(release, station_id, first_year, last_year, baseline=BASELINE):
    """One station's annual mean temperature and annual mean anomaly, year by year.

    A year counts only when all twelve months have a value. The anomaly of a
    month is its value minus the station's own mean for that calendar month over
    the baseline years, and needs MIN_BASELINE_YEARS of them, as everywhere else
    on the site. Returns (absolute, anomaly, baseline years of the least-covered
    month, mean of the twelve monthly normals).
    """
    (position,) = np.flatnonzero(release.station_ids == station_id)
    rows = release.station == position
    years, values = release.year[rows], release.values[rows]

    in_baseline = (years >= baseline[0]) & (years <= baseline[1])
    counts = np.isfinite(values[in_baseline]).sum(axis=0)
    with np.errstate(invalid='ignore', divide='ignore'):
        normals = np.where(counts >= MIN_BASELINE_YEARS,
                           np.nansum(values[in_baseline], axis=0) / counts, np.nan)

    absolute = np.full(last_year - first_year + 1, np.nan)
    anomaly = np.full(last_year - first_year + 1, np.nan)
    for year, months in zip(years, values):
        if first_year <= year <= last_year and np.isfinite(months).all():
            absolute[year - first_year] = months.mean()
            anomaly[year - first_year] = (months - normals).mean()
    return absolute, anomaly, int(counts.min()), float(normals.mean())


def station_comparison(release, names, last_year):
    """The two-station comparison: the same years as temperatures and as anomalies."""
    stations = []
    n_years = last_year - COMPARISON_FIRST_YEAR + 1
    for chosen in COMPARISON_STATIONS:
        absolute, anomaly, baseline_years, normal = annual_values(
            release, chosen['id'], COMPARISON_FIRST_YEAR, last_year)
        complete = int(np.isfinite(anomaly).sum())
        if complete < MIN_COMPLETE_SHARE * n_years:
            raise ValueError(f"{chosen['id']} has only {complete} complete years of {n_years} with a baseline: "
                             'choose another station for the comparison')
        (position,) = np.flatnonzero(release.station_ids == chosen['id'])
        name, elevation = names[chosen['id']]
        stations.append({
            'id': chosen['id'],
            'place': chosen['place'],
            'ghcn_name': name,
            'lat': round(float(release.lat[position]), 4),
            'lon': round(float(release.lon[position]), 4),
            'elevation_m': elevation,
            'baseline_years': baseline_years,
            'normal_c': round(normal, 2),
            'complete_years': complete,
            'absolute_c': _rounded(absolute, 2),
            'anomaly_c': _rounded(anomaly, 2),
        })
    return {
        'first_year': COMPARISON_FIRST_YEAR,
        'last_year': last_year,
        'baseline': list(BASELINE),
        'min_baseline_years': MIN_BASELINE_YEARS,
        'annual_rule': 'mean of the twelve monthly values; a year with a missing month has no value',
        'stations': stations,
    }


def station_network(release, last_year):
    """Where the stations of the site's land record were, year by year.

    A station counts in a year when it has at least one monthly anomaly that
    year: the definition behind the station counts everywhere else on the site
    (regions.stations_reporting). Positions are reduced to squares of
    NETWORK_DEGREES degrees, each listed with the spans of years in which at
    least one of its stations reported.
    """
    anomalies = station_anomalies(release)
    grid = grid_release(release, anomalies, last_year)
    on_land_box = land_area_weights()[np.clip(grid.station_cell, 0, None)] > 0
    used = (grid.station_cell >= 0) & on_land_box
    reported = grid.station_years[:, used]
    lat, lon = release.lat[used], release.lon[used]

    per_row = 360 // NETWORK_DEGREES
    square = (np.clip(np.floor((lat + 90) / NETWORK_DEGREES), 0, 180 // NETWORK_DEGREES - 1) * per_row
              + np.clip(np.floor((lon + 180) / NETWORK_DEGREES), 0, per_row - 1)).astype(int)
    squares, membership = np.unique(square, return_inverse=True)

    n_years = reported.shape[0]
    occupied = np.zeros((n_years, len(squares)), dtype=bool)
    for year in range(n_years):
        occupied[year, membership[reported[year]]] = True

    spans = []
    for column in occupied.T:
        edges = np.flatnonzero(np.diff(np.concatenate(([0], column.astype(np.int8), [0]))))
        # Pairs of first and last year of each span, as two hexadecimal digits of years since first_year.
        spans.append(''.join(f'{start:02x}{end - 1:02x}' for start, end in zip(edges[::2], edges[1::2])))

    return {
        'first_year': FIRST_YEAR,
        'last_year': last_year,
        'degrees': NETWORK_DEGREES,
        'definition': ('a station of the unadjusted land record with a usable '
                       f'{BASELINE[0]}\u2013{BASELINE[1]} baseline and at least one monthly value in the year'),
        'grid_box_degrees': GRID_SIZE,
        'stations_ever': int(used.sum()),
        'stations': [int(count) for count in reported.sum(axis=1)],
        'squares_occupied': [int(count) for count in occupied.sum(axis=1)],
        # Index of each square: row from the South Pole times squares per row, plus column from 180 W.
        'squares': [int(index) for index in squares],
        'spans': spans,
    }


def decode_spans(spans, n_years):
    """Occupied squares by year from the packed spans; the inverse of what station_network writes."""
    occupied = np.zeros((n_years, len(spans)), dtype=bool)
    for column, packed in enumerate(spans):
        for at in range(0, len(packed), 4):
            occupied[int(packed[at:at + 2], 16):int(packed[at + 2:at + 4], 16) + 1, column] = True
    return occupied


def _rounded(values, decimals):
    return [None if not np.isfinite(value) else round(float(value), decimals) for value in values]


def earth_story_file(release, last_complete_year, recorded=None):
    """`release` is the unadjusted half of transform_ghcn.read_matched_releases().

    The network map uses it, so that its stations are those of the site's land
    record. The two-station comparison shows what each station recorded, so it
    reads the whole unadjusted file (`recorded`, read here when not given): the
    matched release leaves out stretches that NOAA's adjusted file does not carry.
    """
    recorded = recorded if recorded is not None else read_release('qcu')
    source = {
        'name': 'NOAA GHCN-Monthly v4, unadjusted (QCU), monthly mean temperature',
        'url': 'https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-monthly',
    }
    comparison = station_comparison(recorded, inventory_names(), last_complete_year)
    comparison['treatment'] = 'values NOAA flagged as failing quality control are dropped; nothing else is changed'
    network = station_network(release, last_complete_year)
    network['treatment'] = ('values NOAA flagged as failing quality control are dropped, and only station-months '
                            'that also appear in the adjusted file are kept, as for the site\u2019s land record')
    return {
        'schema': SCHEMA,
        'updated': datetime.date.today().isoformat(),
        'ghcn_version': os.path.basename(release_folder('qcu')),
        'source': source,
        'comparison': comparison,
        'network': network,
    }


if __name__ == '__main__':
    # Rebuilds this one file from the release already in data/raw, without the rest of the pipeline.
    import json

    from scripts.periods import latest_complete_year
    from scripts.transform_ghcn import read_matched_releases

    content = earth_story_file(read_matched_releases()['raw'], latest_complete_year())
    EARTH_STORY_PATH.write_text(json.dumps(content, separators=(',', ':')) + '\n')
    print(f'Wrote {EARTH_STORY_PATH}')
