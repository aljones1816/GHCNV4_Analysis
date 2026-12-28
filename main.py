#!/usr/bin/env python3
"""Download the source data and rebuild the data files in public/data.

The website in public/ is static and reads those files.
"""

import argparse

from scripts.build_site_data import GRID_PATH, OUTPUT_PATH, build_site_data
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

    for series in output['series']:
        values = output['monthly']['global'][series['id']]
        present = [index for index, value in enumerate(values) if value is not None]
        print(f"  {series['name']}: {month_label(present[0])} to {month_label(present[-1])}")
    for series_id, summary in output['summary'].items():
        print(f"  {series_id}: {summary['stations_used']} of {summary['stations_in_file']} stations used, "
              f"{summary['values_failing_qc']} values dropped for failing quality control")
    print(f'Wrote {OUTPUT_PATH} and {GRID_PATH}')


if __name__ == '__main__':
    main()
