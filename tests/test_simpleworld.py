"""Checks on Simple World: its geometry, that it is reproducible, that the climate and the
measurements are kept apart, and that the reconstruction recovers the known answer when it should.

    python3 -m unittest tests.test_simpleworld
"""

import json
import os
import unittest
import warnings

import numpy as np

from simpleworld import reconstruct as R
from simpleworld.climate import Climate, Field, ar1
from simpleworld.config import LANDMASSES, SCENARIOS, fingerprint, scenario
from simpleworld.export import summary
from simpleworld.geography import Grid, distance_km, inside
from simpleworld.homogenize import homogenize, snht
from simpleworld.world import build

WORLDS = {}


def world(name):
    """Each scenario is built once for the whole file: a world takes several seconds."""
    if name not in WORLDS:
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', RuntimeWarning)
            built = build(scenario(name))
            WORLDS[name] = (built, R.reconstruct(built))
    return WORLDS[name]


class Geometry(unittest.TestCase):
    def test_boxes_cover_the_sphere_and_shrink_towards_the_poles(self):
        grid = Grid(10, 2)
        self.assertAlmostEqual(grid.area.sum(), 2 * 36)                  # (sin 90 - sin -90) for each of 36 columns
        equator, polar = grid.area[grid.lat == 5][0], grid.area[grid.lat == 85][0]
        self.assertAlmostEqual(polar / equator, (1 - np.sin(np.radians(80))) / np.sin(np.radians(10)))
        self.assertLess(polar / equator, 0.09)

    def test_land_area_matches_the_shape_drawn(self):
        grid = Grid(10, 2)
        quadra = next(i for i, land in enumerate(LANDMASSES) if land['id'] == 'quadra')
        # A latitude-longitude rectangle on a sphere: width in longitude times the difference of the sines.
        exact = (95 / 360) * (np.sin(np.radians(72)) - np.sin(np.radians(32))) / 2
        # Land is counted in 2-degree boxes, so a coast that falls inside a box is a box out at most.
        self.assertAlmostEqual(grid.landmass_area(quadra).sum() / grid.area.sum(), exact, delta=0.001)
        cap = next(i for i, land in enumerate(LANDMASSES) if land['id'] == 'cap')
        self.assertAlmostEqual(grid.landmass_area(cap).sum() / grid.area.sum(), (1 - np.sin(np.radians(70))) / 2, places=4)

    def test_a_point_is_inside_a_triangle_or_not(self):
        triangle = [(-35, 25), (40, 25), (2, -48)]
        self.assertTrue(inside(triangle, np.array([0.0]), np.array([0.0]))[0])
        self.assertFalse(inside(triangle, np.array([0.0]), np.array([-40.0]))[0])       # west of it
        self.assertFalse(inside(triangle, np.array([26.0]), np.array([0.0]))[0])        # north of it
        self.assertTrue(inside(triangle, np.array([-40.0]), np.array([0.0]))[0])        # near its southern tip

    def test_distance_is_measured_on_the_sphere(self):
        quarter = np.pi * 6371.0 / 2
        self.assertAlmostEqual(float(distance_km(0, 0, 90, 0)), quarter, places=3)
        self.assertAlmostEqual(float(distance_km(0, 0, 0, 90)), quarter, places=3)
        # A degree of longitude is half as long at 60 degrees north.
        self.assertAlmostEqual(float(distance_km(60, 0, 60, 1)) / float(distance_km(0, 0, 0, 1)), 0.5, places=3)

    def test_an_average_weights_boxes_by_area(self):
        built, _ = world('canonical')
        grid = built.grid
        # sin^2(latitude) averages 1/3 over a sphere; a plain mean of the boxes would give 1/2.
        field = np.tile(np.sin(np.radians(grid.lat)) ** 2, (2, 1))
        self.assertAlmostEqual(float(R.average(built, field, grid.area)[0]), 1 / 3, places=2)
        self.assertAlmostEqual(float(field[0].mean()), 0.5, places=2)


