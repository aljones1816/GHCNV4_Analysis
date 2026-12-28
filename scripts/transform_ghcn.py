"""Build the simpleTemp series from one GHCN-Monthly release.

Run once on the unadjusted file (QCU) for the raw series and once on the
adjusted file (QCF), with nothing else changed between the two runs.
"""

import datetime
import os
from dataclasses import dataclass, field

import numpy as np
import pandas as pd

from scripts.ghcn_grid import (grid_release, land_area_weights, read_release, release_folder,
                               station_anomalies)
from scripts.periods import FIRST_YEAR, latest_finished_month, month_index
from scripts.regions import (REGIONS, annual_grid, contiguous_us_stations, coverage_fraction,
                             coverage_uncertainty, region_parts, regional_mean, stations_reporting)

# The newest month is published once its land coverage reaches this share of
# the average over the twelve months before it. Stations report late, and a
# month built from the early arrivals alone is not comparable with the rest.
MIN_SHARE_OF_USUAL_COVERAGE = 0.8


@dataclass
class GhcnSeries:
    kind: str
    version: str
    last_month: int                       # index of the newest published month
    weights: np.ndarray                   # land area per grid box
    annual_grid: np.ndarray               # year x box annual mean anomaly
    monthly: dict = field(default_factory=dict)       # region id -> monthly mean anomaly
    coverage: dict = field(default_factory=dict)      # region id -> annual mean % of land area covered
    stations: dict = field(default_factory=dict)      # region id -> stations reporting, by year
    uncertainty: dict = field(default_factory=dict)   # region id -> one-sigma coverage error, by year
    summary: dict = field(default_factory=dict)


def newest_reported_month(coverage, limit):
    """Step back from `limit` past months whose coverage is still filling in."""
    index = limit
    while index >= 12:
        usual = coverage[index - 12:index].mean()
        if usual > 0 and coverage[index] >= MIN_SHARE_OF_USUAL_COVERAGE * usual:
            return index
        index -= 1
    raise ValueError('No month has enough coverage to publish')


def transform_ghcn_data(kind):
    today = datetime.date.today()
    # The four steps of the method, in order. replicate.py at the top of the
    # repository runs the same four for the global series and nothing else.
    release = read_release(kind)                            # 1. read the stations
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

    result = GhcnSeries(
        kind=kind,
        version=os.path.basename(release_folder(kind)),
        last_month=last_month,
        weights=weights,
        annual_grid=annual_grid(grid.anomalies),
        summary={
            'stations_in_file': grid.n_stations_total,
            'stations_used': grid.n_stations,
            'values_failing_qc': release.flagged,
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
    frame.to_csv(os.path.join('data', 'clean', f'ghcn_{kind}_monthly_clean.csv'), index=False)
    return result


if __name__ == '__main__':
    for release_kind in ('qcu', 'qcf'):
        transform_ghcn_data(release_kind)
