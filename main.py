#!/usr/bin/env python3
"""Download the source data and rebuild public/data/temperature.json.

The website in public/ is static and reads that one file.
"""

import argparse

from scripts.build_site_data import OUTPUT_PATH, build_site_data
from scripts.raw_data_extract import download_all_data


def main():
    parser = argparse.ArgumentParser(description='Rebuild the site data from the latest source files')
    parser.add_argument('--skip-download', action='store_true',
                        help='Reuse the files already in data/raw')
    args = parser.parse_args()

    if not args.skip_download:
        print('Downloading source data...')
        download_all_data()

    print('Building annual series...')
    output = build_site_data()

    for series in output['series']:
        values = output['values'][series['id']]
        present = [year for year, value in zip(output['years'], values) if value is not None]
        print(f"  {series['name']}: {present[0]}-{present[-1]}")
    print(f'Wrote {OUTPUT_PATH}')


if __name__ == '__main__':
    main()
