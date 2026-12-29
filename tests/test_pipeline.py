"""Checks that the averaging does what the method says, on small made-up inputs.

Run with: python3 -m unittest discover tests
"""

import os
import tempfile
import unittest

import numpy as np

from scripts import ghcn_grid
from scripts.ghcn_grid import (N_CELLS, N_LON, Release, cell_index, grid_release, match_releases, read_release,
                               station_anomalies)
from scripts.lab_data import agreement, baseline_variants, shares_by_band, station_mean, weighting_methods
from scripts.periods import FIRST_YEAR
from scripts.regions import (REGIONS, Region, annual_grid, coverage_by_latitude, coverage_fraction, coverage_uncertainty,
                             newest_reported_month, region_parts, regional_mean)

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


class MatchingTheTwoFiles(unittest.TestCase):
    """The adjusted file leaves out some of what the unadjusted file has; the pair is cut to what both have."""

    def setUp(self):
        # Station 0 is in both files. The adjusted file has dropped its years
        # before 1950 and one month of 1975, and has no station 1 at all.
        unadjusted = make_release({(10.0, 10.0): lambda y, m: 5.0, (40.0, 40.0): lambda y, m: 9.0})
        adjusted = make_release({(10.0, 10.0): lambda y, m: None if y < 1950 or (y, m) == (1975, 6) else 5.5})
        self.unadjusted, self.adjusted = match_releases(unadjusted, adjusted)

    def test_both_keep_exactly_the_same_station_months(self):
        shared = (LAST_YEAR - 1950 + 1) * 12 - 1
        self.assertEqual(int(np.isfinite(self.unadjusted.values).sum()), shared)
        self.assertEqual(int(np.isfinite(self.adjusted.values).sum()), shared)
        first = self.unadjusted.station == 0
        self.assertTrue(np.array_equal(np.isfinite(self.unadjusted.values[first]), np.isfinite(self.adjusted.values)))
        self.assertTrue(np.isnan(self.unadjusted.values[~first]).all(), 'a station in one file only is left out')

    def test_values_are_not_changed_and_what_was_set_aside_is_counted(self):
        kept = np.isfinite(self.unadjusted.values)
        self.assertTrue((self.unadjusted.values[kept] == 5.0).all())
        self.assertTrue((self.adjusted.values[np.isfinite(self.adjusted.values)] == 5.5).all())
        n_years = LAST_YEAR - FIRST_YEAR + 1
        self.assertEqual(self.unadjusted.unmatched, 2 * n_years * 12 - int(kept.sum()))
        self.assertEqual(self.adjusted.unmatched, 0)

    def test_the_grids_then_cover_the_same_boxes(self):
        grids = [grid_release(release, station_anomalies(release), LAST_YEAR).anomalies
                 for release in (self.unadjusted, self.adjusted)]
        self.assertTrue(np.array_equal(np.isfinite(grids[0]), np.isfinite(grids[1])))


