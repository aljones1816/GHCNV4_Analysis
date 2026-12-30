"""Generate Simple World and write the files the website reads.

    python3 -m model.build            write public/data/world/ and model/REPORT.md
    python3 -m model.build --check    regenerate in memory and compare with the manifest on disk
    python3 -m model.build --out DIR  write the data files somewhere else (used by the tests)

The run is deterministic: the same code and configuration give byte-identical
files, and the manifest records a hash of each. Nothing here depends on the
date, the machine's clock or a random seed chosen at run time.

In every file the known climate sits under keys named `truth` or
`evaluation`. Those values are computed after the estimates and are never an
input to them.
"""

import argparse
import hashlib
import json
import sys
from pathlib import Path

import numpy as np

from model import MODEL_VERSION
from model.config import (CANONICAL, CELL_DEGREES, EARTH_RADIUS_KM, FIRST_YEAR, LAST_YEAR, N_YEARS, OBSERVING,
                          REFERENCE_PERIOD, SCENARIOS, SEED, SUBCELL_DEGREES, TEACHING_GRID_DEGREES, WORLD,
                          config_hash)
from model.geometry import (SPHERE_AREA_KM2, TOTAL_LAND_KM2, build_grid, region_land_in_cells, region_land_km2,
                            teaching_cells)
from model.observations import annual_complete, lane_waypoints, month_index
from model.reconstruct import (ESTIMATED, INSUFFICIENT, OBSERVED, STATUS_NAMES, annual_from_monthly, area_mean,
                               by_calendar_month, deseasonalized_difference, gridded_cells)
from model.report import write_report
from model.validate import annual_series, checks, metrics, missingness_effect, run, step_recovery, trend_per_century

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / 'public' / 'data' / 'world'
REPORT = ROOT / 'model' / 'REPORT.md'
CODE_FILES = ['__init__.py', 'config.py', 'geometry.py', 'field.py', 'observations.py', 'reconstruct.py',
              'validate.py', 'build.py', 'report.py', 'world.json', 'observing.json']

STORY_YEARS = {'network': 1931, 'move': 1966, 'examples': 1995}


def num(value, decimals=3):
    """A JSON number, or null for anything that is not a finite value. Missing is never written as zero."""
    if value is None:
        return None
    value = float(value)
    if not np.isfinite(value):
        return None
    rounded = round(value, decimals)
    return 0.0 if rounded == 0 else rounded


def numbers(values, decimals=3):
    return [num(value, decimals) for value in values]


def year_slice(year):
    return slice(month_index(year), month_index(year) + 12)


def annual_of(values, min_months):
    """Annual means of one site's or cell's monthly values (years,)."""
    return annual_complete(np.atleast_2d(values), min_months)[0]


def code_hash():
    digest = hashlib.sha256()
    for name in CODE_FILES:
        digest.update(name.encode())
        digest.update((ROOT / 'model' / name).read_bytes())
    return digest.hexdigest()


# ---------------------------------------------------------------- shared descriptions

def station_list(world):
    surface, records = world.recon.land, world.land
    stations = []
    for i, site_id in enumerate(records.ids):
        source = next(each for each in WORLD['stations'] if each['id'] == site_id)
        positions = [{'id': 0, 'fromYear': source['start'], 'lat': source['lat'], 'lon': source['lon']}]
        if 'relocation' in source:
            move = source['relocation']
            positions.append({'id': 1, 'fromYear': move['year'], 'lat': move['newLat'], 'lon': move['newLon']})
        stations.append({
            'id': site_id, 'name': records.names[i], 'kind': 'land-air', 'region': records.region[i],
            'start': int(records.start_year[i]), 'positions': positions,
            'baseline': surface.baseline[i], 'baselineYears': int(surface.baseline_years[i]),
        })
    return stations


def ocean_site_list(world):
    surface, records = world.recon.ocean, world.ocean
    return [{
        'id': site_id, 'name': records.names[i], 'kind': 'sst', 'platform': records.platform[i],
        'lane': None if records.platform[i] == 'buoy' else records.region[i],
        'start': int(records.start_year[i]), 'lat': num(records.lat[i, 0], 2), 'lon': num(records.lon[i, 0], 2),
        'baseline': surface.baseline[i], 'baselineYears': int(surface.baseline_years[i]),
    } for i, site_id in enumerate(records.ids)]


def lane_list():
    settings = OBSERVING['ocean']
    return [{
        'id': lane['id'], 'name': lane['name'], 'open': lane['open'],
        'path': [[num(lon, 2), num(lat, 2)] for lat, lon in lane_waypoints(lane, settings['waypointSpacingKm'] / 4)],
    } for lane in settings['lanes']]


def world_description(grid):
    return {
        'name': WORLD['worldName'], 'radiusKm': EARTH_RADIUS_KM, 'projection': WORLD['projection'],
        'regions': WORLD['regions'], 'cellDegrees': CELL_DEGREES, 'teachingGridDegrees': TEACHING_GRID_DEGREES,
        'landShare': num(TOTAL_LAND_KM2 / SPHERE_AREA_KM2, 4), 'oceanShare': num(1 - TOTAL_LAND_KM2 / SPHERE_AREA_KM2, 4),
    }


def series_block(series, domain):
    """One domain's annual series as plain lists."""
    block = {'truth': numbers(series[domain]['truth'])}
    for name, each in series[domain].items():
        if name == 'truth':
            continue
        block[name] = {key: ([int(v) for v in values] if key == 'count' else
                             numbers(values, 4 if key == 'coverage' else 3))
                       for key, values in each.items()}
    return block


# ---------------------------------------------------------------- the story's figures

