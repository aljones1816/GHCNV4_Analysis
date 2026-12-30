"""Run a scenario, then compare what was estimated with what was true.

This is the only module that holds the known climate and the estimates side
by side. `run` makes a world (field, records, reconstruction, withheld-station
tests); `annual_series` lines up each estimate with the truth over the same
area; `metrics` measures the differences; `checks` tests the model against
the requirements it was built to.
"""

import hashlib
import inspect
from dataclasses import dataclass, replace

import numpy as np

from model import reconstruct as reconstruct_module
from model.config import (CANONICAL, FIRST_YEAR, LAST_YEAR, N_MONTHS, N_YEARS, OBSERVING, REFERENCE_PERIOD, SEED,
                          WORLD, MethodSettings)
from model.field import ClimateField, true_anomalies
from model.geometry import SPHERE_AREA_KM2, TOTAL_LAND_KM2, build_grid, is_land, teaching_cell_index, teaching_cells
from model.observations import month_index, observe_land, observe_ocean
from model.reconstruct import (annual_from_monthly, area_mean, blended_mean, gridded_cells, homogenize, reconstruct,
                               station_average, withheld_estimates)

YEARS = np.arange(FIRST_YEAR, LAST_YEAR + 1)


@dataclass
class World:
    scenario: object
    grid: object
    field: ClimateField
    land: object                 # Records
    ocean: object
    land_behind: object          # Behind: evaluation only
    ocean_behind: object
    truth_land: np.ndarray       # cells x months, deg C, the cell's land part
    truth_ocean: np.ndarray      # cells x months, deg C, the cell's ocean part
    truth_land_anomaly: np.ndarray
    truth_ocean_anomaly: np.ndarray
    recon: object
    unadjusted: object = None    # the land surface with the homogenization step left out
    withheld: dict = None


def run(scenario=CANONICAL, grid=None, seed=SEED, with_withheld=True, with_unadjusted=True, observing=OBSERVING):
    """Generate the climate, observe it, reconstruct it. The reconstruction sees the records only."""
    grid = grid or build_grid()
    field = ClimateField(scenario.field, seed)
    land, land_behind = observe_land(field, seed, observing)
    ocean, ocean_behind = observe_ocean(field, seed, observing)
    if scenario.without_stations:
        land_behind = land_behind.without(land, scenario.without_stations)
        land = land.without(scenario.without_stations)

    recon = reconstruct(land, ocean, grid, scenario.method)
    unadjusted = None
    if with_unadjusted:
        unadjusted = reconstruct_module.process_surface(land, grid, scenario.method, homogenise=False)
    withheld = withheld_estimates(land, grid, scenario.method) if with_withheld else None

    # The truth is worked out last, after every estimate exists.
    truth_land = np.where((grid.land_area > 0)[:, None],
                          field.values(grid.point_lat, grid.point_lon, 'land', average=grid.land_average), np.nan)
    truth_ocean = np.where((grid.ocean_area > 0)[:, None],
                           field.values(grid.point_lat, grid.point_lon, 'ocean', average=grid.ocean_average), np.nan)
    return World(scenario, grid, field, land, ocean, land_behind, ocean_behind, truth_land, truth_ocean,
                 true_anomalies(truth_land), true_anomalies(truth_ocean), recon, unadjusted, withheld)


# ---------------------------------------------------------------- series

def annual(monthly):
    """Annual mean of a monthly area mean; a year needs all twelve months."""
    return annual_from_monthly(monthly, 12)


def teaching_truth(world, shift=0):
    """Known land anomaly of each teaching-grid cell (cells x months), from the analysis cells inside it."""
    grid = world.grid
    centre_lat = (grid.lat_south + grid.lat_north) / 2
    centre_lon = (grid.lon_west + grid.lon_east) / 2
    index = teaching_cell_index(centre_lat, centre_lon, shift)
    n = len(teaching_cells(shift))
    weights = np.zeros((n, grid.n_cells))
    weights[index, np.arange(grid.n_cells)] = grid.land_area
    total = weights.sum(axis=1, keepdims=True)
    with np.errstate(invalid='ignore', divide='ignore'):
        weights = np.where(total > 0, weights / total, 0.0)
    values = weights @ np.nan_to_num(world.truth_land_anomaly)
    return np.where(total > 0, values, np.nan)


