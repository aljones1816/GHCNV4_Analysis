"""The planet's surface: where the land is, how high it is, and how much of each grid box it fills.

Simple World is a sphere. Its map is a plain latitude-longitude chart, on
which the landmasses are polygons with straight sides; areas and distances
are always worked out on the sphere, never on the chart.
"""

import numpy as np

from scripts.ghcn_grid import cell_areas, cell_centres, cell_index
from simpleworld.config import LANDMASSES, RADIUS_KM


def inside(polygon, lat, lon):
    """True for each point inside a polygon of (lon, lat) corners, by counting crossings of a line drawn east."""
    lat, lon = np.asarray(lat, float), np.asarray(lon, float)
    hit = np.zeros(lat.shape, dtype=bool)
    corners = list(polygon)
    for (x1, y1), (x2, y2) in zip(corners, corners[1:] + corners[:1]):
        if y1 == y2:
            continue
        crosses = (y1 > lat) != (y2 > lat)
        with np.errstate(invalid='ignore', divide='ignore'):
            at = x1 + (lat - y1) * (x2 - x1) / (y2 - y1)
        hit ^= crosses & (lon < at)
    return hit


def landmass_index(lat, lon):
    """Which landmass each point is on (its position in LANDMASSES), or -1 at sea."""
    lat, lon = np.asarray(lat, float), np.asarray(lon, float)
    found = np.full(lat.shape, -1)
    for index, land in enumerate(LANDMASSES):
        found = np.where((found < 0) & inside(land['polygon'], lat, lon), index, found)
    return found


def is_land(lat, lon):
    return landmass_index(lat, lon) >= 0


def elevation(lat, lon):
    """Height of the ground in m: each landmass's base level plus its highlands; 0 at sea."""
    lat, lon = np.asarray(lat, float), np.asarray(lon, float)
    which = landmass_index(lat, lon)
    height = np.zeros(lat.shape)
    for index, land in enumerate(LANDMASSES):
        here = which == index
        ground = np.full(lat.shape, float(land['base_m']))
        for bump in land['highlands']:
            ground += bump['height_m'] * np.exp(-((lon - bump['lon']) / bump['lon_radius']) ** 2
                                                - ((lat - bump['lat']) / bump['lat_radius']) ** 2)
        height = np.where(here, ground, height)
    return height


def distance_km(lat1, lon1, lat2, lon2):
    """Distance over the sphere between points given in degrees (the haversine formula)."""
    lat1, lon1, lat2, lon2 = (np.radians(np.asarray(value, dtype=float)) for value in (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return RADIUS_KM * 2 * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


class Grid:
    """The reconstruction's grid, and the finer grid inside it on which the known answer is worked out.

    Boxes run south to north and west to east, as in scripts/ghcn_grid. A
    fine box is land if its centre is; a box's land fraction is the share of
    its area in fine boxes that are land.
    """

    def __init__(self, size, fine):
        if size % fine or 180 % size:
            raise ValueError('The fine grid has to divide the grid, and the grid the sphere')
        self.size, self.fine = size, fine
        self.lat, self.lon = cell_centres(size)
        self.area = cell_areas(size)
        self.n = len(self.lat)

        self.fine_lat, self.fine_lon = cell_centres(fine)
        self.fine_area = cell_areas(fine)
        self.fine_landmass = landmass_index(self.fine_lat, self.fine_lon)
        self.fine_land = self.fine_landmass >= 0
        self.fine_elevation = elevation(self.fine_lat, self.fine_lon)
        self.fine_cell = cell_index(self.fine_lat, self.fine_lon, size)

        land = np.bincount(self.fine_cell, weights=self.fine_area * self.fine_land, minlength=self.n)
        self.land_fraction = land / np.bincount(self.fine_cell, weights=self.fine_area, minlength=self.n)
        self.land_area = self.area * self.land_fraction
        self.ocean_area = self.area * (1 - self.land_fraction)

    def landmass_area(self, index):
        """Area of one landmass in each box, in the same units as `area`."""
        part = np.bincount(self.fine_cell, weights=self.fine_area * (self.fine_landmass == index), minlength=self.n)
        return self.area * part / np.bincount(self.fine_cell, weights=self.fine_area, minlength=self.n)

    def average_fine(self, values, where):
        """Area-weighted mean of fine-grid values (time x fine boxes) over the fine boxes of each box where `where` is true.

        Returns time x boxes, NaN for a box with no such fine box.
        """
        weight = self.fine_area * where
        total = np.bincount(self.fine_cell, weights=weight, minlength=self.n)
        share = np.zeros((len(weight), self.n), dtype=values.dtype)
        share[np.arange(len(weight)), self.fine_cell] = weight / np.where(total > 0, total, 1)[self.fine_cell]
        means = values @ share
        return np.where(total > 0, means, np.nan)
