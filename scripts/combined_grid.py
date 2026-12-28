"""Put the land grid and the ocean grid together into one.

Both are on the same 5x5 degree boxes. A box on a coast has a land value and a
sea value; most boxes have only one of the two.
"""

import numpy as np

from scripts.ghcn_grid import land_area_weights
from scripts.ocean_grid import ocean_area_weights


def blend_land_and_ocean(land, ocean):
    """One value per box and month from the land and the ocean anomalies (months x boxes).

    Where a box has both, each counts by how much of the box it covers: the
    land value by the box's land area, the sea value by its ocean area. Where
    a box has only one, that one stands for the whole box. A box with neither
    stays empty, and so does a box whose only reading is from a station on
    land too small to be on the land mask, as in the land series.
    """
    land_weight = np.where(np.isfinite(land), land_area_weights(), 0.0)
    ocean_weight = np.where(np.isfinite(ocean), ocean_area_weights(), 0.0)
    total = land_weight + ocean_weight
    with np.errstate(invalid='ignore', divide='ignore'):
        blended = (land_weight * np.nan_to_num(land) + ocean_weight * np.nan_to_num(ocean)) / total
    return np.where(total > 0, blended, np.nan)


def box_area_weights():
    """Relative area of every grid box on the sphere: its land and its ocean together."""
    return land_area_weights() + ocean_area_weights()