def annual_series(world):
    """Every estimate and its comparators as annual means, deg C relative to the reference period.

    For each estimate: the estimate, the share of the domain's area it
    covers, the known climate over exactly the area and months it covers
    (`matched`), and the known climate over the whole domain (`truth`).
    """
    grid, recon = world.grid, world.recon
    land, ocean = recon.land, recon.ocean
    out = {'years': YEARS, 'land': {}, 'ocean': {}, 'global': {}}

    land_truth, _ = area_mean(world.truth_land_anomaly, grid.land_area)
    ocean_truth, _ = area_mean(world.truth_ocean_anomaly, grid.ocean_area)
    global_truth, _ = blended_mean(world.truth_land_anomaly, world.truth_ocean_anomaly, grid)
    out['land']['truth'] = annual(land_truth)
    out['ocean']['truth'] = annual(ocean_truth)
    out['global']['truth'] = annual(global_truth)

    def spatial(surface, truth, area):
        estimate, coverage = area_mean(surface.cells, area)
        matched, _ = area_mean(truth, area, mask=np.isfinite(surface.cells))
        return {'estimate': annual(estimate), 'coverage': annual(coverage), 'matched': annual(matched)}

    out['land']['spatial'] = spatial(land, world.truth_land_anomaly, grid.land_area)
    out['ocean']['spatial'] = spatial(ocean, world.truth_ocean_anomaly, grid.ocean_area)
    if world.unadjusted is not None:
        out['land']['spatialUnadjusted'] = spatial(world.unadjusted, world.truth_land_anomaly, grid.land_area)

    # Occupied cells of the teaching grid, weighted by their land area.
    cell_means, cell_land, _ = gridded_cells(land.anomalies, land.records.lat, land.records.lon)
    gridded, coverage = area_mean(cell_means, cell_land)
    matched, _ = area_mean(teaching_truth(world), cell_land, mask=np.isfinite(cell_means))
    out['land']['gridded'] = {'estimate': annual(gridded), 'coverage': annual(coverage), 'matched': annual(matched)}

    # Plain averages of the sites, and the truth at those same sites.
    for name, surface, behind in (('land', land, world.land_behind), ('ocean', ocean, world.ocean_behind)):
        average, count = station_average(surface.anomalies)
        at_sites, _ = station_average(np.where(np.isfinite(surface.anomalies), behind.true_anomaly, np.nan))
        out[name]['stations'] = {'estimate': annual(average), 'matched': annual(at_sites),
                                 'count': count.reshape(N_YEARS, 12).max(axis=1)}

    # The same plain average with the homogenization step left out, so that its effect on the record can be shown.
    if world.unadjusted is not None:
        average, count = station_average(world.unadjusted.anomalies)
        at_sites, _ = station_average(np.where(np.isfinite(world.unadjusted.anomalies),
                                               world.land_behind.true_anomaly, np.nan))
        out['land']['stationsUnadjusted'] = {'estimate': annual(average), 'matched': annual(at_sites),
                                             'count': count.reshape(N_YEARS, 12).max(axis=1)}

    # The raw mean of whatever the stations recorded, in deg C: a diagnostic, not an anomaly.
    absolute, count = station_average(land.records.recorded)
    out['land']['absolute'] = {'estimate': annual(absolute), 'count': count.reshape(N_YEARS, 12).max(axis=1)}

    estimate, coverage = blended_mean(land.cells, ocean.cells, grid)
    matched, _ = blended_mean(world.truth_land_anomaly, world.truth_ocean_anomaly, grid,
                              np.isfinite(land.cells), np.isfinite(ocean.cells))
    out['global']['spatial'] = {'estimate': annual(estimate), 'coverage': annual(coverage), 'matched': annual(matched)}
    return out


# ---------------------------------------------------------------- metrics

def trend_per_century(years, values):
    """Least-squares slope in deg C per 100 years over the years that have a value."""
    ok = np.isfinite(values)
    if ok.sum() < 10:
        return None
    return float(np.polyfit(years[ok], values[ok], 1)[0] * 100)