class OtherChoices(unittest.TestCase):
    """What the Lab compares the site's method with."""

    def test_another_baseline_moves_zero_and_lets_other_stations_in(self):
        # One station reports throughout, one only from 1980: too late for 1961-1990, in time for 1971-2000.
        release = make_release({
            (10.0, 10.0): lambda y, m: 0.01 * (y - FIRST_YEAR),
            (-10.0, 10.0): lambda y, m: 20 + 0.01 * (y - FIRST_YEAR) if y >= 1980 else None,
        })
        usual = station_anomalies(release)
        later = station_anomalies(release, (1971, 2000))
        late_station = release.station == 1
        self.assertTrue(np.isnan(usual[late_station]).all(), '15 years of 1961-1990 are needed')
        self.assertTrue(np.isfinite(later[late_station & (release.year >= 1980)]).all())
        row = (release.station == 0) & (release.year == 1985)
        self.assertAlmostEqual(usual[row][0, 0], 0.01 * (1985 - 1975.5))
        self.assertAlmostEqual(later[row][0, 0], 0.01 * (1985 - 1985.5))

        weights = np.zeros(N_CELLS)
        weights[cell_index(np.array([10.0, -10.0]), np.array([10.0, 10.0]))] = 1.0
        variants = baseline_variants(release, weights, LAST_YEAR, baselines=[(1961, 1990), (1971, 2000)])
        self.assertEqual([each['stations'] for each in variants], [1, 2])
        self.assertTrue(np.isnan(variants[0]['series']).all(), 'no station in the south, so no global mean')
        # North: 1990 against the mean of 1971-2000. South: 1990 against the mean of 1980-2000, which is 1990.
        self.assertAlmostEqual(variants[1]['series'][1990 - FIRST_YEAR], (0.01 * (1990 - 1985.5) + 0.0) / 2)
        self.assertAlmostEqual(variants[1]['coverage'][1990 - FIRST_YEAR], 100.0)
        self.assertAlmostEqual(variants[1]['coverage'][1960 - FIRST_YEAR], 50.0)

    def test_four_ways_of_averaging_the_same_stations(self):
        # Three stations crowd one northern box that warms 1.0; a second northern
        # box, half the weight, warms 4.0; one southern box does not warm.
        def warming(amount):
            return lambda y, m: amount if y > 1990 else 0.0
        release = make_release({
            (12.0, 12.0): warming(1.0), (11.0, 13.0): warming(1.0), (13.0, 11.0): warming(1.0),
            (62.0, 12.0): warming(4.0),
            (-12.0, 12.0): warming(0.0),
        })
        anomalies = station_anomalies(release)
        grid = grid_release(release, anomalies, LAST_YEAR)
        weights = np.zeros(N_CELLS)
        crowded, far_north, south = cell_index(np.array([12.0, 62.0, -12.0]), np.array([12.0, 12.0, 12.0]))
        weights[[crowded, far_north, south]] = [1.0, 0.5, 1.5]
        result = weighting_methods(release, anomalies, grid.anomalies, weights, LAST_YEAR)
        year = 1995 - FIRST_YEAR
        self.assertAlmostEqual(result['stations'][year], (3 * 1.0 + 4.0 + 0.0) / 5)
        self.assertAlmostEqual(result['boxes'][year], (1.0 + 4.0 + 0.0) / 3)
        self.assertAlmostEqual(result['area'][year], (1.0 * 1.0 + 0.5 * 4.0) / 3.0)
        # North: (1.0 + 0.5 * 4.0) / 1.5 = 2.0; south: 0.0; each hemisphere holds half the weight.
        self.assertAlmostEqual(result['hemispheres'][year], 1.0)
        self.assertAlmostEqual(station_mean(release, anomalies, LAST_YEAR)[year * 12], 1.4)

    def test_station_shares_and_land_shares_by_band(self):
        release = make_release({
            (45.0, 10.0): lambda y, m: 1.0, (50.0, 20.0): lambda y, m: 1.0, (40.0, 30.0): lambda y, m: 1.0,
            (-10.0, 10.0): lambda y, m: 1.0 if y >= 1950 else None,
        })
        weights = np.zeros(N_CELLS)
        weights[cell_index(np.array([45.0, -10.0]), np.array([10.0, 10.0]))] = [1.0, 3.0]
        area, stations = shares_by_band(release, station_anomalies(release), weights, LAST_YEAR)
        self.assertEqual(list(area), [0, 0, 75, 0, 25, 0])
        self.assertEqual(list(stations[1940 - FIRST_YEAR]), [0, 0, 0, 0, 100, 0])
        self.assertEqual(list(stations[1960 - FIRST_YEAR]), [0, 0, 25, 0, 75, 0])

    def test_coverage_by_band_of_latitude(self):
        anomalies = np.full((24, N_CELLS), np.nan)
        weights = np.zeros(N_CELLS)
        row = cell_index(np.array([12.0]), np.array([-177.5]))[0]
        weights[row:row + 4] = [1.0, 1.0, 2.0, 0.0]
        anomalies[:12, row] = 0.0                # a quarter of the band's area, all of the first year
        anomalies[12:18, row + 2] = 0.0          # half of it, for half of the second
        coverage = coverage_by_latitude(anomalies, weights)
        band = row // N_LON
        self.assertEqual(coverage.shape, (2, N_CELLS // N_LON))
        self.assertAlmostEqual(coverage[0, band], 25.0)
        self.assertAlmostEqual(coverage[1, band], 25.0)
        self.assertTrue(np.isnan(coverage[0, band + 1]), 'a band with none of this surface has no coverage figure')

    def test_agreement_of_two_records_of_the_same_thing(self):
        n_months = (LAST_YEAR - FIRST_YEAR + 1) * 12
        weights = np.zeros(N_CELLS)
        north, south, extra = cell_index(np.array([12.0, -12.0, 42.0]), np.array([12.0, 12.0, 12.0]))
        weights[[north, south, extra]] = 1.0
        truth = 0.01 * (np.arange(n_months) // 12)
        first = np.full((n_months, N_CELLS), np.nan)
        second = np.full((n_months, N_CELLS), np.nan)
        for box in (north, south):
            first[:, box] = truth
            second[:, box] = truth + 0.3          # a constant offset is not a disagreement
        second[:, extra] = truth + 5.0 * (np.arange(n_months) >= n_months // 2)
        found = agreement(first, second, weights, LAST_YEAR)
        self.assertAlmostEqual(found['shared_boxes']['rms'], 0.0)
        self.assertAlmostEqual(found['shared_boxes']['correlation'], 1.0)
        self.assertGreater(found['all_boxes']['rms'], 0.5, 'a box only one of them has pulls them apart')
        self.assertEqual(found['box_months'], {'first': 2 * n_months, 'second': 3 * n_months, 'shared': 2 * n_months})


if __name__ == '__main__':
    unittest.main()
