"""Everything that defines a Simple World, in one place.

A world is its configuration and nothing else: the same configuration always
builds the same planet, weather, stations and records (see world.build). The
canonical scenario below is the one the story on the site is told about. The
others change a few settings of it and exist to test the reconstruction
methods on worlds where the right answer is different or harder to find.

Lengths are in km, heights in m, temperatures in deg C, years count from 1.
"""

import copy
import hashlib
import json

# Bump when a change to the code would alter the numbers a configuration gives.
MODEL_VERSION = '1.0.0'

# Simple World is the size of Earth, so that distances mean what they mean here.
RADIUS_KM = 6371.0

# Land is drawn as polygons whose corners are (longitude, latitude) and whose
# sides are straight on a plain latitude-longitude chart. Each landmass is
# named for its shape. Heights are a base level plus smooth bumps.
LANDMASSES = [
    {'id': 'quadra', 'name': 'Quadra', 'shape': 'rectangle',
     'polygon': [(-150, 32), (-55, 32), (-55, 72), (-150, 72)], 'base_m': 200,
     'highlands': [{'lon': -134, 'lat': 52, 'lon_radius': 8, 'lat_radius': 16, 'height_m': 1800}]},
    {'id': 'trine', 'name': 'Trine', 'shape': 'triangle',
     'polygon': [(-35, 25), (40, 25), (2, -48)], 'base_m': 150,
     'highlands': [{'lon': 4, 'lat': -12, 'lon_radius': 10, 'lat_radius': 9, 'height_m': 1200}]},
    {'id': 'rhomba', 'name': 'Rhomba', 'shape': 'rhombus',
     'polygon': [(50, 30), (100, 60), (150, 30), (100, 0)], 'base_m': 200,
     'highlands': [{'lon': 100, 'lat': 38, 'lon_radius': 14, 'lat_radius': 9, 'height_m': 2800}]},
    {'id': 'hexa', 'name': 'Hexa', 'shape': 'hexagon',
     'polygon': [(-145, -35), (-132, -20), (-108, -20), (-95, -35), (-108, -50), (-132, -50)], 'base_m': 150,
     'highlands': []},
    {'id': 'cap', 'name': 'the Southern Cap', 'shape': 'polar cap',
     'polygon': [(-180, -90), (180, -90), (180, -70), (-180, -70)], 'base_m': 1500,
     'highlands': [{'lon': 0, 'lat': -90, 'lon_radius': 1e6, 'lat_radius': 12, 'height_m': 1300}]},
    {'id': 'speck', 'name': 'Speck', 'shape': 'island',
     'polygon': [(-12, 46), (-6, 46), (-6, 52), (-12, 52)], 'base_m': 60, 'highlands': []},
    {'id': 'iota', 'name': 'Iota', 'shape': 'island',
     'polygon': [(168, -14), (174, -14), (174, -8), (168, -8)], 'base_m': 40, 'highlands': []},
    {'id': 'mote', 'name': 'Mote', 'shape': 'island',
     'polygon': [(88, -44), (94, -44), (94, -38), (88, -38)], 'base_m': 80, 'highlands': []},
]