def compare(years, estimate, reference, first=None, last=None):
    """Bias, root-mean-square error and trend error of an estimate against a reference, over shared years."""
    keep = np.isfinite(estimate) & np.isfinite(reference)
    if first is not None:
        keep &= (years >= first) & (years <= last)
    if keep.sum() < 2:
        return None
    error = estimate[keep] - reference[keep]
    e_trend, r_trend = trend_per_century(years[keep], estimate[keep]), trend_per_century(years[keep], reference[keep])
    return {
        'years': int(keep.sum()), 'firstYear': int(years[keep][0]), 'lastYear': int(years[keep][-1]),
        'biasC': float(error.mean()), 'rmseC': float(np.sqrt((error ** 2).mean())),
        'trendEstimateCPerCentury': e_trend, 'trendReferenceCPerCentury': r_trend,
        'trendErrorCPerCentury': None if e_trend is None else e_trend - r_trend,
    }


PERIODS = {'all': (FIRST_YEAR, LAST_YEAR), 'early': (FIRST_YEAR, 1949), 'late': (1950, LAST_YEAR)}


def series_metrics(series):
    """For each estimate: error against the truth over its own area, and over the whole domain."""
    years = series['years']
    result = {}
    for domain in ('land', 'ocean', 'global'):
        truth = series[domain]['truth']
        for name, each in series[domain].items():
            if name in ('truth', 'absolute'):
                continue
            entry = {'coverageMean': None if 'coverage' not in each else float(np.nanmean(each['coverage'])),
                     'coverage1995': None if 'coverage' not in each else float(each['coverage'][1995 - FIRST_YEAR])}
            for period, (first, last) in PERIODS.items():
                entry[period] = {
                    'againstMatched': compare(years, each['estimate'], each['matched'], first, last),
                    'againstWholeDomain': compare(years, each['estimate'], truth, first, last),
                }
            result[f'{domain}.{name}'] = entry
    return result


def withheld_metrics(world):
    """How well each hidden station was estimated from the others, month by month."""
    surface = world.recon.land
    network_mean, _ = station_average(surface.anomalies)
    rows, squared, squared_mean, squared_zero, counted = [], 0.0, 0.0, 0.0, 0
    for site, site_id in enumerate(surface.records.ids):
        hidden = world.withheld[site_id]
        estimate, radius = hidden.estimate, hidden.radius_km
        recorded = surface.anomalies[site]
        reported = np.isfinite(recorded)
        both = np.isfinite(estimate) & reported
        row = {'id': site_id, 'baseline': surface.baseline[site], 'radiusKm': radius,
               'monthsReported': int(reported.sum()), 'monthsEstimated': int(both.sum()),
               'rmseC': None, 'rmseAgainstTrueC': None, 'rmseOfNetworkMeanC': None, 'recordedSdC': None}
        if both.sum() >= 24:
            error = estimate[both] - recorded[both]
            # The network mean as a predictor, leaving the hidden station out of it.
            others = np.delete(surface.anomalies, site, axis=0)
            reference, _ = station_average(others)
            row.update({
                'rmseC': float(np.sqrt((error ** 2).mean())),
                'rmseAgainstTrueC': float(np.sqrt(((estimate[both] - world.land_behind.true_anomaly[site][both]) ** 2).mean())),
                'rmseOfNetworkMeanC': float(np.sqrt(np.nanmean((reference[both] - recorded[both]) ** 2))),
                'recordedSdC': float(recorded[both].std()),
            })
            squared += float((error ** 2).sum())
            squared_mean += float(np.nansum((reference[both] - recorded[both]) ** 2))
            squared_zero += float((recorded[both] ** 2).sum())
            counted += int(both.sum())
        rows.append(row)
    overall = None
    if counted:
        overall = {'months': counted, 'rmseC': float(np.sqrt(squared / counted)),
                   'rmseOfNetworkMeanC': float(np.sqrt(squared_mean / counted)),
                   'rmseOfZeroC': float(np.sqrt(squared_zero / counted)),
                   'skillAgainstNetworkMean': float(1 - squared / squared_mean)}
    return {'stations': rows, 'overall': overall,
            'stationsNeverEstimated': [row['id'] for row in rows if row['monthsEstimated'] == 0]}


