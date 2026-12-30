"""The sphere: cell areas, the land mask and great-circle distance.

Coordinates are geographic: longitude in [-180, 180), latitude in [-90, 90],
in degrees. Areas are in square kilometres and distances in kilometres along
the surface. Nothing here is measured in screen pixels.
"""

from dataclasses import dataclass

import numpy as np

from model.config import CELL_DEGREES, EARTH_RADIUS_KM, SUBCELL_DEGREES, TEACHING_GRID_DEGREES, WORLD

SPHERE_AREA_KM2 = 4 * np.pi * EARTH_RADIUS_KM ** 2


def cell_area_km2(lat_south, lat_north, lon_span_degrees):
    """Area of a cell bounded by two latitudes and a span of longitude: R^2 * dlon * (sin n - sin s)."""
    return (EARTH_RADIUS_KM ** 2 * np.radians(lon_span_degrees)
            * (np.sin(np.radians(lat_north)) - np.sin(np.radians(lat_south))))


def great_circle_km(lat1, lon1, lat2, lon2):
    """Distance along the surface between two points (haversine). Longitude wraps by itself."""
    phi1, phi2 = np.radians(lat1), np.radians(lat2)
    dphi = phi2 - phi1
    dlam = np.radians(np.asarray(lon2) - np.asarray(lon1))
    a = np.sin(dphi / 2) ** 2 + np.cos(phi1) * np.cos(phi2) * np.sin(dlam / 2) ** 2
    return 2 * EARTH_RADIUS_KM * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


def wrap_longitude(lon):
    """Bring a longitude into [-180, 180)."""
    return (np.asarray(lon, dtype=float) + 180) % 360 - 180


def inside_polygon(polygon, lon, lat):
    """Even-odd test for points in a polygon given as [[lon, lat], ...], with edges straight in longitude and
    latitude. No polygon crosses the date line."""
    lon, lat = np.asarray(lon, dtype=float), np.asarray(lat, dtype=float)
    inside = np.zeros(np.broadcast(lon, lat).shape, dtype=bool)
    for (x1, y1), (x2, y2) in zip(polygon, polygon[1:] + polygon[:1]):
        if y1 == y2:
            continue
        crosses = (y1 > lat) != (y2 > lat)
        with np.errstate(invalid='ignore'):
            at = (x2 - x1) * (lat - y1) / (y2 - y1) + x1
        inside ^= crosses & (lon < at)
    return inside


def _one_degree_mask():
    """Land on one-degree squares, south to north and west to east, and the landmass each square belongs to.

    The coastlines in world.json are polygons with straight edges, some of
    them slanted. Land is defined once, here: a one-degree square is land
    when its centre lies inside a coastline. Everything else in the model
    (stations, cell areas, the points the field is averaged over) reads this
    mask, so no two parts of it can disagree about where the coast is. The
    mask differs from the drawn outline by less than a degree, and by under
    half a percent in area (checked in validate.py).
    """
    lat = np.arange(-89.5, 90, 1.0)
    lon = np.arange(-179.5, 180, 1.0)
    region = np.full((len(lat), len(lon)), -1)
    for number, each in enumerate(WORLD['regions']):
        region[inside_polygon(each['polygon'], lon[None, :], lat[:, None]) & (region < 0)] = number
    area = cell_area_km2(lat - 0.5, lat + 0.5, 1.0)[:, None] * np.ones((1, 360))
    return region >= 0, area, region


_LAND_1DEG, _AREA_1DEG, _REGION_1DEG = _one_degree_mask()


def _square_of(lon, lat):
    """Row and column of the one-degree square holding each point (west and south edges belong)."""
    row = np.clip(np.floor(np.asarray(lat, dtype=float) + 90), 0, 179).astype(int)
    column = np.floor(wrap_longitude(lon) + 180).astype(int) % 360
    return row, column


def is_land(lon, lat):
    """True where a point lies on one of the four landmasses."""
    lon, lat = np.broadcast_arrays(np.asarray(lon, dtype=float), np.asarray(lat, dtype=float))
    return _LAND_1DEG[_square_of(lon, lat)]


def region_of(lon, lat):
    """Id of the landmass a point is on, or None at sea."""
    number = int(_REGION_1DEG[_square_of(lon, lat)])
    return WORLD['regions'][number]['id'] if number >= 0 else None




def land_area_km2(lat_south, lat_north, lon_west, lon_east):
    """Land area inside a cell with whole-degree edges. lon_east may exceed 180: the cell wraps."""
    rows = slice(int(round(lat_south + 90)), int(round(lat_north + 90)))
    columns = np.arange(int(round(lon_west + 180)), int(round(lon_east + 180))) % 360
    return float((_LAND_1DEG[rows][:, columns] * _AREA_1DEG[rows][:, columns]).sum())


def region_land_km2():
    """Land area of each landmass, in the order of world.json."""
    return [float((_AREA_1DEG * (_REGION_1DEG == number)).sum()) for number in range(len(WORLD['regions']))]


def region_land_in_cells(lat_south, lat_north, lon_west, lon_east):
    """Land area of each landmass inside each cell with whole-degree edges: cells x landmasses, km2."""
    out = np.zeros((len(lat_south), len(WORLD['regions'])))
    for cell, (south, north, west, east) in enumerate(zip(lat_south, lat_north, lon_west, lon_east)):
        rows = slice(int(round(south + 90)), int(round(north + 90)))
        columns = np.arange(int(round(west + 180)), int(round(east + 180))) % 360
        region, area = _REGION_1DEG[rows][:, columns], _AREA_1DEG[rows][:, columns]
        for number in range(out.shape[1]):
            out[cell, number] = (area * (region == number)).sum()
    return out


