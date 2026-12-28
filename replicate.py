#!/usr/bin/env python3
"""Replicate the headline result: global warming from raw readings alone.

Run it from the top of the repository:

    python3 replicate.py           land and ocean together, as the site opens
    python3 replicate.py land      the land only
    python3 replicate.py ocean     the sea surface only

It downloads the source files if they are not here yet (about 90 MB for the
land, 185 MB for the ocean), runs the steps of the method, and prints how much
the raw and the adjusted readings have warmed. The three numbers it prints are
the three at the top of https://simpletemp.alanjones.dev.

Each step is one function. To see exactly what a step does, open the file
named beside it; each is short and has no other steps hidden inside it.
"""

import argparse
import csv
from pathlib import Path

import numpy as np

from scripts.combined_grid import blend_land_and_ocean, box_area_weights
from scripts.ghcn_grid import grid_release, land_area_weights, read_release, station_anomalies
from scripts.ocean_grid import ocean_area_weights, read_hadsst, read_icoads
from scripts.periods import FIRST_YEAR, latest_complete_year
from scripts.raw_data_extract import RAW_DIR, download_ghcn_data, download_ocean_data
from scripts.regions import COMBINED_REGIONS, OCEAN_REGIONS, REGIONS, region_parts, regional_mean

OUTPUT_PATHS = {
    'combined': Path('data') / 'clean' / 'replication_combined_annual.csv',
    'land': Path('data') / 'clean' / 'replication_global_annual.csv',
    'ocean': Path('data') / 'clean' / 'replication_ocean_annual.csv',
}
TITLES = {'combined': 'Global warming', 'land': 'Global land warming', 'ocean': 'Global ocean warming'}


def land_boxes(kind, last_year):
    """Monthly land anomaly per 5x5 degree box from one NOAA file: 'qcu' is raw, 'qcf' is adjusted."""
    # 1. Read the stations. Readings that failed NOAA's quality checks are
    #    left out; nothing else is removed or changed.      scripts/ghcn_grid.py
    release = read_release(kind)

    # 2. Turn readings into anomalies: each reading minus that station's own
    #    1961-1990 average for the same month.               scripts/ghcn_grid.py
    anomalies = station_anomalies(release)

    # 3. Average the stations in each 5x5 degree grid box.   scripts/ghcn_grid.py
    return grid_release(release, anomalies, last_year).anomalies


def ocean_boxes(kind, last_year):
    """Monthly sea surface anomaly per 5x5 degree box: 'raw' from NOAA, 'adjusted' from the Met Office."""
    if kind == 'adjusted':
        # The Met Office publishes its record already as anomalies in 5x5
        # degree boxes, so there is nothing to do but read it.
        #                                                    scripts/ocean_grid.py
        return read_hadsst(last_year)

    # 1. Read NOAA's monthly average of the raw readings in each 2x2 degree
    #    box of ocean. Ships move, so each box stands in for a station.
    #                                                        scripts/ocean_grid.py
    release = read_icoads(last_year)

    # 2. Turn them into anomalies: each value minus that box's own 1961-1990
    #    average for the same month. The same function as on land.
    anomalies = station_anomalies(release)

    # 3. Average the 2-degree boxes in each 5x5 degree grid box. The same
    #    function as on land.
    return grid_release(release, anomalies, last_year).anomalies


def annual_series(surface, kind, last_year):
    """Yearly global anomaly for 'combined', 'land' or 'ocean'; kind is 'raw' or 'adjusted'."""
    noaa_file = {'raw': 'qcu', 'adjusted': 'qcf'}[kind]
    if surface == 'land':
        boxes, region, weights = land_boxes(noaa_file, last_year), REGIONS[0], land_area_weights()
    elif surface == 'ocean':
        boxes, region, weights = ocean_boxes(kind, last_year), OCEAN_REGIONS[0], ocean_area_weights()
    else:
        # Put the two together box by box: where a box has both a land and a
        # sea value, each counts by how much of the box it covers.
        #                                                 scripts/combined_grid.py
        boxes = blend_land_and_ocean(land_boxes(noaa_file, last_year), ocean_boxes(kind, last_year))
        region, weights = COMBINED_REGIONS[0], box_area_weights()

    # 4. Average the boxes, weighted by area, one hemisphere at a time, then
    #    combine the hemispheres.                              scripts/regions.py
    monthly = regional_mean(boxes, region_parts(region, weights))

    # A year's value is the mean of its twelve months.
    return monthly.reshape(-1, 12).mean(axis=1)


def warming(years, values):
    """Total change along a straight line fitted through the yearly values."""
    slope_per_year = np.polyfit(years, values, 1)[0]
    return slope_per_year * (years[-1] - years[0])


def main():
    parser = argparse.ArgumentParser(description='Replicate the headline numbers of simpleTemp')
    parser.add_argument('surface', nargs='?', choices=('combined', 'land', 'ocean'), default='combined',
                        help='which result to replicate (default: land and ocean combined)')
    surface = parser.parse_args().surface

    if surface != 'ocean' and not ((RAW_DIR / 'qcu').exists() and (RAW_DIR / 'qcf').exists()):
        print('Downloading the station files from NOAA...')
        download_ghcn_data()
    ocean_files = ('icoads_enh.nc', 'icoads_std.nc', 'hadsst_adjusted.nc')
    if surface != 'land' and not all((RAW_DIR / name).exists() for name in ocean_files):
        print('Downloading the sea surface files from NOAA and the Met Office...')
        download_ocean_data()

    last_year = latest_complete_year()
    years = np.arange(FIRST_YEAR, last_year + 1)
    raw = annual_series(surface, 'raw', last_year)
    adjusted = annual_series(surface, 'adjusted', last_year)

    output_path = OUTPUT_PATHS[surface]
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, 'w', newline='') as out:
        writer = csv.writer(out)
        writer.writerow(['year', 'raw (deg C vs 1961-1990)', 'adjusted (deg C vs 1961-1990)'])
        for year, raw_value, adjusted_value in zip(years, raw, adjusted):
            writer.writerow([year, f'{raw_value:.3f}', f'{adjusted_value:.3f}'])

    raw_warming = warming(years, raw)
    adjusted_warming = warming(years, adjusted)
    print(f'{TITLES[surface]}, {years[0]}-{years[-1]}')
    print(f'  Raw readings:              {raw_warming:+.2f} C')
    print(f'  Adjusted readings:         {adjusted_warming:+.2f} C')
    print(f'  Added by the adjustments:  {adjusted_warming - raw_warming:+.2f} C')
    print(f'Yearly values are in {output_path}')


if __name__ == '__main__':
    main()