# Where people live, and since when. Stations open inside these boxes (south,
# north, west, east), on the land they contain. The first station of a region
# opens in its first year; the rest follow over the decades.
SETTLEMENT = [
    {'id': 'rhomba-lowlands', 'name': 'the Rhomba lowlands', 'landmass': 'rhomba', 'box': (4, 32, 58, 106), 'from': 1, 'stations': 80},
    {'id': 'rhomba-east', 'name': 'eastern Rhomba', 'landmass': 'rhomba', 'box': (12, 46, 106, 146), 'from': 15, 'stations': 32},
    {'id': 'rhomba-plateau', 'name': 'the Rhomba plateau', 'landmass': 'rhomba', 'box': (32, 58, 76, 124), 'from': 40, 'stations': 9},
    {'id': 'trine-north', 'name': 'the north coast of Trine', 'landmass': 'trine', 'box': (9, 25, -33, 38), 'from': 1, 'stations': 46},
    {'id': 'trine-interior', 'name': 'the interior of Trine', 'landmass': 'trine', 'box': (-22, 9, -18, 22), 'from': 55, 'stations': 7},
    {'id': 'trine-south', 'name': 'southern Trine', 'landmass': 'trine', 'box': (-46, -22, -12, 16), 'from': 25, 'stations': 14},
    {'id': 'quadra-south', 'name': 'the south of Quadra', 'landmass': 'quadra', 'box': (32, 46, -149, -56), 'from': 1, 'stations': 40},
    {'id': 'quadra-north', 'name': 'the north of Quadra', 'landmass': 'quadra', 'box': (46, 72, -149, -56), 'from': 18, 'stations': 9},
    {'id': 'hexa', 'name': 'Hexa', 'landmass': 'hexa', 'box': (-50, -20, -145, -95), 'from': 30, 'stations': 24},
    {'id': 'speck', 'name': 'Speck', 'landmass': 'speck', 'box': (46, 52, -12, -6), 'from': 28, 'stations': 1},
    {'id': 'iota', 'name': 'Iota', 'landmass': 'iota', 'box': (-14, -8, 168, 174), 'from': 14, 'stations': 1},
    {'id': 'mote', 'name': 'Mote', 'landmass': 'mote', 'box': (-44, -38, 88, 94), 'from': 66, 'stations': 1},
    {'id': 'cap', 'name': 'the Southern Cap', 'landmass': 'cap', 'box': (-80, -70, -180, 180), 'from': 104, 'stations': 3},
]

# Shipping lanes: the year each opens and the points (lon, lat) it passes, joined by great circles.
LANES = [
    {'from': 8, 'via': [(41, 25), (50, 29)]},
    {'from': 10, 'via': [(-36, 25), (-54, 32)]},
    {'from': 16, 'via': [(41, 24), (99, -1)]},
    {'from': 25, 'via': [(-54, 33), (-9, 45), (49, 31)]},
    {'from': 30, 'via': [(-151, 32), (151, 30)]},
    {'from': 35, 'via': [(-120, -19), (-110, 31)]},
    {'from': 40, 'via': [(-94, -35), (1, -49)]},
    {'from': 45, 'via': [(151, 29), (171, -7), (-146, -35)]},
    {'from': 50, 'via': [(-36, 24), (-94, -34)]},
    {'from': 60, 'via': [(3, -49), (91, -45), (101, -1)]},
    {'from': 104, 'via': [(-120, -51), (-120, -69)]},
]

