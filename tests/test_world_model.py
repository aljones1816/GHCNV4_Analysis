"""Checks on the Simple World model: geometry, the field, the records, the methods and the published files.

Run with: python3 -m unittest discover tests
"""

import json
import unittest
from dataclasses import replace
from pathlib import Path

import numpy as np

from model import build
from model.config import CANONICAL, N_MONTHS, SCENARIOS, WORLD, MethodSettings, config_hash
from model.field import ClimateField, true_anomalies
from model.geometry import (SPHERE_AREA_KM2, TOTAL_LAND_KM2, build_grid, cell_area_km2, great_circle_km, is_land,
                            land_area_km2, region_of, teaching_cell_index, teaching_cells)
from model.observations import month_index, observe_land
from model.validate import polygon_area_km2
from model.reconstruct import (ESTIMATED, INSUFFICIENT, OBSERVED, anomalies_from, area_mean, best_step,
                               deseasonalized_difference, direct_baseline, fit_correlation_length, gridded_average,
                               homogenize, idw_estimate)

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / 'public' / 'data' / 'world'


class Geometry(unittest.TestCase):
    def test_cell_areas_cover_the_sphere(self):
        grid = build_grid()
        self.assertAlmostEqual(grid.area.sum() / SPHERE_AREA_KM2, 1.0, places=12)
        self.assertTrue(np.allclose(grid.land_area + grid.ocean_area, grid.area))

    def test_cells_shrink_towards_the_poles(self):
        self.assertAlmostEqual(cell_area_km2(80, 90, 10) / cell_area_km2(0, 10, 10), (1 - np.sin(np.radians(80))) / np.sin(np.radians(10)))

    def test_distance_wraps_at_the_date_line_and_is_in_km(self):
        self.assertAlmostEqual(float(great_circle_km(0, 179, 0, -179)), float(great_circle_km(0, 0, 0, 2)), places=6)
        self.assertAlmostEqual(float(great_circle_km(0, 0, 90, 0)), np.pi * 6371 / 2, places=6)

    def test_land_is_the_one_degree_squares_whose_centre_is_inside_a_coastline(self):
        # Westland's north coast runs from (-146, 50) to (-104, 52): at 120 W it lies near 51.2 N, so the square
        # centred on 50.5 N is land and the one centred on 51.5 N is sea.
        self.assertTrue(bool(is_land(-119.5, 50.5)))
        self.assertFalse(bool(is_land(-119.5, 51.5)))
        # Every point of a square gets the square's answer, edges included on the west and south.
        self.assertTrue(bool(is_land(-120.0, 50.0)))
        self.assertTrue(bool(is_land(-119.01, 50.99)))
        self.assertEqual(region_of(-119.5, 50.5), 'west')
        self.assertIsNone(region_of(0.0, 0.0))

    def test_land_area_of_a_cell_is_the_sum_of_its_land_squares(self):
        # One cell wholly inside Eastland, one wholly at sea, and the whole world.
        self.assertAlmostEqual(land_area_km2(30, 50, 40, 60), float(cell_area_km2(30, 50, 20)), places=3)
        self.assertEqual(land_area_km2(-10, 10, -40, -20), 0.0)
        self.assertAlmostEqual(land_area_km2(-90, 90, -180, 180), TOTAL_LAND_KM2, places=3)
        # A cell may wrap past the date line.
        self.assertAlmostEqual(land_area_km2(-90, 90, 0, 360), TOTAL_LAND_KM2, places=3)

    def test_the_mask_matches_the_drawn_coastlines(self):
        drawn = sum(polygon_area_km2(region['polygon']) for region in WORLD['regions'])
        self.assertLess(abs(TOTAL_LAND_KM2 / drawn - 1), 0.005)
        # A polygon with one-degree corners along meridians and parallels has an exact area.
        box = [[10, 20], [40, 20], [40, 50], [10, 50]]
        self.assertAlmostEqual(polygon_area_km2(box) / float(cell_area_km2(20, 50, 30)), 1.0, places=12)

    def test_coastal_cells_are_fractional(self):
        # Rows of the 20-degree grid start at the South Pole, so one runs from 30 to 50 N. Its cell from 160 to
        # 140 W holds only Westland's north-west corner.
        cell = next(each for each in teaching_cells(0) if each['latSouth'] == 30 and each['lonWest'] == -160)
        self.assertGreater(cell['landAreaKm2'], 0)
        self.assertLess(cell['landAreaKm2'], 0.6 * cell['areaKm2'])
        self.assertAlmostEqual(cell['landAreaKm2'], land_area_km2(30, 50, -160, -140), places=6)
        self.assertAlmostEqual(sum(each['landAreaKm2'] for each in teaching_cells(0)), TOTAL_LAND_KM2, places=2)
        self.assertAlmostEqual(sum(each['landAreaKm2'] for each in teaching_cells(7)), TOTAL_LAND_KM2, places=2)

    def test_cell_edges_are_half_open(self):
        self.assertEqual(int(teaching_cell_index(10.0, -160.0)), int(teaching_cell_index(29.9, -140.1)))
        self.assertNotEqual(int(teaching_cell_index(10.0, -160.0)), int(teaching_cell_index(30.0, -160.0)))
        self.assertNotEqual(int(teaching_cell_index(10.0, -160.0)), int(teaching_cell_index(10.0, -140.0)))
        # A grid moved 5 degrees east puts 161 W in the cell that starts at 175 W.
        cells = teaching_cells(5)
        self.assertEqual(cells[int(teaching_cell_index(0.0, -161.0, 5))]['lonWest'], -175)

    def test_stations_are_on_land(self):
        for station in WORLD['stations']:
            self.assertTrue(bool(is_land(station['lon'], station['lat'])), station['id'])


