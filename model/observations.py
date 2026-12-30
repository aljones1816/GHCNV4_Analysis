"""What Simple World's observers recorded.

    recorded value = true local value (the field at the site, that month)
                   + exposure offset (non-climatic; only Hilltown after its move)
                   + instrument noise
                   rounded to the record's resolution, or missing

A site that moves samples the field at its new position from then on. The
field itself never changes because a site moved. Missing months are NaN,
never zero. Instrument noise and missing months come from their own random
streams, so the climate is the same whatever the network.

Two things come out of here. `Records` is what an analyst has: positions,
dates and recorded values. `Behind` is what only the model knows (the true
local values, the offsets, the noise) and is used for evaluation alone.
"""

from dataclasses import dataclass

import numpy as np

from model.config import FIRST_YEAR, N_MONTHS, N_YEARS, OBSERVING, SEED, WORLD
from model.field import ClimateField, random_stream, true_anomalies
from model.geometry import great_circle_km, is_land, region_of

OBSERVATION_STREAM = 2


@dataclass(frozen=True)
class Records:
    kind: str                 # 'land' (air temperature) or 'ocean' (sea surface temperature)
    ids: tuple
    names: tuple
    platform: tuple           # 'station', 'ship' or 'buoy'
    region: tuple             # landmass id, lane id, or 'buoy'
    start_year: np.ndarray
    lat: np.ndarray           # sites x months: where the site was that month
    lon: np.ndarray
    location: np.ndarray      # sites x months: 0 at the first position, 1 after a move
    recorded: np.ndarray      # sites x months, deg C, NaN where nothing was recorded

    @property
    def n_sites(self):
        return len(self.ids)

    def index(self, site_id):
        return self.ids.index(site_id)

    def without(self, site_ids):
        keep = [i for i, each in enumerate(self.ids) if each not in set(site_ids)]
        return Records(self.kind, *(tuple(getattr(self, name)[i] for i in keep)
                                    for name in ('ids', 'names', 'platform', 'region')),
                       self.start_year[keep], self.lat[keep], self.lon[keep], self.location[keep],
                       self.recorded[keep])


@dataclass(frozen=True)
class Behind:
    """Known to the model only. Never passed to the reconstruction."""
    true_local: np.ndarray     # the field at the site's position, sites x months
    true_anomaly: np.ndarray   # the same as a departure from the field's own reference mean at that position
    exposure: np.ndarray       # non-climatic offset added to the record
    noise: np.ndarray          # instrument noise added to the record
    # For a relocated station: the step its move put into the record, by
    # calendar month and on average, split into the part that is the climate
    # of the new position and the part that is exposure. Evaluation only.
    moves: dict

    def without(self, records, site_ids):
        keep = [i for i, each in enumerate(records.ids) if each not in set(site_ids)]
        return Behind(self.true_local[keep], self.true_anomaly[keep], self.exposure[keep], self.noise[keep],
                      {key: value for key, value in self.moves.items() if key not in set(site_ids)})


def month_index(year, month=1):
    return (year - FIRST_YEAR) * 12 + month - 1


def _parse_month(text):
    year, month = text.split('-')
    return month_index(int(year), int(month))


def _round(values, resolution):
    return np.round(values / resolution) * resolution


def lane_waypoints(lane, spacing_km):
    """Fixed reporting positions along the great circle between a lane's two ends, as (lat, lon)."""
    (lon1, lat1), (lon2, lat2) = lane['from'], lane['to']
    length = float(great_circle_km(lat1, lon1, lat2, lon2))
    count = max(2, int(round(length / spacing_km)) + 1)

    def vector(lat, lon):
        phi, lam = np.radians(lat), np.radians(lon)
        return np.array([np.cos(phi) * np.cos(lam), np.cos(phi) * np.sin(lam), np.sin(phi)])

    a, b = vector(lat1, lon1), vector(lat2, lon2)
    angle = np.arccos(np.clip(a @ b, -1, 1))
    points = []
    for share in np.linspace(0, 1, count):
        p = (np.sin((1 - share) * angle) * a + np.sin(share * angle) * b) / np.sin(angle)
        points.append((float(np.degrees(np.arcsin(p[2]))), float(np.degrees(np.arctan2(p[1], p[0])))))
    return points


def land_sites():
    """Station metadata from world.json, in file order."""
    return [dict(station, region=region_of(station['lon'], station['lat'])) for station in WORLD['stations']]


def ocean_sites():
    """Ship waypoints along each lane, then the buoys, with positions and start years."""
    settings = OBSERVING['ocean']
    sites = []
    for lane in settings['lanes']:
        for number, (lat, lon) in enumerate(lane_waypoints(lane, settings['waypointSpacingKm']), start=1):
            sites.append({'id': f"{lane['id']}{number:02d}", 'name': f"{lane['name']}, waypoint {number}",
                          'platform': 'ship', 'region': lane['id'], 'lat': round(lat, 2), 'lon': round(lon, 2),
                          'start': lane['open']})
    for buoy in settings['buoys']:
        sites.append({'id': buoy['id'], 'name': f"Buoy {buoy['id'][1:]}", 'platform': 'buoy', 'region': 'buoy',
                      'lat': buoy['lat'], 'lon': buoy['lon'], 'start': buoy['start']})
    return sites


