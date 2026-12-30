"""Build temperature records of a Simple World from its observations, and compare them with the known answer.

The anomalies, the gridding and the area-weighted averages are made by the
functions that build Earth's record (scripts/ghcn_grid and scripts/regions),
called with Simple World's grid and calendar. The estimate of empty boxes is
the one the site demonstrates on Earth's grid (scripts/story_data.fill_field).
Homogenization and the correction of the fleet's biases are done here,
because SimpleTemp does neither for Earth: it takes NOAA's and the Met
Office's.

Everything is compared as yearly anomalies from the world's reference period,
over the same surface: a land record with the true mean of all land, an ocean
record with the true mean of all sea, a combined record with the true mean of
the planet.
"""

import numpy as np

from scripts.ghcn_grid import MIN_BASELINE_YEARS, Release, grid_release, station_anomalies
from scripts.regions import Region, annual_grid, blend_by_area, region_parts, regional_mean
from scripts.story_data import box_neighbours, fill_field
from simpleworld.homogenize import homogenize
from simpleworld.homogenize import score as score_breaks
from simpleworld.network import METHODS

GLOBAL = Region('global', 'Global', by_hemisphere=True)


def release_of(monthly, lat, lon):
    """A months x stations table as the engine's Release: a row per station-year, a column per month."""
    n_years, n = monthly.shape[0] // 12, monthly.shape[1]
    values = monthly.reshape(n_years, 12, n).transpose(2, 0, 1).reshape(n * n_years, 12)
    return Release(
        station_ids=np.array([f'{index:05d}' for index in range(n)]), lat=np.asarray(lat, float), lon=np.asarray(lon, float),
        station=np.repeat(np.arange(n), n_years), year=np.tile(np.arange(1, n_years + 1), n), values=values, flagged=0,
    )


def monthly_anomalies(world, monthly, lat, lon):
    """months x stations: each value minus its station's reference-period average for the calendar month.

    NaN throughout for a station with too few reference years to have one.
    """
    release = release_of(monthly, lat, lon)
    anomalies = station_anomalies(release, tuple(world.config['baseline']))
    return anomalies.reshape(monthly.shape[1], -1, 12).transpose(1, 2, 0).reshape(monthly.shape), release


def gridded(world, monthly, lat, lon):
    """Yearly anomaly of each grid box (years x boxes) from a months x stations table of readings."""
    release = release_of(monthly, lat, lon)
    anomalies = station_anomalies(release, tuple(world.config['baseline']))
    grid = grid_release(release, anomalies, world.years, first_year=1, grid_size=world.grid.size)
    return annual_grid(grid.anomalies)


def average(world, boxes, weights, by_hemisphere=True):
    """Area-weighted mean of the boxes that have a value, year by year, each hemisphere on its own as for Earth."""
    region = GLOBAL if by_hemisphere else Region('all', 'All')
    return regional_mean(boxes, region_parts(region, weights, lat=world.grid.lat))


def filled(world, boxes, weights):
    """The same boxes with the empty ones estimated from the observed boxes around them, year by year."""
    neighbours = box_neighbours(world.grid.lat, world.grid.lon)
    return np.array([fill_field(year, weights, neighbours)[0] for year in boxes])


def yearly(monthly):
    return monthly.reshape(-1, 12, *monthly.shape[1:]).mean(axis=1)


def reference(world, monthly):
    """Subtract each column's own reference-period mean for each calendar month."""
    first, last = world.config['baseline']
    by_year = monthly.reshape(-1, 12, *monthly.shape[1:])
    return (by_year - by_year[first - 1:last].mean(axis=0)).reshape(monthly.shape)


def truth(world):
    """The known answer, as the reconstructions express it: yearly anomalies from the reference period."""
    grid = world.grid
    land = yearly(reference(world, world.land_c))
    ocean = yearly(reference(world, world.ocean_c))

    def mean(boxes, weights):
        return np.nansum(boxes * weights, axis=1) / weights.sum()

    planet = np.nan_to_num(land) * grid.land_fraction + np.nan_to_num(ocean) * (1 - grid.land_fraction)
    return {
        'land_boxes': land, 'ocean_boxes': ocean, 'planet_boxes': planet,
        'land': mean(land, grid.land_area), 'ocean': mean(ocean, grid.ocean_area), 'planet': mean(planet, grid.area),
        # The true mean temperature of all land, in deg C, for comparison with averages of absolute readings.
        'land_absolute': mean(yearly(world.land_c), grid.land_area),
    }