class CellAverage:
    """Weights that average the points inside each cell into one value per cell.

    `weights` is cells x points-per-cell, each row summing to one, or to zero
    where the cell has none of the surface in question. The points of a cell
    sit together in the point arrays, so `average @ values` (values being
    points x anything) is a weighted sum within each block of points.
    """

    def __init__(self, weights):
        self.weights = weights

    @property
    def has(self):
        return self.weights.sum(axis=1) > 0

    def __matmul__(self, values):
        values = np.asarray(values)
        cells, per_cell = self.weights.shape
        return np.einsum('ck,ck...->c...', self.weights, values.reshape(cells, per_cell, *values.shape[1:]))


@dataclass(frozen=True)
class Grid:
    """The analysis grid and, inside each cell, the points the climate field is averaged over."""
    degrees: float
    lat_south: np.ndarray
    lat_north: np.ndarray
    lon_west: np.ndarray
    lon_east: np.ndarray
    area: np.ndarray           # km2
    land_area: np.ndarray      # km2
    ocean_area: np.ndarray     # km2
    # Area-weighted centre of the cell's land and of its ocean (NaN where it has none).
    land_lat: np.ndarray
    land_lon: np.ndarray
    ocean_lat: np.ndarray
    ocean_lon: np.ndarray
    # The points inside the cells (one per one-degree square, cell by cell), and the weights that
    # average them into each cell's land part and ocean part.
    point_lat: np.ndarray
    point_lon: np.ndarray
    point_is_land: np.ndarray
    land_average: CellAverage
    ocean_average: CellAverage

    @property
    def n_cells(self):
        return len(self.area)

    @property
    def land_fraction(self):
        return self.land_area / self.area

    @property
    def ocean_fraction(self):
        return self.ocean_area / self.area

    def cell_of(self, lat, lon):
        """Index of the cell holding a point. A cell holds its west and south edges, not its east and north."""
        n_lon = int(round(360 / self.degrees))
        n_lat = int(round(180 / self.degrees))
        row = np.clip(np.floor((np.asarray(lat) + 90) / self.degrees), 0, n_lat - 1).astype(int)
        column = np.floor((wrap_longitude(lon) + 180) / self.degrees).astype(int) % n_lon
        return row * n_lon + column


def build_grid(degrees=CELL_DEGREES, sub=SUBCELL_DEGREES):
    n_lat, n_lon = int(round(180 / degrees)), int(round(360 / degrees))
    south = np.repeat(-90 + degrees * np.arange(n_lat), n_lon).astype(float)
    west = np.tile(-180 + degrees * np.arange(n_lon), n_lat).astype(float)
    north, east = south + degrees, west + degrees
    area = cell_area_km2(south, north, degrees)
    land_area = np.array([land_area_km2(s, n, w, e) for s, n, w, e in zip(south, north, west, east)])
    # Clear the rounding left over in cells that are all land or all ocean.
    land_area = np.where(np.isclose(land_area, area), area, land_area)
    ocean_area = area - land_area

    per_side = int(round(degrees / sub))
    offsets = (np.arange(per_side) + 0.5) * sub
    point_lat = (south[:, None, None] + offsets[None, :, None] + np.zeros((1, 1, per_side))).reshape(-1)
    point_lon = (west[:, None, None] + offsets[None, None, :] + np.zeros((1, per_side, 1))).reshape(-1)
    point_area = cell_area_km2(point_lat - sub / 2, point_lat + sub / 2, sub)
    point_is_land = is_land(point_lon, point_lat)

    def averaging(select):
        weights = np.where(select, point_area, 0.0).reshape(len(area), per_side * per_side)
        totals = weights.sum(axis=1, keepdims=True)
        with np.errstate(invalid='ignore', divide='ignore'):
            return CellAverage(np.where(totals > 0, weights / totals, 0.0))

    land_average, ocean_average = averaging(point_is_land), averaging(~point_is_land)

    def centre(average):
        return np.where(average.has, average @ point_lat, np.nan), np.where(average.has, average @ point_lon, np.nan)

    land_lat, land_lon = centre(land_average)
    ocean_lat, ocean_lon = centre(ocean_average)
    return Grid(degrees, south, north, west, east, area, land_area, ocean_area, land_lat, land_lon,
                ocean_lat, ocean_lon, point_lat, point_lon, point_is_land, land_average, ocean_average)


def teaching_cells(shift=0, degrees=TEACHING_GRID_DEGREES):
    """The coarse grid of the weighting and grid-shift figures, moved east by `shift` whole degrees.

    Returns a list of cells as dicts with their edges, their area and the
    land area inside them. Columns wrap around the date line.
    """
    cells = []
    for lat_south in range(-90, 90, degrees):
        for column in range(360 // degrees):
            lon_west = -180 + shift + column * degrees
            cells.append({
                'latSouth': lat_south, 'latNorth': lat_south + degrees,
                'lonWest': lon_west, 'lonEast': lon_west + degrees,
                'areaKm2': float(cell_area_km2(lat_south, lat_south + degrees, degrees)),
                'landAreaKm2': land_area_km2(lat_south, lat_south + degrees, lon_west, lon_west + degrees),
            })
    return cells


def teaching_cell_index(lat, lon, shift=0, degrees=TEACHING_GRID_DEGREES):
    """Index into teaching_cells(shift) of the cell holding each point (half-open: west and south edges belong)."""
    n_lon = 360 // degrees
    row = np.clip(np.floor((np.asarray(lat, dtype=float) + 90) / degrees), 0, 180 // degrees - 1).astype(int)
    column = np.floor(((np.asarray(lon, dtype=float) - (-180 + shift)) % 360) / degrees).astype(int) % n_lon
    return row * n_lon + column


TOTAL_LAND_KM2 = float((_LAND_1DEG * _AREA_1DEG).sum())