def observe_land(field: ClimateField, seed=SEED, observing=OBSERVING):
    """Monthly air temperature records of every station in world.json."""
    sites = land_sites()
    settings = observing['land']
    n = len(sites)
    lat = np.empty((n, N_MONTHS))
    lon = np.empty((n, N_MONTHS))
    location = np.zeros((n, N_MONTHS), dtype=int)
    exposure = np.zeros((n, N_MONTHS))
    true_local = np.empty((n, N_MONTHS))
    true_anomaly = np.empty((n, N_MONTHS))
    moves = {}
    for i, site in enumerate(sites):
        lat[i], lon[i] = site['lat'], site['lon']
        at_first = field.values([site['lat']], [site['lon']], 'land')[0]
        true_local[i] = at_first
        true_anomaly[i] = true_anomalies(at_first[None, :])[0]
        move = site.get('relocation')
        if move:
            after = slice(month_index(move['year']), None)
            lat[i, after], lon[i, after] = move['newLat'], move['newLon']
            location[i, after] = 1
            at_second = field.values([move['newLat']], [move['newLon']], 'land')[0]
            true_local[i, after] = at_second[after]
            true_anomaly[i, after] = true_anomalies(at_second[None, :])[0][after]
            # world.json gives the whole step the move puts into the annual
            # mean record. Part of it is simply the climate of the new
            # position; the rest is the change of exposure. Subtracting the
            # first from the configured total avoids counting it twice.
            climate_step = (field.climatology(np.array([move['newLat']]), np.array([move['newLon']]), 'land')[0]
                            - field.climatology(np.array([site['lat']]), np.array([site['lon']]), 'land')[0])
            exposure_step = move['offsetC'] - climate_step.mean()
            exposure[i, after] = exposure_step
            moves[site['id']] = {
                'month': month_index(move['year']),
                'totalAnnualC': float(move['offsetC']),
                'climateOfNewPositionC': float(climate_step.mean()),
                'exposureC': float(exposure_step),
                'totalByCalendarMonthC': [float(value) for value in climate_step + exposure_step],
            }

    noise = settings['noiseSdC'] * random_stream(seed, OBSERVATION_STREAM, 0).standard_normal((n, N_MONTHS))
    missing = random_stream(seed, OBSERVATION_STREAM, 1).random((n, N_MONTHS)) < settings['missingProbability']
    recorded = _round(true_local + exposure + noise, settings['recordResolutionC'])
    recorded[missing] = np.nan
    start_year = np.array([site['start'] for site in sites])
    for i, site in enumerate(sites):
        recorded[i, :month_index(site['start'])] = np.nan
    for outage in settings['outages']:
        i = [site['id'] for site in sites].index(outage['station'])
        recorded[i, _parse_month(outage['from']):_parse_month(outage['to']) + 1] = np.nan

    records = Records('land', tuple(site['id'] for site in sites), tuple(site['name'] for site in sites),
                      ('station',) * n, tuple(site['region'] for site in sites), start_year, lat, lon, location,
                      recorded)
    return records, Behind(true_local, true_anomaly, exposure, noise, moves)


def observe_ocean(field: ClimateField, seed=SEED, observing=OBSERVING):
    """Monthly sea surface temperature records at the ship waypoints and the buoys."""
    sites = ocean_sites()
    settings = observing['ocean']
    n = len(sites)
    lat = np.array([site['lat'] for site in sites], dtype=float)
    lon = np.array([site['lon'] for site in sites], dtype=float)
    if is_land(lon, lat).any():
        raise ValueError('An ocean observing site lies on land')
    true_local = field.values(lat, lon, 'ocean')
    draws = random_stream(seed, OBSERVATION_STREAM, 2).standard_normal((n, N_MONTHS))
    chance = random_stream(seed, OBSERVATION_STREAM, 3).random((n, N_MONTHS))
    year = FIRST_YEAR + np.arange(N_MONTHS) // 12

    noise = np.empty((n, N_MONTHS))
    recorded = np.empty((n, N_MONTHS))
    for i, site in enumerate(sites):
        platform = settings[site['platform']]
        noise[i] = platform['noiseSdC'] * draws[i]
        probability = np.zeros(N_MONTHS)
        for era in platform['reportProbability']:
            probability[year >= era['from']] = era['p']
        recorded[i] = _round(true_local[i] + noise[i], platform['recordResolutionC'])
        recorded[i, chance[i] >= probability] = np.nan
        recorded[i, :month_index(site['start'])] = np.nan

    records = Records('ocean', tuple(site['id'] for site in sites), tuple(site['name'] for site in sites),
                      tuple(site['platform'] for site in sites), tuple(site['region'] for site in sites),
                      np.array([site['start'] for site in sites]), np.tile(lat[:, None], (1, N_MONTHS)),
                      np.tile(lon[:, None], (1, N_MONTHS)), np.zeros((n, N_MONTHS), dtype=int), recorded)
    return records, Behind(true_local, true_anomalies(true_local), np.zeros((n, N_MONTHS)), noise, {})


def annual_complete(values, min_months):
    """Mean over each year's months (sites x years), NaN where fewer than min_months are present."""
    by_year = values.reshape(values.shape[0], N_YEARS, 12)
    present = np.isfinite(by_year).sum(axis=2)
    with np.errstate(invalid='ignore', divide='ignore'):
        means = np.nansum(by_year, axis=2) / present
    return np.where(present >= min_months, means, np.nan)
