"""The people who measure Simple World: weather stations on land, and ships and buoys at sea.

Nothing here changes the climate. A station samples the temperature field at
its own spot, and what it writes down differs from the field for reasons that
are kept apart:

    recorded = field at the station's location        (climate.py: the underlying climate)
             + local weather                          (real air at that spot, shared with no neighbour)
             + site effect                            (height and exposure of the site, a growing town)
             + instrument effect                      (the bias of the instrument in use)
             + measurement noise
             and is missing in some months

`actual` is the first three: the true air temperature where the thermometer
stands. The site and instrument effects are the non-climatic part, and every
change in them is listed in `events` with its true size.
"""

from dataclasses import dataclass, field

import numpy as np

from simpleworld.climate import stream
from simpleworld.config import LANDMASSES, LANES, RADIUS_KM, SETTLEMENT
from simpleworld.geography import distance_km, elevation, inside, landmass_index

NAME_STARTS = ['Ash', 'Bar', 'Cal', 'Dun', 'El', 'Fen', 'Gar', 'Hol', 'Ing', 'Kel', 'Lor', 'Mar', 'Nor', 'Os', 'Pen',
               'Quil', 'Ros', 'Sel', 'Tor', 'Ul', 'Ver', 'Wen', 'Yar', 'Brack', 'Cor', 'Hart', 'Lin', 'Wex']
NAME_ENDS = ['by', 'don', 'field', 'ford', 'ham', 'holm', 'ley', 'mere', 'mouth', 'port', 'stead', 'ton', 'wick',
             'worth', 'haven', 'crest']


@dataclass
class Stations:
    """The land network. Arrays are per station unless they say months x stations."""
    ids: list
    names: list
    region: list                # settlement region id
    landmass: list              # landmass id
    lat: np.ndarray
    lon: np.ndarray
    ground_m: np.ndarray        # height of the land at the location (what the climate field uses)
    site_m: np.ndarray          # height of the first site
    opened: np.ndarray          # first month (index from 0)
    closed: np.ndarray          # month after the last one; the number of months if still open
    urban: np.ndarray           # deg C per century of local warming from a growing town; 0 for most
    events: list                # [{station, month, kind, shift_c, ...}], in order of time
    field_c: np.ndarray = None      # months x stations: the underlying field at each location
    actual_c: np.ndarray = None     # months x stations: the true air temperature at the thermometer
    recorded_c: np.ndarray = None   # months x stations: what was written down, NaN where nothing was
    site_effect_c: np.ndarray = None        # months x stations
    instrument_effect_c: np.ndarray = None  # months x stations
    missing: np.ndarray = None      # months x stations: True where the station was open and reported nothing

    def __len__(self):
        return len(self.ids)

    def place_c(self):
        """The true air temperature at each station's location: the field plus the weather only that spot feels.

        It leaves out what belongs to the site and the instrument, which are
        the things a correction tries to remove, and the measurement noise.
        """
        return self.actual_c - self.site_effect_c


def _place_names(rng, count):
    names = [start + end for start in NAME_STARTS for end in NAME_ENDS]
    order = rng.permutation(len(names))
    if count > len(names):
        raise ValueError('More stations than names')
    return [names[i] for i in order[:count]]


