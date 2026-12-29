#!/usr/bin/env python3
"""Replicate the headline result: global temperature change, unadjusted and adjusted.

Run it from the top of the repository:

    python3 replicate.py           land and ocean together, as the site opens
    python3 replicate.py land      the land only
    python3 replicate.py ocean     the sea surface only

It downloads the source files if they are not here yet (about 90 MB for the
land, 200 MB for the ocean), runs the steps of the method, and prints the
change along a straight line fitted to the unadjusted and to the adjusted
yearly values. Those are the numbers at the top of
https://simpletemp.alanjones.dev.

"Unadjusted" means without the corrections for known changes in how the
measurements were made. The source files are not untouched instrument output:
NOAA and the Met Office have collected them, converted them to monthly values
and run quality control on them, and that is kept.

Each step is one function. To see exactly what a step does, open the file
named beside it; each is short and has no other steps hidden inside it.
"""

import argparse
import csv
from pathlib import Path

import numpy as np

from scripts.combined_grid import blend_land_and_ocean, box_area_weights
from scripts.ghcn_grid import grid_release, land_area_weights, match_releases, read_release, station_anomalies
from scripts.ocean_grid import ocean_area_weights, read_hadsst_pair, read_icoads
from scripts.periods import FIRST_YEAR, latest_complete_year
from scripts.raw_data_extract import RAW_DIR, download_ghcn_data, download_ocean_data
from scripts.regions import COMBINED_REGIONS, OCEAN_REGIONS, REGIONS, region_parts, regional_mean

OUTPUT_PATHS = {
    'combined': Path('data') / 'clean' / 'replication_combined_annual.csv',
    'land': Path('data') / 'clean' / 'replication_global_annual.csv',
    'ocean': Path('data') / 'clean' / 'replication_ocean_annual.csv',
}
TITLES = {'combined': 'Global temperature change', 'land': 'Global land temperature change',
          'ocean': 'Global sea surface temperature change'}


def land_boxes(last_year):
    """Monthly land anomaly per 5x5 degree box, as {'unadjusted': ..., 'adjusted': ...}."""
    # 1. Read the stations from NOAA's unadjusted file (QCU) and its adjusted
    #    file (QCF). Readings that failed NOAA's quality checks are left out.
    #    The adjusted file has no value for about one station-month in twenty
    #    of the unadjusted file's; those are set aside, so that both lines are
    #    made from the same stations in the same months.     scripts/ghcn_grid.py
    releases = dict(zip(('unadjusted', 'adjusted'), match_releases(read_release('qcu'), read_release('qcf'))))

    boxes = {}
    for kind, release in releases.items():
        # 2. Turn readings into anomalies: each reading minus that station's
        #    own 1961-1990 average for the same month.        scripts/ghcn_grid.py
        anomalies = station_anomalies(release)

        # 3. Average the stations in each 5x5 degree grid box. scripts/ghcn_grid.py
        boxes[kind] = grid_release(release, anomalies, last_year).anomalies
    return boxes


def ocean_boxes(last_year):
    """Monthly sea surface anomaly per 5x5 degree box: the Met Office's pair, and the site's own from ICOADS."""
    # The Met Office publishes HadSST4 with and without its bias adjustments,
    # already as anomalies in 5x5 degree boxes. Read on the boxes and months
    # both files have, the two differ by the adjustments alone.
    #                                                        scripts/ocean_grid.py
    unadjusted, adjusted = read_hadsst_pair(last_year)

    # The site's own unadjusted record, as a check on the Met Office's:
    # 1. Read NOAA's monthly average of the ship and buoy reports in each 2x2
    #    degree box of ocean. Most reports came from ships under way, so each
    #    box stands in for a station.
    #                                                        scripts/ocean_grid.py
    release = read_icoads(last_year)

    # 2. Turn them into anomalies: each value minus that box's own 1961-1990
    #    average for the same month. The same function as on land.
    anomalies = station_anomalies(release)

    # 3. Average the 2-degree boxes in each 5x5 degree grid box. The same
    #    function as on land.
    reconstruction = grid_release(release, anomalies, last_year).anomalies
    return {'unadjusted': unadjusted, 'adjusted': adjusted, 'reconstruction': reconstruction}


