"""Checks that the averaging does what the method says, on small made-up inputs.

Run with: python3 -m unittest discover tests
"""

import os
import tempfile
import unittest

import numpy as np

from scripts import ghcn_grid
from scripts.ghcn_grid import N_CELLS, Release, cell_index, grid_release, read_release, station_anomalies
from scripts.periods import FIRST_YEAR
from scripts.regions import (REGIONS, Region, annual_grid, coverage_fraction, coverage_uncertainty,
                             region_parts, regional_mean)
from scripts.transform_ghcn import newest_reported_month

LAST_YEAR = 2000


def make_release(stations):
    """A Release from {(lat, lon): function(year, month) -> value or None}, 1900-2000."""
    ids = np.array([f'XX{i:09d}' for i in range(len(stations))])
    years = np.arange(FIRST_YEAR, LAST_YEAR + 1)
    station, year, values = [], [], []
    for index, reading in enumerate(stations.values()):
        for y in years:
            row = [reading(y, m) for m in range(12)]
            station.append(index)
            year.append(y)
            values.append([np.nan if value is None else value for value in row])
    return Release(
        station_ids=ids,
        lat=np.array([lat for lat, _ in stations], dtype=float),
        lon=np.array([lon for _, lon in stations], dtype=float),
        station=np.array(station),
        year=np.array(year),
        values=np.array(values, dtype=float),
        flagged=0,
    )


def record(station_id, year, values, flags=None):
    """One line of a GHCN-M v4 .dat file."""
    flags = flags or {}
    line = f'{station_id}{year}TAVG'
    for month, value in enumerate(values):
        line += f'{value:5d} {flags.get(month, " ")} '
    return line


class ReadingTheFile(unittest.TestCase):
    def test_values_missing_values_and_failed_quality_checks(self):
        with tempfile.TemporaryDirectory() as folder:
            release = os.path.join(folder, 'data', 'raw', 'qcu', 'ghcnm.v4.test')
            os.makedirs(release)
            with open(os.path.join(release, 'test.qcu.dat'), 'w') as dat:
                dat.write(record('AA000000001', 1961, [1234, -567, -9999] + [100] * 9, flags={3: 'W'}) + '\n')
                dat.write(record('BB000000002', 1962, [-4435] + [200] * 11, flags={0: 'S'}) + '\n')
            with open(os.path.join(release, 'test.qcu.inv'), 'w') as inv:
                inv.write('AA000000001  45.5000  -93.2500  250.0 SOMEWHERE\n')
                inv.write('BB000000002  -6.1000   35.7000 1100.0 ELSEWHERE\n')
            here = os.getcwd()
            os.chdir(folder)
            try:
                result = read_release('qcu')
            finally:
                os.chdir(here)

        self.assertEqual(list(result.station_ids), ['AA000000001', 'BB000000002'])
        self.assertEqual(list(result.year), [1961, 1962])
        self.assertAlmostEqual(result.values[0, 0], 12.34)
        self.assertAlmostEqual(result.values[0, 1], -5.67)
        self.assertTrue(np.isnan(result.values[0, 2]), 'the missing-value code is not a reading')
        self.assertTrue(np.isnan(result.values[0, 3]), 'a reading that failed quality control is dropped')
        self.assertTrue(np.isnan(result.values[1, 0]), 'a reading that failed quality control is dropped')
        self.assertAlmostEqual(result.values[1, 1], 2.0)
        self.assertEqual(result.flagged, 2)
        self.assertAlmostEqual(result.lat[1], -6.1)
        self.assertAlmostEqual(result.lon[0], -93.25)


class Anomalies(unittest.TestCase):
    def test_station_offsets_and_seasons_cancel(self):
        # Two stations with the same warming but very different climates.
        warming = lambda year: 0.02 * (year - 1975)
        release = make_release({
            (10.0, 10.0): lambda y, m: 25 + 3 * np.sin(m) + warming(y),
            (60.0, 10.0): lambda y, m: -5 + 15 * np.cos(m) + warming(y),
        })
        anomalies = station_anomalies(release)
        expected = warming(release.year)[:, None] - np.mean([warming(y) for y in range(1961, 1991)])
        np.testing.assert_allclose(anomalies, np.broadcast_to(expected, anomalies.shape), atol=1e-9)

    def test_station_needs_enough_baseline_years(self):
        enough = ghcn_grid.MIN_BASELINE_YEARS
        release = make_release({
            (10.0, 10.0): lambda y, m: 1.0 if 1961 <= y < 1961 + enough or y > 1990 else None,
            (20.0, 20.0): lambda y, m: 1.0 if 1961 <= y < 1961 + enough - 1 or y > 1990 else None,
        })
        anomalies = station_anomalies(release)
        self.assertTrue(np.isfinite(anomalies[release.station == 0]).any())
        self.assertFalse(np.isfinite(anomalies[release.station == 1]).any())


