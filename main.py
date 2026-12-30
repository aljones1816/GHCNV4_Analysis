#!/usr/bin/env python3
"""Download the source data and rebuild the data files in public/data.

The website in public/ is static and reads those files.
"""

import argparse

from scripts.build_site_data import (COMBINED_GRID_PATH, GRID_PATH, LAB_PATH, OCEAN_GRID_PATH, OUTPUT_PATH,
                                     build_site_data)
from scripts.raw_data_extract import download_all_data

MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']


def main():
    parser = argparse.ArgumentParser(description='Rebuild the site data from the latest source files')
    parser.add_argument('--skip-download', action='store_true',
                        help='Reuse the files already in data/raw')
    args = parser.parse_args()

    if not args.skip_download:
        print('Downloading source data...')
        download_all_data()

    print('Building the series...')
    output = build_site_data()

    def month_label(index):
        return f"{MONTHS[index % 12]} {output['first_year'] + index // 12}"

    # The first region of each surface is its global one.
    global_region = {}
    for region in output['regions']:
        global_region.setdefault(region['surface'], region['id'])
    for series in output['series']:
        values = output['monthly'][global_region[series['surface']]][series['id']]
        present = [index for index, value in enumerate(values) if value is not None]
        print(f"  {series['name']} ({series['surface']}): {month_label(present[0])} to {month_label(present[-1])}")
    for series_id, summary in output['summary']['land'].items():
        print(f"  Land, {series_id}: {summary['stations_used']} of {summary['stations_in_file']} stations used, "
              f"{summary['values_failing_qc']} values dropped for failing quality control, "
              f"{summary['values_unmatched']} set aside for having no counterpart in the other file")
    summary = output['summary']['ocean']['recon']
    print(f"  Ocean, ICOADS reconstruction: {summary['boxes_used']} of {summary['boxes_in_file']} 2-degree boxes used, "
          f"{summary['values_from_ships_only']} values taken from the ships-only file")
    for surface, found in output['validation'].items():
        print(f"  {surface}: ICOADS reconstruction against HadSST4 unadjusted, annual global means: "
              f"rms {found['all_boxes']['rms']:.3f} deg C, correlation {found['all_boxes']['correlation']:.3f}")
    print(f'Wrote {OUTPUT_PATH}, {COMBINED_GRID_PATH}, {GRID_PATH}, {OCEAN_GRID_PATH}, {LAB_PATH} '
          'and the story files (story.json, withheld.json, stations.json, station-names.json)')


if __name__ == '__main__':
    main()
