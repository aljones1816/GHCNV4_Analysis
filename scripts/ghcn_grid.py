"""Read a GHCN-Monthly v4 release and average its stations into 5x5 degree boxes.

The same code grids the unadjusted (QCU) and the adjusted (QCF) file. Before
that, match_releases keeps only the station-months the two files share, so the
two results differ by NOAA's adjustments and by nothing else.
"""

import glob
import os
from dataclasses import dataclass, replace

import numpy as np
import pandas as pd

from scripts.periods import FIRST_YEAR

GRID_SIZE = 5
N_LAT = 180 // GRID_SIZE
N_LON = 360 // GRID_SIZE
N_CELLS = N_LAT * N_LON

BASELINE = (1961, 1990)
# A station needs this many of the 30 baseline years, month by month, before
# its average for that month counts as a normal.
MIN_BASELINE_YEARS = 15

MISSING = -9999
# Fixed-width layout of a .dat record: 11-character station id, 4-digit year,
# 4-character element, then twelve 8-character groups of a 5-digit value and
# three flags (measurement, quality control, source).
VALUE_START = 19
VALUE_WIDTH = 5
GROUP_WIDTH = 8
QC_FLAG_OFFSET = 6

LANDMASK_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'landmask.dta')


@dataclass
class Release:
    """One source file as arrays: a row per station-year, a column per month.

    At sea, where nothing stays put, a 2-degree box of ocean takes the place
    of a station (see ocean_grid.read_icoads).
    """
    station_ids: np.ndarray   # unique ids, sorted
    lat: np.ndarray           # per unique station
    lon: np.ndarray
    station: np.ndarray       # per row: index into station_ids
    year: np.ndarray          # per row
    values: np.ndarray        # per row x 12, deg C, NaN where missing or rejected
    flagged: int              # values dropped because they failed quality control
    filled: int = 0           # sea only: values taken from NOAA's ships-only file (see ocean_grid)
    unmatched: int = 0        # values set aside by match_releases: the other file has no value there


@dataclass
class Grid:
    """Monthly anomalies per grid box, from January of FIRST_YEAR."""
    anomalies: np.ndarray     # months x cells, NaN where no station reported
    n_stations: int           # stations with a usable baseline
    n_stations_total: int
    station_years: np.ndarray  # year x station: True where the station reported that year
    station_cell: np.ndarray  # per station: grid box index, -1 if unused


def _fixed_width_int(chars):
    """Parse right-aligned integers from a (rows, width) array of ASCII codes."""
    digits = chars.astype(np.int32) - ord('0')
    is_digit = (digits >= 0) & (digits <= 9)
    digits[~is_digit] = 0
    powers = 10 ** np.arange(chars.shape[1] - 1, -1, -1, dtype=np.int32)
    magnitude = digits @ powers
    negative = (chars == ord('-')).any(axis=1)
    return np.where(negative, -magnitude, magnitude)


def release_folder(kind):
    """Folder a downloaded archive unpacked into, e.g. data/raw/qcu/ghcnm.v4.0.1.20261227."""
    folders = [path for path in glob.glob(os.path.join('data', 'raw', kind, 'ghcnm*')) if os.path.isdir(path)]
    if not folders:
        raise FileNotFoundError(f'No GHCN {kind} release found in data/raw/{kind}')
    return sorted(folders)[-1]


