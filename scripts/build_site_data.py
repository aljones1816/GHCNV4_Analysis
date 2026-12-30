"""Run the transforms and write the JSON files the website reads."""

import datetime
import json
import os
from pathlib import Path

import numpy as np

from scripts.ghcn_grid import (BASELINE, GRID_SIZE, MIN_BASELINE_YEARS, cell_centres, match_releases, read_release,
                               station_anomalies)
from scripts.lab_data import (BAND_NAMES, agreement, annual, baseline_variants, shares_by_band,
                              weighting_methods)
from scripts.ocean_grid import read_icoads
from scripts.periods import FIRST_YEAR, latest_complete_year
from scripts.regions import COMBINED_REGIONS, OCEAN_REGIONS, REGIONS, coverage_by_latitude
from scripts.story_data import story_files
from scripts.transform_combined import transform_combined_data
from scripts.transform_crutem_adjusted import FILES as UK_RECORD_REGIONS
from scripts.transform_crutem_adjusted import transform_crutem_data
from scripts.transform_ghcn import transform_ghcn_data
from scripts.transform_gistemp_adjusted import transform_giss_data
from scripts.transform_ocean import transform_ocean_data

OUTPUT_PATH = Path('public') / 'data' / 'temperature.json'
GRID_PATH = Path('public') / 'data' / 'grid.json'
OCEAN_GRID_PATH = Path('public') / 'data' / 'grid-ocean.json'
COMBINED_GRID_PATH = Path('public') / 'data' / 'grid-combined.json'
LAB_PATH = Path('public') / 'data' / 'lab.json'
# The story's files: story.json, withheld.json, stations.json and station-names.json (see story_data).
STORY_DIR = Path('public') / 'data'
SCHEMA = 5

