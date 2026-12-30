"""Checks of the calculations made for the story, on small made-up inputs.

Run with: python3 -m unittest discover tests
"""

import unittest

import numpy as np

from scripts.ghcn_grid import Release
from scripts.story_data import (DENSITY_BANDS, EARTH_RADIUS_KM, MAX_NEIGHBOURS, PER_BAND, RADIUS_KM, annual_from_monthly,
                                box_neighbours, correlations, equal_area_pair, estimate_from_neighbours, fill_field,
                                gap_fill, great_circle_km, hemispheric_mean, leave_one_out, monthly_table,
                                nearest_neighbours, read_countries, region_area, reporting_years, taper_weights,
                                tidy_name, withheld_sample)


def release_of(rows, lat=None, lon=None):
    """A Release from [(station index, year, twelve values)]."""
    n = max(station for station, _, _ in rows) + 1
    return Release(
        station_ids=np.array([f'XX{i:09d}' for i in range(n)]),
        lat=np.array(lat if lat is not None else np.zeros(n), dtype=float),
        lon=np.array(lon if lon is not None else np.arange(n), dtype=float),
        station=np.array([station for station, _, _ in rows]),
        year=np.array([year for _, year, _ in rows]),
        values=np.array([values for _, _, values in rows], dtype=float),
        flagged=0,
    )


class Distance(unittest.TestCase):
    def test_great_circle(self):
        self.assertAlmostEqual(float(great_circle_km(0, 0, 0, 1)), np.pi * EARTH_RADIUS_KM / 180, places=6)
        self.assertAlmostEqual(float(great_circle_km(-90, 0, 90, 0)), np.pi * EARTH_RADIUS_KM, places=4)
        self.assertAlmostEqual(float(great_circle_km(60, 0, 60, 1)), float(great_circle_km(0, 0, 0, 1)) / 2, places=1)
        # Across the date line is the short way round.
        self.assertAlmostEqual(float(great_circle_km(0, 179.5, 0, -179.5)), float(great_circle_km(0, 0, 0, 1)), places=6)

    def test_weights_taper_to_nothing_at_the_radius(self):
        np.testing.assert_allclose(taper_weights([0, RADIUS_KM / 2, RADIUS_KM, 2 * RADIUS_KM]), [1, 0.5, 0, 0])

    def test_two_rectangles_of_the_same_area(self):
        first, second = equal_area_pair()
        self.assertAlmostEqual(region_area(first), region_area(second), places=2)
        # A degree of longitude is longer at the equator, so the tropical rectangle is the narrower.
        self.assertLess(second['east'] - second['west'], first['east'] - first['west'])
        whole = region_area({'south': -90, 'north': 90, 'west': -180, 'east': 180})
        self.assertAlmostEqual(whole, 4 * np.pi * EARTH_RADIUS_KM ** 2 / 1e6, places=3)


