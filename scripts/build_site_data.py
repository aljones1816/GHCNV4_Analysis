"""Run the transforms and write the JSON files the website reads."""

import datetime
import json
import os
from pathlib import Path

import numpy as np

from scripts.ghcn_grid import BASELINE, GRID_SIZE, MIN_BASELINE_YEARS, cell_centres
from scripts.periods import FIRST_YEAR, latest_complete_year
from scripts.regions import REGIONS
from scripts.transform_crutem_adjusted import FILES as CRUTEM_REGIONS
from scripts.transform_crutem_adjusted import transform_crutem_data
from scripts.transform_ghcn import transform_ghcn_data
from scripts.transform_gistemp_adjusted import transform_giss_data

OUTPUT_PATH = Path('public') / 'data' / 'temperature.json'
GRID_PATH = Path('public') / 'data' / 'grid.json'
SCHEMA = 2

# Order is the order the site lists them in. "baseline" is the reference
# period each source's anomalies are relative to as published; the site
# re-centres every series on one common period before comparing them.
# "regions" lists where a series exists; the two GHCN series cover them all.
# "credit" is the short form of the source for the foot of a downloaded chart.
# "name" is what the legend calls a line; "short" completes "raw minus ...".
SERIES = [
    {
        'id': 'raw',
        'name': 'Raw readings',
        'short': 'raw',
        'kind': 'raw',
        'baseline': list(BASELINE),
        'source': 'NOAA GHCN-Monthly v4, unadjusted (QCU)',
        'credit': 'NOAA GHCN-Monthly v4 unadjusted',
        'url': 'https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-monthly',
    },
    {
        'id': 'adjusted',
        'name': 'Adjusted readings',
        'short': 'adjusted',
        'kind': 'adjusted',
        'baseline': list(BASELINE),
        'source': 'NOAA GHCN-Monthly v4, adjusted (QCF), averaged the same way as the raw series',
        'credit': 'NOAA GHCN-Monthly v4 adjusted',
        'url': 'https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-monthly',
    },
    {
        'id': 'giss',
        'name': 'NASA\u2019s record',
        'short': 'NASA',
        'kind': 'published',
        'baseline': [1951, 1980],
        'source': 'NASA GISS Surface Temperature Analysis v4, land only',
        'credit': 'NASA GISTEMP v4',
        'url': 'https://data.giss.nasa.gov/gistemp/',
        'regions': ['global'],
    },
    {
        'id': 'crutem',
        'name': 'UK record (CRUTEM5)',
        'short': 'the UK record',
        'kind': 'published',
        'baseline': [1961, 1990],
        'source': 'CRUTEM5, Climatic Research Unit (UEA) and Met Office',
        'credit': 'CRUTEM5',
        'url': 'https://crudata.uea.ac.uk/cru/data/temperature/',
        'regions': list(CRUTEM_REGIONS),
    },
]

# Annual anomalies beyond these are treated as a broken source, not weather.
PLAUSIBLE_LIMIT = {'default': 5, 'arctic': 9, 'conus': 6}