# Order is the order the site lists them in. "baseline" is the reference
# period each source's anomalies are relative to as published; the site
# re-centres every series on one common period before comparing them.
# "surface" says whether a series is of the land, the ocean or the two
# combined. An id names the part a line plays, so it is the same on each
# surface and the site treats the three alike:
#   raw       the unadjusted half of the matched pair (the id is kept from
#             before the site said "unadjusted", so that old links still open)
#   adjusted  the adjusted half of the matched pair
#   recon     the site's own unadjusted record with ICOADS at sea, an
#             independent check on "raw"
#   giss, crutem   records published by NASA and by the Met Office and CRU
# "regions" lists where a series exists; left out, it covers its whole surface.
# "derived" marks a line made here from sources that are listed on their own.
# "credit" is the short form of the source for the foot of a downloaded chart.
# "name" is what the legend calls a line; "short" completes "... minus unadjusted".
GHCN_URL = 'https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-monthly'
HADSST_URL = 'https://www.metoffice.gov.uk/hadobs/hadsst4/'
ICOADS_URL = 'https://psl.noaa.gov/data/gridded/data.coads.2deg.html'
MET_OFFICE_TERMS = '\u00a9 British Crown copyright, Met Office, provided under the Open Government Licence v3.0'
SERIES = [
    {
        'id': 'raw',
        'surface': 'combined',
        'name': 'Unadjusted',
        'short': 'unadjusted',
        'kind': 'unadjusted',
        'baseline': list(BASELINE),
        'source': 'NOAA GHCN-Monthly v4 unadjusted and Met Office HadSST4 unadjusted, combined here',
        'credit': 'NOAA GHCN-Monthly v4 unadjusted and Met Office HadSST4 unadjusted',
        'derived': True,
        'url': GHCN_URL,
    },
    {
        'id': 'adjusted',
        'surface': 'combined',
        'name': 'Adjusted',
        'short': 'adjusted',
        'kind': 'adjusted',
        'baseline': list(BASELINE),
        'source': 'NOAA GHCN-Monthly v4 adjusted and Met Office HadSST4, combined here',
        'credit': 'NOAA GHCN-Monthly v4 adjusted and Met Office HadSST4',
        'derived': True,
        'url': HADSST_URL,
    },
    {
        'id': 'recon',
        'surface': 'combined',
        'name': 'Unadjusted, ICOADS at sea',
        'short': 'the ICOADS reconstruction',
        'kind': 'reconstruction',
        'baseline': list(BASELINE),
        'source': 'NOAA GHCN-Monthly v4 unadjusted and NOAA ICOADS, combined here',
        'credit': 'NOAA GHCN-Monthly v4 unadjusted and NOAA ICOADS',
        'derived': True,
        'url': ICOADS_URL,
    },
    {
        'id': 'giss',
        'surface': 'combined',
        'name': 'NASA GISTEMP',
        'short': 'NASA GISTEMP',
        'kind': 'published',
        'baseline': [1951, 1980],
        'source': 'NASA GISS Surface Temperature Analysis v4, land and ocean',
        'credit': 'NASA GISTEMP v4',
        'url': 'https://data.giss.nasa.gov/gistemp/',
        'regions': ['combined'],
    },
    {
        'id': 'crutem',
        'surface': 'combined',
        'name': 'HadCRUT5',
        'short': 'HadCRUT5',
        'kind': 'published',
        'baseline': [1961, 1990],
        'source': 'HadCRUT5, Met Office Hadley Centre and Climatic Research Unit (UEA)',
        'credit': 'HadCRUT5',
        'url': 'https://crudata.uea.ac.uk/cru/data/temperature/',
        'regions': [region for region in UK_RECORD_REGIONS if region.startswith('combined')],
    },
    {
        'id': 'raw',
        'surface': 'land',
        'name': 'Unadjusted',
        'short': 'unadjusted',
        'kind': 'unadjusted',
        'baseline': list(BASELINE),
        'source': 'NOAA GHCN-Monthly v4, unadjusted (QCU)',
        'credit': 'NOAA GHCN-Monthly v4 unadjusted',
        'url': GHCN_URL,
    },
    {
        'id': 'adjusted',
        'surface': 'land',
        'name': 'Adjusted',
        'short': 'adjusted',
        'kind': 'adjusted',
        'baseline': list(BASELINE),
        'source': 'NOAA GHCN-Monthly v4, adjusted (QCF), averaged the same way as the unadjusted series',
        'credit': 'NOAA GHCN-Monthly v4 adjusted',
        'url': GHCN_URL,
    },
    {
        'id': 'giss',
        'surface': 'land',
        'name': 'NASA GISTEMP',
        'short': 'NASA GISTEMP',
        'kind': 'published',
        'baseline': [1951, 1980],
        'source': 'NASA GISS Surface Temperature Analysis v4, land only',
        'credit': 'NASA GISTEMP v4',
        'url': 'https://data.giss.nasa.gov/gistemp/',
        'regions': ['global'],
    },
    {
        'id': 'crutem',
        'surface': 'land',
        'name': 'CRUTEM5',
        'short': 'CRUTEM5',
        'kind': 'published',
        'baseline': [1961, 1990],
        'source': 'CRUTEM5, Climatic Research Unit (UEA) and Met Office',
        'credit': 'CRUTEM5',
        'url': 'https://crudata.uea.ac.uk/cru/data/temperature/',
        'regions': [region for region in UK_RECORD_REGIONS if not region.startswith('combined')],
    },
    {
        'id': 'raw',
        'surface': 'ocean',
        'name': 'Unadjusted',
        'short': 'unadjusted',
        'kind': 'unadjusted',
        'baseline': list(BASELINE),
        'source': f'Met Office HadSST4, the gridded observations before bias adjustment ({MET_OFFICE_TERMS})',
        'credit': 'Met Office HadSST4 unadjusted',
        'url': HADSST_URL,
    },
    {
        'id': 'adjusted',
        'surface': 'ocean',
        'name': 'Adjusted',
        'short': 'adjusted',
        'kind': 'adjusted',
        'baseline': list(BASELINE),
        'source': f'Met Office HadSST4, bias-adjusted sea surface temperature ({MET_OFFICE_TERMS})',
        'credit': 'Met Office HadSST4',
        'url': HADSST_URL,
    },
    {
        'id': 'recon',
        'surface': 'ocean',
        'name': 'Unadjusted, from ICOADS',
        'short': 'the ICOADS reconstruction',
        'kind': 'reconstruction',
        'baseline': list(BASELINE),
        'source': 'NOAA ICOADS release 3, monthly 2\u00b0 box averages of ship and buoy reports, provided by NOAA PSL',
        'credit': 'NOAA ICOADS',
        'url': ICOADS_URL,
    },
]