class EstimatingFromNeighbours(unittest.TestCase):
    def test_weighted_mean_of_those_that_reported(self):
        values = np.array([[1.0, 1.0], [np.nan, 5.0], [3.0, np.nan]])
        estimate, used = estimate_from_neighbours(values, [0, 100, 600])
        self.assertAlmostEqual(estimate[0], (1 * 1 + 3 * 0.5) / 1.5)
        self.assertAlmostEqual(estimate[1], (1 * 1 + 5 * (1 - 100 / RADIUS_KM)) / (2 - 100 / RADIUS_KM))
        np.testing.assert_array_equal(used, [2, 2])

    def test_only_the_nearest_few_and_none_beyond_the_radius(self):
        distance = np.arange(10, 110, 10.0)
        values = np.array([[5.0]] * MAX_NEIGHBOURS + [[100.0], [100.0]])
        estimate, used = estimate_from_neighbours(values, distance)
        self.assertAlmostEqual(estimate[0], 5.0)
        self.assertEqual(used[0], MAX_NEIGHBOURS)
        # The order the neighbours are given in does not matter; their distance does.
        shuffled = np.random.default_rng(1).permutation(10)
        again, _ = estimate_from_neighbours(values[shuffled], distance[shuffled])
        self.assertAlmostEqual(again[0], 5.0)
        # A neighbour that did not report hands its place to the next one out.
        values[0, 0] = np.nan
        estimate, _ = estimate_from_neighbours(values, distance)
        self.assertGreater(estimate[0], 5.0)
        far, used = estimate_from_neighbours(np.array([[4.0]]), [RADIUS_KM + 1])
        self.assertTrue(np.isnan(far[0]))
        self.assertEqual(used[0], 0)

    def test_a_station_is_not_its_own_neighbour_nor_is_its_twin(self):
        lat = np.array([0.0, 0.0, 0.0, 0.0])
        lon = np.array([0.0, 0.0001, 1.0, 30.0])
        candidates = np.arange(4)
        (found, distance), = nearest_neighbours(lat, lon, candidates, [0])
        # Station 1 is at the same site and station 3 is out of reach, which leaves station 2.
        np.testing.assert_array_equal(found, [2])
        self.assertAlmostEqual(distance[0], float(great_circle_km(0, 0, 0, 1)))

    def test_withholding_a_station_scores_the_estimate_against_what_it_recorded(self):
        months = 60
        signal = np.sin(np.arange(months))
        table = np.vstack([signal, signal + 0.5, signal - 0.5, np.full(months, np.nan)])
        lat = np.zeros(4)
        lon = np.array([0.0, -1.0, 1.0, 100.0])
        records = leave_one_out(table, lat, lon, targets=[0, 3], candidates=np.array([0, 1, 2]))
        # The two neighbours are equally far and err in opposite directions, so the estimate is exact.
        self.assertAlmostEqual(records[0]['rmse'], 0.0, places=9)
        self.assertAlmostEqual(records[0]['spread'], float(np.sqrt(np.mean(signal ** 2))))
        self.assertAlmostEqual(records[0]['nearest_km'], float(great_circle_km(0, 0, 0, 1)))
        # A station with nobody in reach gets no estimate and no score.
        self.assertTrue(np.isnan(records[1]['rmse']))
        self.assertEqual(len(records[1]['neighbours']), 0)

    def test_the_sample_takes_the_same_number_from_every_band_of_isolation(self):
        rng = np.random.default_rng(0)
        nearest = rng.uniform(0, RADIUS_KM, size=4000)
        records = [{'nearest_km': km, 'rmse': 0.3 if i % 50 else np.nan} for i, km in enumerate(nearest)]
        chosen = withheld_sample(records, np.random.default_rng(5))
        self.assertEqual(len(chosen), PER_BAND * (len(DENSITY_BANDS) - 1))
        for low, high in zip(DENSITY_BANDS[:-1], DENSITY_BANDS[1:]):
            self.assertEqual(sum(low <= nearest[i] < high for i in chosen), PER_BAND)
        # Stations without a score are never drawn, and the draw repeats with the same seed.
        self.assertTrue(all(np.isfinite(records[i]['rmse']) for i in chosen))
        self.assertEqual(chosen, withheld_sample(records, np.random.default_rng(5)))


class Correlation(unittest.TestCase):
    def test_over_the_months_both_have(self):
        a = np.array([[1.0, 2.0, 3.0, 4.0, np.nan], [1.0, 2.0, 3.0, 4.0, 5.0], [1.0, 2.0, 3.0, 4.0, 5.0]])
        b = np.array([[2.0, 4.0, 6.0, 8.0, 100.0], [5.0, 4.0, 3.0, 2.0, 1.0], [1.0, 3.0, 2.0, 5.0, 4.0]])
        r, n = correlations(a, b)
        np.testing.assert_array_equal(n, [4, 5, 5])
        self.assertAlmostEqual(r[0], 1.0)
        self.assertAlmostEqual(r[1], -1.0)
        self.assertAlmostEqual(r[2], np.corrcoef(a[2], b[2])[0, 1])