def annual_series(surface, last_year):
    """Yearly global anomalies for 'combined', 'land' or 'ocean', as {kind: values}."""
    if surface == 'land':
        boxes, region, weights = land_boxes(last_year), REGIONS[0], land_area_weights()
    elif surface == 'ocean':
        boxes, region, weights = ocean_boxes(last_year), OCEAN_REGIONS[0], ocean_area_weights()
    else:
        # Put the two together box by box: where a box has both a land and a
        # sea value, each counts by how much of the box it covers. The site's
        # own reconstruction has the unadjusted stations on land.
        #                                                 scripts/combined_grid.py
        land, ocean = land_boxes(last_year), ocean_boxes(last_year)
        boxes = {kind: blend_land_and_ocean(land['unadjusted' if kind == 'reconstruction' else kind], sea)
                 for kind, sea in ocean.items()}
        region, weights = COMBINED_REGIONS[0], box_area_weights()

    # 4. Average the boxes, weighted by area, one hemisphere at a time, then
    #    combine the hemispheres.                              scripts/regions.py
    parts = region_parts(region, weights)
    # A year's value is the mean of its twelve months.
    return {kind: regional_mean(grid, parts).reshape(-1, 12).mean(axis=1) for kind, grid in boxes.items()}


def change_along_trend(years, values):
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
    ocean_files = ('icoads_enh.nc', 'icoads_std.nc', 'hadsst_adjusted.nc', 'hadsst_unadjusted.nc')
    if surface != 'land' and not all((RAW_DIR / name).exists() for name in ocean_files):
        print('Downloading the sea surface files from NOAA and the Met Office...')
        download_ocean_data()

    last_year = latest_complete_year()
    years = np.arange(FIRST_YEAR, last_year + 1)
    series = annual_series(surface, last_year)

    output_path = OUTPUT_PATHS[surface]
    output_path.parent.mkdir(parents=True, exist_ok=True)
    with open(output_path, 'w', newline='') as out:
        writer = csv.writer(out)
        writer.writerow(['year'] + [f'{kind} (deg C vs 1961-1990)' for kind in series])
        for index, year in enumerate(years):
            writer.writerow([year] + [f'{values[index]:.3f}' for values in series.values()])

    change = {kind: change_along_trend(years, values) for kind, values in series.items()}
    print(f'{TITLES[surface]} along the fitted trend, {years[0]}-{years[-1]}')
    print(f"  Unadjusted:                 {change['unadjusted']:+.2f} C")
    print(f"  Adjusted:                   {change['adjusted']:+.2f} C")
    gap = change['adjusted'] - change['unadjusted']
    print(f"  Adjusted minus unadjusted:  {gap:+.2f} C")
    # The difference is taken before rounding. When the two rounded figures
    # above do not subtract to it, show the subtraction with one more digit.
    if round(round(change['adjusted'], 2) - round(change['unadjusted'], 2), 2) != round(gap, 2):
        print(f"    (before rounding: {change['adjusted']:.3f} - {change['unadjusted']:.3f} = {gap:+.3f})")
    if 'reconstruction' in change:
        yearly_gap = series['reconstruction'] - series['unadjusted']
        print('Independent check on the unadjusted line, from NOAA\'s ICOADS box averages at sea')
        print(f"  Unadjusted, ICOADS at sea:  {change['reconstruction']:+.2f} C")
        print(f'  Typical gap between the two unadjusted lines in a year: {np.sqrt(np.mean((yearly_gap - yearly_gap.mean()) ** 2)):.2f} C')
    print(f'Yearly values are in {output_path}')


if __name__ == '__main__':
    main()