def anomaly_figure(world, year=STORY_YEARS['network'], ids=('WP', 'EP', 'LF', 'NH'), newcomer='NH'):
    """Four stations in one year: recorded temperature and anomaly, over the months all four reported."""
    records, surface = world.land, world.recon.land
    rows = [records.index(site_id) for site_id in ids]
    months = year_slice(year)
    recorded = records.recorded[rows, months]
    common = np.isfinite(recorded).all(axis=0)
    anomalies = surface.anomalies[rows, months]
    stations = []
    for row, site_id in enumerate(ids):
        absolute, anomaly = recorded[row, common].mean(), anomalies[row, common].mean()
        stations.append({'id': site_id, 'name': records.names[rows[row]], 'lat': num(records.lat[rows[row], months.start], 1),
                         'absoluteC': num(absolute, 2), 'anomalyC': num(anomaly, 2), 'usualC': num(absolute - anomaly, 2),
                         'baseline': surface.baseline[rows[row]]})

    def means(keep):
        chosen = [row for row, site_id in enumerate(ids) if keep(site_id)]
        return {'stations': [ids[row] for row in chosen],
                'absoluteC': num(recorded[chosen][:, common].mean(axis=1).mean(), 2),
                'anomalyC': num(anomalies[chosen][:, common].mean(axis=1).mean(), 2)}

    with_all, without = means(lambda site_id: True), means(lambda site_id: site_id != newcomer)
    return {
        'year': year, 'monthsUsed': [int(m) + 1 for m in np.flatnonzero(common)], 'monthCount': int(common.sum()),
        'referencePeriod': list(REFERENCE_PERIOD), 'newcomer': newcomer, 'stations': stations,
        'withAll': with_all, 'withoutNewcomer': without,
        # What adding the newcomer does to each mean, from the unrounded means.
        'effectOfNewcomer': {
            'absoluteC': num(recorded[:, common].mean(axis=1).mean()
                             - recorded[[row for row, each in enumerate(ids) if each != newcomer]][:, common].mean(), 2),
            'anomalyC': num(anomalies[:, common].mean(axis=1).mean()
                            - anomalies[[row for row, each in enumerate(ids) if each != newcomer]][:, common].mean(), 2),
        },
    }


def homogenization_figure(world, target='HL', shown=('BM', 'FR'), window=(1950, 1985), common=(1950, 1965)):
    """Hilltown and two neighbours as departures from a common interval, their differences, and the estimate."""
    records, surface = world.land, world.recon.land
    result = surface.homogenization
    years = np.arange(window[0], window[1] + 1)
    span = slice(month_index(window[0]), month_index(window[1]) + 12)
    before = slice(month_index(common[0]), month_index(common[1]) + 12)

    def departures(values):
        """A record less its own mean for each calendar month over the common interval."""
        usual = np.nanmean(values[before].reshape(-1, 12), axis=0)
        return values - np.tile(usual, N_YEARS)

    def annual(values):
        return numbers(annual_of(values, 9)[window[0] - FIRST_YEAR:window[1] - FIRST_YEAR + 1])

    def recentred(difference):
        return difference - np.nanmean(difference[before])

    ids = (target, *shown)
    rows = {site_id: records.index(site_id) for site_id in ids}
    pairs = {}
    for a, b in ((target, shown[0]), (target, shown[1]), (shown[0], shown[1])):
        difference = recentred(deseasonalized_difference(records.recorded[rows[a]], records.recorded[rows[b]]))
        pairs[f'{a}-{b}'] = {'annual': annual(difference), 'monthly': numbers(difference[span], 2)}

    found = next((each for each in result.breaks if each['siteId'] == target), None)
    source = next(each for each in WORLD['stations'] if each['id'] == target)
    move = world.land_behind.moves.get(target)
    out = {
        'target': target, 'shown': list(shown), 'window': list(window), 'commonInterval': list(common),
        'years': [int(year) for year in years], 'firstMonth': {'year': window[0], 'month': 1},
        'recorded': {site_id: annual(departures(records.recorded[row])) for site_id, row in rows.items()},
        'adjusted': {target: annual(departures(result.adjusted[rows[target]]))},
        'differences': pairs,
        'documented': {'year': source['relocation']['year'],
                       'from': [source['lat'], source['lon']],
                       'to': [source['relocation']['newLat'], source['relocation']['newLon']]},
        'detection': None, 'evaluation': None,
    }
    if found:
        out['detection'] = {
            'year': found['year'], 'month': found['monthOfYear'], 'stepC': num(found['stepC'], 2),
            'spreadC': num(found['spreadC'], 2), 'neighboursAgreeing': found['neighboursAgreeing'],
            'neighboursCompared': found['neighboursCompared'],
            'pairs': [{'neighbour': each['neighbour'], 'stepC': num(each['stepC'], 2)} for each in found['pairs']],
        }
    if move:
        out['evaluation'] = {
            'trueStepC': num(move['totalAnnualC'], 2), 'ofWhichNewPositionC': num(move['climateOfNewPositionC'], 2),
            'ofWhichExposureC': num(move['exposureC'], 2),
            'trueStepByCalendarMonthC': numbers(move['totalByCalendarMonthC'], 2),
            'errorC': None if not found else num(found['stepC'] - move['totalAnnualC'], 2),
            'dateErrorMonths': None if not found else int(found['month'] - move['month']),
        }
    return out


def station_snapshot(world, year):
    """Each station's position and annual anomaly in one year (None where it has none)."""
    records, surface = world.land, world.recon.land
    anomalies = annual_complete(surface.anomalies, world.scenario.method.min_months_per_year)[:, year - FIRST_YEAR]
    month = month_index(year)
    return [{
        'id': site_id, 'lat': num(records.lat[i, month], 2), 'lon': num(records.lon[i, month], 2),
        'reporting': bool(np.isfinite(records.recorded[i, year_slice(year)]).any()),
        'anomalyC': num(anomalies[i], 2), 'baseline': surface.baseline[i],
    } for i, site_id in enumerate(records.ids)]