class ClimateField(unittest.TestCase):
    def test_the_same_configuration_gives_the_same_world(self):
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', RuntimeWarning)
            again = build(scenario('canonical'))
        built, _ = world('canonical')
        self.assertEqual(again.fingerprint, built.fingerprint)
        np.testing.assert_array_equal(again.land_c, built.land_c)
        np.testing.assert_array_equal(again.stations.recorded_c, built.stations.recorded_c)
        np.testing.assert_array_equal(again.ocean.value_c, built.ocean.value_c)

    def test_another_seed_gives_another_world(self):
        self.assertNotEqual(fingerprint(scenario('canonical', seed=2)), fingerprint(scenario('canonical')))
        a, b = Climate(scenario('canonical', seed=2)), Climate(scenario('canonical'))
        self.assertFalse(np.array_equal(a.weather.strengths, b.weather.strengths))

    def test_a_random_field_has_unit_variance_and_fades_with_distance(self):
        rng = np.random.default_rng(3)
        field = Field(700, ar1(rng, 3000, Field.bumps_for(700), 0.0))
        lat, lon = np.array([20.0, 20.0, 20.0, 20.0]), np.array([0.0, 5.0, 10.0, 40.0])
        values = field.at(lat, lon)
        np.testing.assert_allclose(values.std(axis=0), 1, atol=0.06)
        correlation = np.corrcoef(values.T)[0]
        expected = np.exp(-(distance_km(20, 0, 20, lon) / 1400) ** 2)
        np.testing.assert_allclose(correlation, expected, atol=0.06)

    def test_the_signal_is_the_change_in_the_planets_mean(self):
        built, _ = world('canonical')
        grid, climate = built.grid, built.climate
        pattern = climate.pattern(grid.fine_lat, grid.fine_lon, grid.fine_land)
        self.assertAlmostEqual(float((pattern * grid.fine_area).sum() / grid.fine_area.sum()), 1.0, places=6)
        self.assertAlmostEqual(climate.signal[-1] - climate.signal[0], 1.3, places=2)

    def test_seasons_are_opposite_in_the_two_hemispheres(self):
        built, _ = world('canonical')
        north, south = built.climate.climatology(np.array([45.0, -45.0]), np.array([-100.0, -100.0]),
                                                 np.array([True, True]), np.array([0.0, 0.0]))
        self.assertEqual(int(np.argmax(north)), 6)
        self.assertEqual(int(np.argmin(south)), 6)

    def test_land_and_sea_are_different_quantities_with_different_behaviour(self):
        built, _ = world('canonical')
        land = np.nanstd(R.reference(built, built.land_c), axis=0)
        sea = np.nanstd(R.reference(built, built.ocean_c), axis=0)
        self.assertGreater(np.nanmedian(land), 2 * np.nanmedian(sea))


class ClimateAndMeasurementApart(unittest.TestCase):
    def test_a_scenario_that_changes_the_stations_leaves_the_climate_alone(self):
        canonical, _ = world('canonical')
        breaks, _ = world('breaks')
        np.testing.assert_array_equal(canonical.land_c, breaks.land_c)
        np.testing.assert_array_equal(canonical.ocean_c, breaks.ocean_c)
        self.assertFalse(np.array_equal(canonical.stations.recorded_c, breaks.stations.recorded_c))

    def test_a_scenario_that_changes_the_signal_keeps_the_weather_and_the_stations(self):
        canonical, _ = world('canonical')
        flat, _ = world('flat')
        np.testing.assert_array_equal(canonical.stations.lat, flat.stations.lat)
        difference = canonical.land_c - flat.land_c          # only the long-term signal differs
        self.assertLess(np.nanmax(np.abs(np.diff(difference, axis=0))), 0.05)

    def test_what_a_station_records_is_the_sum_of_its_parts(self):
        built, _ = world('canonical')
        s = built.stations
        seen = np.isfinite(s.recorded_c)
        noise = (s.recorded_c - s.actual_c - s.instrument_effect_c)[seen]
        self.assertLess(np.abs(noise).max(), 1.0)
        self.assertAlmostEqual(float(noise.mean()), 0.0, places=2)
        local = (s.actual_c - s.field_c - s.site_effect_c)
        self.assertAlmostEqual(float(local.std()), built.config['climate']['local_c'], places=2)

    def test_every_change_at_a_station_is_listed_with_its_true_size(self):
        built, _ = world('canonical')
        s = built.stations
        effect = s.site_effect_c + s.instrument_effect_c
        urban_step = s.urban / 1200          # a growing town adds this much a month, apart from any change
        for event in s.events[:60]:
            station, month = event['station'], event['month']
            others = sum(e['shift_c'] for e in s.events if e['station'] == station and e['month'] == month and e is not event)
            step = effect[month, station] - effect[month - 1, station] - urban_step[station] - others
            self.assertAlmostEqual(step, event['shift_c'], places=6)

    def test_a_station_is_silent_before_it_opens_and_after_it_closes(self):
        built, _ = world('canonical')
        s = built.stations
        for station in range(0, len(s), 17):
            self.assertTrue(np.isnan(s.recorded_c[:s.opened[station], station]).all())
            self.assertTrue(np.isnan(s.recorded_c[s.closed[station]:, station]).all())


