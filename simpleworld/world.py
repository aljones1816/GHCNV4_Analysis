"""Build one Simple World from its configuration: the planet, its temperature, and what was measured of it."""

from dataclasses import dataclass

import numpy as np

from simpleworld.climate import Climate
from simpleworld.config import fingerprint
from simpleworld.geography import Grid
from simpleworld.network import OceanReadings, Stations, build_ocean, build_stations


@dataclass
class World:
    config: dict
    fingerprint: str
    grid: Grid
    climate: Climate
    # The known answer: the true mean temperature of the land and of the sea in every grid box
    # and month (months x boxes, NaN for a box with none of that surface), and the two climatologies (12 x boxes).
    land_c: np.ndarray
    ocean_c: np.ndarray
    land_climatology_c: np.ndarray
    ocean_climatology_c: np.ndarray
    stations: Stations
    ocean: OceanReadings

    @property
    def years(self):
        return self.config['years']


def build(config):
    """Everything about a world, worked out from its configuration alone. The same configuration gives the same world."""
    grid = Grid(config['grid_deg'], config['fine_deg'])
    climate = Climate(config)
    months = config['years'] * 12
    month_of_year = np.arange(months) % 12

    # The temperature field on the fine grid, a few thousand boxes at a time to keep memory down.
    fine_climatology = climate.climatology(grid.fine_lat, grid.fine_lon, grid.fine_land, grid.fine_elevation)
    fine_departure = np.empty((months, len(grid.fine_lat)), dtype=np.float32)
    for start in range(0, len(grid.fine_lat), 3000):
        part = slice(start, start + 3000)
        fine_departure[:, part] = climate.departure(grid.fine_lat[part], grid.fine_lon[part], grid.fine_land[part])

    def box_means(where):
        climatology = grid.average_fine(fine_climatology.T, where)
        return climatology[month_of_year] + grid.average_fine(fine_departure, where), climatology

    land_c, land_climatology = box_means(grid.fine_land)
    ocean_c, ocean_climatology = box_means(~grid.fine_land)

    stations = build_stations(config, climate)
    ocean = build_ocean(config, grid, fine_climatology, fine_departure)
    return World(config=config, fingerprint=fingerprint(config), grid=grid, climate=climate,
                 land_c=land_c, ocean_c=ocean_c, land_climatology_c=land_climatology, ocean_climatology_c=ocean_climatology,
                 stations=stations, ocean=ocean)