def gridded_snapshot(world, year, shift):
    """The teaching grid at one offset: occupied cells, their means, the area-weighted mean and its coverage."""
    records, surface = world.land, world.recon.land
    means, land_area, index = gridded_cells(surface.anomalies, records.lat, records.lon, shift)
    annual_cells = annual_from_monthly(means, world.scenario.method.min_months_per_year)[:, year - FIRST_YEAR]
    monthly, coverage = area_mean(means, land_area)
    cells = teaching_cells(shift)
    month = month_index(year)
    station_years = annual_complete(surface.anomalies, world.scenario.method.min_months_per_year)[:, year - FIRST_YEAR]
    occupied = []
    for cell in sorted({int(c) for c in index[:, month]}):
        members = [records.ids[i] for i in range(records.n_sites)
                   if index[i, month] == cell and np.isfinite(station_years[i])]
        if not members:
            continue
        occupied.append({'lonWest': cells[cell]['lonWest'], 'latSouth': cells[cell]['latSouth'],
                         'landAreaKm2': num(cells[cell]['landAreaKm2'], 0), 'stations': members,
                         'meanC': num(annual_cells[cell], 2)})
    return {'shift': shift, 'cells': occupied,
            'areaWeightedC': num(annual_from_monthly(monthly)[year - FIRST_YEAR], 3),
            'coverage': num(annual_from_monthly(coverage)[year - FIRST_YEAR], 4)}


def weighting_figure(world, series, year=STORY_YEARS['examples']):
    index = year - FIRST_YEAR
    land = series['land']
    stations = station_snapshot(world, year)
    return {
        'year': year, 'gridDegrees': TEACHING_GRID_DEGREES, 'stations': stations,
        'stationsUsed': sum(1 for each in stations if each['anomalyC'] is not None),
        'stationsReporting': sum(1 for each in stations if each['reporting']),
        'stationMeanC': num(land['stations']['estimate'][index], 2),
        'grid': gridded_snapshot(world, year, 0),
        'areaWeightedC': num(land['gridded']['estimate'][index], 2),
        'coverage': num(land['gridded']['coverage'][index], 4),
        'truth': {'wholeLandC': num(land['truth'][index], 2), 'overOccupiedCellsC': num(land['gridded']['matched'][index], 2),
                  'atStationsC': num(land['stations']['matched'][index], 2)},
        'influence': influence_block(world, year),
    }


def influence_block(world, year):
    """How much say each station, and each landmass, has in the two averages of one year.

    A station's share of the plain average is one over the number reporting
    that month. Its share of the area-weighted average is its cell's share of
    the occupied land, divided among the stations in the cell. Both are
    averaged over the year's twelve months. The land share of each landmass
    is geometry. None of this reads the known climate.
    """
    records, surface = world.land, world.recon.land
    _, land_area, index = gridded_cells(surface.anomalies, records.lat, records.lon)
    plain, weighted = np.zeros(records.n_sites), np.zeros(records.n_sites)
    months = range(month_index(year), month_index(year) + 12)
    for month in months:
        have = np.isfinite(surface.anomalies[:, month])
        cells = index[:, month]
        occupied = sorted({int(cell) for cell in cells[have]})
        total = sum(land_area[cell] for cell in occupied)
        for i in np.flatnonzero(have):
            plain[i] += 1 / have.sum() / 12
            weighted[i] += land_area[cells[i]] / total / (have & (cells == cells[i])).sum() / 12
    region_area = region_land_km2()
    regions = []
    for number, region in enumerate(WORLD['regions']):
        members = [i for i in range(records.n_sites) if records.region[i] == region['id']]
        regions.append({'id': region['id'], 'name': region['name'],
                        'landShare': num(region_area[number] / TOTAL_LAND_KM2, 4),
                        'stations': sum(1 for i in members if plain[i] > 0),
                        'plainShare': num(sum(plain[i] for i in members), 4),
                        'areaWeightedShare': num(sum(weighted[i] for i in members), 4)})
    stations = [{'id': site_id, 'plainShare': num(plain[i], 4), 'areaWeightedShare': num(weighted[i], 4)}
                for i, site_id in enumerate(records.ids) if plain[i] > 0]
    return {'year': year, 'regions': regions, 'byRegion': {each['id']: each for each in regions}, 'stations': stations,
            'largestAreaWeightedShare': num(max(each['areaWeightedShare'] for each in stations), 4),
            'smallestAreaWeightedShare': num(min(each['areaWeightedShare'] for each in stations), 4)}


# The weighting experiment is repeated on three versions of the long-term change, in this order.
WEIGHTING_PATTERNS = ('even-warming', CANONICAL.id, 'strong-gradient')


def weighting_patterns(worlds, all_series, found, year=STORY_YEARS['examples']):
    """The weighting figure's numbers under three patterns of long-term change.

    The network, the weather and the methods are the same in all three; only
    how the long-term change is spread over the surface differs. For each:
    the change built into every land cell (the premise, a model input), the
    two averages in the example year, and their trends since 1950 beside the
    known trend of the whole land.
    """
    index = year - FIRST_YEAR
    patterns = []
    for scenario_id in WEIGHTING_PATTERNS:
        world, land, metrics = worlds[scenario_id], all_series[scenario_id]['land'], found[scenario_id]['series']
        grid = world.grid
        built_in = grid.land_average @ world.field.signal_pattern(grid.point_lat, grid.point_lon, 'land')
        cells = np.flatnonzero(grid.land_area > 0)
        stations, gridded = (metrics[key]['late']['againstWholeDomain'] for key in ('land.stations', 'land.gridded'))
        patterns.append({
            'id': scenario_id,
            'stationMeanC': num(land['stations']['estimate'][index], 2),
            'areaWeightedC': num(land['gridded']['estimate'][index], 2),
            'gapC': num(land['stations']['estimate'][index] - land['gridded']['estimate'][index], 2),
            'coverage': num(land['gridded']['coverage'][index], 4),
            'builtIn': {
                'firstYear': FIRST_YEAR, 'lastYear': LAST_YEAR, 'cellDegrees': CELL_DEGREES,
                'leastC': num(built_in[cells].min(), 1), 'mostC': num(built_in[cells].max(), 1),
                'cells': [{'lonWest': int(grid.lon_west[i]), 'latSouth': int(grid.lat_south[i]),
                           'changeC': num(built_in[i], 2)} for i in cells],
            },
            'since1950': {
                'firstYear': stations['firstYear'], 'lastYear': stations['lastYear'],
                'knownCPerCentury': num(stations['trendReferenceCPerCentury'], 2),
                'stationMeanCPerCentury': num(stations['trendEstimateCPerCentury'], 2),
                'areaWeightedCPerCentury': num(gridded['trendEstimateCPerCentury'], 2),
                'stationMeanErrorCPerCentury': num(stations['trendErrorCPerCentury'], 2),
                'areaWeightedErrorCPerCentury': num(gridded['trendErrorCPerCentury'], 2),
            },
        })
    return {'year': year, 'order': list(WEIGHTING_PATTERNS), 'canonical': CANONICAL.id,
            'scaleC': num(max(each['builtIn']['mostC'] for each in patterns), 1),
            'byId': {each['id']: each for each in patterns}}


