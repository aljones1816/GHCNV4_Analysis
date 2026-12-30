"""The known climate of Simple World: monthly land air temperature and sea surface temperature.

This is a statistical field, not climate dynamics. At any point and month,

    temperature = local climatology (by calendar month)
                + long-term signal (one course in time, scaled by a spatial pattern)
                + year-to-year variability (smooth random patterns with persistence)

One function gives the value at any point, and the same function is used for
the stations and, averaged over the points inside each cell, for the gridded
truth. The field takes no input from the observing network: stations opening,
closing or moving cannot change it.

Land air temperature and sea surface temperature are separate quantities. By
assumption they share the planetary and regional variability patterns (the
sea surface at a smaller amplitude) and the course of the long-term signal;
the land alone has local variability and the sea has a slow pattern of its own.
"""

from dataclasses import dataclass

import numpy as np

from model.config import FIRST_YEAR, N_MONTHS, N_YEARS, REFERENCE_PERIOD, SEED, FieldSettings
from model.geometry import great_circle_km

# Random streams. The field draws from stream 1 only; observations use stream 2.
FIELD_STREAM = 1
FAMILIES = ('planetary', 'regional', 'local', 'ocean_own')


def random_stream(seed, *key):
    """A reproducible generator for one named purpose: PCG64 seeded from (seed, key)."""
    return np.random.Generator(np.random.PCG64(np.random.SeedSequence(seed, spawn_key=key)))


def fibonacci_sphere(count):
    """Evenly spread points on the sphere, as (lat, lon) in degrees."""
    index = np.arange(count)
    z = 1 - (2 * index + 1) / count
    lon = (index * 137.50776405003785) % 360 - 180
    return np.degrees(np.arcsin(z)), lon


def persistent_noise(rng, count, persistence):
    """count series of N_MONTHS values with unit variance and the given month-to-month persistence (AR(1))."""
    shocks = rng.standard_normal((N_MONTHS, count))
    series = np.empty((N_MONTHS, count))
    series[0] = shocks[0]
    scale = np.sqrt(1 - persistence ** 2)
    for month in range(1, N_MONTHS):
        series[month] = persistence * series[month - 1] + scale * shocks[month]
    return series.T


@dataclass(frozen=True)
class Family:
    lat: np.ndarray
    lon: np.ndarray
    width_km: float
    sd: float
    coefficients: np.ndarray   # centres x months

    def pattern(self, lat, lon):
        """Weights of each centre at each point (points x centres), scaled so the sum has unit variance."""
        distance = great_circle_km(np.asarray(lat)[:, None], np.asarray(lon)[:, None], self.lat[None, :], self.lon[None, :])
        bumps = np.exp(-0.5 * (distance / self.width_km) ** 2)
        return bumps / np.sqrt((bumps ** 2).sum(axis=1, keepdims=True))


def signal_course():
    """The long-term signal's course in time, month by month: 0 in January 1900, 1 in December 2020.

    A slow rise throughout with a faster rise late in the record. The shape is
    a design choice; the scenarios scale it up, down or to zero.
    """
    year = FIRST_YEAR + (np.arange(N_MONTHS) + 0.5) / 12

    def shape(y):
        return 0.3 * (y - FIRST_YEAR) / N_YEARS + 0.7 / (1 + np.exp(-(y - 1978) / 14))

    low, high = shape(FIRST_YEAR + 0.5 / 12), shape(FIRST_YEAR + N_YEARS - 0.5 / 12)
    return (shape(year) - low) / (high - low)


