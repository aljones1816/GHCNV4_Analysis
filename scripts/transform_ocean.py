"""Build the sea surface series: raw from ICOADS, adjusted from the Met Office.

The raw series goes through the same four steps as the land stations, with a
2-degree box of ocean in the place of each station. The adjusted record is
published already on the 5x5 degree grid, so it goes through the last step.
"""

import datetime
import os

import numpy as np
import pandas as pd

from scripts.ghcn_grid import grid_release, station_anomalies
from scripts.ocean_grid import hadsst_version, ocean_area_weights, read_hadsst, read_icoads
from scripts.periods import FIRST_YEAR, latest_finished_month, month_index
from scripts.regions import (OCEAN_REGIONS, RegionalSeries, annual_grid, coverage_fraction, coverage_uncertainty,
                             newest_reported_month, region_parts, regional_mean, stations_reporting)


def transform_ocean_data(kind):
    """kind is 'raw' (ICOADS, all four steps) or 'adjusted' (HadSST4, the last step only)."""
    today = datetime.date.today()
    grid = None
    if kind == 'raw':
        release = read_icoads(today.year)                       # 1. read the box averages
        anomalies = station_anomalies(release)                  # 2. compare each 2-degree box with itself
        grid = grid_release(release, anomalies, today.year)     # 3. average them into 5-degree boxes
        gridded = grid.anomalies
        version = 'ICOADS release 3'
        summary = {
            'boxes_in_file': grid.n_stations_total,
            'boxes_used': grid.n_stations,
            'values_from_ships_only': release.filled,
        }
    else:
        gridded = read_hadsst(today.year)
        version = hadsst_version()
        summary = {}
    weights = ocean_area_weights()                              # 4. average the boxes (regional_mean, below)

    global_parts = region_parts(OCEAN_REGIONS[0], weights)
    last_month = newest_reported_month(coverage_fraction(gridded, global_parts),
                                       month_index(*latest_finished_month(today)))
    gridded[last_month + 1:] = np.nan

    result = RegionalSeries(
        kind=kind,
        version=version,
        last_month=last_month,
        weights=weights,
        annual_grid=annual_grid(gridded),
        summary=summary,
    )
    for region in OCEAN_REGIONS:
        parts = region_parts(region, weights)
        result.monthly[region.id] = regional_mean(gridded, parts)
        result.coverage[region.id] = 100 * coverage_fraction(gridded, parts).reshape(-1, 12).mean(axis=1)
        result.uncertainty[region.id] = coverage_uncertainty(gridded, parts)
        if grid is not None:
            result.stations[region.id] = stations_reporting(grid, parts)

    n_months = last_month + 1
    frame = pd.DataFrame({
        'year': FIRST_YEAR + np.arange(n_months) // 12,
        'month': np.arange(n_months) % 12 + 1,
        **{region.id: np.round(result.monthly[region.id][:n_months], 4) for region in OCEAN_REGIONS},
    })
    frame.to_csv(os.path.join('data', 'clean', f'ocean_{kind}_monthly_clean.csv'), index=False)
    return result


if __name__ == '__main__':
    for series_kind in ('raw', 'adjusted'):
        transform_ocean_data(series_kind)