def grid_shift_figure(world, year=STORY_YEARS['examples']):
    shifts = [gridded_snapshot(world, year, shift) for shift in range(TEACHING_GRID_DEGREES)]
    values = [each['areaWeightedC'] for each in shifts]
    return {'year': year, 'gridDegrees': TEACHING_GRID_DEGREES, 'window': {'lonWest': 0, 'lonEast': 165, 'latSouth': -17, 'latNorth': 72},
            'stations': station_snapshot(world, year), 'shifts': shifts,
            'rangeC': [num(min(values), 2), num(max(values), 2)]}


def withheld_figure(world, year=STORY_YEARS['examples']):
    """Each station hidden in turn: the estimate from the others against what it recorded."""
    records, surface, method = world.land, world.recon.land, world.scenario.method
    index = year - FIRST_YEAR
    recorded = annual_complete(surface.anomalies, method.min_months_per_year)[:, index]
    true_local = world.land_behind.true_anomaly[:, year_slice(year)].mean(axis=1)
    rows = []
    for i, site_id in enumerate(records.ids):
        hidden = world.withheld[site_id]
        estimate = annual_of(hidden.estimate, method.min_months_per_year)[index]
        neighbours = []
        shown = list(zip(hidden.neighbour_ids, hidden.neighbour_km))[:method.idw_max_neighbours]
        weights = [1 / max(km, method.idw_min_distance_km) ** method.idw_power for _, km in shown]
        for place, (other, km) in enumerate(shown):
            value = annual_of(hidden.neighbour_anomalies[place], method.min_months_per_year)[index]
            neighbours.append({'id': other, 'distanceKm': num(km, 0), 'anomalyC': num(value, 2),
                               'weight': num(weights[place] / sum(weights), 3)})
        if np.isfinite(estimate):
            status = 'estimated'
        elif len(hidden.neighbour_ids) < method.idw_min_neighbours:
            status = 'too-few-neighbours'
        else:
            status = 'incomplete-year'
        rows.append({
            'id': site_id, 'name': records.names[i], 'region': records.region[i], 'status': status,
            'lat': num(records.lat[i, month_index(year)], 2), 'lon': num(records.lon[i, month_index(year)], 2),
            'estimateC': num(estimate, 2), 'recordedC': num(recorded[i], 2),
            'errorC': num(estimate - recorded[i], 2) if np.isfinite(estimate) and np.isfinite(recorded[i]) else None,
            'evaluation': {'trueLocalC': num(true_local[i], 2)},
            'baseline': surface.baseline[i], 'radiusKm': num(hidden.radius_km, 0),
            'neighboursInRadius': len(hidden.neighbour_ids), 'neighbours': neighbours,
        })
    return {'year': year, 'minNeighbours': method.idw_min_neighbours, 'maxNeighbours': method.idw_max_neighbours,
            'power': method.idw_power, 'stations': rows}


def correlation_block(surface):
    fit = surface.correlation_fit
    return {
        'pairs': [[num(km, 0), num(r, 3)] for _, _, km, r, _ in sorted(surface.pairs, key=lambda pair: pair[2])],
        'fit': None if fit is None else {'c0': num(fit[0], 3), 'lengthKm': num(fit[1], 0)},
        'radiusKm': num(surface.radius_km, 0),
    }


def annual_cell_status(status, min_months):
    """One status per cell and year: observed or estimated if that holds in at least min_months of the year."""
    by_year = status.reshape(status.shape[0], N_YEARS, 12)
    observed = (by_year == OBSERVED).sum(axis=2) >= min_months
    any_value = (by_year != INSUFFICIENT).sum(axis=2) >= min_months
    return np.where(observed, OBSERVED, np.where(any_value, ESTIMATED, INSUFFICIENT))


