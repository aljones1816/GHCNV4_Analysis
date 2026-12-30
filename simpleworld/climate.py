"""The temperature of Simple World: a statistical field defined at every point of the planet and every month.

This is not a physical model of an atmosphere. It is a synthetic field with
the statistical features that matter for building a temperature record, made
so that the right answer is known everywhere:

    temperature = reference climatology (a fixed value for each place and calendar month)
                + long-term signal      (one curve for the planet, scaled by a fixed pattern)
                + slow variability      (lasts years, reaches thousands of km)
                + weather               (lasts a month or two, reaches hundreds of km)

Over land the quantity is the temperature of the air near the ground; over
sea it is the temperature of the sea surface. The two are built from the same
random fields with different sizes, a simplification the documentation
discusses.

The two random parts are sums of smooth bumps centred on points spread evenly
over the sphere, each bump's strength following its own AR(1) series. That
makes a field that can be evaluated at any point, whose correlation between
two places falls off with distance as exp(-(d / 2L)^2).
"""

import numpy as np

from scripts.ghcn_grid import cell_areas, cell_centres
from simpleworld.config import RADIUS_KM
from simpleworld.geography import is_land

# One independent stream of random numbers for each part of a world, so that
# changing (say) the stations of a scenario leaves its weather untouched.
STREAMS = {'weather': 1, 'slow': 2, 'offset': 3, 'pattern': 4, 'sites': 5, 'events': 6, 'noise': 7, 'local': 8,
           'missing': 9, 'ships': 10, 'buoys': 11, 'names': 12}


def stream(config, name):
    return np.random.default_rng([config['seed'], STREAMS[name]])


def unit_vectors(lat, lon):
    lat, lon = np.radians(np.asarray(lat, float)), np.radians(np.asarray(lon, float))
    return np.stack([np.cos(lat) * np.cos(lon), np.cos(lat) * np.sin(lon), np.sin(lat)], axis=-1).astype(np.float32)


def spread_points(count):
    """`count` points spread evenly over the sphere (a Fibonacci lattice), as (lat, lon) in degrees."""
    i = np.arange(count) + 0.5
    lat = np.degrees(np.arcsin(1 - 2 * i / count))
    lon = (i * 180 * (3 - np.sqrt(5))) % 360 - 180
    return lat, lon


def ar1(rng, months, count, persistence):
    """months x count series, each with mean 0, variance 1 and the given correlation from one month to the next."""
    series = np.empty((months, count), dtype=np.float32)
    series[0] = rng.standard_normal(count)
    scale = np.sqrt(1 - persistence ** 2)
    for month in range(1, months):
        series[month] = persistence * series[month - 1] + scale * rng.standard_normal(count)
    return series


class Field:
    """A random field with variance 1 everywhere and a chosen reach, defined at every point of the sphere."""

    def __init__(self, length_km, strengths):
        self.length_km = length_km
        # Bumps a length apart overlap enough for the field between them to be smooth.
        count = strengths.shape[-1]
        self.centres = unit_vectors(*spread_points(count))
        self.strengths = strengths          # (months x bumps) for a field that changes, (bumps,) for a fixed one

    @staticmethod
    def bumps_for(length_km):
        return int(np.ceil(4 * np.pi * RADIUS_KM ** 2 / length_km ** 2))

    def basis(self, lat, lon):
        """points x bumps: how much of each bump is felt at each point, scaled so the field's variance is 1."""
        angle = np.arccos(np.clip(unit_vectors(lat, lon) @ self.centres.T, -1, 1))
        weight = np.exp(-0.5 * (angle * (RADIUS_KM / self.length_km)) ** 2)
        return weight / np.sqrt((weight ** 2).sum(axis=1, keepdims=True))

    def at(self, lat, lon):
        """The field at the given points: months x points, or just points for a fixed field."""
        return self.strengths @ self.basis(lat, lon).T