def _sites(config, rng):
    """Where and when each station opens: (region, lat, lon, opening month) for every station, in order of opening."""
    network = config['network']
    months = config['years'] * 12
    found = []
    for region in SETTLEMENT:
        if network['regions'] is not None and region['id'] not in network['regions']:
            continue
        count = max(1, round(region['stations'] * network['density']))
        land = next(each for each in LANDMASSES if each['id'] == region['landmass'])
        south, north, west, east = region['box']
        first = (region['from'] - 1) * 12
        # The first station opens with the region; the others are spread over the rest of its history.
        opening = np.sort(first + rng.beta(*network['growth_shape'], count) * (months - 120 - first)).astype(int)
        opening[0] = first
        placed = []
        for month in opening:
            for _ in range(2000):
                if placed and rng.random() < network['cluster_share']:
                    # Near an existing station: a random direction, and a distance of about cluster_km.
                    near_lat, near_lon = placed[rng.integers(len(placed))]
                    away = np.abs(rng.normal(0, network['cluster_km'])) / (RADIUS_KM * np.pi / 180)
                    bearing = rng.uniform(0, 2 * np.pi)
                    lat = near_lat + away * np.cos(bearing)
                    lon = near_lon + away * np.sin(bearing) / max(0.2, np.cos(np.radians(near_lat)))
                    if not (south <= lat <= north and west <= lon <= east):
                        continue
                else:
                    # Anywhere in the box, uniform over the sphere: longitude evenly, latitude evenly in its sine.
                    lon = rng.uniform(west, east)
                    lat = np.degrees(np.arcsin(rng.uniform(np.sin(np.radians(south)), np.sin(np.radians(north)))))
                if not inside(land['polygon'], lat, lon):
                    continue
                if placed and distance_km(lat, lon, *np.array(placed).T).min() < network['min_separation_km']:
                    continue
                placed.append((lat, lon))
                found.append((region, lat, lon, int(month)))
                break
            else:
                raise RuntimeError(f"No room for another station in {region['id']}")
    return sorted(found, key=lambda each: each[3])


def build_stations(config, climate):
    """The whole land network and everything it recorded."""
    network = config['network']
    months = config['years'] * 12
    sites = _sites(config, stream(config, 'sites'))
    n = len(sites)
    names = _place_names(stream(config, 'names'), n)
    lat = np.array([site[1] for site in sites])
    lon = np.array([site[2] for site in sites])
    opened = np.array([site[3] for site in sites])
    ground = elevation(lat, lon)

    rng = stream(config, 'events')
    # Some stations close: no earlier than a few years after opening.
    closes = rng.random(n) < network['closure_share']
    earliest = opened + network['closure_after_years'] * 12
    closed = np.where(closes & (earliest < months), rng.integers(np.minimum(earliest, months - 1), months), months)
    # A share of stations have a town grow around them.
    urban = np.where(rng.random(n) < network['urban_share'], rng.normal(*network['urban_c_per_century'], n), 0.0)
    urban = np.clip(urban, 0, None)

    # The first thermometer of a station stands a little above or below the land around it.
    site_m = ground + rng.normal(0, 30, n)
    site_effect = np.zeros((months, n))
    instrument_effect = np.zeros((months, n))
    late_instrument = np.zeros((months, n), dtype=bool)
    lapse = climate.c['lapse_c_per_km'] / 1000
    month_index = np.arange(months)
    events = []
    switch_from, switch_to = ((year - 1) * 12 for year in network['instrument_years'])
    for s in range(n):
        height = site_m[s]
        exposure = 0.0
        site_effect[:, s] = -lapse * (height - ground[s])
        # Moves: a Poisson number over the station's life, each to a site of another height and exposure.
        life = closed[s] - opened[s]
        for month in np.sort(rng.integers(opened[s] + 24, max(opened[s] + 25, closed[s] - 24),
                                          rng.poisson(network['relocation_per_century'] * life / 1200))):
            if not opened[s] + 24 <= month < closed[s] - 24:
                continue
            new_height = max(0.0, height + rng.normal(0, network['relocation_height_m']))
            new_exposure = exposure + rng.normal(*network['relocation_exposure_c'])
            shift = -lapse * (new_height - height) + (new_exposure - exposure)
            site_effect[month:, s] += shift
            events.append({'station': s, 'month': int(month), 'kind': 'relocation', 'shift_c': float(shift),
                           'from_m': float(height), 'to_m': float(new_height)})
            height, exposure = new_height, new_exposure
        site_effect[:, s] += urban[s] * np.clip(month_index - opened[s], 0, None) / 1200
        # The new instrument arrives at each station at some point in the changeover years.
        switch = int(rng.integers(switch_from, switch_to))
        shift = rng.normal(*network['instrument_shift_c'])
        late_instrument[max(switch, opened[s]):, s] = True
        if opened[s] + 12 <= switch < closed[s] - 12:
            instrument_effect[switch:, s] = shift
            events.append({'station': s, 'month': switch, 'kind': 'instrument', 'shift_c': float(shift)})
        elif switch < opened[s]:
            # Opened with the new instrument: the same bias from the start, and no change to find.
            instrument_effect[:, s] = shift
    events.sort(key=lambda event: (event['month'], event['station']))
    # Station histories are incomplete: only some changes were written down.
    for event in events:
        event['documented'] = bool(rng.random() < network['documented_share'])

    land = np.ones(n, dtype=bool)
    month_of_year = month_index % 12
    field_c = climate.climatology(lat, lon, land, ground).T[month_of_year] + climate.departure(lat, lon, land)
    local = stream(config, 'local').standard_normal((months, n)) * climate.c['local_c']
    actual = field_c + local + site_effect

    noise_size = np.where(late_instrument, network['noise_c']['late'], network['noise_c']['early'])
    recorded = actual + instrument_effect + stream(config, 'noise').standard_normal((months, n)) * noise_size

    rng = stream(config, 'missing')
    open_now = (month_index[:, None] >= opened[None, :]) & (month_index[:, None] < closed[None, :])
    missing = rng.random((months, n)) < rng.uniform(*network['missing_share'], n)[None, :]
    for s in range(n):
        for _ in range(rng.poisson(network['outage_per_century'] * (closed[s] - opened[s]) / 1200)):
            start = int(rng.integers(opened[s], closed[s]))
            missing[start:start + int(rng.integers(*network['outage_months'])), s] = True
    missing &= open_now
    recorded = np.where(open_now & ~missing, recorded, np.nan)

    landmass_of = landmass_index(lat, lon)
    return Stations(
        ids=[f'SW{index + 1:03d}' for index in range(n)], names=names,
        region=[site[0]['id'] for site in sites], landmass=[LANDMASSES[i]['id'] for i in landmass_of],
        lat=lat, lon=lon, ground_m=ground, site_m=site_m, opened=opened, closed=closed, urban=urban, events=events,
        field_c=field_c, actual_c=actual, recorded_c=recorded,
        site_effect_c=site_effect, instrument_effect_c=instrument_effect, missing=missing,
    )