class Gridding(unittest.TestCase):
    def test_crowded_box_counts_once(self):
        # Three stations in one box read +1, one station in another reads -1.
        stations = {(42.0 + i, 12.0): (lambda y, m: 0.0 if y <= 1990 else 1.0) for i in range(3)}
        stations[(42.0, 22.0)] = lambda y, m: 0.0 if y <= 1990 else -1.0
        release = make_release(stations)
        grid = grid_release(release, station_anomalies(release), LAST_YEAR)
        weights = np.zeros(N_CELLS)
        weights[cell_index(np.array([42.0, 42.0]), np.array([12.0, 22.0]))] = 1.0
        mean = regional_mean(grid.anomalies, region_parts(Region('test', 'Test'), weights))
        self.assertAlmostEqual(mean[-1], 0.0)
        self.assertEqual(grid.n_stations, 4)

    def test_known_trend_is_recovered(self):
        rng = np.random.default_rng(1)
        stations = {}
        for i in range(60):
            lat, lon = rng.uniform(-55, 70), rng.uniform(-170, 170)
            offset, first = rng.normal(10, 8), rng.integers(1900, 1960)
            if i < 2:
                # One station in each hemisphere runs the whole century, so every year has a value.
                lat, first = (40.0, 1900) if i == 0 else (-30.0, 1900)
            stations[(lat, lon)] = (lambda y, m, o=offset, f=first: o + 0.015 * (y - 1900) if y >= f else None)
        release = make_release(stations)
        grid = grid_release(release, station_anomalies(release), LAST_YEAR)
        weights = np.ones(N_CELLS)
        monthly = regional_mean(grid.anomalies, region_parts(REGIONS[0], weights))
        annual = monthly.reshape(-1, 12).mean(axis=1)
        years = np.arange(FIRST_YEAR, LAST_YEAR + 1)
        slope = np.polyfit(years, annual, 1)[0]
        self.assertAlmostEqual(slope, 0.015, places=9)


class Averaging(unittest.TestCase):
    def setUp(self):
        self.north = cell_index(np.array([42.5, 47.5, 52.5]), np.array([12.5, 12.5, 12.5]))
        self.south = cell_index(np.array([-22.5, -27.5]), np.array([12.5, 12.5]))
        self.weights = np.zeros(N_CELLS)
        self.weights[self.north] = 1.0
        self.weights[self.south] = 1.0
        self.anomalies = np.full((24, N_CELLS), np.nan)
        self.anomalies[:, self.north] = 1.0
        self.anomalies[:, self.south] = -1.0

    def test_boxes_are_weighted_by_land_area(self):
        self.weights[self.north[0]] = 3.0
        self.anomalies[:, self.north[0]] = 5.0
        mean = regional_mean(self.anomalies, region_parts(Region('nh', 'North', south=0), self.weights))
        self.assertAlmostEqual(mean[0], (3 * 5 + 1 + 1) / 5)

    def test_hemispheres_are_combined_by_land_area_not_by_coverage(self):
        # Only one northern box reports, but the north still counts for 3/5 of the land.
        self.anomalies[:, self.north[1:]] = np.nan
        together = regional_mean(self.anomalies, region_parts(Region('all', 'All'), self.weights))
        by_hemisphere = regional_mean(self.anomalies, region_parts(REGIONS[0], self.weights))
        self.assertAlmostEqual(together[0], (1 - 1 - 1) / 3)
        self.assertAlmostEqual(by_hemisphere[0], 0.6 * 1 + 0.4 * -1)

    def test_coverage_is_the_share_of_land_area_reporting(self):
        self.anomalies[0, self.north[0]] = np.nan
        coverage = coverage_fraction(self.anomalies, region_parts(REGIONS[0], self.weights))
        self.assertAlmostEqual(coverage[0], 4 / 5)
        self.assertAlmostEqual(coverage[1], 1.0)

    def test_annual_grid_needs_most_of_the_year(self):
        self.anomalies[:3, self.north[0]] = np.nan      # nine months left in the first year
        self.anomalies[12:14, self.north[1]] = np.nan   # ten months left in the second
        annual = annual_grid(self.anomalies)
        self.assertTrue(np.isnan(annual[0, self.north[0]]))
        self.assertAlmostEqual(annual[1, self.north[1]], 1.0)


class CoverageUncertainty(unittest.TestCase):
    def setUp(self):
        rng = np.random.default_rng(2)
        self.boxes = cell_index(np.linspace(12.5, 57.5, 10), np.full(10, 12.5))
        self.weights = np.zeros(N_CELLS)
        self.weights[self.boxes] = 1.0
        self.anomalies = np.full(((LAST_YEAR - FIRST_YEAR + 1) * 12, N_CELLS), np.nan)
        self.anomalies[:, self.boxes] = rng.normal(0, 1, (self.anomalies.shape[0], 10))
        self.parts = region_parts(Region('nh', 'North', south=0), self.weights)

    def test_no_error_when_coverage_matches_the_baseline_years(self):
        sigma = coverage_uncertainty(self.anomalies, self.parts)
        np.testing.assert_allclose(sigma, 0, atol=1e-12)

    def test_error_grows_as_boxes_drop_out(self):
        self.anomalies[:12, self.boxes[:5]] = np.nan    # 1900 has half the boxes
        self.anomalies[12:24, self.boxes[:9]] = np.nan  # 1901 has one
        sigma = coverage_uncertainty(self.anomalies, self.parts)
        self.assertGreater(sigma[0], 0.05)
        self.assertGreater(sigma[1], sigma[0])
        self.assertAlmostEqual(sigma[50], 0)


class NewestMonth(unittest.TestCase):
    def test_months_still_filling_in_are_held_back(self):
        coverage = np.full(36, 0.7)
        coverage[34] = 0.5   # late reports still arriving
        coverage[35] = 0.1
        self.assertEqual(newest_reported_month(coverage, 35), 33)
        self.assertEqual(newest_reported_month(np.full(36, 0.7), 35), 35)
        # A lasting drop in coverage is not held back for ever.
        coverage[34:] = 0.6
        self.assertEqual(newest_reported_month(coverage, 35), 35)


if __name__ == '__main__':
    unittest.main()