class Field(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.field = ClimateField()

    def test_same_seed_same_field(self):
        again = ClimateField()
        a = self.field.values([10.0, -40.0], [20.0, 100.0], 'land')
        self.assertTrue(np.array_equal(a, again.values([10.0, -40.0], [20.0, 100.0], 'land')))

    def test_point_value_does_not_depend_on_what_else_is_asked(self):
        alone = self.field.values([37.0], [61.0], 'land')[0]
        among = self.field.values([9.0, 37.0, 59.0], [-132.0, 61.0, 55.0], 'land')[1]
        self.assertTrue(np.allclose(alone, among, atol=1e-12))

    def test_cell_average_is_the_average_of_its_points(self):
        grid = build_grid()
        weights = grid.land_average.weights
        per_cell = weights.shape[1]
        # A coastal cell: some of its points are land and some are not.
        cell = int(np.flatnonzero((grid.land_fraction > 0.2) & (grid.land_fraction < 0.8))[0])
        points = cell * per_cell + np.flatnonzero(weights[cell] > 0)
        self.assertTrue(0 < len(points) < per_cell)
        self.assertAlmostEqual(float(weights[cell].sum()), 1.0, places=12)
        self.assertTrue(bool(np.all(is_land(grid.point_lon[points], grid.point_lat[points]))))
        direct = (weights[cell][weights[cell] > 0][:, None]
                  * self.field.values(grid.point_lat[points], grid.point_lon[points], 'land')).sum(axis=0)
        averaged = self.field.values(grid.point_lat, grid.point_lon, 'land', average=grid.land_average)[cell]
        self.assertTrue(np.allclose(direct, averaged, atol=1e-9))
        # Cells with no land have no land average, and say so.
        self.assertTrue(np.array_equal(grid.land_average.has, grid.land_area > 0))

    def test_land_and_sea_are_different_quantities(self):
        land = self.field.values([40.0], [-20.0], 'land')[0]
        sea = self.field.values([40.0], [-20.0], 'ocean')[0]
        self.assertGreater(np.abs(land - sea).mean(), 1.0)
        # The sea's seasonal swing is smaller and peaks a month later.
        by_month = lambda values: values.reshape(-1, 12).mean(axis=0)
        self.assertEqual(int(by_month(land).argmax()), 6)
        self.assertEqual(int(by_month(sea).argmax()), 7)
        self.assertLess(np.ptp(by_month(sea)), np.ptp(by_month(land)))

    def test_zero_signal_scenario_has_the_same_weather(self):
        zero = ClimateField(next(each for each in SCENARIOS if each.id == 'zero-trend').field)
        difference = self.field.values([50.0], [60.0], 'land')[0] - zero.values([50.0], [60.0], 'land')[0]
        # What is left is the signal alone: smooth, zero at the start, positive at the end.
        self.assertAlmostEqual(float(difference[0]), 0.0, places=9)
        self.assertGreater(float(difference[-1]), 1.0)
        self.assertTrue((np.diff(difference) >= -1e-12).all())


class Records(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.field = ClimateField()
        cls.records, cls.behind = observe_land(cls.field)

    def test_a_move_changes_the_record_and_not_the_field(self):
        hill = self.records.index('HL')
        move = month_index(1966)
        at_old = self.field.values([37.0], [61.0], 'land')[0]
        at_new = self.field.values([38.0], [63.0], 'land')[0]
        self.assertTrue(np.array_equal(self.behind.true_local[hill, :move], at_old[:move]))
        self.assertTrue(np.array_equal(self.behind.true_local[hill, move:], at_new[move:]))
        self.assertTrue((self.behind.exposure[hill, :move] == 0).all())

    def test_the_configured_offset_is_not_counted_twice(self):
        move = self.behind.moves['HL']
        self.assertAlmostEqual(move['climateOfNewPositionC'] + move['exposureC'], -1.8, places=9)
        self.assertAlmostEqual(float(np.mean(move['totalByCalendarMonthC'])), -1.8, places=9)
        self.assertLess(move['climateOfNewPositionC'], 0)

    def test_missing_months_are_nan(self):
        north = self.records.index('NH')
        self.assertTrue(np.isnan(self.records.recorded[north, :month_index(1931)]).all())
        self.assertTrue(np.isfinite(self.records.recorded[north, month_index(1931):]).mean() > 0.9)
        cold = self.records.index('CW')
        self.assertTrue(np.isnan(self.records.recorded[cold, month_index(1968, 3):month_index(1969, 8) + 1]).all())


def toy_records(values, lat, lon):
    """Records with the given monthly values (sites x months) at fixed positions."""
    from model.observations import Records
    n = len(values)
    return Records('land', tuple(f'S{i}' for i in range(n)), tuple(f'S{i}' for i in range(n)), ('station',) * n,
                   ('toy',) * n, np.full(n, 1900), np.tile(np.array(lat, dtype=float)[:, None], (1, N_MONTHS)),
                   np.tile(np.array(lon, dtype=float)[:, None], (1, N_MONTHS)), np.zeros((n, N_MONTHS), dtype=int),
                   np.array(values, dtype=float))


class Methods(unittest.TestCase):
    method = MethodSettings()

    def test_baseline_needs_enough_years_in_every_month(self):
        rng = np.random.default_rng(1)
        values = 10 + rng.normal(size=(2, N_MONTHS))
        # The second site has only 19 Januaries in 1951-1980.
        values[1, [month_index(year) for year in range(1951, 1962)]] = np.nan
        climatology, count = direct_baseline(values, self.method)
        self.assertTrue(np.isfinite(climatology[0]).all())
        self.assertTrue(np.isnan(climatology[1]).all())
        self.assertEqual(int(count[1, 0]), 19)

    def test_anomalies_remove_a_constant_and_a_seasonal_cycle(self):
        season = 8 * np.cos(2 * np.pi * np.arange(N_MONTHS) / 12)
        trend = 0.001 * np.arange(N_MONTHS)
        values = np.stack([25 + season + trend, -3 + 2 * season + trend])
        climatology, _ = direct_baseline(values, self.method)
        anomalies = anomalies_from(values, climatology)
        self.assertTrue(np.allclose(anomalies[0], anomalies[1], atol=1e-9))

    def test_idw_reproduces_a_shared_value_and_respects_the_radius(self):
        anomalies = np.full((3, N_MONTHS), 0.7)
        lat = np.tile(np.array([0.0, 0.0, 0.0])[:, None], (1, N_MONTHS))
        lon = np.tile(np.array([0.0, 10.0, 20.0])[:, None], (1, N_MONTHS))
        values, status = idw_estimate(np.array([0.0, 0.0]), np.array([5.0, 90.0]), lat, lon, anomalies, 2000.0, self.method)
        self.assertTrue(np.allclose(values[0], 0.7))
        self.assertTrue((status[0] == ESTIMATED).all())
        self.assertTrue(np.isnan(values[1]).all())
        self.assertTrue((status[1] == INSUFFICIENT).all())

    def test_idw_needs_two_neighbours_unless_the_cell_has_its_own_station(self):
        anomalies = np.full((1, N_MONTHS), 0.4)
        lat, lon = np.zeros((1, N_MONTHS)), np.zeros((1, N_MONTHS))
        values, status = idw_estimate(np.array([1.0]), np.array([1.0]), lat, lon, anomalies, 2000.0, self.method)
        self.assertTrue(np.isnan(values).all())
        own = np.zeros((1, N_MONTHS), dtype=int)
        values, status = idw_estimate(np.array([1.0]), np.array([1.0]), lat, lon, anomalies, 2000.0, self.method, own=own)
        self.assertTrue(np.allclose(values, 0.4))
        self.assertTrue((status == OBSERVED).all())

    def test_idw_never_fills_with_zero(self):
        anomalies = np.full((2, N_MONTHS), np.nan)
        lat, lon = np.zeros((2, N_MONTHS)), np.zeros((2, N_MONTHS))
        values, _ = idw_estimate(np.array([0.0]), np.array([1.0]), lat, lon, anomalies, 2000.0, self.method)
        self.assertTrue(np.isnan(values).all())

    def test_a_crowded_cell_counts_once(self):
        # Three stations at +1 in one cell, one at -1 in another cell of the same latitude band.
        anomalies = np.array([[1.0] * N_MONTHS] * 3 + [[-1.0] * N_MONTHS])
        lat = np.tile(np.array([30.0, 31.0, 32.0, 30.0])[:, None], (1, N_MONTHS))
        lon = np.tile(np.array([40.0, 41.0, 42.0, 80.0])[:, None], (1, N_MONTHS))
        mean, _ = gridded_average(anomalies, lat, lon)
        self.assertTrue(np.allclose(mean, 0.0, atol=1e-9))
        self.assertAlmostEqual(float(anomalies.mean()), 0.5)

    def test_area_mean_ignores_missing_cells(self):
        cells = np.array([[1.0], [np.nan], [3.0]])
        mean, coverage = area_mean(cells, np.array([1.0, 5.0, 1.0]))
        self.assertAlmostEqual(float(mean[0]), 2.0)
        self.assertAlmostEqual(float(coverage[0]), 2 / 7)

    def test_correlation_length_fit_recovers_a_known_curve(self):
        distances = np.arange(200.0, 6000.0, 300.0)
        pairs = [(0, 1, km, 0.9 * np.exp(-km / 2500.0), 500) for km in distances]
        c0, length = fit_correlation_length(pairs)
        self.assertAlmostEqual(c0, 0.9, places=3)
        self.assertEqual(length, 2500.0)

    def test_step_is_found_at_its_date_and_size(self):
        rng = np.random.default_rng(3)
        difference = rng.normal(scale=0.3, size=N_MONTHS)
        difference[600:] += 0.9
        found = best_step(deseasonalized_difference(difference, np.zeros(N_MONTHS)), self.method)
        self.assertLessEqual(abs(found['month'] - 600), 3)
        self.assertAlmostEqual(found['step'], 0.9, delta=0.08)
        self.assertGreater(found['score'], self.method.pair_threshold)
        self.assertGreater(found['beats_drift'], self.method.pair_drift_margin)

    def test_a_steady_drift_is_not_mistaken_for_a_step(self):
        rng = np.random.default_rng(4)
        difference = rng.normal(scale=0.3, size=N_MONTHS) + np.linspace(-0.6, 0.6, N_MONTHS)
        found = best_step(deseasonalized_difference(difference, np.zeros(N_MONTHS)), self.method)
        self.assertLess(found['beats_drift'], self.method.pair_drift_margin)

    def test_homogenization_blames_the_station_that_jumped(self):
        rng = np.random.default_rng(5)
        shared = rng.normal(scale=0.8, size=N_MONTHS)
        values = np.stack([15 + shared + rng.normal(scale=0.2, size=N_MONTHS) for _ in range(4)])
        values[2, 700:] -= 1.2
        result = homogenize(toy_records(values, [30, 31, 32, 33], [50, 52, 54, 56]), self.method)
        self.assertEqual([each['siteId'] for each in result.breaks], ['S2'])
        self.assertAlmostEqual(result.breaks[0]['stepC'], -1.2, delta=0.1)
        self.assertLessEqual(abs(result.breaks[0]['month'] - 700), 6)
        # The earlier part is moved to agree with the later part; the other stations are untouched.
        self.assertTrue(np.allclose(result.adjustment[2, 700:], 0))
        self.assertTrue(np.allclose(result.adjustment[[0, 1, 3]], 0))

    def test_homogenization_leaves_clean_records_alone(self):
        rng = np.random.default_rng(6)
        shared = rng.normal(scale=0.8, size=N_MONTHS)
        values = np.stack([15 + shared + rng.normal(scale=0.2, size=N_MONTHS) for _ in range(4)])
        result = homogenize(toy_records(values, [30, 31, 32, 33], [50, 52, 54, 56]), self.method)
        self.assertEqual(result.breaks, [])


class PublishedFiles(unittest.TestCase):
    """One fresh run of the whole model, compared with what is committed."""

    @classmethod
    def setUpClass(cls):
        cls.files, cls.material = build.generate()

    def test_every_check_passes(self):
        failed = [each['name'] for each in self.material['checks'] if not each['passed']]
        self.assertEqual(failed, [])

    def test_files_on_disk_are_what_the_code_produces(self):
        for name, content in self.files.items():
            self.assertEqual((DATA / name).read_bytes(), content, f'{name} is stale: run python3 -m model.build')

    def test_manifest_describes_the_files(self):
        manifest = json.loads(self.files['manifest.json'])
        self.assertEqual(manifest['configHash'], config_hash())
        self.assertEqual({each['name'] for each in manifest['files']},
                         {'story.json', 'explorer.json', 'observations.json', 'validation.json'})
        for key in ('modelVersion', 'seed', 'timeStep', 'referencePeriod', 'units', 'coordinateSystem', 'grids', 'maskPolicy'):
            self.assertIn(key, manifest)

    def test_no_missing_value_is_written_as_zero_or_nan(self):
        for name, content in self.files.items():
            self.assertNotIn(b'NaN', content, name)
            self.assertNotIn(b'Infinity', content, name)
        story = json.loads(self.files['story.json'])
        insufficient = [cell for cell in story['field']['cells'] if cell['status'] == 'insufficient']
        self.assertTrue(insufficient)
        self.assertTrue(all(cell['estimateC'] is None for cell in insufficient))
        self.assertTrue(all(cell['truthC'] is not None for cell in insufficient))

    def test_story_figures_agree_with_their_own_inputs(self):
        story = json.loads(self.files['story.json'])
        figure = story['anomaly']
        chosen = [each['absoluteC'] for each in figure['stations']]
        self.assertAlmostEqual(sum(chosen) / 4, figure['withAll']['absoluteC'], delta=0.011)
        self.assertAlmostEqual(sum(chosen[:3]) / 3, figure['withoutNewcomer']['absoluteC'], delta=0.011)
        # Leaving Northhaven out changes nothing about the other three stations.
        self.assertEqual(figure['withoutNewcomer']['stations'], ['WP', 'EP', 'LF'])
        # Every grid offset uses the same stations with the same anomalies.
        shifts = story['gridShift']['shifts']
        members = [sorted(site for cell in each['cells'] for site in cell['stations']) for each in shifts]
        self.assertTrue(all(each == members[0] for each in members))
        self.assertEqual(len(shifts), 20)

    def test_weighting_patterns_differ_only_in_the_warming_put_in(self):
        story = json.loads((DATA / 'story.json').read_text())
        figure = story['weighting']
        patterns = figure['patterns']
        self.assertEqual(patterns['order'], ['even-warming', CANONICAL.id, 'strong-gradient'])
        # The story's own world is one of the three, with the numbers the rest of the figure shows.
        own = patterns['byId'][patterns['canonical']]
        self.assertEqual(own['stationMeanC'], figure['stationMeanC'])
        self.assertEqual(own['areaWeightedC'], figure['areaWeightedC'])
        even, steep = patterns['byId']['even-warming'], patterns['byId']['strong-gradient']
        # Even warming: every place is given the same change, so the two averages agree.
        self.assertAlmostEqual(even['builtIn']['leastC'], even['builtIn']['mostC'], places=6)
        self.assertLess(even['gapC'], 0.005)
        # The steeper the pattern, the wider the range put in and the wider the gap between the averages.
        self.assertGreater(steep['builtIn']['mostC'] - steep['builtIn']['leastC'],
                           own['builtIn']['mostC'] - own['builtIn']['leastC'])
        self.assertGreater(steep['gapC'], own['gapC'])
        self.assertGreater(own['gapC'], even['gapC'])
        for each in patterns['byId'].values():
            self.assertEqual(each['coverage'], figure['coverage'])
            self.assertLessEqual(each['builtIn']['mostC'], patterns['scaleC'] + 1e-9)
            trend = each['since1950']
            self.assertAlmostEqual(trend['stationMeanErrorCPerCentury'],
                                   trend['stationMeanCPerCentury'] - trend['knownCPerCentury'], places=6)
            self.assertAlmostEqual(trend['areaWeightedErrorCPerCentury'],
                                   trend['areaWeightedCPerCentury'] - trend['knownCPerCentury'], places=6)
        # The same weather in all three: with the same seed, only the long-term signal differs.
        fields = {each.id: ClimateField(each.field) for each in SCENARIOS if each.id in patterns['order']}
        base = fields[CANONICAL.id].values([50.0], [60.0], 'land')[0]
        for field in fields.values():
            difference = field.values([50.0], [60.0], 'land')[0] - base
            self.assertLess(float(np.abs(np.diff(difference, 2)).max()), 0.02)

    def test_station_shares_add_up_and_follow_the_cells(self):
        weighting = json.loads(self.files['story.json'])['weighting']
        influence = weighting['influence']
        self.assertEqual(len(influence['stations']), weighting['stationsUsed'])
        for share in ('plainShare', 'areaWeightedShare'):
            self.assertAlmostEqual(sum(station[share] for station in influence['stations']), 1, places=2)
            self.assertAlmostEqual(sum(region[share] for region in influence['regions']), 1, places=2)
        self.assertAlmostEqual(sum(region['landShare'] for region in influence['regions']), 1, places=2)
        self.assertEqual(sum(region['stations'] for region in influence['regions']), weighting['stationsUsed'])
        # Stations that share a cell share its weight equally.
        by_id = {station['id']: station for station in influence['stations']}
        for cell in weighting['grid']['cells']:
            shares = {by_id[station]['areaWeightedShare'] for station in cell['stations'] if station in by_id}
            self.assertLessEqual(len(shares), 1, cell)

    def test_field_cells_are_counted_by_kind(self):
        field = json.loads(self.files['story.json'])['field']
        counted = {status: sum(cell['status'] == status for cell in field['cells']) for status in field['counts']}
        self.assertEqual(counted, field['counts'])
        self.assertLess(field['observedCoverage'], field['coverage'])
        for region in field['byRegion'].values():
            self.assertTrue(0 <= region['coverage'] <= 1)

    def test_record_so_far_is_read_from_the_estimates_alone(self):
        story = json.loads(self.files['story.json'])
        record, land, anomaly = story['record'], story['reconstruction']['land'], story['anomaly']
        self.assertNotIn('truth', json.dumps(record))
        at = anomaly['year'] - story['reconstruction']['years'][0]
        self.assertEqual(record['newcomer']['year'], anomaly['year'])
        self.assertAlmostEqual(record['newcomer']['anomalyAfterC'], land['stationsUnadjusted']['estimate'][at], delta=0.006)
        # Homogenization changes nothing before the adjusted station opens.
        opened = record['homogenization']['firstYear'] - story['reconstruction']['years'][0]
        self.assertEqual(land['stations']['estimate'][:opened], land['stationsUnadjusted']['estimate'][:opened])
        self.assertNotEqual(land['stations']['estimate'][opened:], land['stationsUnadjusted']['estimate'][opened:])
        self.assertIn('stationsUnadjusted', story['reconstruction']['metrics']['land'])

    def test_withheld_station_is_absent_from_its_own_predictors(self):
        story = json.loads(self.files['story.json'])
        for row in story['withheld']['stations']:
            self.assertNotIn(row['id'], [each['id'] for each in row['neighbours']])
            if row['status'] != 'estimated':
                self.assertIsNone(row['estimateC'])

    def test_truth_does_not_depend_on_the_network(self):
        worlds = self.material['worlds']
        self.assertTrue(np.array_equal(worlds['warming'].truth_land, worlds['sparse-network'].truth_land, equal_nan=True))
        self.assertTrue(np.array_equal(worlds['warming'].truth_ocean, worlds['sparse-network'].truth_ocean, equal_nan=True))

    def test_hilltown_step_is_estimated_not_copied(self):
        evaluation = json.loads(self.files['story.json'])['homogenization']
        self.assertIsNotNone(evaluation['detection'])
        self.assertNotEqual(evaluation['detection']['stepC'], evaluation['evaluation']['trueStepC'])
        self.assertLess(abs(evaluation['evaluation']['errorC']), 0.3)
        self.assertLessEqual(abs(evaluation['evaluation']['dateErrorMonths']), 12)

    def test_estimates_are_compared_with_truth_over_the_same_area(self):
        series = self.material['series'][CANONICAL.id]
        spatial = series['land']['spatial']
        # Early in the record the estimate covers a small part of the land: matched and whole truth must differ.
        self.assertGreater(float(np.nanmax(np.abs(spatial['matched'][:30] - series['land']['truth'][:30]))), 0.05)
        self.assertTrue((spatial['coverage'][np.isfinite(spatial['coverage'])] <= 1).all())


if __name__ == '__main__':
    unittest.main()