# ---------------------------------------------------------------- the sea

METHODS = ['bucket', 'intake', 'buoy']


@dataclass
class OceanReadings:
    """Sea surface temperature as measured, month by month, in the fine boxes that were visited.

    At sea nothing stays put, so a fine box of ocean takes the place of a
    station, as it does for Earth's ICOADS check in scripts/ocean_grid. For
    each box and month there is one mean per method of measurement, because
    the methods read differently and have to be told apart.
    """
    box: np.ndarray            # per visited box: its index in the fine grid
    lat: np.ndarray
    lon: np.ndarray
    lane: np.ndarray           # per visited box: True if it lies on a shipping lane
    value_c: np.ndarray        # methods x months x boxes: mean of the readings, NaN where there were none
    count: np.ndarray          # methods x months x boxes: how many readings
    truth_c: np.ndarray = field(default=None, repr=False)   # months x boxes: the sea surface temperature itself


def _great_circle(start, end, step_km=100):
    """Points (lat, lon) along the shortest path between two (lon, lat) points."""
    (lon1, lat1), (lon2, lat2) = start, end
    a, b = (np.array([np.cos(np.radians(lat)) * np.cos(np.radians(lon)), np.cos(np.radians(lat)) * np.sin(np.radians(lon)),
                      np.sin(np.radians(lat))]) for lon, lat in ((lon1, lat1), (lon2, lat2)))
    angle = np.arccos(np.clip(a @ b, -1, 1))
    t = np.linspace(0, 1, max(2, int(angle * RADIUS_KM / step_km)))[:, None]
    points = (np.sin((1 - t) * angle) * a + np.sin(t * angle) * b) / np.sin(angle)
    return np.degrees(np.arcsin(points[:, 2])), np.degrees(np.arctan2(points[:, 1], points[:, 0]))