class ClimateField:
    def __init__(self, settings=FieldSettings(), seed=SEED):
        self.settings = settings
        self.seed = seed
        self.course = signal_course()
        self.families = {}
        for stream, name in enumerate(FAMILIES):
            count, width, persistence, sd = getattr(settings, name)
            lat, lon = fibonacci_sphere(count)
            coefficients = persistent_noise(random_stream(seed, FIELD_STREAM, stream), count, persistence)
            self.families[name] = Family(lat, lon, width, sd, coefficients)

    # --- the three terms, each as a function of position ---

    @staticmethod
    def climatology(lat, lon, kind):
        """Mean temperature for each calendar month before any signal or variability (points x 12), deg C."""
        phi, lam = np.radians(lat), np.radians(lon)
        month = np.arange(12)
        if kind == 'land':
            annual = 27 - 34 * np.abs(np.sin(phi)) ** 1.7 + 1.7 * np.sin(lam) * np.cos(phi)
            # Warmest in July north of the equator and in January south of it.
            swing = 15 * np.sin(phi) * (0.3 + 0.7 * np.abs(np.sin(phi)))
            return annual[:, None] + swing[:, None] * np.cos(2 * np.pi * (month - 6) / 12)[None, :]
        # The sea surface: a smaller seasonal swing, largest in mid-latitudes, a month later than on land.
        annual = 25 - 25 * np.abs(np.sin(phi)) ** 1.7
        swing = 9 * np.sin(phi) * np.cos(phi) ** 2
        return annual[:, None] + swing[:, None] * np.cos(2 * np.pi * (month - 7) / 12)[None, :]

    def signal_pattern(self, lat, lon, kind):
        """How much of the long-term signal each point receives, in deg C over the whole record."""
        phi, lam = np.radians(lat), np.radians(lon)
        gradient = self.settings.signal_gradient
        if kind == 'land':
            pattern = 1 + gradient * (0.9 * np.sin(phi) ** 2 - 0.3 + 0.2 * np.cos(lam - np.radians(60)))
            return self.settings.signal_land_c * pattern
        pattern = 1 + gradient * (0.6 * np.sin(phi) ** 2 - 0.2)
        return self.settings.signal_land_c * self.settings.signal_ocean_share * pattern

    def variability_patterns(self, lat, lon, kind):
        """For each family in play, (points x centres) weights in deg C."""
        settings = self.settings
        polar = 1 + settings.land_polar_factor * np.abs(np.sin(np.radians(lat)))
        if kind == 'land':
            return {name: polar[:, None] * self.families[name].sd * self.families[name].pattern(lat, lon)
                    for name in ('planetary', 'regional', 'local')}
        shared = settings.ocean_shared_share * polar[:, None]
        patterns = {name: shared * self.families[name].sd * self.families[name].pattern(lat, lon)
                    for name in ('planetary', 'regional')}
        patterns['ocean_own'] = self.families['ocean_own'].sd * self.families['ocean_own'].pattern(lat, lon)
        return patterns

    # --- the field ---

    def values(self, lat, lon, kind, average=None):
        """Temperature in deg C at each point for every month (points x months).

        kind is 'land' for near-surface air temperature or 'ocean' for sea
        surface temperature. With `average` (cells x points, rows summing to
        one) the result is the mean over the points of each cell instead; the
        field is linear in its patterns, so the patterns are averaged first.
        """
        lat, lon = np.atleast_1d(np.asarray(lat, dtype=float)), np.atleast_1d(np.asarray(lon, dtype=float))
        climatology = self.climatology(lat, lon, kind)
        signal = self.signal_pattern(lat, lon, kind)
        patterns = self.variability_patterns(lat, lon, kind)
        if average is not None:
            climatology, signal = average @ climatology, average @ signal
            patterns = {name: average @ weights for name, weights in patterns.items()}
        result = np.tile(climatology, (1, N_YEARS)) + np.outer(signal, self.course)
        for name, weights in patterns.items():
            result += weights @ self.families[name].coefficients
        return result


def reference_means(values, reference=REFERENCE_PERIOD):
    """Mean of each calendar month over the reference years (points x 12). NaN months are skipped."""
    by_year = values.reshape(values.shape[0], N_YEARS, 12)
    selected = by_year[:, reference[0] - FIRST_YEAR:reference[1] - FIRST_YEAR + 1, :]
    count = np.isfinite(selected).sum(axis=1)
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(count > 0, np.nansum(selected, axis=1) / count, np.nan)


def true_anomalies(values, reference=REFERENCE_PERIOD):
    """The field as departures from its own reference-period mean for each calendar month."""
    return values - np.tile(reference_means(values, reference), (1, N_YEARS))