class Reference(unittest.TestCase):
    def test_an_anomaly_does_not_depend_on_how_warm_the_place_is(self):
        built, _ = world('canonical')
        s = built.stations
        some = slice(0, 40)
        plain, _ = R.monthly_anomalies(built, s.recorded_c[:, some], s.lat[some], s.lon[some])
        shifted, _ = R.monthly_anomalies(built, s.recorded_c[:, some] + np.linspace(-20, 20, 40), s.lat[some], s.lon[some])
        np.testing.assert_allclose(plain, shifted, atol=1e-9)

    def test_anomalies_average_zero_over_the_reference_period_month_by_month(self):
        built, results = world('canonical')
        first, last = built.config['baseline']
        by_month = results['station_anomalies'].reshape(-1, 12, len(built.stations))[first - 1:last]
        with warnings.catch_warnings():
            warnings.simplefilter('ignore', RuntimeWarning)
            np.testing.assert_allclose(np.nan_to_num(np.nanmean(by_month, axis=0)), 0, atol=1e-9)

    def test_a_station_with_too_few_reference_years_is_not_used(self):
        built, results = world('canonical')
        s = built.stations
        first, last = built.config['baseline']
        used = np.isfinite(results['station_anomalies']).any(axis=0)
        closed_early = s.closed < (first - 1 + 10) * 12
        self.assertTrue(closed_early.any())
        self.assertFalse(used[closed_early].any())
        self.assertEqual(int(used.sum()), results['stations_used'])


class Homogenization(unittest.TestCase):
    def network(self, step=None, seed=0):
        """Eight stations 60 km apart that share their climate, each with its own noise. `step` is (station, year, size)."""
        rng = np.random.default_rng(seed)
        months = 100 * 12
        shared = rng.standard_normal(months) * 1.2 + np.linspace(0, 1, months)
        season = 8 * np.cos(2 * np.pi * (np.arange(months) % 12) / 12)
        values = shared[:, None] + season[:, None] + rng.standard_normal((months, 8)) * 0.3
        if step:
            station, year, size = step
            values[year * 12:, station] += size
        return values, np.full(8, 40.0), np.arange(8) * 0.7

    def test_the_test_statistic_finds_a_step(self):
        series = np.concatenate([np.zeros(30), np.ones(30)]) + np.random.default_rng(1).standard_normal(60) * 0.2
        k, statistic = snht(series)
        self.assertEqual(k, 30)
        self.assertGreater(statistic, 30)

    def test_a_step_is_found_at_the_right_station_and_measured(self):
        values, lat, lon = self.network(step=(3, 60, 0.8))
        adjusted, breaks = homogenize(values, lat, lon)
        self.assertEqual([(each['station'], each['year']) for each in breaks], [(3, 60)])
        self.assertAlmostEqual(breaks[0]['shift_c'], 0.8, delta=0.1)
        # The earlier part of the record is moved onto the footing of the later part.
        clean, _, _ = self.network()
        self.assertAlmostEqual(float((adjusted[:720, 3] - clean[:720, 3]).mean()), 0.8, delta=0.1)
        np.testing.assert_array_equal(adjusted[720:], values[720:])

    def test_records_without_steps_are_left_alone(self):
        values, lat, lon = self.network()
        adjusted, breaks = homogenize(values, lat, lon)
        self.assertEqual(breaks, [])
        np.testing.assert_array_equal(adjusted, values)

    def test_a_documented_change_too_small_to_find_is_still_measured(self):
        values, lat, lon = self.network(step=(5, 40, 0.15))
        _, unaided = homogenize(values, lat, lon)
        self.assertEqual(unaided, [])
        _, aided = homogenize(values, lat, lon, documented=[(5, 40 * 12)])
        self.assertEqual([(each['station'], each['year'], each['documented']) for each in aided], [(5, 40, True)])
        self.assertAlmostEqual(aided[0]['shift_c'], 0.15, delta=0.08)

    def test_a_change_of_climate_shared_by_all_is_not_removed(self):
        values, lat, lon = self.network()
        values[600:] += 1.5                    # every station warms together
        _, breaks = homogenize(values, lat, lon)
        self.assertEqual(breaks, [])