def read_release(kind):
    """Load the .dat and .inv files of the 'qcu' or 'qcf' release."""
    folder = release_folder(kind)
    (dat_path,) = glob.glob(os.path.join(folder, '*.dat'))
    (inv_path,) = glob.glob(os.path.join(folder, '*.inv'))

    raw = np.fromfile(dat_path, dtype=np.uint8)
    width = int(np.argmax(raw == ord('\n'))) + 1
    if width < VALUE_START + 12 * GROUP_WIDTH or raw.size % width or not (raw[width - 1::width] == ord('\n')).all():
        raise ValueError(f'{dat_path}: records are not the fixed width this reader expects')
    rows = raw.reshape(-1, width)

    ids = np.ascontiguousarray(rows[:, :11]).view('S11').ravel().astype(str)
    year = _fixed_width_int(rows[:, 11:15])
    values = np.empty((rows.shape[0], 12), dtype=np.float64)
    flagged = 0
    for month in range(12):
        start = VALUE_START + month * GROUP_WIDTH
        hundredths = _fixed_width_int(rows[:, start:start + VALUE_WIDTH])
        present = hundredths != MISSING
        # The unadjusted file keeps values that failed NOAA's quality checks
        # and only marks them with a flag, so they have to be dropped here.
        failed_qc = present & (rows[:, start + QC_FLAG_OFFSET] != ord(' '))
        flagged += int(failed_qc.sum())
        values[:, month] = np.where(present & ~failed_qc, hundredths / 100.0, np.nan)

    inventory = pd.read_fwf(inv_path, colspecs=[(0, 11), (12, 20), (21, 30)],
                            names=['station', 'lat', 'lon'], dtype={'station': str})
    inventory = inventory.drop_duplicates('station').set_index('station')

    station_ids, station = np.unique(ids, return_inverse=True)
    located = inventory.reindex(station_ids)
    return Release(
        station_ids=station_ids,
        lat=located['lat'].to_numpy(float),
        lon=located['lon'].to_numpy(float),
        station=station,
        year=year,
        values=values,
        flagged=flagged,
    )


def cell_index(lat, lon, size=GRID_SIZE):
    """Index of the grid box containing each point; boxes run south to north, west to east.

    `size` is the width of a box in degrees. Earth's record uses GRID_SIZE;
    Simple World (see simpleworld/) passes its own.
    """
    n_lat, n_lon = round(180 / size), round(360 / size)
    lat_i = np.clip(np.floor((lat + 90) / size), 0, n_lat - 1)
    lon_i = np.clip(np.floor((lon + 180) / size), 0, n_lon - 1)
    return (lat_i * n_lon + lon_i).astype(int)


