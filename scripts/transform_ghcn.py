"""Build the land series from the GHCN-Monthly release.

Run on the unadjusted file (QCU) and on the adjusted file (QCF), after the two
have been cut to the station-months they share, with nothing else changed
between the two runs.
"""

import datetime
import os

import numpy as np
import pandas as pd

from scripts.ghcn_grid import (grid_release, land_area_weights, match_releases, read_release, release_folder,
                               station_anomalies)
from scripts.periods import FIRST_YEAR, latest_finished_month, month_index
from scripts.regions import (REGIONS, RegionalSeries, annual_grid, contiguous_us_stations, coverage_fraction,
                             coverage_uncertainty, newest_reported_month, region_parts, regional_mean,
                             stations_reporting)

# What the site calls each of NOAA's two files.
FILES = {'raw': 'qcu', 'adjusted': 'qcf'}


def read_matched_releases():
    """NOAA's unadjusted and adjusted files as {'raw': ..., 'adjusted': ...}, cut to the station-months both have."""
    unadjusted, adjusted = match_releases(read_release('qcu'), read_release('qcf'))
    return {'raw': unadjusted, 'adjusted': adjusted}


def transform_ghcn_data(kind, release):
    """kind is 'raw' or 'adjusted'; release is that half of read_matched_releases()."""
    today = datetime.date.today()
    # The four steps of the method, in order. replicate.py at the top of the
    # repository runs the same four for the global series and nothing else.
    #                                                         1. read the stations (read_matched_releases)
    anomalies = station_anomalies(release)                  # 2. turn readings into anomalies
    grid = grid_release(release, anomalies, today.year)     # 3. average stations into grid boxes
    weights = land_area_weights()                           # 4. average the boxes (regional_mean, below)

    us_stations = contiguous_us_stations(release)
    us_grid = grid_release(release, anomalies, today.year, station_filter=us_stations)
    us_boxes = np.zeros(len(weights), dtype=bool)
    us_boxes[us_grid.station_cell[us_grid.station_cell >= 0]] = True

    global_parts = region_parts(REGIONS[0], weights)
    last_month = newest_reported_month(coverage_fraction(grid.anomalies, global_parts),
                                       month_index(*latest_finished_month(today)))
    for each in (grid, us_grid):
        each.anomalies[last_month + 1:] = np.nan

    result = RegionalSeries(
        kind=kind,
        version=os.path.basename(release_folder(FILES[kind])),
        last_month=last_month,
        weights=weights,
        annual_grid=annual_grid(grid.anomalies),
        grid=grid.anomalies,
        summary={
            'stations_in_file': grid.n_stations_total,
            'stations_used': grid.n_stations,
            'values_failing_qc': release.flagged,
            'values_used': int(np.isfinite(release.values).sum()),
            'values_unmatched': release.unmatched,
        },
    )
    for region in REGIONS:
        source = us_grid if region.contiguous_us else grid
        parts = region_parts(region, weights, occupied=us_boxes if region.contiguous_us else None)
        result.monthly[region.id] = regional_mean(source.anomalies, parts)
        monthly_coverage = coverage_fraction(source.anomalies, parts)
        result.coverage[region.id] = 100 * monthly_coverage.reshape(-1, 12).mean(axis=1)
        result.stations[region.id] = stations_reporting(source, parts)
        result.uncertainty[region.id] = coverage_uncertainty(source.anomalies, parts)

    n_months = last_month + 1
    frame = pd.DataFrame({
        'year': FIRST_YEAR + np.arange(n_months) // 12,
        'month': np.arange(n_months) % 12 + 1,
        **{region.id: np.round(result.monthly[region.id][:n_months], 4) for region in REGIONS},
    })
    frame.to_csv(os.path.join('data', 'clean', f'ghcn_{FILES[kind]}_monthly_clean.csv'), index=False)
    return result


if __name__ == '__main__':
    for series_kind, matched in read_matched_releases().items():
        transform_ghcn_data(series_kind, matched)