class FillingBoxes(unittest.TestCase):
    def setUp(self):
        # Five boxes along the equator, 5 degrees apart, and one far away.
        self.lat = [0.0, 0.0, 0.0, 0.0, 0.0]
        self.lon = [0.0, 5.0, 10.0, 15.0, 60.0]
        self.neighbours = box_neighbours(self.lat, self.lon)

    def test_from_observed_boxes_only_and_only_within_reach(self):
        field = [1.0, np.nan, np.nan, 4.0, np.nan]
        filled, estimated = fill_field(field, np.ones(5), self.neighbours)
        np.testing.assert_array_equal(estimated, [False, True, True, False, False])
        near, far = taper_weights([great_circle_km(0, 0, 0, 5), great_circle_km(0, 0, 0, 10)])
        self.assertAlmostEqual(filled[1], (near * 1 + far * 4) / (near + far))
        self.assertAlmostEqual(filled[2], (far * 1 + near * 4) / (near + far))
        self.assertTrue(np.isnan(filled[4]))
        self.assertEqual((filled[0], filled[3]), (1.0, 4.0))

    def test_boxes_without_weight_are_not_filled_and_a_shorter_reach_fills_less(self):
        filled, estimated = fill_field([2.0, np.nan, np.nan, np.nan, np.nan], [1, 0, 1, 1, 1], self.neighbours)
        np.testing.assert_array_equal(estimated, [False, False, True, False, False])
        _, short = fill_field([2.0, np.nan, np.nan, np.nan, np.nan], np.ones(5), self.neighbours, reach_km=600)
        np.testing.assert_array_equal(short, [False, True, False, False, False])

    def test_hemispheres_are_averaged_separately(self):
        lat = np.array([10.0, 20.0, -10.0, -20.0])
        weights = np.array([1.0, 1.0, 3.0, 3.0])
        # The north is fully observed and the south half observed: each half still counts by its area.
        self.assertAlmostEqual(hemispheric_mean([1.0, 3.0, 5.0, np.nan], lat, weights), 0.25 * 2 + 0.75 * 5)
        self.assertTrue(np.isnan(hemispheric_mean([1.0, 3.0, np.nan, np.nan], lat, weights)))

    def test_what_filling_does_to_the_average(self):
        # Three boxes in each hemisphere, the hemispheres too far apart to lend each other values.
        lat = [40.0, 40.0, 40.0, -40.0, -40.0, -40.0]
        lon = [0.0, 5.0, 10.0, 0.0, 5.0, 10.0]
        grid = {'first_year': 1900, 'lat': lat, 'lon': lon, 'weight': [1] * 6,
                'adjusted': ['100,,300,0,0,0', '100,200,300,0,0,0', '100,,,0,0,0', '100,300,,0,0,0']}
        result = gap_fill(grid)
        # A gap between a cooler and a warmer box is filled with their mean, which leaves the average where it was.
        self.assertEqual(result['plain'][:2], [1.0, 1.0])
        self.assertEqual(result['filled'][:2], [1.0, 1.0])
        self.assertEqual(result['observed_percent'][:2], [83.3, 100.0])
        self.assertEqual(result['estimated_percent'][:2], [16.7, 0.0])
        # Leaving gaps out already assumes they match the boxes that were observed, so filling them from one box changes nothing.
        self.assertEqual(result['plain'][2], result['filled'][2])
        # Filling matters when the gap is nearer to one observed box than another: here the gap takes more from its neighbour.
        self.assertEqual(result['plain'][3], 1.0)
        self.assertGreater(result['filled'][3], 1.0)

    def test_an_estimate_can_reach_across_the_equator(self):
        lat = [2.5, -2.5]
        filled, estimated = fill_field([np.nan, 1.0], [1, 1], box_neighbours(lat, [0.0, 0.0]))
        self.assertEqual(filled[0], 1.0)
        self.assertTrue(estimated[0])


class StationsOverTime(unittest.TestCase):
    def test_first_and_last_year_and_decades(self):
        full, empty = [1.0] * 12, [np.nan] * 12
        release = release_of([(0, 1848, full), (0, 1905, full), (1, 1990, empty), (1, 1991, full), (1, 2020, full)])
        first, last, mask = reporting_years(release)
        np.testing.assert_array_equal(first, [1848, 1991])
        np.testing.assert_array_equal(last, [1905, 2020])
        # Bit 0 is the 1850s and takes anything earlier; the 1900s are bit 5, the 1990s bit 14, the 2020s bit 17.
        self.assertEqual(int(mask[0]), (1 << 0) | (1 << 5))
        self.assertEqual(int(mask[1]), (1 << 14) | (1 << 17))

    def test_monthly_table_and_yearly_means(self):
        release = release_of([(0, 2000, list(range(12))), (0, 2001, [1.0] * 9 + [np.nan] * 3)])
        table = monthly_table(release, release.values, 2000, 2001)
        self.assertEqual(table.shape, (1, 24))
        yearly = annual_from_monthly(table)
        self.assertAlmostEqual(yearly[0, 0], 5.5)
        # Nine months are too few for a yearly value.
        self.assertTrue(np.isnan(yearly[0, 1]))

    def test_names(self):
        self.assertEqual(tidy_name('ALICE_SPRINGS  AIRPORT'), 'Alice Springs Airport')
        countries = read_countries()
        self.assertEqual(countries['US'], 'United States')
        self.assertEqual(countries['GM'], 'Germany')
        self.assertGreater(len(countries), 200)


if __name__ == '__main__':
    unittest.main()