def annual_means(monthly):
    """Mean of each calendar year that has all twelve months, as {year: value}."""
    by_year = monthly[:len(monthly) // 12 * 12].reshape(-1, 12)
    complete = np.isfinite(by_year).all(axis=1)
    return {FIRST_YEAR + int(i): float(by_year[i].mean()) for i in np.flatnonzero(complete)}


def check_series(label, monthly, previous_last_year, limit):
    """Refuse to publish a series that looks broken."""
    present = np.flatnonzero(np.isfinite(monthly))
    if present.size == 0:
        raise ValueError(f'{label}: no data')
    if present[0] != 0:
        raise ValueError(f'{label}: starts {present[0]} months after January {FIRST_YEAR}')
    if present.size != present[-1] + 1:
        raise ValueError(f'{label}: has missing months before its last one')

    by_year = annual_means(monthly)
    years = sorted(year for year in by_year if year <= latest_complete_year())
    if not years or years[-1] < latest_complete_year() - 2:
        raise ValueError(f'{label}: ends in {years[-1] if years else "no year"}, the source looks stale')
    if previous_last_year and years[-1] < previous_last_year:
        raise ValueError(f'{label}: ends in {years[-1]}, but {previous_last_year} is already published')
    bad = [year for year in years if not -limit < by_year[year] < limit]
    if bad:
        raise ValueError(f'{label}: implausible values in {bad[:5]}')


def previous_last_years():
    """Last complete year already published for each region and series."""
    if not OUTPUT_PATH.exists():
        return {}
    previous = json.loads(OUTPUT_PATH.read_text())
    if previous.get('schema') != SCHEMA:
        return {}
    last = {}
    for region_id, by_series in previous['monthly'].items():
        for series_id, values in by_series.items():
            monthly = np.array([np.nan if value is None else value for value in values])
            years = [year for year in annual_means(monthly) if year <= previous['last_complete_year']]
            if years:
                last[(region_id, series_id)] = max(years)
    return last


def rounded(values, decimals):
    """JSON-ready list: rounded numbers, with None where there is no value."""
    return [None if not np.isfinite(value) else round(float(value), decimals) for value in values]


def grid_file(raw, adjusted, n_years):
    """Annual anomalies per grid box for the map, as compact comma-separated rows."""
    lat, lon = cell_centres()
    boxes = np.flatnonzero(raw.weights > 0)

    def rows(annual):
        hundredths = np.round(annual[:n_years][:, boxes] * 100)
        return [','.join('' if not np.isfinite(value) else str(int(value)) for value in year) for year in hundredths]

    return {
        'schema': SCHEMA,
        'first_year': FIRST_YEAR,
        'years': n_years,
        'box_size': GRID_SIZE,
        'baseline': list(BASELINE),
        'unit': 'hundredths of a degree C; an empty field is a box with no data that year',
        'lat': [float(value) for value in lat[boxes]],
        'lon': [float(value) for value in lon[boxes]],
        'raw': rows(raw.annual_grid),
        'adjusted': rows(adjusted.annual_grid),
    }


def build_site_data():
    os.makedirs(os.path.join('data', 'clean'), exist_ok=True)
    previous = previous_last_years()

    ghcn = {'raw': transform_ghcn_data('qcu'), 'adjusted': transform_ghcn_data('qcf')}
    published = {('global', 'giss'): transform_giss_data()}
    for region_id in CRUTEM_REGIONS:
        published[(region_id, 'crutem')] = transform_crutem_data(region_id)

    monthly = {}
    for region in REGIONS:
        monthly[region.id] = {series_id: result.monthly[region.id] for series_id, result in ghcn.items()}
    for (region_id, series_id), values in published.items():
        monthly[region_id][series_id] = values

    for region_id, by_series in monthly.items():
        limit = PLAUSIBLE_LIMIT.get(region_id, PLAUSIBLE_LIMIT['default'])
        for series_id, values in by_series.items():
            check_series(f'{series_id} ({region_id})', values, previous.get((region_id, series_id)), limit)

    last_complete_year = latest_complete_year()
    n_years = last_complete_year - FIRST_YEAR + 1
    n_months = 1 + max(int(np.flatnonzero(np.isfinite(values))[-1])
                       for by_series in monthly.values() for values in by_series.values())
    raw = ghcn['raw']

    output = {
        'schema': SCHEMA,
        'updated': datetime.date.today().isoformat(),
        'ghcn_version': raw.version,
        'first_year': FIRST_YEAR,
        'last_complete_year': last_complete_year,
        'months': n_months,
        'station_baseline': list(BASELINE),
        'min_baseline_years': MIN_BASELINE_YEARS,
        'regions': [{'id': region.id, 'name': region.name} for region in REGIONS],
        'series': SERIES,
        'summary': {series_id: result.summary for series_id, result in ghcn.items()},
        'monthly': {
            region_id: {series_id: rounded(values[:n_months], 3) for series_id, values in by_series.items()}
            for region_id, by_series in monthly.items()
        },
        # Annual, for the raw series: share of the region's land area in boxes
        # with a station, and the number of stations reporting.
        'coverage': {
            region.id: {
                'percent': rounded(raw.coverage[region.id][:n_years], 1),
                'stations': [int(count) for count in raw.stations[region.id][:n_years]],
            }
            for region in REGIONS
        },
        # Annual one-sigma error from unsampled land, in deg C.
        'uncertainty': {
            region.id: {series_id: rounded(result.uncertainty[region.id][:n_years], 3)
                        for series_id, result in ghcn.items()}
            for region in REGIONS
        },
    }

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(json.dumps(output, separators=(',', ':')) + '\n')
    GRID_PATH.write_text(json.dumps(grid_file(raw, ghcn['adjusted'], n_years), separators=(',', ':')) + '\n')
    return output


if __name__ == '__main__':
    build_site_data()