def field_figure(world, series, year=STORY_YEARS['examples']):
    """The estimated land anomaly of each cell in one year, and the known climate on the same cells."""
    grid, surface, method = world.grid, world.recon.land, world.scenario.method
    index = year - FIRST_YEAR
    estimate = annual_from_monthly(surface.cells, method.min_months_per_year)[:, index]
    truth = annual_from_monthly(world.truth_land_anomaly)[:, index]
    status = annual_cell_status(surface.status, method.min_months_per_year)[:, index]
    cells = []
    for cell in np.flatnonzero(grid.land_area > 0):
        cells.append({
            'id': int(cell), 'lonWest': float(grid.lon_west[cell]), 'latSouth': float(grid.lat_south[cell]),
            'landFraction': num(grid.land_fraction[cell], 4), 'landAreaKm2': num(grid.land_area[cell], 0),
            'estimateC': num(estimate[cell], 2), 'status': STATUS_NAMES[int(status[cell])],
            'truthC': num(truth[cell], 2),
        })
    have = np.isfinite(estimate)
    area = grid.land_area
    error = estimate[have] - truth[have]
    land = series['land']
    return {
        'year': year, 'cellDegrees': CELL_DEGREES, 'scaleC': 1.5, 'cells': cells,
        'stations': station_snapshot(world, year),
        'coverage': num(area[have].sum() / area.sum(), 4),
        'observedCoverage': num(area[status == OBSERVED].sum() / area.sum(), 4),
        'estimateMeanC': num(land['spatial']['estimate'][index], 2),
        'truth': {'wholeLandC': num(land['truth'][index], 2), 'overEstimatedCellsC': num(land['spatial']['matched'][index], 2),
                  'overUnestimatedCellsC': num((area * truth)[~have & (area > 0)].sum() / area[~have & (area > 0)].sum(), 2),
                  'cellRmseC': num(np.sqrt((area[have] * error ** 2).sum() / area[have].sum()), 2),
                  'largestCellErrorC': num(np.abs(error).max(), 2)},
        'radiusKm': num(surface.radius_km, 0),
        'counts': {name: sum(1 for each in cells if each['status'] == name) for name in STATUS_NAMES.values()},
        'byRegion': region_coverage(grid, have),
    }


def region_coverage(grid, have):
    """Share of each landmass's land that lies in cells with an estimate."""
    inside = region_land_in_cells(grid.lat_south, grid.lat_north, grid.lon_west, grid.lon_east)
    return {region['id']: {'name': region['name'], 'coverage': num(inside[have, number].sum() / inside[:, number].sum(), 4)}
            for number, region in enumerate(WORLD['regions'])}


def ocean_figure(world, series):
    """Where the sea was measured, year by year, and how much of each domain the estimates covered."""
    land, ocean = world.land, world.ocean
    ship = np.array([platform == 'ship' for platform in ocean.platform])

    def reporting(recorded, select=None):
        chosen = recorded if select is None else recorded[select]
        return [int(v) for v in np.isfinite(chosen).reshape(chosen.shape[0], N_YEARS, 12).any(axis=2).sum(axis=0)]

    return {
        'snapshotYears': [1900, 1931, 1966, 1995, 2020],
        'years': [int(year) for year in series['years']],
        'reporting': {'stations': reporting(land.recorded), 'shipWaypoints': reporting(ocean.recorded, ship),
                      'buoys': reporting(ocean.recorded, ~ship)},
        'coverage': {'land': numbers(series['land']['spatial']['coverage'], 4),
                     'ocean': numbers(series['ocean']['spatial']['coverage'], 4),
                     'surface': numbers(series['global']['spatial']['coverage'], 4)},
        'correlation': correlation_block(world.recon.ocean),
    }


def absolute_mean_block(series):
    each = series['land']['absolute']
    return {'years': [int(year) for year in series['years']], 'meanC': numbers(each['estimate'], 2),
            'stations': [int(v) for v in each['count']]}


def record_figure(series, newcomer_year=STORY_YEARS['network'], move_year=STORY_YEARS['move'], since=1950):
    """What each change of method did to the record, measured between successive versions of it.

    The story brings the record back after every chapter. These are the
    differences between one version and the next: estimates compared with
    estimates. The known climate is not read here.
    """
    years, land = series['years'], series['land']
    raw, unadjusted, adjusted = (land[key]['estimate'] for key in ('absolute', 'stationsUnadjusted', 'stations'))
    gridded, spatial = land['gridded']['estimate'], land['spatial']['estimate']

    def at(values, year, decimals=2):
        return num(values[year - FIRST_YEAR], decimals)

    def difference(a, b, first=FIRST_YEAR, last=LAST_YEAR):
        keep = np.isfinite(a) & np.isfinite(b) & (years >= first) & (years <= last)
        gap = np.where(keep, a - b, np.nan)
        largest = int(np.nanargmax(np.abs(gap)))
        return {'firstYear': int(years[keep][0]), 'lastYear': int(years[keep][-1]),
                'meanC': num(np.nanmean(gap), 2), 'meanAbsoluteC': num(np.nanmean(np.abs(gap)), 2),
                'largestC': num(gap[largest], 2), 'largestYear': int(years[largest])}

    def spread(values):
        return num(np.nanmax(values) - np.nanmin(values), 2)

    def trend(values):
        return num(trend_per_century(years[years >= since], values[years >= since]), 2)

    before = newcomer_year - 1
    changed = np.flatnonzero(np.abs(unadjusted - adjusted) > 0.005)
    first_changed = int(years[changed[0]]) if len(changed) else None
    lowest = int(np.nanargmin(raw))
    trends = {'land': trend(spatial), 'ocean': trend(series['ocean']['spatial']['estimate']),
              'global': trend(series['global']['spatial']['estimate'])}
    return {
        'newcomer': {
            'year': newcomer_year, 'yearBefore': before,
            'stationsBefore': int(land['absolute']['count'][before - FIRST_YEAR]),
            'stationsAfter': int(land['absolute']['count'][newcomer_year - FIRST_YEAR]),
            'absoluteBeforeC': at(raw, before), 'absoluteAfterC': at(raw, newcomer_year),
            'absoluteChangeC': num(raw[newcomer_year - FIRST_YEAR] - raw[before - FIRST_YEAR], 2),
            'anomalyBeforeC': at(unadjusted, before), 'anomalyAfterC': at(unadjusted, newcomer_year),
            'anomalyChangeC': num(unadjusted[newcomer_year - FIRST_YEAR] - unadjusted[before - FIRST_YEAR], 2),
            'absoluteLowestC': num(raw[lowest], 2), 'absoluteLowestYear': int(years[lowest]),
            'absoluteSpreadC': spread(raw), 'anomalySpreadC': spread(unadjusted),
        },
        'homogenization': None if first_changed is None else {
            'firstYear': first_changed, 'moveYear': move_year,
            'before': difference(unadjusted, adjusted, first_changed, move_year - 1),
            'after': difference(unadjusted, adjusted, move_year, LAST_YEAR),
        },
        'weighting': {'all': difference(gridded, adjusted), 'since': difference(gridded, adjusted, since)},
        'interpolation': {
            'all': difference(spatial, gridded), 'since': difference(spatial, gridded, since),
            'coverage': {str(year): {'gridded': at(land['gridded']['coverage'], year, 4),
                                     'spatial': at(land['spatial']['coverage'], year, 4)}
                         for year in (FIRST_YEAR, since, STORY_YEARS['examples'], LAST_YEAR)},
        },
        'ocean': {
            'since': since, 'lastYear': LAST_YEAR, 'trendCPerCentury': trends,
            'landMinusGlobalCPerCentury': num(trends['land'] - trends['global'], 2),
            'landMinusOceanCPerCentury': num(trends['land'] - trends['ocean'], 2),
            'coverage': {str(year): {domain: at(series[domain]['spatial']['coverage'], year, 4)
                                     for domain in ('land', 'ocean', 'global')}
                         for year in (FIRST_YEAR, since, LAST_YEAR)},
        },
    }