def homogenization_metrics(world):
    """Detected steps set against the moves the model injected. The injected values are used here only."""
    found = world.recon.land.homogenization.breaks
    moves = world.land_behind.moves
    matched, false = [], []
    for each in found:
        move = moves.get(each['siteId'])
        if move and abs(each['month'] - move['month']) <= 24:
            matched.append({
                'station': each['siteId'], 'detectedYear': each['year'], 'detectedMonth': each['monthOfYear'],
                'trueYear': FIRST_YEAR + move['month'] // 12, 'trueMonth': move['month'] % 12 + 1,
                'dateErrorMonths': each['month'] - move['month'],
                'estimatedStepC': each['stepC'], 'trueStepC': move['totalAnnualC'],
                'errorC': each['stepC'] - move['totalAnnualC'],
                'neighboursAgreeing': each['neighboursAgreeing'], 'neighboursCompared': each['neighboursCompared'],
                'trueStepByCalendarMonthC': move['totalByCalendarMonthC'],
                'ofWhichClimateOfNewPositionC': move['climateOfNewPositionC'], 'ofWhichExposureC': move['exposureC'],
            })
        else:
            false.append({'station': each['siteId'], 'year': each['year'], 'stepC': each['stepC']})
    missed = [site for site in moves if site in world.land.ids and site not in {each['station'] for each in matched}]
    return {'detected': matched, 'falseDetections': false, 'missed': missed}


def step_recovery(world, sizes=(-1.0, -0.5, -0.3, 0.3, 0.5, 1.0), years=(1972, 1990)):
    """Put a step of known size into one station at a time and see whether the method finds and sizes it.

    Uses the canonical records after Hilltown's own step is known to be
    found, so each trial has exactly one extra step. Stations with fewer than
    two neighbours cannot be tested by the method and are listed as such.
    """
    records, method = world.land, world.scenario.method
    neighbours = world.recon.land.homogenization.neighbours
    baseline_found = {(each['siteId'], each['year']) for each in world.recon.land.homogenization.breaks}
    testable = [i for i, others in neighbours.items() if len(others) >= method.pair_min_agreeing]
    trials = []
    for site in testable:
        for year in years:
            start = month_index(year)
            if not np.isfinite(records.recorded[site, :start]).sum() >= 60:
                continue
            for size in sizes:
                changed = records.recorded.copy()
                changed[site, start:] += size
                found = homogenize(replace(records, recorded=changed), method).breaks
                new = [each for each in found if (each['siteId'], each['year']) not in baseline_found]
                hit = [each for each in new if each['site'] == site and abs(each['month'] - start) <= 24]
                trials.append({
                    'station': records.ids[site], 'year': year, 'trueStepC': size,
                    'detected': bool(hit), 'estimatedStepC': hit[0]['stepC'] if hit else None,
                    'dateErrorMonths': hit[0]['month'] - start if hit else None,
                    'otherDetections': len(new) - len(hit),
                })
    by_size = {}
    for size in sorted({abs(s) for s in sizes}):
        chosen = [t for t in trials if abs(t['trueStepC']) == size]
        hits = [t for t in chosen if t['detected']]
        by_size[f'{size:g}'] = {
            'trials': len(chosen), 'detected': len(hits),
            'meanAbsoluteErrorC': float(np.mean([abs(t['estimatedStepC'] - t['trueStepC']) for t in hits])) if hits else None,
            'otherDetections': int(sum(t['otherDetections'] for t in chosen)),
        }
    return {
        'stationsTestable': [records.ids[i] for i in testable],
        'stationsNotTestable': [records.ids[i] for i in neighbours if i not in testable],
        'bySize': by_size, 'trials': trials,
    }


def missingness_effect(world):
    """Rerun the same world with no missing months and no outages, and see what the gaps cost.

    The climate, the instrument noise and the network are identical; only the
    months that were dropped are put back.
    """
    import copy
    complete = copy.deepcopy(OBSERVING)
    complete['land']['missingProbability'] = 0.0
    complete['land']['outages'] = []
    for platform in ('ship', 'buoy'):
        complete['ocean'][platform]['reportProbability'] = [{'from': FIRST_YEAR, 'p': 1.1}]
    other = run(world.scenario, world.grid, with_withheld=False, with_unadjusted=False, observing=complete)
    with_gaps, without_gaps = annual_series(world), annual_series(other)

    def summary(domain):
        a, b = with_gaps[domain]['spatial'], without_gaps[domain]['spatial']
        truth = with_gaps[domain]['truth']
        return {
            'rmseBetweenEstimatesC': compare(YEARS, a['estimate'], b['estimate'])['rmseC'],
            'rmseAgainstWholeDomainWithGapsC': compare(YEARS, a['estimate'], truth)['rmseC'],
            'rmseAgainstWholeDomainWithoutGapsC': compare(YEARS, b['estimate'], truth)['rmseC'],
            'coverageMeanWithGaps': float(np.nanmean(a['coverage'])),
            'coverageMeanWithoutGaps': float(np.nanmean(b['coverage'])),
        }

    return {
        'land': summary('land'), 'ocean': summary('ocean'),
        'landBaselinesWithGaps': {kind: world.recon.land.baseline.count(kind) for kind in ('direct', 'transfer', 'none')},
        'landBaselinesWithoutGaps': {kind: other.recon.land.baseline.count(kind) for kind in ('direct', 'transfer', 'none')},
        'stationMonthsMissing': int(np.isnan(world.land.recorded).sum() - np.isnan(other.land.recorded).sum()),
        'oceanSiteMonthsMissing': int(np.isnan(world.ocean.recorded).sum() - np.isnan(other.ocean.recorded).sum()),
    }


