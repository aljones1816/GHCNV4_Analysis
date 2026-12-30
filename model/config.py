"""Everything that defines a Simple World run: geography, network, scenarios and settings.

world.json is the canonical geography and station history from the design
kit and is read as it stands. observing.json adds what world.json leaves
open (instrument noise, missing months, the ocean observing sites). The
numbers that shape the climate field and the reconstruction are the
dataclasses below, so one place lists every choice.
"""

import hashlib
import json
from dataclasses import asdict, dataclass, replace
from pathlib import Path

HERE = Path(__file__).parent
WORLD = json.loads((HERE / 'world.json').read_text())
OBSERVING = json.loads((HERE / 'observing.json').read_text())

FIRST_YEAR, LAST_YEAR = WORLD['years']
N_YEARS = LAST_YEAR - FIRST_YEAR + 1
N_MONTHS = N_YEARS * 12
REFERENCE_PERIOD = tuple(WORLD['referencePeriod'])
SEED = WORLD['seed']

EARTH_RADIUS_KM = 6371.0
# The analysis grid: estimates and the known climate are compared cell by cell on it.
CELL_DEGREES = WORLD['gridDegrees']
# The climate field is averaged over points this far apart inside each cell,
# separately over the cell's land and its ocean: one point per square of the
# land mask, so a cell's land average covers exactly the land the mask gives it.
SUBCELL_DEGREES = 1.0
# The coarser grid of the "too many thermometers" chapter.
TEACHING_GRID_DEGREES = 20


@dataclass(frozen=True)
class FieldSettings:
    """The known climate. Units are deg C and km; time steps are months."""
    # Long-term change of land air temperature between 1900 and 2020, where the
    # spatial pattern is 1. Zero and negative values are valid scenarios.
    signal_land_c: float = 1.3
    # The sea surface follows the same course at this share of the land change.
    signal_ocean_share: float = 0.62
    # Strength of the spatial pattern of the change (more at high latitudes).
    signal_gradient: float = 1.0
    # Year-to-year variability: three families of smooth patterns. Each entry
    # is (number of centres, width of each pattern in km, month-to-month
    # persistence, standard deviation over land in deg C at the equator).
    planetary: tuple = (16, 6000.0, 0.80, 0.14)
    regional: tuple = (60, 3000.0, 0.55, 0.42)
    local: tuple = (300, 1100.0, 0.25, 0.30)
    # Variability over land grows with latitude by this factor at the poles.
    land_polar_factor: float = 0.8
    # The sea surface shares the planetary and regional patterns at this
    # share of their land amplitude, and has a slow pattern of its own.
    ocean_shared_share: float = 0.42
    ocean_own: tuple = (40, 4000.0, 0.92, 0.22)


@dataclass(frozen=True)
class MethodSettings:
    """The reconstruction. None of these is fitted to the known climate."""
    min_baseline_years: int = 20          # of the 30 reference years, per calendar month
    min_transfer_years: int = 15          # overlap a late station needs for a transferred baseline
    min_months_per_year: int = 9          # months an annual mean anomaly needs
    # Spatial estimate: inverse-distance weighting.
    idw_power: float = 2.0
    idw_min_distance_km: float = 100.0    # closer stations are treated as this far away
    idw_max_neighbours: int = 6
    idw_min_neighbours: int = 2           # for a cell with no station of its own
    # The search radius is where the fitted station-to-station correlation
    # falls to this share of its value at zero distance.
    radius_correlation_share: float = 0.5
    min_pair_months: int = 240            # overlap two stations need to enter the correlation fit
    # Pairwise homogenization.
    pair_radius_km: float = 4000.0
    pair_max_neighbours: int = 6
    pair_min_overlap_months: int = 120
    pair_min_segment_months: int = 24
    pair_threshold: float = 4.5           # step size in standard errors, after allowing for persistence
    pair_drift_margin: float = 3.0        # how much better a step must fit than a steady drift, same scale
    pair_date_tolerance_months: int = 12
    pair_min_agreeing: int = 2            # neighbours that must show the same step
    pair_window_months: int = 120         # each side of the step, for estimating its size


@dataclass(frozen=True)
class Scenario:
    id: str
    name: str
    description: str
    field: FieldSettings = FieldSettings()
    # Stations left out of the network, by id. The field does not depend on it.
    without_stations: tuple = ()
    method: MethodSettings = MethodSettings()


CANONICAL = Scenario(
    'warming', 'Canonical: gradual warming',
    'The world the story uses. Land warms by about 1.3 deg C between 1900 and 2020, more at high latitudes.')

SCENARIOS = [
    CANONICAL,
    Scenario('zero-trend', 'No long-term change',
             'The same weather and the same network, with no long-term signal at all.',
             field=replace(FieldSettings(), signal_land_c=0.0)),
    Scenario('cooling', 'Gradual cooling',
             'The canonical signal with its sign reversed.',
             field=replace(FieldSettings(), signal_land_c=-1.3)),
    Scenario('even-warming', 'Even warming',
             'The same total change spread evenly: every place on land receives the same long-term warming.',
             field=replace(FieldSettings(), signal_gradient=0.0)),
    Scenario('strong-gradient', 'Stronger regional contrast',
             'The change is concentrated at high latitudes, where there are fewer stations.',
             field=replace(FieldSettings(), signal_gradient=2.0)),
    Scenario('sparse-network', 'Sparse network',
             'The canonical climate observed only by the ten stations that opened by 1950.',
             without_stations=('ML', 'BW', 'CR', 'SP', 'OT', 'RB', 'OP', 'GL', 'SR', 'NT', 'EC', 'PR')),
    Scenario('weak-correlation', 'Weak spatial correlation',
             'Most year-to-year variability is local, so neighbouring stations say less about each other.',
             field=replace(FieldSettings(), planetary=(16, 6000.0, 0.80, 0.07), regional=(60, 3000.0, 0.55, 0.18),
                           local=(300, 1100.0, 0.25, 0.60))),
]


def scenario(scenario_id):
    for each in SCENARIOS:
        if each.id == scenario_id:
            return each
    raise KeyError(scenario_id)


def config_hash():
    """Hash of everything that determines the outputs, apart from the code itself."""
    content = {
        'world': WORLD,
        'observing': OBSERVING,
        'scenarios': [asdict(each) for each in SCENARIOS],
        'cellDegrees': CELL_DEGREES,
        'subcellDegrees': SUBCELL_DEGREES,
        'teachingGridDegrees': TEACHING_GRID_DEGREES,
        'radiusKm': EARTH_RADIUS_KM,
    }
    text = json.dumps(content, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(text.encode()).hexdigest()