def reconstruction_figure(series, found):
    block = {'years': [int(year) for year in series['years']]}
    for domain in ('land', 'ocean', 'global'):
        block[domain] = series_block(series, domain)
    block['metrics'] = {}
    for key, entry in found['series'].items():
        domain, estimator = key.split('.')
        block['metrics'].setdefault(domain, {})[estimator] = {
            'coverageMean': num(entry['coverageMean'], 4), 'coverage1995': num(entry['coverage1995'], 4),
            **{period: {against: None if each is None else {name: (num(value, 3) if isinstance(value, float) else value)
                                                             for name, value in each.items()}
                        for against, each in entry[period].items()}
               for period in ('all', 'early', 'late')},
        }
    return block


def step_trials(recovery):
    """How often a step of known size, added to one station at a time, was found."""
    return {
        'stationsTestable': len(recovery['stationsTestable']),
        'stationsNotTestable': list(recovery['stationsNotTestable']),
        'bySize': [{'sizeC': float(size), 'trials': each['trials'], 'found': each['detected'],
                    'meanAbsoluteErrorC': num(each['meanAbsoluteErrorC'], 2)}
                   for size, each in recovery['bySize'].items()],
    }


def withheld_summary(found):
    """Withheld-station error over the whole record, monthly, from the validation."""
    withheld = found['withheld']
    overall = withheld['overall']
    never = [row['id'] for row in withheld['stations'] if row['monthsEstimated'] == 0]
    return {
        'unit': 'monthly anomaly',
        'months': None if overall is None else overall['months'],
        'rmseC': None if overall is None else num(overall['rmseC'], 2),
        'networkMeanRmseC': None if overall is None else num(overall['rmseOfNetworkMeanC'], 2),
        'noAnomalyRmseC': None if overall is None else num(overall['rmseOfZeroC'], 2),
        'stationsNeverEstimable': never,
    }


def scenario_summary(all_found, period='late'):
    """Each scenario's land trend error since 1950 against the whole land, for the story's closing comparison."""
    rows = {}
    for each in SCENARIOS:
        series = all_found[each.id]['series']
        spatial, stations = (series[key][period]['againstWholeDomain'] for key in ('land.spatial', 'land.stations'))
        rows[each.id] = {
            'name': each.name,
            'firstYear': spatial['firstYear'], 'lastYear': spatial['lastYear'],
            'trueTrendCPerCentury': num(spatial['trendReferenceCPerCentury'], 2),
            'spatial': {'trendErrorCPerCentury': num(spatial['trendErrorCPerCentury'], 2), 'rmseC': num(spatial['rmseC'], 3)},
            'stations': {'trendErrorCPerCentury': num(stations['trendErrorCPerCentury'], 2), 'rmseC': num(stations['rmseC'], 3)},
        }
    return rows


def story_file(world, series, found, recovery, all_found, worlds, all_series):
    story = story_block(world, series, found)
    story['weighting']['patterns'] = weighting_patterns(worlds, all_series, all_found)
    story['homogenization']['trials'] = step_trials(recovery)
    story['withheld']['wholeRecord'] = withheld_summary(found)
    story['reconstruction']['scenarios'] = scenario_summary(all_found)
    return story


def story_block(world, series, found):
    return {
        'meta': meta_block(world.scenario.id),
        'world': world_description(world.grid),
        'stations': station_list(world),
        'oceanSites': ocean_site_list(world),
        'lanes': lane_list(),
        'eventYears': STORY_YEARS,
        'anomaly': anomaly_figure(world),
        'absoluteMean': absolute_mean_block(series),
        'homogenization': homogenization_figure(world),
        'weighting': weighting_figure(world, series),
        'gridShift': grid_shift_figure(world),
        'correlation': correlation_block(world.recon.land),
        'withheld': withheld_figure(world),
        'field': field_figure(world, series),
        'ocean': ocean_figure(world, series),
        'record': record_figure(series),
        'reconstruction': reconstruction_figure(series, found),
    }


# ---------------------------------------------------------------- explorer, observations, validation

def packed(values, scale=100):
    """A row of numbers as text: integers in units of 1/scale deg C, empty where there is no value."""
    return ','.join('' if not np.isfinite(value) else str(int(round(float(value) * scale))) for value in values)


