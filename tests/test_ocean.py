"""Checks on the sea surface side, on small made-up files where the right answer is known.

Run with: python3 -m unittest discover tests
"""

import os
import tempfile
import unittest

import netCDF4
import numpy as np

from scripts import ocean_grid
from scripts.ghcn_grid import (GRID_SIZE, N_CELLS, cell_centres, cell_index, grid_release, land_area_weights,
                               station_anomalies)
from scripts.ocean_grid import ocean_area_weights, read_hadsst, read_hadsst_counts, read_hadsst_pair, read_icoads
from scripts.periods import FIRST_YEAR
from scripts.regions import OCEAN_REGIONS, Region, observations_per_year, region_parts, regional_mean

LAST_YEAR = 2000
N_MONTHS = (LAST_YEAR - FIRST_YEAR + 1) * 12
# A corner of the real 2-degree grid, north to south and counted east from Greenwich as in the ICOADS files.
BOX_LAT = np.array([13.0, 11.0, -29.0])
BOX_LON = np.array([201.0, 207.0, 357.0])


PATHS = {
    'ALL_INSTRUMENTS_PATH': 'enh.nc', 'SHIPS_ONLY_PATH': 'std.nc', 'HADSST_PATH': 'hadsst.nc',
    'HADSST_UNADJUSTED_PATH': 'hadsst_unadjusted.nc', 'HADSST_COUNTS_PATH': 'hadsst_observations.nc',
}
HAD_LAT = np.arange(87.5, -90, -5.0)        # north to south, to show the order does not matter
HAD_LON = np.arange(-177.5, 180, 5.0)
TASMAN = (-42.5, 147.5)
ICELAND = (62.5, -17.5)


def write_met_office(path, variable, cells):
    """A small file laid out like the Met Office's 5-degree ones.

    cells is {(month of 1900 counted from 0, (lat, lon)): value}. December
    1899 is written too, full of nines, and has to be skipped by the reader.
    """
    with netCDF4.Dataset(path, 'w') as file:
        file.createDimension('time', None)
        file.createDimension('latitude', len(HAD_LAT))
        file.createDimension('longitude', len(HAD_LON))
        time = file.createVariable('time', 'f8', ('time',))
        time.units = 'days since 1850-01-01T00:00:00Z'
        file.createVariable('latitude', 'f8', ('latitude',))[:] = HAD_LAT
        file.createVariable('longitude', 'f8', ('longitude',))[:] = HAD_LON
        field = file.createVariable(variable, 'f8', ('time', 'latitude', 'longitude'), fill_value=-1e30)
        # Mid-month, as in the real file.
        time[:] = [(np.datetime64(day) - np.datetime64('1850-01-01')) / np.timedelta64(1, 'D')
                   for day in ('1899-12-16', '1900-01-16', '1900-02-15')]
        values = np.ma.masked_all((3, len(HAD_LAT), len(HAD_LON)))
        values[0, :, :] = 9.0
        for (month, (lat, lon)), value in cells.items():
            values[month + 1, list(HAD_LAT).index(lat), list(HAD_LON).index(lon)] = value
        field[:] = values


def write_icoads(path, values):
    """A small file laid out like NOAA's: sst(time, lat, lon) in deg C, monthly from 1899."""
    with netCDF4.Dataset(path, 'w', format='NETCDF3_CLASSIC') as file:
        file.createDimension('time', None)
        file.createDimension('lat', len(BOX_LAT))
        file.createDimension('lon', len(BOX_LON))
        time = file.createVariable('time', 'f8', ('time',))
        time.units = 'days since 1800-1-1 00:00:0.0'
        file.createVariable('lat', 'f4', ('lat',))[:] = BOX_LAT
        file.createVariable('lon', 'f4', ('lon',))[:] = BOX_LON
        sst = file.createVariable('sst', 'f4', ('time', 'lat', 'lon'), fill_value=32766.0)
        # One year before FIRST_YEAR, which the reader has to skip.
        dates = [np.datetime64(f'{year}-{month:02d}-01')
                 for year in range(FIRST_YEAR - 1, LAST_YEAR + 1) for month in range(1, 13)]
        time[:] = [(date - np.datetime64('1800-01-01')) / np.timedelta64(1, 'D') for date in dates]
        early = np.full((12, len(BOX_LAT), len(BOX_LON)), 99.0)
        sst[:] = np.ma.masked_invalid(np.concatenate([early, values]))