def metrics(world, series=None):
    series = series or annual_series(world)
    result = {'series': series_metrics(series), 'homogenization': homogenization_metrics(world)}
    if world.withheld is not None:
        result['withheld'] = withheld_metrics(world)
    land, ocean = world.recon.land, world.recon.ocean
    result['network'] = {
        'landStations': land.records.n_sites,
        'landBaselines': {kind: land.baseline.count(kind) for kind in ('direct', 'transfer', 'none')},
        'landWithoutBaseline': [land.records.ids[i] for i, kind in enumerate(land.baseline) if kind == 'none'],
        'oceanSites': ocean.records.n_sites,
        'oceanBaselines': {kind: ocean.baseline.count(kind) for kind in ('direct', 'transfer', 'none')},
        'landCorrelationFit': land.correlation_fit, 'landRadiusKm': land.radius_km,
        'oceanCorrelationFit': ocean.correlation_fit, 'oceanRadiusKm': ocean.radius_km,
    }
    return result


# ---------------------------------------------------------------- checks

def array_hash(*arrays):
    digest = hashlib.sha256()
    for array in arrays:
        digest.update(np.ascontiguousarray(np.round(np.nan_to_num(array, nan=-9999.0), 6)).tobytes())
    return digest.hexdigest()


def polygon_area_km2(polygon):
    """Exact area on the sphere of a polygon whose edges are straight in longitude and latitude.

    Green's theorem: the area is the integral of sin(latitude) around the
    outline with respect to longitude. Along an edge latitude is linear in
    longitude, so each edge's integral has a closed form.
    """
    from model.config import EARTH_RADIUS_KM
    total = 0.0
    for (x1, y1), (x2, y2) in zip(polygon, polygon[1:] + polygon[:1]):
        lam1, lam2, phi1, phi2 = (np.radians(value) for value in (x1, x2, y1, y2))
        if phi1 == phi2:
            total += np.sin(phi1) * (lam2 - lam1)
        else:
            total += (lam2 - lam1) * (np.cos(phi1) - np.cos(phi2)) / (phi2 - phi1)
    return abs(total) * EARTH_RADIUS_KM ** 2


