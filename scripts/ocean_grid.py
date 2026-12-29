"""Read the sea surface temperature sources.

Two routes lead to an unadjusted ocean record, and the site uses both.

The Met Office's HadSST4 is published on the 5x5 degree grid twice: with its
bias adjustments (for the change from buckets to engine intakes to buoys) and
without them. The two files come from the same reports through the same
quality control and gridding, so they differ by the adjustments alone. They
are the pair the site's unadjusted and adjusted ocean lines are made from, and
they join at the last step, the averaging of the boxes.

ICOADS is NOAA's archive of ship and buoy reports, which NOAA also publishes
as the plain monthly average of the reports in each 2x2 degree box. The site
builds its own unadjusted record from those: there are no fixed stations at
sea, so each 2-degree box stands in for a station. read_icoads gives every box
an id, a position and a row of twelve monthly values per year, which is what
ghcn_grid.read_release gives for a weather station. From there the land code
runs unchanged. That reconstruction is shown beside the Met Office's
unadjusted grid as an independent check on it.
"""

import os

import netCDF4
import numpy as np

from scripts.ghcn_grid import GRID_SIZE, N_CELLS, Release, cell_centres, cell_index, land_area_weights
from scripts.periods import FIRST_YEAR

RAW_DIR = os.path.join('data', 'raw')
# NOAA builds the box averages twice: from every kind of instrument (ships,
# drifting and moored buoys), and from ships alone.
ALL_INSTRUMENTS_PATH = os.path.join(RAW_DIR, 'icoads_enh.nc')
SHIPS_ONLY_PATH = os.path.join(RAW_DIR, 'icoads_std.nc')
HADSST_PATH = os.path.join(RAW_DIR, 'hadsst_adjusted.nc')
HADSST_UNADJUSTED_PATH = os.path.join(RAW_DIR, 'hadsst_unadjusted.nc')
HADSST_COUNTS_PATH = os.path.join(RAW_DIR, 'hadsst_observations.nc')
HADSST_VERSION_PATH = os.path.join(RAW_DIR, 'hadsst_version.txt')


def _months_since_first_year(time):
    """Position of each time step of a file, counted in months from January of FIRST_YEAR."""
    dates = netCDF4.num2date(time[:], time.units, getattr(time, 'calendar', 'standard'))
    return np.array([(date.year - FIRST_YEAR) * 12 + date.month - 1 for date in dates])


def _positions(file, lat_name, lon_name):
    """Latitude and longitude of every point of a file's grid, row by row, longitude as -180..180."""
    lat = np.asarray(file[lat_name][:], dtype=float)
    lon = np.asarray(file[lon_name][:], dtype=float)
    lon = np.where(lon > 180, lon - 360, lon)
    lat_grid, lon_grid = np.meshgrid(lat, lon, indexing='ij')
    return lat_grid.ravel(), lon_grid.ravel()


def read_box_means(path, last_year):
    """Monthly mean sea surface temperature per 2-degree box from one ICOADS file.

    Returns (values, lat, lon): values is years x 12 x boxes in deg C from
    FIRST_YEAR to last_year, NaN where a box had no readings that month.
    """
    n_years = last_year - FIRST_YEAR + 1
    with netCDF4.Dataset(path) as file:
        lat, lon = _positions(file, 'lat', 'lon')
        month = _months_since_first_year(file['time'])
        wanted = (month >= 0) & (month < n_years * 12)
        values = np.full((n_years * 12, lat.size), np.nan, dtype=np.float32)
        steps = np.flatnonzero(wanted)
        if steps.size:
            block = file['sst'][steps[0]:steps[-1] + 1]
            values[month[steps]] = np.ma.filled(block, np.nan).reshape(len(steps), -1)
    return values.reshape(n_years, 12, -1), lat, lon