def box_values(reading):
    """months x lat x lon from reading(year, month, lat index, lon index) -> value or None."""
    values = np.full((N_MONTHS, len(BOX_LAT), len(BOX_LON)), np.nan)
    for index in range(N_MONTHS):
        for i in range(len(BOX_LAT)):
            for j in range(len(BOX_LON)):
                value = reading(FIRST_YEAR + index // 12, index % 12, i, j)
                if value is not None:
                    values[index, i, j] = value
    return values


class InFolder(unittest.TestCase):
    """Point the readers at files in a temporary folder."""

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.saved = {name: getattr(ocean_grid, name) for name in PATHS}
        for name, file_name in PATHS.items():
            setattr(ocean_grid, name, os.path.join(self.folder.name, file_name))
        self.addCleanup(self.restore)

    def restore(self):
        for name, path in self.saved.items():
            setattr(ocean_grid, name, path)


class ReadingTheBoxAverages(InFolder):
    def test_each_box_becomes_a_station_with_its_values_and_position(self):
        # Only two boxes ever report: one all century, one for a single month.
        def reading(year, month, i, j):
            if (i, j) == (0, 0):
                return 20.0 + month
            if (i, j) == (2, 2) and (year, month) == (1950, 6):
                return 15.5
            return None
        write_icoads(ocean_grid.ALL_INSTRUMENTS_PATH, box_values(reading))
        write_icoads(ocean_grid.SHIPS_ONLY_PATH, box_values(lambda *_: None))
        release = read_icoads(LAST_YEAR)

        self.assertEqual(list(release.station_ids), ['13N159W', '29S003W'])
        np.testing.assert_allclose(release.lat, [13.0, -29.0])
        np.testing.assert_allclose(release.lon, [-159.0, -3.0], err_msg='longitude runs from -180 to 180')
        self.assertEqual(release.year.min(), FIRST_YEAR, 'years before the first year are skipped')
        first = release.values[(release.station == 0) & (release.year == 1900)][0]
        np.testing.assert_allclose(first, 20.0 + np.arange(12))
        lone = release.values[release.station == 1]
        self.assertEqual(lone.shape[0], 1, 'a box has a row only for the years it reported')
        self.assertAlmostEqual(lone[0, 6], 15.5)
        self.assertEqual(int(np.isfinite(lone).sum()), 1)
        self.assertEqual(release.filled, 0)

    def test_a_gap_in_the_all_instruments_file_is_filled_from_ships_only(self):
        gap = (1995, 3)
        both = lambda year, month, i, j: 10.0 if (i, j) == (0, 0) else None
        write_icoads(ocean_grid.ALL_INSTRUMENTS_PATH,
                     box_values(lambda y, m, i, j: None if (y, m) == gap else both(y, m, i, j)))
        # Where both files have a value they differ, and the all-instruments one is kept.
        write_icoads(ocean_grid.SHIPS_ONLY_PATH,
                     box_values(lambda y, m, i, j: 12.0 if (i, j) == (0, 0) else None))
        release = read_icoads(LAST_YEAR)
        row = release.values[release.year == 1995][0]
        self.assertAlmostEqual(row[3], 12.0)
        self.assertAlmostEqual(row[4], 10.0)
        self.assertEqual(release.filled, 1)


class TheSameStepsAsOnLand(InFolder):
    def test_boxes_with_different_climates_give_back_a_known_trend(self):
        # Warm and cool water, strong and weak seasons, all warming at 0.01 deg C a year.
        def reading(year, month, i, j):
            return (5.0 + 8 * i + 3 * j) + (2 + i) * np.sin(month) + 0.01 * (year - 1900)
        write_icoads(ocean_grid.ALL_INSTRUMENTS_PATH, box_values(reading))
        write_icoads(ocean_grid.SHIPS_ONLY_PATH, box_values(lambda *_: None))

        release = read_icoads(LAST_YEAR)
        grid = grid_release(release, station_anomalies(release), LAST_YEAR)
        monthly = regional_mean(grid.anomalies, region_parts(OCEAN_REGIONS[0], ocean_area_weights()))
        annual = monthly.reshape(-1, 12).mean(axis=1)
        slope = np.polyfit(np.arange(FIRST_YEAR, LAST_YEAR + 1), annual, 1)[0]
        self.assertAlmostEqual(slope, 0.01, places=6)
        self.assertEqual(grid.n_stations, 9)

    def test_small_boxes_are_averaged_into_the_5_degree_box_they_sit_in(self):
        # 11N and 13N at 201E share one 5-degree box (10-15N, 160-155W); 207E is in the next box east.
        def reading(year, month, i, j):
            if i == 2:
                return None
            step = {(0, 0): 1.0, (1, 0): 3.0}.get((i, j), -4.0)
            return 10.0 if year <= 1990 else 10.0 + step
        write_icoads(ocean_grid.ALL_INSTRUMENTS_PATH, box_values(reading))
        write_icoads(ocean_grid.SHIPS_ONLY_PATH, box_values(lambda *_: None))
        release = read_icoads(LAST_YEAR)
        grid = grid_release(release, station_anomalies(release), LAST_YEAR)
        west, east = cell_index(np.array([12.5, 12.5]), np.array([-157.5, -152.5]))
        self.assertAlmostEqual(grid.anomalies[-1, west], 2.0)
        self.assertAlmostEqual(grid.anomalies[-1, east], -4.0)


class OceanWeights(unittest.TestCase):
    def test_land_and_ocean_share_out_each_box(self):
        lat, _ = cell_centres()
        half = GRID_SIZE / 2
        area = np.sin(np.radians(lat + half)) - np.sin(np.radians(lat - half))
        ocean = ocean_area_weights()
        np.testing.assert_allclose(ocean + land_area_weights(), area)
        self.assertTrue((ocean >= 0).all())
        mid_pacific, sahara = cell_index(np.array([2.5, 22.5]), np.array([-142.5, 12.5]))
        self.assertAlmostEqual(ocean[mid_pacific], area[mid_pacific])
        self.assertEqual(ocean[sahara], 0.0, 'a box that is all land counts for nothing')

    def test_ocean_boxes_are_weighted_by_ocean_area(self):
        boxes = cell_index(np.array([42.5, 47.5]), np.array([-32.5, -32.5]))
        weights = np.zeros(N_CELLS)
        weights[boxes] = [3.0, 1.0]
        anomalies = np.full((12, N_CELLS), np.nan)
        anomalies[:, boxes] = [2.0, -2.0]
        mean = regional_mean(anomalies, region_parts(Region('ocean_nh', 'North', south=0), weights))
        self.assertAlmostEqual(mean[0], (3 * 2 - 2) / 4)


class ReadingTheMetOfficeGrids(InFolder):
    def test_values_land_in_the_right_box_and_month(self):
        write_met_office(ocean_grid.HADSST_PATH, 'tos', {(0, TASMAN): 0.25, (1, ICELAND): -0.5})
        anomalies = read_hadsst(1900)

        self.assertEqual(anomalies.shape, (12, N_CELLS))
        tasman, iceland = cell_index(np.array([TASMAN[0], ICELAND[0]]), np.array([TASMAN[1], ICELAND[1]]))
        self.assertAlmostEqual(anomalies[0, tasman], 0.25)
        self.assertAlmostEqual(anomalies[1, iceland], -0.5)
        self.assertEqual(int(np.isfinite(anomalies).sum()), 2)

    def test_the_pair_keeps_only_the_boxes_and_months_both_files_have(self):
        write_met_office(ocean_grid.HADSST_UNADJUSTED_PATH, 'tos',
                         {(0, TASMAN): 0.1, (1, TASMAN): 0.2, (1, ICELAND): -0.5})
        write_met_office(ocean_grid.HADSST_PATH, 'tos', {(0, TASMAN): 0.4, (1, ICELAND): -0.3})
        unadjusted, adjusted = read_hadsst_pair(1900)

        tasman, iceland = cell_index(np.array([TASMAN[0], ICELAND[0]]), np.array([TASMAN[1], ICELAND[1]]))
        self.assertTrue(np.array_equal(np.isfinite(unadjusted), np.isfinite(adjusted)), 'the two cover the same boxes')
        self.assertTrue(np.isnan(unadjusted[1, tasman]), 'a value with no adjusted counterpart is left out')
        self.assertAlmostEqual(adjusted[0, tasman] - unadjusted[0, tasman], 0.3)
        self.assertAlmostEqual(adjusted[1, iceland] - unadjusted[1, iceland], 0.2)
        self.assertAlmostEqual(read_hadsst(1900, 'unadjusted')[1, tasman], 0.2, msg='read alone, the file is whole')

    def test_observations_are_counted_by_region_and_year(self):
        write_met_office(ocean_grid.HADSST_COUNTS_PATH, 'numobs', {(0, TASMAN): 40, (1, TASMAN): 2, (1, ICELAND): 7})
        counts = read_hadsst_counts(1900)

        weights = ocean_area_weights()
        south = Region('south', 'South', north=0)
        self.assertEqual(float(counts.sum()), 49, 'a box with no observations counts as none')
        self.assertEqual(list(observations_per_year(counts, region_parts(OCEAN_REGIONS[0], weights))), [49])
        self.assertEqual(list(observations_per_year(counts, region_parts(south, weights))), [42])


if __name__ == '__main__':
    unittest.main()