def explorer_file(world, series, all_series):
    """Year-by-year station values and cell fields of the canonical world, and every scenario's series."""
    grid, method = world.grid, world.scenario.method
    land, ocean = world.recon.land, world.recon.ocean
    least = method.min_months_per_year

    def site_years(surface, behind):
        records = surface.records
        present = np.isfinite(records.recorded).reshape(records.n_sites, N_YEARS, 12).sum(axis=2)
        recorded = annual_complete(records.recorded, 1)
        anomaly = annual_complete(surface.anomalies, least)
        adjustment = annual_complete(np.where(np.isfinite(records.recorded), surface.homogenization.adjustment, np.nan), 1)
        truth = annual_complete(np.where(np.isfinite(surface.anomalies), behind.true_anomaly, np.nan), least)
        return {
            'ids': list(records.ids),
            'monthsReported': [''.join(format(int(v), 'x') for v in row) for row in present],
            'recordedMeanC': [packed(row) for row in recorded],
            'anomalyC': [packed(row) for row in anomaly],
            'adjustmentC': [packed(row) for row in adjustment],
            'truth': {'anomalyC': [packed(row) for row in truth]},
        }

    def cell_years(surface, truth, has):
        cells = np.flatnonzero(has)
        estimate = annual_from_monthly(surface.cells[cells], least)
        status = annual_cell_status(surface.status[cells], least)
        known = annual_from_monthly(truth[cells])
        return {
            'cells': [int(cell) for cell in cells],
            'estimateC': [packed(estimate[:, year]) for year in range(N_YEARS)],
            'status': [''.join(str(int(v)) for v in status[:, year]) for year in range(N_YEARS)],
            'truth': {'anomalyC': [packed(known[:, year]) for year in range(N_YEARS)]},
        }

    return {
        'meta': meta_block(world.scenario.id),
        'world': world_description(grid),
        'stations': station_list(world), 'oceanSites': ocean_site_list(world), 'lanes': lane_list(),
        'years': [FIRST_YEAR, LAST_YEAR],
        'encoding': {'packed': 'comma-separated integers in hundredths of a deg C, one per year or per cell; empty means no value',
                     'monthsReported': 'one hexadecimal digit per year: months with a recorded value',
                     'status': 'one digit per cell: 0 insufficient coverage, 1 estimated from neighbours, 2 observed in the cell'},
        'grid': {'degrees': CELL_DEGREES, 'lonWest': [float(v) for v in grid.lon_west], 'latSouth': [float(v) for v in grid.lat_south],
                 'landFraction': numbers(grid.land_fraction, 4)},
        'landStations': site_years(land, world.land_behind),
        'oceanSitesYears': site_years(ocean, world.ocean_behind),
        'landCells': cell_years(land, world.truth_land_anomaly, grid.land_area > 0),
        'oceanCells': cell_years(ocean, world.truth_ocean_anomaly, grid.ocean_area > 0),
        'radiusKm': {'land': num(land.radius_km, 0), 'ocean': num(ocean.radius_km, 0)},
        'scenarios': [{
            'id': each.id, 'name': each.name, 'description': each.description,
            'stations': [site for site in (s['id'] for s in WORLD['stations']) if site not in each.without_stations],
            'series': {domain: series_block(all_series[each.id], domain) for domain in ('land', 'ocean', 'global')},
        } for each in SCENARIOS],
    }


def observations_file(world):
    """Every monthly record of the canonical world with what was derived from it."""
    out = {'meta': meta_block(world.scenario.id), 'firstMonth': f'{FIRST_YEAR}-01', 'months': N_YEARS * 12,
           'encoding': {'recordedC': 'comma-separated integers in tenths of a deg C by month; empty means nothing was recorded',
                        'anomalyC': 'hundredths of a deg C relative to the site\'s own reference-period mean for the calendar month; empty means no value',
                        'corrections': 'what the pairwise homogenization added, as [first month index, last month index, deg C]'},
           'sites': []}
    for surface, kind in ((world.recon.land, 'land-air'), (world.recon.ocean, 'sst')):
        records = surface.records
        for i, site_id in enumerate(records.ids):
            adjustment = surface.homogenization.adjustment[i]
            runs, start = [], None
            for month in range(len(adjustment) + 1):
                value = adjustment[month] if month < len(adjustment) and np.isfinite(adjustment[month]) else 0.0
                if start is not None and (month == len(adjustment) or value != current):
                    runs.append([start, month - 1, num(current, 3)])
                    start = None
                if month < len(adjustment) and value != 0 and start is None:
                    start, current = month, value
            moved = np.flatnonzero(np.diff(records.location[i]) != 0) + 1
            out['sites'].append({
                'id': site_id, 'kind': kind, 'platform': records.platform[i],
                'baselineId': f'{REFERENCE_PERIOD[0]}-{REFERENCE_PERIOD[1]}:{surface.baseline[i]}',
                'status': 'usable' if surface.baseline[i] != 'none' else 'no-baseline',
                'methodId': 'pairwise-v1' if kind == 'land-air' else 'none',
                'locationChanges': [int(month) for month in moved],
                'recordedC': packed(records.recorded[i], 10), 'anomalyC': packed(surface.anomalies[i]),
                'corrections': runs,
            })
    return out


def meta_block(scenario_id):
    return {'modelVersion': MODEL_VERSION, 'configHash': config_hash(), 'seed': SEED, 'scenario': scenario_id,
            'referencePeriod': list(REFERENCE_PERIOD), 'units': 'deg C', 'years': [FIRST_YEAR, LAST_YEAR],
            'label': 'Simple World \u00b7 simulated'}


