#!/usr/bin/env python3
"""One year of daily readings from one station, for the first chapter of the story.

This is a one-off, like build_land_outline.py: the result,
public/data/daily-example.json, is committed and only needs rebuilding to show
another station or year. It is the one place the site uses daily observations.
Everything else starts from NOAA's monthly file.

The source is NOAA's Global Historical Climatology Network Daily (GHCN-Daily),
one fixed-width file per station:

    https://www.ncei.noaa.gov/pub/data/ghcn/daily/all/USW00094728.dly

Download that file, then run

    python3 -m scripts.build_daily_example path/to/USW00094728.dly 2025

Each line of a .dly file is one station, year, month and element, followed by
31 groups of a five-character value and three flags (measurement, quality,
source). Temperatures are in tenths of a degree C and -9999 is a missing day.
A value with a quality flag failed one of NOAA's checks and is left out.
"""

import json
import sys
from pathlib import Path

OUTPUT_PATH = Path('public') / 'data' / 'daily-example.json'
MISSING = -9999
DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

# What the page calls the station. The .dly file carries only the id.
STATION = {
    'id': 'USW00094728',
    'name': 'Central Park, New York',
    'lat': 40.78,
    'lon': -73.97,
    'elevation_m': 40,
    'since': 1869,
}


def is_leap(year):
    return year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)


def read_year(path, station_id, year):
    """{element: [[day values for January], ... for December]} in deg C, None where missing or flagged."""
    found = {}
    for line in Path(path).read_text().splitlines():
        if line[:11] != station_id or int(line[11:15]) != year:
            continue
        element = line[17:21]
        if element not in ('TMAX', 'TMIN'):
            continue
        month = int(line[15:17])
        days = DAYS_IN_MONTH[month - 1] + (1 if month == 2 and is_leap(year) else 0)
        values = []
        for day in range(days):
            start = 21 + day * 8
            value = int(line[start:start + 5])
            failed_quality_check = line[start + 6] != ' '
            values.append(None if value == MISSING or failed_quality_check else value / 10)
        found.setdefault(element, {})[month] = values
    for element in ('TMAX', 'TMIN'):
        if sorted(found.get(element, {})) != list(range(1, 13)):
            raise ValueError(f'{station_id} {year}: {element} does not have all twelve months')
    return {element: [by_month[month] for month in range(1, 13)] for element, by_month in found.items()}


def monthly_means(daily):
    """For each month: the mean of the daily highs, of the daily lows, and the midpoint of the two.

    The midpoint of the mean high and the mean low is how the monthly mean
    temperature is traditionally defined for stations that record a daily
    maximum and minimum, and it is what NOAA's monthly file holds for them.
    """
    result = []
    for highs, lows in zip(daily['TMAX'], daily['TMIN']):
        pairs = [(high, low) for high, low in zip(highs, lows) if high is not None and low is not None]
        if len(pairs) < len(highs) - 3:
            raise ValueError('A month is missing more than three days')
        mean_high = sum(high for high, _ in pairs) / len(pairs)
        mean_low = sum(low for _, low in pairs) / len(pairs)
        result.append({'high': round(mean_high, 2), 'low': round(mean_low, 2),
                       'mean': round((mean_high + mean_low) / 2, 2), 'days': len(pairs)})
    return result


def build(path, year):
    daily = read_year(path, STATION['id'], year)
    return {
        'schema': 1,
        'source': 'NOAA Global Historical Climatology Network Daily (GHCN-Daily)',
        'url': 'https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-daily',
        'station': STATION,
        'year': year,
        'unit': 'deg C',
        # One list per month, one value per day.
        'high': daily['TMAX'],
        'low': daily['TMIN'],
        'monthly': monthly_means(daily),
    }


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    OUTPUT_PATH.write_text(json.dumps(build(sys.argv[1], int(sys.argv[2])), separators=(',', ':')) + '\n')
    print(f'Wrote {OUTPUT_PATH}')