# The site's own ocean record and the Met Office's unadjusted grid start from
# much the same reports. If their global annual means drift further apart
# than this, something has gone wrong with one of them and nothing is published.
MOST_DISAGREEMENT = {'rms': 0.08, 'correlation': 0.98}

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
    """Annual anomalies per grid box for the map and the Lab, as compact comma-separated rows."""
    lat, lon = cell_centres()
    boxes = np.flatnonzero(raw.weights > 0)

    def rows(annual_values):
        hundredths = np.round(annual_values[:n_years][:, boxes] * 100)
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
        # How much each box counts for in an average: its area of this surface, the largest box being 1.
        'weight': [round(float(value), 4) for value in raw.weights[boxes] / raw.weights.max()],
        'raw': rows(raw.annual_grid),
        'adjusted': rows(adjusted.annual_grid),
    }


def lab_file(releases, ghcn, ocean, combined, icoads, n_years):
    """What the Lab needs that the browser cannot work out from the other files."""
    last_year = FIRST_YEAR + n_years - 1
    land = releases['raw']
    land_weights = ghcn['raw'].weights
    ocean_weights = ocean['raw'].weights
    area_share, station_share = shares_by_band(land, station_anomalies(land), land_weights, last_year)

    def variants(release, weights):
        return [{
            'baseline': each['baseline'],
            'stations': each['stations'],
            'series': rounded(each['series'], 3),
            'coverage': rounded(each['coverage'], 1),
        } for each in baseline_variants(release, weights, last_year)]

    return {
        'schema': SCHEMA,
        'first_year': FIRST_YEAR,
        'years': n_years,
        # Global land, unadjusted, averaged four ways.
        'weighting': {name: rounded(values, 3) for name, values in weighting_methods(
            land, station_anomalies(land), ghcn['raw'].grid, land_weights, last_year).items()},
        # Where the stations are and where the land is, by band of latitude, in percent.
        'bands': {
            'names': BAND_NAMES,
            'land_area': rounded(area_share, 1),
            'stations': [rounded(row, 1) for row in station_share],
        },
        # The global series with the station anomalies recomputed against other reference periods.
        'baselines': {
            'land': variants(land, land_weights),
            'ocean': variants(icoads, ocean_weights),
        },
        # Share of each 5-degree band of latitude with a reading, south to north, by year, in percent.
        'coverage_by_latitude': {
            surface: [rounded(row, 0) for row in coverage_by_latitude(results['raw'].grid, results['raw'].weights)[:n_years]]
            for surface, results in (('combined', combined), ('land', ghcn), ('ocean', ocean))
        },
    }