CANONICAL = {
    'name': 'canonical',
    'title': 'A warming world',
    'seed': 1816,
    'years': 150,
    # The reference period: the thirty years in which the most of the planet is observed.
    'baseline': (111, 140),
    # The grid the reconstruction averages into, and the finer grid the known answer is worked out on.
    'grid_deg': 10,
    'fine_deg': 2,

    'climate': {
        # Reference climatology: annual mean by latitude, the seasons, and height.
        'equator_c': 27.0, 'pole_drop_c': 40.0,
        'season_land_c': 18.0, 'season_ocean_c': 4.5,          # half the summer-winter range at the pole
        'season_peak_land': 6.5, 'season_peak_ocean': 8.0,     # months into the year of the northern summer peak
        'lapse_c_per_km': 6.5,
        'sea_freezes_c': -1.8,
        'regional_offset_c': {'land': 1.2, 'ocean': 0.6},      # lasting differences between regions
        # The long-term signal: the planet's mean change since year 1 at these years, straight lines between.
        'signal': [(1, 0.0), (60, 0.15), (100, 0.5), (150, 1.3)],
        # How the signal varies over the planet, as a multiple of the mean (the pattern averages 1 over the globe).
        'pattern': {'land': 0.3, 'north': 1.0, 'south': 0.3, 'regional': 0.15},
        # Variability that lasts for years and reaches across thousands of km.
        'slow': {'length_km': 2000, 'persistence': 0.93, 'land_c': 0.45, 'ocean_c': 0.40},
        # Month-to-month weather, correlated over hundreds of km.
        'weather': {'length_km': 700, 'persistence': 0.30, 'land_equator_c': 0.9, 'land_pole_c': 2.2, 'ocean_c': 0.25},
        # What a single spot has that its surroundings do not: uncorrelated from one station to the next.
        'local_c': 0.20,
    },

    'network': {
        'growth_shape': (1.3, 2.0),            # beta distribution of opening years within a region's history
        # Towns beget towns: this share of new stations open near an existing one of their region,
        # typically this far from it. The rest open anywhere in the region.
        'cluster_share': 0.75, 'cluster_km': 150,
        'min_separation_km': 30,
        'closure_share': 0.22, 'closure_after_years': 12,
        # Moves to a new site: how often, and by how much the height and the exposure change.
        'relocation_per_century': 0.9, 'relocation_height_m': 90, 'relocation_exposure_c': (-0.10, 0.25),
        # One change of instrument, made station by station over these years. (mean, spread) of its effect.
        'instrument_years': (78, 92), 'instrument_shift_c': (-0.30, 0.12),
        # The share of moves and instrument changes that the station's own history records.
        'documented_share': 0.6,
        'noise_c': {'early': 0.15, 'late': 0.08},
        # Towns that grow around their stations: a share of stations warm slowly for a reason that is local.
        'urban_share': 0.12, 'urban_c_per_century': (0.8, 0.3),
        'missing_share': (0.01, 0.06), 'outage_per_century': 2.0, 'outage_months': (3, 24),
        'density': 1.0,                        # multiplies every region's number of stations
        'regions': None,                       # limit stations to these settlement regions (None: all of them)
    },

    'ocean': {
        'lane_reports': (0.6, 4.0, 60),        # readings per box and month when a lane opens, later, and years between
        'bias_c': {'bucket': -0.35, 'intake': 0.15, 'buoy': 0.0},
        'intake_years': (70, 85),              # the fleet changes from buckets to engine intakes over these years
        'ship_noise_c': 0.8, 'buoy_noise_c': 0.2,
        'buoy_years': (100, 130), 'buoys': 1500, 'buoy_reports': 0.9,
    },
}

# Each scenario is the canonical one with these settings changed.
SCENARIOS = {
    'canonical': {},
    'flat': {'title': 'No long-term change', 'climate': {'signal': [(1, 0.0), (150, 0.0)]}},
    'cooling': {'title': 'A cooling world', 'climate': {'signal': [(1, 0.0), (60, -0.15), (100, -0.5), (150, -1.3)]}},
    'regional': {'title': 'Strong regional differences',
                 'climate': {'pattern': {'land': 0.3, 'north': 1.0, 'south': 0.3, 'regional': 1.2}}},
    'sparse': {'title': 'A sparse, one-sided network',
               'network': {'density': 0.35, 'regions': ['rhomba-lowlands', 'rhomba-east', 'trine-north', 'quadra-south']}},
    'breaks': {'title': 'Frequent, large discontinuities',
               'network': {'relocation_per_century': 2.5, 'relocation_height_m': 160, 'instrument_shift_c': (-0.6, 0.25)}},
    'rough': {'title': 'Weather that varies over short distances',
              'climate': {'weather': {'length_km': 350, 'persistence': 0.30, 'land_equator_c': 0.9, 'land_pole_c': 2.2,
                                      'ocean_c': 0.25},
                          'local_c': 0.8}},
}


def _merge(base, changes):
    for key, value in changes.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            _merge(base[key], value)
        else:
            base[key] = value
    return base


def scenario(name='canonical', seed=None):
    """The configuration of a named scenario, optionally with another seed."""
    config = _merge(copy.deepcopy(CANONICAL), copy.deepcopy(SCENARIOS[name]))
    config['name'] = name
    if seed is not None:
        config['seed'] = seed
    return config


def fingerprint(config):
    """A short hash of everything a world depends on: the configuration, the geography and the model version."""
    everything = {'version': MODEL_VERSION, 'config': config, 'land': LANDMASSES, 'settlement': SETTLEMENT, 'lanes': LANES}
    return hashlib.sha256(json.dumps(everything, sort_keys=True).encode()).hexdigest()[:12]