class KnownAnswer(unittest.TestCase):
    def test_perfect_thermometers_everywhere_recover_the_truth_exactly(self):
        """A reading of each box's true land temperature, gridded and averaged, is the true land record."""
        built, results = world('canonical')
        grid = built.grid
        land = np.flatnonzero(grid.land_fraction > 0)
        boxes = R.gridded(built, built.land_c[:, land], grid.lat[land], grid.lon[land])
        record = R.average(built, boxes, grid.land_area)
        np.testing.assert_allclose(record, results['truth']['land'], atol=1e-6)

    def test_the_planet_is_land_and_sea_weighted_by_area(self):
        built, results = world('canonical')
        grid, known = built.grid, results['truth']
        share = grid.land_area.sum() / grid.area.sum()
        np.testing.assert_allclose(known['planet'], share * known['land'] + (1 - share) * known['ocean'], atol=1e-9)

    def test_records_are_compared_with_the_truth_for_their_own_surface(self):
        _, results = world('canonical')
        self.assertEqual(results['against']['land_filled'], 'land')
        self.assertEqual(results['against']['ocean_corrected'], 'ocean')
        self.assertEqual(results['against']['planet_filled'], 'planet')

    def test_the_fleets_biases_are_estimated_from_the_readings(self):
        built, results = world('canonical')
        for method, true in built.config['ocean']['bias_c'].items():
            self.assertAlmostEqual(results['fleet_biases'][method], true, delta=0.03)

    def test_the_method_follows_the_world_and_not_a_wanted_answer(self):
        """The same stations, weather and method on a warming, an unchanging and a cooling planet."""
        for name, low, high in (('canonical', 0.7, 1.3), ('flat', -0.25, 0.25), ('cooling', -1.3, -0.6)):
            _, results = world(name)
            score = results['scores']['planet_filled']
            self.assertTrue(low < score['true_trend_c_per_century'] < high, name)
            self.assertAlmostEqual(score['trend_c_per_century'], score['true_trend_c_per_century'], delta=0.3, msg=name)
            self.assertLess(score['rmse'], 0.2, name)

    def test_a_plain_average_of_readings_is_far_worse_than_any_record_of_anomalies(self):
        _, results = world('canonical')
        scores = results['scores']
        self.assertGreater(scores['naive_absolute']['rmse'], 2 * scores['land_filled']['rmse'])
        # And still clearly worse over the years that every land record has.
        self.assertGreater(scores['naive_absolute']['common']['rmse'], 1.5 * scores['land_filled']['common']['rmse'])

    def test_records_of_one_surface_are_also_scored_over_the_same_years(self):
        _, results = world('canonical')
        scores, series = results['scores'], results['series']
        for surface in ('land', 'ocean', 'planet'):
            names = [name for name in series if name.startswith(surface) or (surface == 'land' and name.startswith('naive'))]
            spans = {(scores[name]['common']['first_year'], scores[name]['common']['years']) for name in names}
            self.assertEqual(len(spans), 1, surface)
            # The shared years are a subset of each record's own.
            for name in names:
                self.assertLessEqual(scores[name]['common']['years'], scores[name]['years'])
                self.assertAlmostEqual(scores[name]['common']['true_trend_c_per_century'],
                                       scores[names[0]]['common']['true_trend_c_per_century'])

    def test_the_lone_southern_station_is_weighed_and_its_reruns_change_only_what_they_say(self):
        from simpleworld import story
        built, results = world('canonical')
        lone = story.lone_station(built, results)
        s = built.stations
        self.assertLess(s.lat[lone['station']], 0)
        self.assertEqual(lone['first_year'], int(s.opened[lone['station']]) // 12 + 1)
        # While it is alone it is the whole southern half of the land record: the south's share of the land.
        grid = built.grid
        south_share = 100 * grid.land_area[grid.lat < 0].sum() / grid.land_area.sum()
        alone = lone['share_percent']['land'][lone['first_year'] - 1:lone['alone_until']]
        np.testing.assert_allclose(alone, south_share, atol=0.1)
        self.assertLess(lone['share_percent']['land'][lone['alone_until']], south_share / 2)
        # The published run is scored here exactly as everywhere else.
        for name, score in lone['runs']['published'].items():
            self.assertAlmostEqual(score['rmse'], results['scores'][name]['common']['rmse'], places=3)

    def test_the_truth_at_a_station_is_the_air_there_without_site_or_instrument(self):
        built, _ = world('canonical')
        s = built.stations
        np.testing.assert_allclose(s.place_c() + s.site_effect_c, s.actual_c)
        # It differs from the smooth field by the weather only that spot feels.
        self.assertAlmostEqual(float(np.std(s.place_c() - s.field_c)), built.config['climate']['local_c'], delta=0.01)

    def test_removing_steps_brings_the_land_record_closer_to_the_truth(self):
        for name in ('canonical', 'breaks'):
            _, results = world(name)
            self.assertLess(results['scores']['land_homogenized']['rmse'], results['scores']['land_raw']['rmse'], name)

    def test_every_scenario_is_defined(self):
        for name in SCENARIOS:
            self.assertEqual(scenario(name)['name'], name)


class PublishedFiles(unittest.TestCase):
    """The files the site reads are the ones this code makes."""

    def read(self, name):
        with open(os.path.join('public', 'data', name), encoding='utf-8') as source:
            return json.load(source)

    def test_the_main_file_is_the_canonical_world(self):
        built, results = world('canonical')
        published = self.read('simpleworld.json')
        self.assertEqual(published['fingerprint'], built.fingerprint)
        fresh = json.loads(json.dumps(summary(built, results)))
        for key in ('truth', 'series', 'scores', 'homogenization'):
            self.assertEqual(published[key], fresh[key], key)
        self.assertEqual(published['scenarios']['flat']['fingerprint'], world('flat')[0].fingerprint)

    def test_the_other_files_belong_to_the_same_world(self):
        built, _ = world('canonical')
        for name in ('simpleworld-fields.json', 'simpleworld-stations.json'):
            self.assertEqual(self.read(name)['fingerprint'], built.fingerprint, name)

    def test_the_storys_examples_are_what_the_story_says_they_are(self):
        story = self.read('simpleworld.json')['story']
        stations = self.read('simpleworld.json')['stations']
        self.assertLess(story['newcomer']['effect_c'], -0.5)              # a cold newcomer pulls the average down
        self.assertLess(story['newcomer']['own_mean_c'], story['newcomer']['others_mean_c'] - 5)
        moved = story['relocation']
        self.assertGreater(abs(moved['true_shift_c']), 0.8)
        self.assertGreaterEqual(len(moved['neighbours']), 4)
        self.assertAlmostEqual(moved['estimated_shift_c'], moved['true_shift_c'], delta=0.3)
        crowded, sparse = story['two_regions']['regions']
        self.assertAlmostEqual(crowded['area_million_km2'], sparse['area_million_km2'], places=1)
        self.assertGreater(len(crowded['stations']), 3 * len(sparse['stations']))
        self.assertGreater(len(sparse['stations']), 0)
        self.assertTrue(all(stations['used'][example['station']] for example in story['withheld']['sample']))


if __name__ == '__main__':
    unittest.main()