def read_icoads(last_year):
    """Load the raw sea surface readings as a Release, with one "station" per 2-degree box.

    The all-instruments file is used as it stands. Where it has no value for a
    box and month, the ships-only value is used if there is one. That matters
    in five months (September 2015, May and June 2018, April 2019, April 2021)
    that are nearly empty in the all-instruments file through a fault in the
    file. In every other month the all-instruments file already has each box
    the ships-only file has, so nothing changes.
    """
    values, lat, lon = read_box_means(ALL_INSTRUMENTS_PATH, last_year)
    ships_only, _, _ = read_box_means(SHIPS_ONLY_PATH, last_year)
    from_ships_only = np.isnan(values) & np.isfinite(ships_only)
    values = np.where(from_ships_only, ships_only, values)

    # One row per box and year, like a station's line in the GHCN file. Boxes
    # that never had a reading (land, mostly) are left out.
    by_box = values.transpose(2, 0, 1)                     # boxes x years x 12
    reported = np.isfinite(by_box).any(axis=(1, 2))
    box, year = np.nonzero(np.isfinite(by_box[reported]).any(axis=2))
    box_lat, box_lon = lat[reported], lon[reported]
    return Release(
        station_ids=np.array([f'{abs(a):02.0f}{"N" if a >= 0 else "S"}{abs(o):03.0f}{"E" if o >= 0 else "W"}'
                              for a, o in zip(box_lat, box_lon)]),
        lat=box_lat,
        lon=box_lon,
        station=box,
        year=FIRST_YEAR + year,
        values=by_box[reported][box, year].astype(np.float64),
        flagged=0,
        filled=int(from_ships_only.sum()),
    )


def _read_5_degree_grid(path, variable, last_year):
    """One of the Met Office's 5-degree files as months x boxes from January of FIRST_YEAR."""
    n_months = (last_year - FIRST_YEAR + 1) * 12
    values = np.full((n_months, N_CELLS), np.nan)
    with netCDF4.Dataset(path) as file:
        lat, lon = _positions(file, 'latitude', 'longitude')
        month = _months_since_first_year(file['time'])
        wanted = (month >= 0) & (month < n_months)
        steps = np.flatnonzero(wanted)
        if steps.size == 0:
            raise ValueError(f'{path}: no months from {FIRST_YEAR} onwards')
        block = np.ma.filled(file[variable][steps[0]:steps[-1] + 1].astype(float), np.nan)
        values[month[steps][:, None], cell_index(lat, lon)[None, :]] = block.reshape(len(steps), -1)
    return values


def read_hadsst(last_year, kind='adjusted'):
    """The Met Office's anomalies per 5-degree box, as months x boxes from January of FIRST_YEAR.

    kind is 'adjusted' (the ensemble median of the bias-adjusted record) or
    'unadjusted' (the same gridded reports before the bias adjustments).
    """
    path = {'adjusted': HADSST_PATH, 'unadjusted': HADSST_UNADJUSTED_PATH}[kind]
    return _read_5_degree_grid(path, 'tos', last_year)


def read_hadsst_pair(last_year):
    """(unadjusted, adjusted) on the boxes and months that both files have.

    The adjusted file is empty in a few box-months where the unadjusted one
    has a value. Those are left out of both, so that the pair differs by the
    adjustments and not by coverage.
    """
    unadjusted = read_hadsst(last_year, 'unadjusted')
    adjusted = read_hadsst(last_year, 'adjusted')
    shared = np.isfinite(unadjusted) & np.isfinite(adjusted)
    return np.where(shared, unadjusted, np.nan), np.where(shared, adjusted, np.nan)


def read_hadsst_counts(last_year):
    """Number of observations behind each box and month of HadSST4, as months x boxes (0 where none)."""
    return np.nan_to_num(_read_5_degree_grid(HADSST_COUNTS_PATH, 'numobs', last_year))


def hadsst_version():
    """Version of the downloaded HadSST file, e.g. HadSST.4.2.0.0."""
    with open(HADSST_VERSION_PATH) as file:
        return file.read().strip()


def ocean_area_weights():
    """Relative ocean area of every grid box: its area on the sphere, less the part that is land."""
    lat, _ = cell_centres()
    half = GRID_SIZE / 2
    area = np.sin(np.radians(lat + half)) - np.sin(np.radians(lat - half))
    return area - land_area_weights()
