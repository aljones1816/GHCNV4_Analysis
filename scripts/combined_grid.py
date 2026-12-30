"""Put the land grid and the ocean grid together into one.

Both are on the same 5x5 degree boxes. A box on a coast has a land value and a
sea value; most boxes have only one of the two.
"""

from scripts.ghcn_grid import land_area_weights
from scripts.ocean_grid import ocean_area_weights
from scripts.regions import blend_by_area


def blend_land_and_ocean(land, ocean):
    """One value per box and month from the land and the ocean anomalies (months x boxes).

    Where a box has both, each counts by how much of the box it covers: the
    land value by the box's land area, the sea value by its ocean area. Where
    a box has only one, that one stands for the whole box. A box with neither
    stays empty, and so does a box whose only reading is from a station on
    land too small to be on the land mask, as in the land series.
    """
    return blend_by_area(land, ocean, land_area_weights(), ocean_area_weights())


def box_area_weights():
    """Relative area of every grid box on the sphere: its land and its ocean together."""
    return land_area_weights() + ocean_area_weights()