class Climate:
    def __init__(self, config):
        self.config = config
        self.c = c = config['climate']
        self.months = config['years'] * 12

        weather, slow = c['weather'], c['slow']
        self.weather = Field(weather['length_km'], ar1(stream(config, 'weather'), self.months,
                                                       Field.bumps_for(weather['length_km']), weather['persistence']))
        n_slow = Field.bumps_for(slow['length_km'])
        self.slow = Field(slow['length_km'], ar1(stream(config, 'slow'), self.months, n_slow, slow['persistence']))
        # Two fixed fields with the slow field's reach: lasting regional differences in the
        # climatology, and regional differences in how strongly the long-term signal is felt.
        self.offset = Field(slow['length_km'], stream(config, 'offset').standard_normal(n_slow).astype(np.float32))
        self.regional = Field(slow['length_km'], stream(config, 'pattern').standard_normal(n_slow).astype(np.float32))

        years, values = zip(*c['signal'])
        mid_month = 1 + (np.arange(self.months) + 0.5) / 12
        self.signal = np.interp(mid_month, years, values)

        # The pattern is scaled so that its mean over the whole planet is 1:
        # `signal` is then exactly the change in the planet's mean temperature.
        lat, lon = cell_centres(config['fine_deg'])
        area = cell_areas(config['fine_deg'])
        self._pattern_mean = float((self._raw_pattern(lat, lon, is_land(lat, lon)) * area).sum() / area.sum())

    def _raw_pattern(self, lat, lon, land):
        p = self.c['pattern']
        sine = np.sin(np.radians(lat))
        return (1 + p['land'] * land + p['north'] * np.clip(sine, 0, None) ** 2 + p['south'] * np.clip(-sine, 0, None) ** 2
                + p['regional'] * self.regional.at(lat, lon))

    def pattern(self, lat, lon, land):
        """How strongly the long-term signal is felt at each point, as a multiple of the planet's mean."""
        return self._raw_pattern(np.asarray(lat, float), np.asarray(lon, float), np.asarray(land)) / self._pattern_mean

    def climatology(self, lat, lon, land, elevation_m):
        """points x 12: the reference temperature of each calendar month, before any change or weather."""
        c = self.c
        lat, lon, land = np.asarray(lat, float), np.asarray(lon, float), np.asarray(land, bool)
        sine = np.sin(np.radians(lat))[:, None]
        mid_month = np.arange(12)[None, :] + 0.5
        base = c['equator_c'] - c['pole_drop_c'] * sine ** 2
        offset = self.offset.at(lat, lon)[:, None]

        def season(size, peak):
            return size * sine * np.cos(2 * np.pi * (mid_month - peak) / 12)

        on_land = (base + season(c['season_land_c'], c['season_peak_land']) + c['regional_offset_c']['land'] * offset
                   - c['lapse_c_per_km'] * np.asarray(elevation_m, float)[:, None] / 1000)
        at_sea = np.maximum(base + season(c['season_ocean_c'], c['season_peak_ocean'])
                            + c['regional_offset_c']['ocean'] * offset, c['sea_freezes_c'])
        return np.where(land[:, None], on_land, at_sea)

    def parts(self, lat, lon, land):
        """The three parts of the departure from the climatology, each months x points."""
        c = self.c
        lat, lon, land = np.asarray(lat, float), np.asarray(lon, float), np.asarray(land, bool)
        poleward = np.abs(np.sin(np.radians(lat)))
        weather_size = np.where(land, c['weather']['land_equator_c']
                                + (c['weather']['land_pole_c'] - c['weather']['land_equator_c']) * poleward,
                                c['weather']['ocean_c'])
        slow_size = np.where(land, c['slow']['land_c'], c['slow']['ocean_c'])
        return {
            'signal': (self.signal[:, None] * self.pattern(lat, lon, land)[None, :]).astype(np.float32),
            'slow': self.slow.at(lat, lon) * slow_size.astype(np.float32),
            'weather': self.weather.at(lat, lon) * weather_size.astype(np.float32),
        }

    def departure(self, lat, lon, land):
        """months x points: temperature minus the reference climatology."""
        return sum(self.parts(lat, lon, land).values())