def cell_centres(size=GRID_SIZE):
    """Latitude and longitude of the centre of every grid box."""
    n_lat, n_lon = round(180 / size), round(360 / size)
    cells = np.arange(n_lat * n_lon)
    lat = -90 + size / 2 + size * (cells // n_lon)
    lon = -180 + size / 2 + size * (cells % n_lon)
    return lat, lon


def cell_areas(size=GRID_SIZE):
    """Relative area of every grid box on the sphere: boxes of equal width in degrees shrink towards the poles."""
    lat, _ = cell_centres(size)
    half = size / 2
    return np.sin(np.radians(lat + half)) - np.sin(np.radians(lat - half))


def land_area_weights():
    """Relative land area of every grid box: its area on the sphere times its land fraction."""
    mask = pd.read_stata(LANDMASK_PATH)
    # One row of the file has no box name; every real box is "<lat> lat <lon> lon".
    parts = mask['gridbox'].str.extract(r'^(-?\d+(?:\.\d+)?) lat (-?\d+(?:\.\d+)?) lon$')
    named = parts.notna().all(axis=1)
    mask = mask[named]
    parts = parts[named].astype(float)
    land = np.zeros(N_CELLS)
    land[cell_index(parts[0].to_numpy(), parts[1].to_numpy())] = mask['land_percent'].to_numpy(float)

    return cell_areas() * land


def match_releases(unadjusted, adjusted):
    """Keep only the station-months that have a value in both files.

    NOAA's adjusted file leaves out some of what the unadjusted file holds:
    stretches of a station's record that its homogenization could not adjust.
    Averaged as they stand, the two files would then differ in coverage as well
    as in the adjustments. Returns copies of both in which a value is kept only
    where the other file has one for the same station, year and month, so that
    every later step sees the same stations in the same months.
    """
    def keys(release):
        return np.char.add(release.station_ids[release.station], np.char.mod('%04d', release.year))

    def positions(of, within):
        """For each row of `of`, the row of `within` with the same station and year, or -1."""
        order = np.argsort(within)
        found = np.clip(np.searchsorted(within[order], of), 0, len(within) - 1)
        return np.where(within[order][found] == of, order[found], -1)

    unadjusted_keys, adjusted_keys = keys(unadjusted), keys(adjusted)
    matched = []
    for release, other, row in ((unadjusted, adjusted, positions(unadjusted_keys, adjusted_keys)),
                                (adjusted, unadjusted, positions(adjusted_keys, unadjusted_keys))):
        shared = np.isfinite(release.values) & (row >= 0)[:, None] & np.isfinite(other.values[np.clip(row, 0, None)])
        matched.append(replace(release, values=np.where(shared, release.values, np.nan),
                               unmatched=int(np.isfinite(release.values).sum() - shared.sum())))
    return tuple(matched)


def station_anomalies(release, baseline=BASELINE):
    """Each value minus its station's own average for that calendar month over the baseline years.

    The site's series all use BASELINE. Another period can be passed to see
    what the choice changes: a different period lets different stations in.
    """
    in_baseline = (release.year >= baseline[0]) & (release.year <= baseline[1])
    n_stations = len(release.station_ids)
    totals = np.zeros((n_stations, 12))
    counts = np.zeros((n_stations, 12))
    baseline_values = release.values[in_baseline]
    np.add.at(totals, release.station[in_baseline], np.nan_to_num(baseline_values))
    np.add.at(counts, release.station[in_baseline], np.isfinite(baseline_values))
    with np.errstate(invalid='ignore', divide='ignore'):
        normals = np.where(counts >= MIN_BASELINE_YEARS, totals / counts, np.nan)
    return release.values - normals[release.station]


def grid_release(release, anomalies, last_year, station_filter=None, first_year=FIRST_YEAR, grid_size=GRID_SIZE):
    """Average station anomalies into grid boxes for every month from first_year to last_year.

    `anomalies` is what station_anomalies returned for this release.
    station_filter is an optional boolean array over release.station_ids that
    limits the grid to some stations (used for the contiguous US).
    first_year and grid_size are Earth's unless given: Simple World has its
    own calendar and a coarser grid, and is gridded by this same function.
    """
    n_cells = round(180 / grid_size) * round(360 / grid_size)
    n_months = (last_year - first_year + 1) * 12
    n_stations = len(release.station_ids)

    usable = np.isfinite(release.lat) & np.isfinite(release.lon)
    if station_filter is not None:
        usable &= station_filter
    cells = np.where(usable, cell_index(np.nan_to_num(release.lat), np.nan_to_num(release.lon), grid_size), -1)

    rows = (release.year >= first_year) & (release.year <= last_year) & usable[release.station]
    row_anomalies = anomalies[rows]
    month_index = (release.year[rows] - first_year)[:, None] * 12 + np.arange(12)[None, :]
    flat = month_index * n_cells + cells[release.station[rows]][:, None]
    valid = np.isfinite(row_anomalies)

    totals = np.bincount(flat[valid], weights=row_anomalies[valid], minlength=n_months * n_cells)
    counts = np.bincount(flat[valid], minlength=n_months * n_cells)
    with np.errstate(invalid='ignore', divide='ignore'):
        gridded = np.where(counts > 0, totals / counts, np.nan).reshape(n_months, n_cells)

    reported = np.zeros((last_year - first_year + 1, n_stations), dtype=bool)
    reported[release.year[rows] - first_year, release.station[rows]] = valid.any(axis=1)
    has_baseline = np.zeros(n_stations, dtype=bool)
    has_baseline[release.station[np.isfinite(anomalies).any(axis=1)]] = True

    return Grid(
        anomalies=gridded,
        n_stations=int((has_baseline & usable).sum()),
        n_stations_total=int(usable.sum()),
        station_years=reported,
        station_cell=np.where(has_baseline, cells, -1),
    )