def build_site_data():
    os.makedirs(os.path.join('data', 'clean'), exist_ok=True)
    previous = previous_last_years()
    last_complete_year = latest_complete_year()
    n_years = last_complete_year - FIRST_YEAR + 1

    # The two files as NOAA publishes them, for the story's single-station
    # examples, and cut to the station-months they share, for the record.
    as_published = read_release('qcu'), read_release('qcf')
    releases = dict(zip(('raw', 'adjusted'), match_releases(*as_published)))
    ghcn = {kind: transform_ghcn_data(kind, release) for kind, release in releases.items()}
    icoads = read_icoads(datetime.date.today().year)
    ocean = transform_ocean_data(icoads)
    # The combined record of each kind joins the land and the ocean of that
    # kind. The site's own reconstruction has unadjusted stations on land.
    combined = {kind: transform_combined_data(kind, ghcn['raw' if kind == 'recon' else kind], ocean[kind])
                for kind in ocean}

    # The two routes to an unadjusted ocean record have to agree before anything is published.
    validation = {
        'ocean': agreement(ocean['recon'].grid, ocean['raw'].grid, ocean['raw'].weights, last_complete_year),
        'combined': agreement(combined['recon'].grid, combined['raw'].grid, combined['raw'].weights,
                              last_complete_year),
    }
    for surface, result in validation.items():
        found = result['all_boxes']
        if found['rms'] > MOST_DISAGREEMENT['rms'] or found['correlation'] < MOST_DISAGREEMENT['correlation']:
            raise ValueError(f'{surface}: the ICOADS reconstruction and the HadSST4 unadjusted grid disagree '
                             f"(rms {found['rms']:.3f} deg C, correlation {found['correlation']:.3f})")

    # Each surface: its regions, and the results that cover them. The combined
    # one is first because the site opens on it.
    surfaces = {'combined': (COMBINED_REGIONS, combined), 'land': (REGIONS, ghcn), 'ocean': (OCEAN_REGIONS, ocean)}
    published = {('global', 'giss'): transform_giss_data(),
                 ('combined', 'giss'): transform_giss_data('Land+Ocean')}
    for region_id in UK_RECORD_REGIONS:
        published[(region_id, 'crutem')] = transform_crutem_data(region_id)

    monthly = {}
    for regions, results in surfaces.values():
        for region in regions:
            monthly[region.id] = {series_id: result.monthly[region.id] for series_id, result in results.items()}
    for (region_id, series_id), values in published.items():
        monthly[region_id][series_id] = values

    for region_id, by_series in monthly.items():
        limit = PLAUSIBLE_LIMIT.get(region_id, PLAUSIBLE_LIMIT['default'])
        for series_id, values in by_series.items():
            check_series(f'{series_id} ({region_id})', values, previous.get((region_id, series_id)), limit)

    n_months = 1 + max(int(np.flatnonzero(np.isfinite(values))[-1])
                       for by_series in monthly.values() for values in by_series.values())
    raw = ghcn['raw']

    output = {
        'schema': SCHEMA,
        'updated': datetime.date.today().isoformat(),
        'ghcn_version': raw.version,
        'hadsst_version': ocean['adjusted'].version,
        'first_year': FIRST_YEAR,
        'last_complete_year': last_complete_year,
        'months': n_months,
        'station_baseline': list(BASELINE),
        'min_baseline_years': MIN_BASELINE_YEARS,
        # "band" is the stretch of latitude a region covers, whatever its
        # surface, so the site can keep the place when the reader switches.
        'regions': [{'id': region.id, 'name': region.name, 'surface': surface,
                     'band': f'{region.south:g} to {region.north:g}'}
                    for surface, (regions, _) in surfaces.items() for region in regions],
        'series': SERIES,
        'summary': {surface: {series_id: result.summary for series_id, result in results.items()}
                    for surface, (_, results) in surfaces.items()},
        # How closely the site's own unadjusted record (ICOADS at sea) follows
        # the Met Office's unadjusted grid, as annual global means in deg C.
        'validation': {surface: {
            scope: {key: (value if key == 'years' else round(value, 3)) for key, value in found.items()}
            for scope, found in result.items()
        } for surface, result in validation.items()},
        'monthly': {
            region_id: {series_id: rounded(values[:n_months], 4) for series_id, values in by_series.items()}
            for region_id, by_series in monthly.items()
        },
        # Annual, for the unadjusted series: share of the region's area in
        # boxes with a reading, and a count of what was read: stations on
        # land, single observations at sea. The combined series has no one count.
        'coverage': {
            region.id: {
                'percent': rounded(results['raw'].coverage[region.id][:n_years], 1),
                'count': ([int(count) for count in results['raw'].stations[region.id][:n_years]]
                          if region.id in results['raw'].stations else None),
            }
            for regions, results in surfaces.values() for region in regions
        },
        # Annual one-sigma error from the unsampled part of the region, in deg C.
        'uncertainty': {
            region.id: {series_id: rounded(result.uncertainty[region.id][:n_years], 3)
                        for series_id, result in results.items()}
            for regions, results in surfaces.values() for region in regions
        },
    }

    def write(path, content):
        path.write_text(json.dumps(content, separators=(',', ':')) + '\n')

    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    write(OUTPUT_PATH, output)
    write(GRID_PATH, grid_file(raw, ghcn['adjusted'], n_years))
    write(OCEAN_GRID_PATH, grid_file(ocean['raw'], ocean['adjusted'], n_years))
    combined_grid = grid_file(combined['raw'], combined['adjusted'], n_years)
    write(COMBINED_GRID_PATH, combined_grid)
    write(LAB_PATH, lab_file(releases, ghcn, ocean, combined, icoads, n_years))
    for name, content in story_files(*as_published, last_complete_year, combined_grid).items():
        write(STORY_DIR / name, content)
    return output


if __name__ == '__main__':
    build_site_data()