def checks(world, zero=None, cooling=None, sparse=None):
    """The validation gate: a list of {id, name, passed, detail}."""
    grid, results = world.grid, []

    def add(check_id, name, passed, detail):
        results.append({'id': check_id, 'name': name, 'passed': bool(passed), 'detail': detail})

    # Geometry.
    add('area-sphere', 'Cell areas sum to the area of the sphere',
        np.isclose(grid.area.sum(), SPHERE_AREA_KM2, rtol=1e-12),
        f'{grid.area.sum():.6e} km2 against 4 pi R^2 = {SPHERE_AREA_KM2:.6e} km2')
    outline = sum(polygon_area_km2(region['polygon']) for region in WORLD['regions'])
    add('land-mask', 'The grid holds exactly the land of the mask, and the mask matches the drawn coastlines',
        np.isclose(grid.land_area.sum(), TOTAL_LAND_KM2, rtol=1e-9) and abs(TOTAL_LAND_KM2 / outline - 1) < 0.005,
        f'grid {grid.land_area.sum():.6e} km2, mask {TOTAL_LAND_KM2:.6e} km2 ({100 * TOTAL_LAND_KM2 / SPHERE_AREA_KM2:.2f}% of the '
        f'surface), area inside the outlines {outline:.6e} km2 (mask differs by {100 * (TOTAL_LAND_KM2 / outline - 1):+.2f}%)')
    shifted = [sum(cell['landAreaKm2'] for cell in teaching_cells(shift)) for shift in range(20)]
    add('land-mask-shifted', 'Every shifted teaching grid holds the same total land',
        np.allclose(shifted, TOTAL_LAND_KM2, rtol=1e-9), f'{len(shifted)} grid offsets, largest relative difference '
        f'{max(abs(value / TOTAL_LAND_KM2 - 1) for value in shifted):.1e}')
    constant = np.full((grid.n_cells, N_MONTHS), 3.21)
    land_mean, _ = area_mean(np.where((grid.land_area > 0)[:, None], constant, np.nan), grid.land_area)
    blended, _ = blended_mean(np.where((grid.land_area > 0)[:, None], constant, np.nan),
                              np.where((grid.ocean_area > 0)[:, None], constant, np.nan), grid)
    partial = np.where((np.arange(grid.n_cells) % 3 == 0)[:, None], constant, np.nan)
    part_mean, _ = area_mean(partial, grid.area)
    add('constant-field', 'A field with the same value everywhere averages to exactly that value',
        np.allclose(land_mean, 3.21, atol=1e-12) and np.allclose(blended, 3.21, atol=1e-12)
        and np.allclose(part_mean, 3.21, atol=1e-12),
        'land mean, combined land and ocean mean, and a mean over a third of the cells')

    # Network geometry and timing.
    land, ocean = world.land, world.ocean
    add('stations-on-land', 'Every station is on land and every ocean site is at sea',
        is_land(land.lon, land.lat).all() and not is_land(ocean.lon, ocean.lat).any(),
        f'{land.n_sites} stations, {ocean.n_sites} ocean sites')
    first = np.array([np.flatnonzero(np.isfinite(row))[0] for row in land.recorded])
    expected = np.array([month_index(year) for year in land.start_year])
    add('station-start', 'No station reports before its opening year, and each reports within its first year',
        (first >= expected).all() and (first < expected + 12).all(),
        'first recorded month of each station against world.json')
    if 'NH' in land.ids:
        north = land.index('NH')
        add('northhaven-1931', 'Northhaven has no value before January 1931',
            not np.isfinite(land.recorded[north, :month_index(1931)]).any(), 'record starts in 1931')
    if 'HL' in land.ids:
        hill = land.index('HL')
        move = month_index(WORLD['stations'][4]['relocation']['year'])
        add('hilltown-move', 'Hilltown changes position in January 1966 and not before',
            (land.location[hill, :move] == 0).all() and (land.location[hill, move:] == 1).all()
            and land.lat[hill, move] == 38 and land.lat[hill, move - 1] == 37, 'position by month')

    # Field.
    reference = slice(month_index(REFERENCE_PERIOD[0]), month_index(REFERENCE_PERIOD[1]) + 12)
    cells = np.flatnonzero(grid.land_area > 0)
    residual = world.truth_land_anomaly[cells][:, reference].reshape(len(cells), -1, 12).mean(axis=1)
    add('baseline-zero', 'True anomalies average to zero over the reference period for every calendar month',
        np.abs(residual).max() < 1e-9, f'largest residual {np.abs(residual).max():.1e} deg C')
    climate = world.truth_land[cells][:, reference].reshape(len(cells), -1, 12).mean(axis=1)
    centre = (grid.lat_south[cells] + grid.lat_north[cells]) / 2
    north_cells, south_cells = centre > 20, centre < -20
    add('seasons', 'Land is warmest in July north of 20 N and in January south of 20 S',
        (climate[north_cells].argmax(axis=1) == 6).all() and (climate[south_cells].argmax(axis=1) == 0).all()
        and (climate[north_cells].argmin(axis=1) == 0).all() and (climate[south_cells].argmin(axis=1) == 6).all(),
        f'{int(north_cells.sum())} northern and {int(south_cells.sum())} southern land cells')
    sea = np.flatnonzero(grid.ocean_area > 0)
    add('sst-range', 'Sea surface temperature stays above the freezing point of sea water',
        np.nanmin(world.truth_ocean[sea]) > -1.9, f'lowest monthly value {np.nanmin(world.truth_ocean[sea]):.2f} deg C')

    # Observations.
    settings = OBSERVING['land']
    after_start = np.concatenate([row[month_index(year):] for row, year in zip(land.recorded, land.start_year)])
    share = float(np.isnan(after_start).mean())
    before_start = np.concatenate([row[:month_index(year)] for row, year in zip(land.recorded, land.start_year)])
    add('missing-values', 'Missing months are stored as missing, not as a number, at about the configured rate',
        np.isnan(before_start).all() and np.nanmin(land.recorded) > -60 and np.nanmax(land.recorded) < 60
        and 0.5 * settings['missingProbability'] < share < 2 * settings['missingProbability'],
        f'{100 * share:.1f}% of station-months missing after opening; configured chance {100 * settings["missingProbability"]:.0f}% plus two outages')
    outage_ok = True
    for outage in settings['outages']:
        if outage['station'] in land.ids:
            y1, m1 = map(int, outage['from'].split('-'))
            y2, m2 = map(int, outage['to'].split('-'))
            outage_ok &= bool(np.isnan(land.recorded[land.index(outage['station']), month_index(y1, m1):month_index(y2, m2) + 1]).all())
    add('outages', 'Configured outages are missing in the records', outage_ok, f"{len(settings['outages'])} outages")
    expected = world.land_behind.true_local + world.land_behind.exposure + world.land_behind.noise
    present = np.isfinite(land.recorded)
    add('record-parts', 'Each recorded value is the true local value plus exposure offset plus noise, rounded',
        np.abs(land.recorded[present] - expected[present]).max() <= settings['recordResolutionC'] / 2 + 1e-9,
        f"largest rounding difference {np.abs(land.recorded[present] - expected[present]).max():.3f} deg C")

    # Independence of truth and network; no truth in the estimator.
    if sparse is not None:
        add('truth-independent', 'Removing stations leaves the climate field unchanged',
            array_hash(world.truth_land, world.truth_ocean) == array_hash(sparse.truth_land, sparse.truth_ocean),
            f'{sparse.land.n_sites} stations against {land.n_sites}: identical field')
        kept = [land.index(site) for site in sparse.land.ids]
        add('noise-independent', 'Removing stations leaves the remaining stations\' records unchanged',
            np.array_equal(land.recorded[kept], sparse.land.recorded, equal_nan=True), 'records of the stations kept')
    source = inspect.getsource(reconstruct_module)
    add('no-truth-in-estimator', 'The reconstruction code imports neither the field nor the validation',
        'model.field' not in source and 'model.validate' not in source and 'Behind' not in source
        and 'true_local' not in source and 'offsetC' not in source,
        'model/reconstruct.py takes records only')

    # Coverage semantics.
    recon = world.recon
    add('land-sea-domains', 'Land estimates exist only for cells with land, sea estimates only for cells with ocean',
        not np.isfinite(recon.land.cells[grid.land_area == 0]).any()
        and not np.isfinite(recon.ocean.cells[grid.ocean_area == 0]).any(), 'cell estimates by domain')
    add('insufficient-is-missing', 'Cells without enough nearby observations have no value',
        np.isnan(recon.land.cells[recon.land.status == 0]).all() and np.isfinite(recon.land.cells[recon.land.status > 0]).all(),
        'status and value agree for every cell and month')

    # Other scenarios.
    if zero is not None:
        s = annual_series(zero)
        truth_trend = trend_per_century(YEARS, s['land']['truth'])
        est = compare(YEARS, s['land']['spatial']['estimate'], s['land']['spatial']['matched'], 1950, LAST_YEAR)
        add('zero-trend', 'With no long-term signal, the estimate shows no trend beyond that of the weather it sampled',
            abs(est['trendErrorCPerCentury']) < 0.3,
            f"1950-2020 land: estimate {est['trendEstimateCPerCentury']:+.2f}, truth over the same cells "
            f"{est['trendReferenceCPerCentury']:+.2f} deg C per century (whole land, whole record: {truth_trend:+.2f})")
    if cooling is not None:
        s = annual_series(cooling)
        est = compare(YEARS, s['land']['spatial']['estimate'], s['land']['truth'], 1950, LAST_YEAR)
        add('cooling', 'A cooling world is reconstructed as cooling',
            est['trendEstimateCPerCentury'] < 0 and est['trendReferenceCPerCentury'] < 0
            and abs(est['trendErrorCPerCentury']) < 0.5,
            f"1950-2020 land: estimate {est['trendEstimateCPerCentury']:+.2f}, truth {est['trendReferenceCPerCentury']:+.2f} deg C per century")
    return results
