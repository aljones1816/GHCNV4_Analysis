"""Checks of the real-station extracts behind the story's "On Earth" insets, on made-up stations."""

import unittest

import numpy as np

from scripts.earth_story import annual_values, decode_spans, station_network
from scripts.ghcn_grid import Release
from scripts.periods import FIRST_YEAR


def release_of(stations):
    """`stations` is a list of (id, lat, lon, {year: twelve values}); returns a Release."""
    stations = sorted(stations, key=lambda each: each[0])
    station, year, values = [], [], []
    for position, (_, _, _, years) in enumerate(stations):
        for each_year, months in years.items():
            station.append(position)
            year.append(each_year)
            values.append(months)
    return Release(
        station_ids=np.array([each[0] for each in stations]),
        lat=np.array([each[1] for each in stations], dtype=float),
        lon=np.array([each[2] for each in stations], dtype=float),
        station=np.array(station),
        year=np.array(year),
        values=np.array(values, dtype=float),
        flagged=0,
    )


SEASON = np.array([0.0, 1, 4, 8, 12, 16, 18, 17, 13, 9, 4, 1])


class AnnualValues(unittest.TestCase):
    def test_anomaly_is_the_departure_from_the_stations_own_months(self):
        years = {year: SEASON + 5.0 for year in range(1961, 1991)}
        years[2000] = SEASON + 6.5
        release = release_of([('WARM', 10.0, 20.0, years)])
        absolute, anomaly, baseline_years, normal = annual_values(release, 'WARM', 1999, 2000)
        self.assertEqual(baseline_years, 30)
        self.assertAlmostEqual(normal, SEASON.mean() + 5.0)
        self.assertTrue(np.isnan(absolute[0]) and np.isnan(anomaly[0]))      # 1999 was never reported
        self.assertAlmostEqual(absolute[1], SEASON.mean() + 6.5)
        self.assertAlmostEqual(anomaly[1], 1.5)

    def test_a_year_with_a_missing_month_has_no_value(self):
        years = {year: SEASON.copy() for year in range(1961, 1991)}
        gappy = SEASON + 1.0
        gappy[6] = np.nan
        years[2001] = gappy
        release = release_of([('GAPS', 0.0, 0.0, years)])
        absolute, anomaly, _, _ = annual_values(release, 'GAPS', 2001, 2001)
        self.assertTrue(np.isnan(absolute[0]) and np.isnan(anomaly[0]))

    def test_two_climates_give_comparable_anomalies(self):
        warm = {year: SEASON + 20.0 for year in range(1961, 1991)}
        cold = {year: SEASON - 10.0 for year in range(1961, 1991)}
        warm[2005], cold[2005] = SEASON + 20.7, SEASON - 9.3
        release = release_of([('WARM', 10.0, 20.0, warm), ('COLD', 70.0, 20.0, cold)])
        warm_absolute, warm_anomaly, _, _ = annual_values(release, 'WARM', 2005, 2005)
        cold_absolute, cold_anomaly, _, _ = annual_values(release, 'COLD', 2005, 2005)
        self.assertAlmostEqual(warm_absolute[0] - cold_absolute[0], 30.0)
        self.assertAlmostEqual(warm_anomaly[0], cold_anomaly[0])

    def test_too_short_a_baseline_gives_no_anomaly(self):
        years = {year: SEASON.copy() for year in range(1981, 1991)}     # ten baseline years, fewer than fifteen
        years[2010] = SEASON + 1.0
        release = release_of([('LATE', 0.0, 0.0, years)])
        absolute, anomaly, baseline_years, _ = annual_values(release, 'LATE', 2010, 2010)
        self.assertEqual(baseline_years, 10)
        self.assertAlmostEqual(absolute[0], SEASON.mean() + 1.0)
        self.assertTrue(np.isnan(anomaly[0]))


class Network(unittest.TestCase):
    def setUp(self):
        baseline = {year: SEASON.copy() for year in range(1961, 1991)}
        early = {**baseline, **{year: SEASON.copy() for year in (1900, 1901, 1905)}}
        neighbour = {**baseline, 1901: SEASON.copy()}
        no_baseline = {year: SEASON.copy() for year in (1900, 1901, 1902)}
        # Paris and a neighbour in the same one-degree square, a station with no baseline, and one in Kansas.
        self.release = release_of([
            ('A', 48.2, 2.3, early), ('B', 48.7, 2.9, neighbour), ('C', 39.5, -98.5, baseline),
            ('D', 48.5, 2.5, no_baseline),
        ])
        self.network = station_network(self.release, 1995)

    def test_counts_are_of_stations_with_a_baseline(self):
        stations = self.network['stations']
        self.assertEqual(self.network['stations_ever'], 3)
        self.assertEqual(stations[0], 1)                       # 1900: A only; D has no baseline
        self.assertEqual(stations[1], 2)                       # 1901: A and B
        self.assertEqual(stations[2], 0)                       # 1902: D only, which does not count
        self.assertEqual(stations[1961 - FIRST_YEAR], 3)

    def test_spans_decode_to_the_years_each_square_reported(self):
        n_years = 1995 - FIRST_YEAR + 1
        occupied = decode_spans(self.network['spans'], n_years)
        self.assertEqual(len(self.network['squares']), 2)       # A and B share a square
        self.assertEqual(occupied.sum(axis=1).tolist(), self.network['squares_occupied'])
        paris = self.network['squares'].index((48 + 90) * 360 + (2 + 180))
        years = (np.flatnonzero(occupied[:, paris]) + FIRST_YEAR).tolist()
        self.assertEqual(years, [1900, 1901, 1905] + list(range(1961, 1991)))
        kansas = self.network['squares'].index((39 + 90) * 360 + (-99 + 180))
        self.assertEqual((np.flatnonzero(occupied[:, kansas]) + FIRST_YEAR).tolist(), list(range(1961, 1991)))


if __name__ == '__main__':
    unittest.main()
