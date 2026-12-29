"""Build the three sea surface series.

'raw' and 'adjusted' are the Met Office's HadSST4 without and with its bias
adjustments. Both are published already on the 5x5 degree grid, so they go
through the last step only, on the boxes and months both files have.

'recon' is the site's own unadjusted record, rebuilt from NOAA's ICOADS box
averages through the same four steps as the land stations, with a 2-degree box
of ocean in the place of each station. It is an independent check on 'raw'.
"""

import datetime
import os

import numpy as np
import pandas as pd

from scripts.ghcn_grid import grid_release, station_anomalies
from scripts.ocean_grid import (hadsst_version, ocean_area_weights, read_hadsst_counts, read_hadsst_pair,
                                read_icoads)
from scripts.periods import FIRST_YEAR, latest_finished_month, month_index
from scripts.regions import (OCEAN_REGIONS, RegionalSeries, add_regions, annual_grid, coverage_fraction,
                             newest_reported_month, observations_per_year, region_parts, stations_reporting)

KINDS = ('raw', 'adjusted', 'recon')


def transform_ocean_data(release=None):
    """All three series, as {'raw': ..., 'adjusted': ..., 'recon': ...}.

    `release` is what read_icoads returned, if the caller has read it already.
    """
    today = datetime.date.today()
    weights = ocean_area_weights()                              # 4. average the boxes (add_regions, below)
    global_parts = region_parts(OCEAN_REGIONS[0], weights)
    newest = month_index(*latest_finished_month(today))

    unadjusted, adjusted = read_hadsst_pair(today.year)
    counts = read_hadsst_counts(today.year)
    met_office = {'raw': unadjusted, 'adjusted': adjusted}

    release = release or read_icoads(today.year)                # 1. read the box averages
    anomalies = station_anomalies(release)                      # 2. compare each 2-degree box with itself
    icoads = grid_release(release, anomalies, today.year)       # 3. average them into 5-degree boxes

    results = {}
    for kind in KINDS:
        gridded = icoads.anomalies if kind == 'recon' else met_office[kind]
        last_month = newest_reported_month(coverage_fraction(gridded, global_parts), newest)
        gridded[last_month + 1:] = np.nan
        result = RegionalSeries(
            kind=kind,
            version='ICOADS release 3' if kind == 'recon' else hadsst_version(),
            last_month=last_month,
            weights=weights,
            annual_grid=annual_grid(gridded),
            summary=({
                'boxes_in_file': icoads.n_stations_total,
                'boxes_used': icoads.n_stations,
                'values_from_ships_only': release.filled,
            } if kind == 'recon' else {
                'box_months_used': int(np.isfinite(gridded).sum()),
            }),
        )
        add_regions(result, OCEAN_REGIONS, gridded)
        for region in OCEAN_REGIONS:
            parts = region_parts(region, weights)
            # What there is to count differs: 2-degree boxes for the site's own
            # record, single observations for the Met Office's.
            result.stations[region.id] = (stations_reporting(icoads, parts) if kind == 'recon'
                                          else observations_per_year(np.where(np.isfinite(gridded), counts, 0), parts))
        results[kind] = result

        n_months = last_month + 1
        frame = pd.DataFrame({
            'year': FIRST_YEAR + np.arange(n_months) // 12,
            'month': np.arange(n_months) % 12 + 1,
            **{region.id: np.round(result.monthly[region.id][:n_months], 4) for region in OCEAN_REGIONS},
        })
        frame.to_csv(os.path.join('data', 'clean', f'ocean_{kind}_monthly_clean.csv'), index=False)
    return results


if __name__ == '__main__':
    transform_ocean_data()