def build_ocean(config, grid, fine_climatology, fine_departure):
    """Readings of the sea surface from ships on their lanes and, later, from buoys.

    The two arrays are the temperature field on the fine grid: its
    climatology (fine boxes x 12) and its departures (months x fine boxes).
    """
    from scripts.ghcn_grid import cell_index
    ocean = config['ocean']
    months = config['years'] * 12
    n_fine = len(grid.fine_lat)
    month_index = np.arange(months)
    year = 1 + month_index / 12

    # Ships: every fine box of sea that a lane passes through, from the year the lane opens.
    lane_from = np.full(n_fine, np.inf)
    for lane in LANES:
        for start, end in zip(lane['via'], lane['via'][1:]):
            lat, lon = _great_circle(start, end)
            boxes = np.unique(cell_index(lat, lon, grid.fine))
            boxes = boxes[~grid.fine_land[boxes]]
            lane_from[boxes] = np.minimum(lane_from[boxes], lane['from'])
    rng = stream(config, 'ships')
    low, high, ramp = ocean['lane_reports']
    lane_boxes = np.flatnonzero(np.isfinite(lane_from))
    age = year[:, None] - lane_from[lane_boxes][None, :]
    reports = rng.poisson(np.where(age >= 0, low + (high - low) * np.clip(age / ramp, 0, 1), 0.0))
    # Each reading was made with a bucket or at an engine intake, in the proportion of the fleet at the time.
    intake_share = np.clip((year - ocean['intake_years'][0]) / (ocean['intake_years'][1] - ocean['intake_years'][0]), 0, 1)
    by_intake = rng.binomial(reports, intake_share[:, None])

    # Buoys: moored one after another at spots spread evenly over the sea.
    rng_buoys = stream(config, 'buoys')
    sea = np.flatnonzero(~grid.fine_land)
    buoy_boxes = rng_buoys.choice(sea, size=min(ocean['buoys'], len(sea)), replace=False,
                                  p=grid.fine_area[sea] / grid.fine_area[sea].sum())
    deployed = np.sort(rng_buoys.uniform(*ocean['buoy_years'], len(buoy_boxes)))
    boxes = np.union1d(lane_boxes, buoy_boxes)
    position = {box: i for i, box in enumerate(boxes)}

    count = np.zeros((3, months, len(boxes)), dtype=np.int32)
    lane_at = np.array([position[box] for box in lane_boxes])
    count[0][:, lane_at] = reports - by_intake
    count[1][:, lane_at] = by_intake
    buoy_at = np.array([position[box] for box in buoy_boxes])
    count[2][:, buoy_at] = (year[:, None] >= deployed[None, :]) & (rng_buoys.random((months, len(buoy_boxes))) < ocean['buoy_reports'])

    truth = fine_climatology[boxes].T[month_index % 12] + fine_departure[:, boxes]
    noise = [ocean['ship_noise_c'], ocean['ship_noise_c'], ocean['buoy_noise_c']]
    value = np.full(count.shape, np.nan, dtype=np.float32)
    for m, method in enumerate(METHODS):
        seen = count[m] > 0
        spread = noise[m] / np.sqrt(np.where(seen, count[m], 1))
        value[m] = np.where(seen, truth + ocean['bias_c'][method] + rng.standard_normal(truth.shape) * spread, np.nan)

    lane = np.isin(boxes, lane_boxes)
    return OceanReadings(box=boxes, lat=grid.fine_lat[boxes], lon=grid.fine_lon[boxes], lane=lane,
                         value_c=value, count=count, truth_c=truth)