def fleet_biases(ocean):
    """How each way of measuring the sea reads against buoys, estimated from the readings alone.

    Where two methods measured the same box in the same month, the mean
    difference between them is the difference of their biases. Buoys are
    taken as the reference; buckets are tied to them through engine intakes,
    the method that overlapped with both.
    """
    def offset(a, b):
        both = np.isfinite(ocean.value_c[a]) & np.isfinite(ocean.value_c[b])
        return float((ocean.value_c[a][both] - ocean.value_c[b][both]).mean()), int(both.sum())

    intake, n_intake = offset(METHODS.index('intake'), METHODS.index('buoy'))
    bucket_from_intake, n_bucket = offset(METHODS.index('bucket'), METHODS.index('intake'))
    return {'bucket': bucket_from_intake + intake, 'intake': intake, 'buoy': 0.0,
            'pairs': {'intake_buoy': n_intake, 'bucket_intake': n_bucket}}


def sea_readings(ocean, biases=None):
    """months x boxes: the mean of every reading made in a box and month, with each method's bias taken off if given."""
    total = np.zeros(ocean.value_c.shape[1:])
    count = np.zeros(ocean.value_c.shape[1:])
    for m, method in enumerate(METHODS):
        seen = ocean.count[m] > 0
        total += np.where(seen, (ocean.value_c[m] - (biases[method] if biases else 0.0)) * ocean.count[m], 0.0)
        count += ocean.count[m]
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(count > 0, total / count, np.nan)


def compare(estimate, known):
    """How an estimate did against the known answer over the years it covers."""
    both = np.isfinite(estimate) & np.isfinite(known)
    if both.sum() < 3:
        return None
    years = np.flatnonzero(both)
    error = estimate[both] - known[both]
    slope = lambda values: float(np.polyfit(years, values, 1)[0] * 100)
    thirds = np.array_split(np.arange(len(estimate)), 3)
    return {
        'first_year': int(years[0] + 1), 'years': int(both.sum()),
        'rmse': float(np.sqrt((error ** 2).mean())),
        'bias': float(error.mean()),
        'trend_c_per_century': slope(estimate[both]), 'true_trend_c_per_century': slope(known[both]),
        # Root mean square error in the first, middle and last third of the whole period (None where there is no estimate).
        'rmse_by_third': [float(np.sqrt(((estimate[part] - known[part])[both[part]] ** 2).mean())) if both[part].any() else None
                          for part in thirds],
    }