def tidy(value):
    """Make a nested result JSON-safe: numpy numbers to Python, non-finite to null, floats to 4 decimals."""
    if isinstance(value, dict):
        return {str(key): tidy(each) for key, each in value.items()}
    if isinstance(value, (list, tuple)):
        return [tidy(each) for each in value]
    if isinstance(value, np.ndarray):
        return [tidy(each) for each in value.tolist()]
    if isinstance(value, (bool, np.bool_)):
        return bool(value)
    if isinstance(value, (int, np.integer)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        return num(value, 4)
    return value


def validation_file(worlds, found, gate, recovery, gaps):
    return {
        'meta': meta_block('all'),
        'checks': gate,
        'scenarios': [{'id': each.id, 'name': each.name, 'description': each.description,
                       'metrics': tidy(found[each.id])} for each in SCENARIOS],
        'stepRecovery': tidy({key: value for key, value in recovery.items() if key != 'trials'}),
        'stepRecoveryTrials': tidy(recovery['trials']),
        'missingMonths': tidy(gaps),
    }


def manifest_file(files, grid):
    return {
        'modelVersion': MODEL_VERSION,
        'configHash': config_hash(),
        'generationRevision': code_hash(),
        'seed': SEED,
        'randomStreams': 'numpy PCG64 seeded with SeedSequence(seed, spawn_key): (1, n) climate patterns, (2, n) instrument noise and missing months',
        'scenarios': [{'id': each.id, 'name': each.name} for each in SCENARIOS],
        'canonicalScenario': CANONICAL.id,
        'timeStep': 'month',
        'period': {'first': f'{FIRST_YEAR}-01', 'last': f'{LAST_YEAR}-12'},
        'referencePeriod': list(REFERENCE_PERIOD),
        'units': {'temperature': 'deg C', 'anomaly': 'deg C relative to the reference period', 'area': 'km2', 'distance': 'km'},
        'coordinateSystem': 'geographic degrees on a sphere of radius 6371 km; longitude [-180, 180), latitude [-90, 90]; equirectangular for display',
        'grids': {
            'analysis': {'degrees': CELL_DEGREES, 'cells': grid.n_cells, 'order': 'south to north, then west to east'},
            'fieldIntegration': {'degrees': SUBCELL_DEGREES},
            'teaching': {'degrees': TEACHING_GRID_DEGREES},
        },
        'maskPolicy': 'a one-degree square is land when its centre lies inside a coastline; land area of a cell is summed exactly from those squares, so cells are fractional; a cell holds its west and south edges',
        'landShare': num(TOTAL_LAND_KM2 / SPHERE_AREA_KM2, 4),
        'quantities': {'land': 'near-surface air temperature', 'ocean': 'sea surface temperature',
                       'global': 'land air temperature anomaly over land and sea surface temperature anomaly over ocean, weighted by area'},
        'entities': {
            'cell': 'explorer.json grid: lonWest, latSouth, landFraction (oceanFraction = 1 - landFraction)',
            'truth': 'values under keys named truth or evaluation, computed after the estimates',
            'station': 'story.json and explorer.json stations, oceanSites: id, positions, start, kind, baseline',
            'observation': 'observations.json sites[].recordedC by month',
            'derivedObservation': 'observations.json sites[].anomalyC, corrections, baselineId, methodId, status',
            'estimate': 'explorer.json landCells and oceanCells: estimateC and status by year',
            'series': 'story.json reconstruction and explorer.json scenarios[].series',
            'validationReport': 'validation.json and model/REPORT.md',
        },
        'files': files,
    }


# ---------------------------------------------------------------- driver

def encode(content):
    return (json.dumps(content, separators=(',', ':'), ensure_ascii=False) + '\n').encode()


def generate():
    """Run every scenario and return ({file name: bytes}, material for the report)."""
    grid = build_grid()
    worlds = {each.id: run(each, grid) for each in SCENARIOS}
    all_series = {key: annual_series(world) for key, world in worlds.items()}
    found = {key: metrics(world, all_series[key]) for key, world in worlds.items()}
    canonical = worlds[CANONICAL.id]
    gate = checks(canonical, zero=worlds['zero-trend'], cooling=worlds['cooling'], sparse=worlds['sparse-network'])
    recovery = step_recovery(canonical)
    gaps = missingness_effect(canonical)

    story = story_file(canonical, all_series[CANONICAL.id], found[CANONICAL.id], recovery, found, worlds, all_series)
    files = {
        'story.json': encode(story),
        'explorer.json': encode(explorer_file(canonical, all_series[CANONICAL.id], all_series)),
        'observations.json': encode(observations_file(canonical)),
        'validation.json': encode(validation_file(worlds, found, gate, recovery, gaps)),
    }
    listing = [{'name': name, 'bytes': len(content), 'sha256': hashlib.sha256(content).hexdigest()}
               for name, content in files.items()]
    manifest = manifest_file(listing, grid)
    files['manifest.json'] = encode(manifest)
    material = {'worlds': worlds, 'series': all_series, 'metrics': found, 'checks': gate, 'recovery': recovery,
                'gaps': gaps, 'story': story, 'manifest': manifest}
    return files, material


def main(argv=None):
    parser = argparse.ArgumentParser(description='Generate Simple World and the files the website reads')
    parser.add_argument('--check', action='store_true', help='Regenerate and compare with the files on disk')
    parser.add_argument('--out', type=Path, default=OUTPUT, help='Where to write the data files')
    args = parser.parse_args(argv)

    files, material = generate()
    failed = [each for each in material['checks'] if not each['passed']]
    for each in material['checks']:
        print(f"  {'pass' if each['passed'] else 'FAIL'}  {each['name']}")

    if args.check:
        different = [name for name, content in files.items()
                     if not (args.out / name).exists() or (args.out / name).read_bytes() != content]
        if different:
            print('Files differ from a fresh run: ' + ', '.join(different))
            return 1
        print(f'All {len(files)} files match a fresh run (model {MODEL_VERSION}, config {config_hash()[:12]}).')
        return 1 if failed else 0

    if failed:
        print('Validation failed; nothing was written.')
        return 1
    args.out.mkdir(parents=True, exist_ok=True)
    for name, content in files.items():
        (args.out / name).write_bytes(content)
        print(f'Wrote {args.out / name} ({len(content):,} bytes)')
    if args.out == OUTPUT:
        write_report(REPORT, material)
        print(f'Wrote {REPORT}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
