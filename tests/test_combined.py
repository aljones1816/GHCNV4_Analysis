"""Checks on putting the land and the ocean together, on small made-up grids.

Run with: python3 -m unittest discover tests
"""

import unittest

import numpy as np

from scripts.combined_grid import blend_land_and_ocean, box_area_weights
from scripts.ghcn_grid import N_CELLS, cell_index, land_area_weights
from scripts.ocean_grid import ocean_area_weights
from scripts.regions import COMBINED_REGIONS, region_parts, regional_mean


class Blending(unittest.TestCase):
    def setUp(self):
        self.land_area = land_area_weights()
        self.ocean_area = ocean_area_weights()
        # A coastal box: the one with the most even split between land and sea.
        share = self.land_area / (self.land_area + self.ocean_area)
        self.coast = int(np.argmin(np.abs(share - 0.5)))
        self.land = np.full((1, N_CELLS), np.nan)
        self.ocean = np.full((1, N_CELLS), np.nan)

    def test_a_coastal_box_weighs_land_and_sea_by_their_share_of_it(self):
        self.land[0, self.coast] = 2.0
        self.ocean[0, self.coast] = 0.0
        blended = blend_land_and_ocean(self.land, self.ocean)
        land_share = self.land_area[self.coast] / (self.land_area[self.coast] + self.ocean_area[self.coast])
        self.assertGreater(land_share, 0.3)
        self.assertLess(land_share, 0.7)
        self.assertAlmostEqual(blended[0, self.coast], 2.0 * land_share)

    def test_a_box_with_one_of_the_two_takes_that_one(self):
        self.land[0, self.coast] = 2.0
        self.assertAlmostEqual(blend_land_and_ocean(self.land, self.ocean)[0, self.coast], 2.0)
        self.land[0, self.coast] = np.nan
        self.ocean[0, self.coast] = -1.0
        self.assertAlmostEqual(blend_land_and_ocean(self.land, self.ocean)[0, self.coast], -1.0)

    def test_a_box_with_neither_stays_empty(self):
        self.assertFalse(np.isfinite(blend_land_and_ocean(self.land, self.ocean)).any())

    def test_a_station_where_the_mask_has_no_land_counts_for_nothing(self):
        mid_pacific = int(cell_index(np.array([2.5]), np.array([-142.5]))[0])
        self.assertEqual(self.land_area[mid_pacific], 0.0)
        self.land[0, mid_pacific] = 9.0
        self.assertTrue(np.isnan(blend_land_and_ocean(self.land, self.ocean)[0, mid_pacific]))
        self.ocean[0, mid_pacific] = 1.0
        self.assertAlmostEqual(blend_land_and_ocean(self.land, self.ocean)[0, mid_pacific], 1.0)


class GlobalMean(unittest.TestCase):
    def test_land_and_ocean_count_by_area(self):
        # Every box of land reads +2 and every box of sea reads +1.
        land = np.where(land_area_weights() > 0, 2.0, np.nan)[None, :].repeat(12, axis=0)
        ocean = np.where(ocean_area_weights() > 0, 1.0, np.nan)[None, :].repeat(12, axis=0)
        blended = blend_land_and_ocean(land, ocean)
        mean = regional_mean(blended, region_parts(COMBINED_REGIONS[0], box_area_weights()))
        land_share = land_area_weights().sum() / box_area_weights().sum()
        self.assertAlmostEqual(mean[0], 1.0 + land_share)
        self.assertGreater(land_share, 0.25)
        self.assertLess(land_share, 0.33)


if __name__ == '__main__':
    unittest.main()