def reconstruct(world, stations=None):
    """Every record the site compares, the known answer, and how each record did.

    `stations` is an optional boolean array that limits the land network to
    some of its stations. Returns a dictionary of yearly series, grid-box
    fields and scores.
    """
    grid, s = world.grid, world.stations
    keep = np.ones(len(s), dtype=bool) if stations is None else np.asarray(stations, bool)
    lat, lon = s.lat[keep], s.lon[keep]
    recorded = s.recorded_c[:, keep]
    known = truth(world)
    first, last = world.config['baseline']

    # --- naive averages of the stations, with no map involved
    with np.errstate(invalid='ignore'):
        absolute = yearly(np.nanmean(recorded, axis=1))
        anomalies, _ = monthly_anomalies(world, recorded, lat, lon)
        naive = yearly(np.nanmean(anomalies, axis=1))

    # --- land, gridded: with and without homogenization, with and without estimating empty boxes
    index_of = np.cumsum(keep) - 1
    events = [{**event, 'station': int(index_of[event['station']])} for event in s.events if keep[event['station']]]
    histories = [(event['station'], event['month']) for event in events if event['documented']]
    adjusted, breaks = homogenize(recorded, lat, lon, histories)
    # The same without the station histories, to see what they are worth.
    unaided, unaided_breaks = homogenize(recorded, lat, lon)
    land = {'raw': gridded(world, recorded, lat, lon), 'homogenized': gridded(world, adjusted, lat, lon),
            'unaided': gridded(world, unaided, lat, lon)}
    land_filled = {kind: filled(world, boxes, grid.land_area) for kind, boxes in land.items()}

    # --- sea: with and without correcting the fleet's biases
    biases = fleet_biases(world.ocean)
    sea = {'raw': gridded(world, sea_readings(world.ocean), world.ocean.lat, world.ocean.lon),
           'corrected': gridded(world, sea_readings(world.ocean, biases), world.ocean.lat, world.ocean.lon)}
    sea_filled = {kind: filled(world, boxes, grid.ocean_area) for kind, boxes in sea.items()}

    def both(land_boxes, sea_boxes):
        return blend_by_area(land_boxes, sea_boxes, grid.land_area, grid.ocean_area)

    series = {
        # Mean of the stations' absolute readings, as a change from its own reference-period mean.
        'naive_absolute': absolute - absolute[first - 1:last].mean(),
        'naive_anomaly': naive,
        'land_raw': average(world, land['raw'], grid.land_area),
        'land_homogenized': average(world, land['homogenized'], grid.land_area),
        'land_unaided': average(world, land['unaided'], grid.land_area),
        'land_raw_filled': average(world, land_filled['raw'], grid.land_area),
        'land_filled': average(world, land_filled['homogenized'], grid.land_area),
        'ocean_raw': average(world, sea['raw'], grid.ocean_area),
        'ocean_corrected': average(world, sea['corrected'], grid.ocean_area),
        'ocean_filled': average(world, sea_filled['corrected'], grid.ocean_area),
        'planet_raw': average(world, both(land['raw'], sea['raw']), grid.area),
        'planet_adjusted': average(world, both(land['homogenized'], sea['corrected']), grid.area),
        'planet_filled': average(world, both(land_filled['homogenized'], sea_filled['corrected']), grid.area),
    }
    against = {name: 'ocean' if name.startswith('ocean') else 'planet' if name.startswith('planet') else 'land' for name in series}
    scores = {name: compare(values, known[against[name]]) for name, values in series.items()}
    # A land-only record is also what one might mistake for the planet's.
    scores['land_filled_as_planet'] = compare(series['land_filled'], known['planet'])
    # The same scores over the years that every record of a surface has. Records start in different years, and
    # the early years are the hard ones, so only these let one record be compared with another.
    compared = {name: (values, against[name]) for name, values in series.items()}
    compared['land_filled_as_planet'] = (series['land_filled'], 'planet')
    for surface in ('land', 'ocean', 'planet'):
        names = [name for name, (_, measures) in compared.items() if measures == surface and scores[name]]
        if not names:
            continue
        shared = np.all([np.isfinite(compared[name][0]) for name in names], axis=0)
        for name in names:
            scores[name]['common'] = compare(np.where(shared, compared[name][0], np.nan), known[surface])

    # --- by landmass: the final land record against the truth of each
    from simpleworld.config import LANDMASSES
    regions = {}
    for index, landmass in enumerate(LANDMASSES):
        weights = grid.landmass_area(index)
        if landmass['shape'] == 'island':
            continue
        estimate = average(world, land_filled['homogenized'], weights, by_hemisphere=False)
        actual = np.nansum(known['land_boxes'] * weights, axis=1) / weights.sum()
        regions[landmass['id']] = {'estimate': estimate, 'truth': actual, 'score': compare(estimate, actual)}

    return {
        'truth': known, 'series': series, 'against': against, 'scores': scores, 'regions': regions,
        'absolute': absolute,
        'boxes': {'land_raw': land['raw'], 'land_homogenized': land['homogenized'], 'land_filled': land_filled['homogenized'],
                  'ocean_raw': sea['raw'], 'ocean_corrected': sea['corrected'], 'ocean_filled': sea_filled['corrected']},
        'station_anomalies': anomalies, 'adjusted': adjusted,
        'adjusted_anomalies': monthly_anomalies(world, adjusted, lat, lon)[0],
        'breaks': breaks, 'break_score': score_breaks(breaks, events, recorded.shape[0]),
        'unaided_break_score': score_breaks(unaided_breaks, events, recorded.shape[0]),
        'fleet_biases': biases,
        'stations_used': int(np.isfinite(anomalies).any(axis=0).sum()),
        'min_baseline_years': MIN_BASELINE_YEARS,
    }
