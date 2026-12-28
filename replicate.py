#!/usr/bin/env python3
"""Replicate the headline result: global land warming from raw readings alone.

Run it from the top of the repository:

    python3 replicate.py

It downloads NOAA's two station files if they are not here yet (about 90 MB),
runs the four steps of the method on each, and prints how much the raw and the
adjusted readings have warmed. The three numbers it prints are the three at
the top of https://simpletemp.alanjones.dev.

Each step is one function. To see exactly what a step does, open the file
named beside it; each is short and has no other steps hidden inside it.
"""

import csv
from pathlib import Path

import numpy as np

from scripts.ghcn_grid import grid_release, land_area_weights, read_release, station_anomalies
from scripts.periods import FIRST_YEAR, latest_complete_year
from scripts.raw_data_extract import RAW_DIR, download_ghcn_data
from scripts.regions import REGIONS, region_parts, regional_mean

GLOBAL_LAND = REGIONS[0]
OUTPUT_PATH = Path('data') / 'clean' / 'replication_global_annual.csv'


def global_annual_series(kind, last_year):
    """Yearly global land anomaly from one NOAA file: 'qcu' is raw, 'qcf' is adjusted."""
    # 1. Read the stations. Readings that failed NOAA's quality checks are
    #    left out; nothing else is removed or changed.      scripts/ghcn_grid.py
    release = read_release(kind)

    # 2. Turn readings into anomalies: each reading minus that station's own
    #    1961-1990 average for the same month.               scripts/ghcn_grid.py
    anomalies = station_anomalies(release)

    # 3. Average the stations in each 5x5 degree grid box.   scripts/ghcn_grid.py
    grid = grid_release(release, anomalies, last_year)

    # 4. Average the boxes, weighted by land area, one hemisphere at a time,
    #    then combine the hemispheres.                         scripts/regions.py
    monthly = regional_mean(grid.anomalies, region_parts(GLOBAL_LAND, land_area_weights()))

    # A year's value is the mean of its twelve months.
    return monthly.reshape(-1, 12).mean(axis=1)


def warming(years, values):
    """Total change along a straight line fitted through the yearly values."""
    slope_per_year = np.polyfit(years, values, 1)[0]
    return slope_per_year * (years[-1] - years[0])


def main():
    if not (RAW_DIR / 'qcu').exists() or not (RAW_DIR / 'qcf').exists():
        print('Downloading the station files from NOAA...')
        download_ghcn_data()

    last_year = latest_complete_year()
    years = np.arange(FIRST_YEAR, last_year + 1)
    raw = global_annual_series('qcu', last_year)
    adjusted = global_annual_series('qcf', last_year)

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with open(OUTPUT_PATH, 'w', newline='') as out:
        writer = csv.writer(out)
        writer.writerow(['year', 'raw (deg C vs 1961-1990)', 'adjusted (deg C vs 1961-1990)'])
        for year, raw_value, adjusted_value in zip(years, raw, adjusted):
            writer.writerow([year, f'{raw_value:.3f}', f'{adjusted_value:.3f}'])

    raw_warming = warming(years, raw)
    adjusted_warming = warming(years, adjusted)
    print(f'Global land warming, {years[0]}-{years[-1]}')
    print(f'  Raw readings:              {raw_warming:+.2f} C')
    print(f'  Adjusted readings:         {adjusted_warming:+.2f} C')
    print(f'  Added by the adjustments:  {adjusted_warming - raw_warming:+.2f} C')
    print(f'Yearly values are in {OUTPUT_PATH}')


if __name__ == '__main__':
    main()
