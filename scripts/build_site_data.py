"""Run the three transforms and write the JSON file the website reads."""

import datetime
import glob
import json
import os
from pathlib import Path

from scripts.periods import FIRST_YEAR, latest_complete_year
from scripts.transform_crutem_adjusted import transform_crutem_data
from scripts.transform_ghcn_raw import transform_ghcn_data
from scripts.transform_gistemp_adjusted import transform_giss_data

OUTPUT_PATH = Path('public') / 'data' / 'temperature.json'
ANOMALY_COL = 'anomaly (deg C)'

# Order is the order the site lists them in. "baseline" is the reference
# period each source's anomalies are relative to as published; the site
# re-centres all three on one common period before comparing them.
SERIES = [
    {
        'id': 'ghcn',
        'name': 'GHCN raw (simpleTemp)',
        'kind': 'raw',
        'baseline': [1961, 1990],
        'source': 'NOAA GHCN-Monthly v4, unadjusted (QCU)',
        'url': 'https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-monthly',
        'transform': transform_ghcn_data,
    },
    {
        'id': 'giss',
        'name': 'NASA GISTEMP',
        'kind': 'adjusted',
        'baseline': [1951, 1980],
        'source': 'NASA GISS Surface Temperature Analysis v4, land only',
        'url': 'https://data.giss.nasa.gov/gistemp/',
        'transform': transform_giss_data,
    },
    {
        'id': 'crutem',
        'name': 'CRUTEM5',
        'kind': 'adjusted',
        'baseline': [1961, 1990],
        'source': 'CRUTEM5, Climatic Research Unit (UEA) and Met Office',
        'url': 'https://crudata.uea.ac.uk/cru/data/temperature/',
        'transform': transform_crutem_data,
    },
]


def check_series(series_id, by_year, previous_last_year):
    """Refuse to publish a series that looks broken."""
    years = sorted(by_year)
    if not years:
        raise ValueError(f'{series_id}: no complete years found')
    if years[0] != FIRST_YEAR:
        raise ValueError(f'{series_id}: starts in {years[0]}, expected {FIRST_YEAR}')
    if years != list(range(years[0], years[-1] + 1)):
        raise ValueError(f'{series_id}: has gaps between {years[0]} and {years[-1]}')
    if years[-1] < latest_complete_year() - 2:
        raise ValueError(f'{series_id}: ends in {years[-1]}, the source looks stale')
    if previous_last_year and years[-1] < previous_last_year:
        raise ValueError(f'{series_id}: ends in {years[-1]}, but {previous_last_year} is already published')
    bad = [year for year in years if not -5 < by_year[year] < 5]
    if bad:
        raise ValueError(f'{series_id}: implausible values in {bad[:5]}')


def previous_last_years():
    """Last published year of each series, from the existing output file."""
    if not OUTPUT_PATH.exists():
        return {}
    previous = json.loads(OUTPUT_PATH.read_text())
    last = {}
    for series_id, values in previous['values'].items():
        present = [year for year, value in zip(previous['years'], values) if value is not None]
        if present:
            last[series_id] = present[-1]
    return last


def ghcn_version():
    """Name of the downloaded GHCN release, e.g. ghcnm.v4.0.1.20261227."""
    folders = [path for path in glob.glob(os.path.join('data', 'raw', 'ghcnm*')) if os.path.isdir(path)]
    return os.path.basename(folders[0]) if folders else None


def build_site_data():
    os.makedirs(os.path.join('data', 'clean'), exist_ok=True)
    previous = previous_last_years()

    by_series = {}
    for series in SERIES:
        frame = series['transform']()
        by_year = {int(year): float(value) for year, value in zip(frame['year'], frame[ANOMALY_COL])}
        check_series(series['id'], by_year, previous.get(series['id']))
        by_series[series['id']] = by_year

    last_year = max(max(by_year) for by_year in by_series.values())
    years = list(range(FIRST_YEAR, last_year + 1))

    output = {
        'updated': datetime.date.today().isoformat(),
        'ghcn_version': ghcn_version(),
        'series': [{key: value for key, value in series.items() if key != 'transform'} for series in SERIES],
        'years': years,
        'values': {
            series_id: [round(by_year[year], 3) if year in by_year else None for year in years]
            for series_id, by_year in by_series.items()
        },
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(output, separators=(',', ':')) + '\n')
    return output


if __name__ == '__main__':
    build_site_data()
