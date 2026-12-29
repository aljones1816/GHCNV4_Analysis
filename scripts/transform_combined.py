"""Build the land-and-ocean series from the land result and the ocean result.

Nothing new is read here. The land boxes and the ocean boxes that the other
two transforms made are blended box by box, and the blended boxes go through
the same last step: an average weighted by area, one hemisphere at a time.
"""

import os

import numpy as np
import pandas as pd

from scripts.combined_grid import blend_land_and_ocean, box_area_weights
from scripts.periods import FIRST_YEAR
from scripts.regions import COMBINED_REGIONS, RegionalSeries, add_regions, annual_grid


def transform_combined_data(kind, land, ocean):
    """kind is 'raw', 'adjusted' or 'recon'; land and ocean are the RegionalSeries to join."""
    gridded = blend_land_and_ocean(land.grid, ocean.grid)
    # A month is published once both the land and the ocean have published it.
    last_month = min(land.last_month, ocean.last_month)
    gridded[last_month + 1:] = np.nan

    result = RegionalSeries(
        kind=kind,
        version=f'{land.version} and {ocean.version}',
        last_month=last_month,
        weights=box_area_weights(),
        annual_grid=annual_grid(gridded),
    )
    add_regions(result, COMBINED_REGIONS, gridded)

    n_months = last_month + 1
    frame = pd.DataFrame({
        'year': FIRST_YEAR + np.arange(n_months) // 12,
        'month': np.arange(n_months) % 12 + 1,
        **{region.id: np.round(result.monthly[region.id][:n_months], 4) for region in COMBINED_REGIONS},
    })
    frame.to_csv(os.path.join('data', 'clean', f'combined_{kind}_monthly_clean.csv'), index=False)
    return result
