"""Numbers for the story on the home page.

The story explains how a temperature record is built, and wherever it can it
shows the idea on real observations. Those need the stations themselves, which
the browser does not have, so they are worked out here from NOAA's
GHCN-Monthly files and written to public/data/story.json and
public/data/stations.json.

Nothing in this file feeds the site's temperature record. The record is built
by ghcn_grid, ocean_grid, combined_grid and regions, and does not estimate
values for places without observations. The spatial estimates below (a
station's anomaly from its neighbours') are demonstrations of a method the
record does not use, and the story says so.

Every example station is named in this file. The stations for the
"hide a thermometer" experiment are drawn at random with a fixed seed from
bands of network density, so that poorly estimated stations are shown along
with well estimated ones.
"""

import glob
import os

import numpy as np
import pandas as pd

from scripts.ghcn_grid import BASELINE, GRID_SIZE, MIN_BASELINE_YEARS, release_folder, station_anomalies
from scripts.regions import contiguous_us_stations

EARTH_RADIUS_KM = 6371.0

# ---------------------------------------------------------------- stations

# The map of the network steps through decades from here.
FIRST_DECADE = 1850


def read_inventory(kind='qcu'):
    """Name and elevation of every station in a release's inventory, indexed by station id."""
    (path,) = glob.glob(os.path.join(release_folder(kind), '*.inv'))
    inventory = pd.read_fwf(path, colspecs=[(0, 11), (31, 37), (38, 68)], names=['station', 'elevation', 'name'],
                            dtype={'station': str})
    return inventory.drop_duplicates('station').set_index('station')


def read_countries():
    """NOAA's two-letter country codes, the first two characters of a station id, as {code: name}.

    From ghcnm-countries.txt, which NOAA publishes beside the station files
    and which is kept in this folder because the release archive leaves it out.
    """
    countries = {}
    with open(os.path.join(os.path.dirname(__file__), 'ghcn_countries.txt'), encoding='utf-8') as lines:
        for line in lines:
            code, _, name = line.strip().partition(' ')
            if code and name:
                countries[code] = name.strip()
    return countries


def tidy_name(name):
    """'ALICE_SPRINGS_AIRPORT' as 'Alice Springs Airport'."""
    return ' '.join(word.capitalize() for word in str(name).replace('_', ' ').split())


def reporting_years(release):
    """(first year, last year, decade mask) per station, from the values that passed quality control.

    Bit d of the mask is set if the station has a value in the decade starting
    FIRST_DECADE + 10 * d. Anything before FIRST_DECADE counts in bit 0.
    """
    has_value = np.isfinite(release.values).any(axis=1)
    station = release.station[has_value]
    year = release.year[has_value]
    n_stations = len(release.station_ids)
    first = np.full(n_stations, 9999)
    last = np.zeros(n_stations, dtype=int)
    np.minimum.at(first, station, year)
    np.maximum.at(last, station, year)
    decade = np.clip((year - FIRST_DECADE) // 10, 0, None)
    mask = np.zeros(n_stations, dtype=np.int64)
    np.bitwise_or.at(mask, station, np.left_shift(1, decade).astype(np.int64))
    return first, last, mask


def stations_file(release, anomalies):
    """Where every station is and when it reported: what the maps of the network draw.

    Returns two files' worth. The first is what the maps draw: positions in
    hundredths of a degree, the decades each station reported in, and
    `baseline`, which marks the stations with enough years in the reference
    period to have anomalies (the ones the record can use). The second is
    what the data explorer adds when a station is picked out: its id, name,
    elevation, and first and last year. Both list the stations in the same
    order, that of release.station_ids.
    """
    first, last, mask = reporting_years(release)
    has_anomaly = np.zeros(len(release.station_ids), dtype=bool)
    has_anomaly[release.station[np.isfinite(anomalies).any(axis=1)]] = True
    located = np.isfinite(release.lat) & np.isfinite(release.lon) & (last > 0)
    keep = np.flatnonzero(located)
    inventory = read_inventory().reindex(release.station_ids[keep])
    elevation = inventory['elevation'].to_numpy(float)
    positions = {
        'schema': 1,
        'source': 'NOAA GHCN-Monthly v4, unadjusted (QCU)',
        'first_decade': FIRST_DECADE,
        'unit': 'lat and lon in hundredths of a degree',
        'count': int(len(keep)),
        'lat': [int(round(value * 100)) for value in release.lat[keep]],
        'lon': [int(round(value * 100)) for value in release.lon[keep]],
        'decades': [int(value) for value in mask[keep]],
        'baseline': ''.join('1' if value else '0' for value in has_anomaly[keep]),
        # '1' for a station in the contiguous United States, which the story's map counts.
        'conus': ''.join('1' if value else '0' for value in contiguous_us_stations(release)[keep]),
        # How long the records are: last year minus first year, plus one.
        'median_span_years': int(np.median(last[keep] - first[keep] + 1)),
        'century_or_more': int(((last[keep] - first[keep] + 1) >= 100).sum()),
    }
    names = {
        'schema': 1,
        'source': 'NOAA GHCN-Monthly v4 inventory',
        'id': [str(value) for value in release.station_ids[keep]],
        'name': [tidy_name(value) for value in inventory['name']],
        'first': [int(value) for value in first[keep]],
        'last': [int(value) for value in last[keep]],
        # 9999 in the inventory means the elevation is not known.
        'elevation': [None if not np.isfinite(value) or value >= 9000 else int(round(value)) for value in elevation],
        # The first two characters of an id are the station's country.
        'countries': read_countries(),
    }
    return positions, names


# ---------------------------------------------------------------- shared helpers

def great_circle_km(lat1, lon1, lat2, lon2):
    """Distance over the sphere between points given in degrees (the haversine formula)."""
    lat1, lon1, lat2, lon2 = (np.radians(np.asarray(value, dtype=float)) for value in (lat1, lon1, lat2, lon2))
    a = np.sin((lat2 - lat1) / 2) ** 2 + np.cos(lat1) * np.cos(lat2) * np.sin((lon2 - lon1) / 2) ** 2
    return EARTH_RADIUS_KM * 2 * np.arcsin(np.sqrt(np.clip(a, 0, 1)))


def monthly_table(release, values, first_year, last_year):
    """stations x months array from first_year to last_year, NaN where a station has no value."""
    n_months = (last_year - first_year + 1) * 12
    table = np.full((len(release.station_ids), n_months), np.nan)
    rows = np.flatnonzero((release.year >= first_year) & (release.year <= last_year))
    start = (release.year[rows] - first_year) * 12
    for month in range(12):
        table[release.station[rows], start + month] = values[rows, month]
    return table


def annual_from_monthly(table, min_months=10):
    """stations x years: the mean of each year's months, for years with at least min_months of them."""
    by_year = table.reshape(table.shape[0], -1, 12)
    months = np.isfinite(by_year).sum(axis=2)
    with np.errstate(invalid='ignore', divide='ignore'):
        means = np.nansum(by_year, axis=2) / months
    return np.where(months >= min_months, means, np.nan)


def index_of(release, station_id):
    position = int(np.searchsorted(release.station_ids, station_id))
    if position >= len(release.station_ids) or release.station_ids[position] != station_id:
        raise KeyError(f'Station {station_id} is not in the release')
    return position


def rounded(values, decimals=2):
    """JSON-ready list: rounded numbers, None where there is no value."""
    return [None if not np.isfinite(value) else round(float(value), decimals) for value in np.asarray(values).ravel()]


def hundredths(values):
    """Compact JSON-ready list in hundredths of a degree, None where there is no value."""
    return [None if not np.isfinite(value) else int(round(float(value) * 100)) for value in np.asarray(values).ravel()]


COUNTRIES = read_countries()


def describe_station(release, inventory, position, name=None):
    station_id = release.station_ids[position]
    elevation = float(inventory.loc[station_id, 'elevation'])
    return {
        'id': str(station_id),
        'name': name or tidy_name(inventory.loc[station_id, 'name']),
        'country': COUNTRIES.get(str(station_id)[:2], ''),
        'lat': round(float(release.lat[position]), 2),
        'lon': round(float(release.lon[position]), 2),
        'elevation_m': None if elevation >= 9000 else int(round(elevation)),
    }


# ---------------------------------------------------------------- chapter 1 and 2: single stations

# The station of the first chapter, whose daily readings are in daily-example.json.
THERMOMETER = ('USW00094728', 'Central Park, New York')

# Three very different climates for the chapter on anomalies: a subarctic
# continental one with the largest seasonal swing of any long record, a
# humid one on the equator with almost none, and a desert in the Southern
# Hemisphere whose seasons run the other way round.
CLIMATES = [
    ('RSM00024959', 'Yakutsk, Siberia'),
    ('BRM00082331', 'Manaus, Brazil'),
    ('ASN00015590', 'Alice Springs, Australia'),
]


def station_record(release, inventory, station_id, name, first_year, last_year):
    """One station's monthly mean temperatures and its normals for each calendar month.

    The normals are the station's own average for each calendar month over
    BASELINE, which is what station_anomalies subtracts.
    """
    position = index_of(release, station_id)
    absolute = monthly_table(release, release.values, first_year, last_year)[position]
    by_year = absolute.reshape(-1, 12)
    years = np.arange(first_year, last_year + 1)
    in_baseline = (years >= BASELINE[0]) & (years <= BASELINE[1])
    counts = np.isfinite(by_year[in_baseline]).sum(axis=0)
    if (counts < MIN_BASELINE_YEARS).any():
        raise ValueError(f'{station_id}: too few years in {BASELINE} for a normal in every month')
    normals = np.nanmean(by_year[in_baseline], axis=0)
    return {
        **describe_station(release, inventory, position, name),
        'first_year': first_year,
        'monthly': hundredths(absolute),
        'normals': rounded(normals, 2),
        'baseline_years': [int(value) for value in counts],
    }


# ---------------------------------------------------------------- chapter 4: a station with a break

# Garmisch-Partenkirchen in the Bavarian Alps. Its unadjusted record steps
# down by about a degree against every one of its neighbours between 1967 and
# 1968. It was found by searching the two NOAA files for stations whose
# adjustment is a single large step and which have many long-lived neighbours;
# it is used because the step is unusually clean, which makes the method easy
# to see. Most breaks are smaller and harder to find than this one.
BREAK_STATION = ('GMM00010963', 'Garmisch-Partenkirchen')
BREAK_FIRST_YEAR = 1936
NEIGHBOUR_RADIUS_KM = 100
NEIGHBOUR_NAMES = {
    'GM000004155': 'Zugspitze',
    'GME00004418': 'Mittenwald',
    'GME00004632': 'Schwangau',
    'AU000011801': 'Innsbruck',
    'GM000010962': 'Hohenpeißenberg',
    'AUE00002220': 'Patscherkofel',
    'GMW00034197': 'Bad Tölz',
    'GME00121114': 'Oberstdorf',
    'GME00102412': 'Kempten',
    'GMW00034169': 'Landsberg',
    'AUXLT483644': 'Obergurgl-Vent',
    'GME00121198': 'Wendelstein',
}


def break_example(unadjusted, adjusted, inventory, last_year):
    """One station and its neighbours as yearly anomalies, with NOAA's adjustment of the station.

    Yearly anomalies are from the unadjusted file, each station against its
    own BASELINE normals. The adjustment is the adjusted file's yearly mean
    minus the unadjusted one, for years with all twelve months in both.
    """
    first_year = BREAK_FIRST_YEAR
    station_id, name = BREAK_STATION
    position = index_of(unadjusted, station_id)
    yearly = annual_from_monthly(monthly_table(unadjusted, station_anomalies(unadjusted), first_year, last_year))

    distance = great_circle_km(unadjusted.lat[position], unadjusted.lon[position], unadjusted.lat, unadjusted.lon)
    n_years = last_year - first_year + 1
    # A neighbour has to cover most of the years, on both sides of the break.
    long_lived = np.isfinite(yearly).sum(axis=1) >= 0.7 * n_years
    near = np.flatnonzero((distance <= NEIGHBOUR_RADIUS_KM) & (distance > 0) & long_lived)
    near = near[np.argsort(distance[near])]

    absolute = {kind: annual_from_monthly(monthly_table(release, release.values, first_year, last_year),
                                          min_months=12)[index_of(release, station_id)]
                for kind, release in (('raw', unadjusted), ('adjusted', adjusted))}
    return {
        'station': describe_station(unadjusted, inventory, position, name),
        'first_year': first_year,
        'baseline': list(BASELINE),
        'anomaly': rounded(yearly[position], 3),
        'adjustment': rounded(absolute['adjusted'] - absolute['raw'], 3),
        'neighbours': [{
            **describe_station(unadjusted, inventory, each, NEIGHBOUR_NAMES.get(str(unadjusted.station_ids[each]))),
            'km': int(round(distance[each])),
            'anomaly': rounded(yearly[each], 3),
        } for each in near],
    }


# ---------------------------------------------------------------- chapter 5: two regions

# Two patches of land of the same area. The second is narrower in longitude
# because a degree of longitude is longer at the equator (see region_area).
REGION_PAIR = [
    {'id': 'europe', 'name': 'Central Europe', 'south': 45.0, 'north': 55.0, 'west': 5.0, 'east': 20.0},
    {'id': 'congo', 'name': 'The Congo Basin', 'south': -5.0, 'north': 5.0, 'west': 15.0, 'east': None},
]


def region_area(region):
    """Area of a latitude-longitude rectangle on the sphere, in million km2."""
    width = np.radians(region['east'] - region['west'])
    height = np.sin(np.radians(region['north'])) - np.sin(np.radians(region['south']))
    return float(EARTH_RADIUS_KM ** 2 * width * height / 1e6)


def equal_area_pair():
    """REGION_PAIR with the second region's eastern edge set so that the two areas are equal."""
    first, second = (dict(region) for region in REGION_PAIR)
    height = np.sin(np.radians(second['north'])) - np.sin(np.radians(second['south']))
    second['east'] = round(second['west'] + np.degrees(region_area(first) * 1e6 / EARTH_RADIUS_KM ** 2 / height), 2)
    return first, second


def two_regions(release, anomalies, first_year, last_year):
    """Yearly anomalies of two equal-area regions, and of their stations pooled.

    For each region and year: the number of stations with a yearly anomaly,
    and their mean. `pooled` is the mean over every station of both regions
    with each station counting once; `by_region` is the mean of the two
    regional means, which is what counting each region once gives.
    """
    yearly = annual_from_monthly(monthly_table(release, anomalies, first_year, last_year))
    regions = equal_area_pair()
    members = []
    for region in regions:
        with np.errstate(invalid='ignore'):
            members.append((release.lat >= region['south']) & (release.lat < region['north'])
                           & (release.lon >= region['west']) & (release.lon < region['east']))
    with np.errstate(invalid='ignore', divide='ignore'):
        means = [np.nanmean(yearly[inside], axis=0) for inside in members]
        pooled = np.nanmean(yearly[members[0] | members[1]], axis=0)
    by_region = (means[0] + means[1]) / 2

    def places(inside):
        """Where the region's stations are, and the years each has a value, for the map."""
        rows = np.flatnonzero(inside & np.isfinite(yearly).any(axis=1))
        return {
            'lat': [int(round(value * 100)) for value in release.lat[rows]],
            'lon': [int(round(value * 100)) for value in release.lon[rows]],
            # One character per year from first_year: '1' if the station has a yearly anomaly.
            'years': [''.join('1' if value else '0' for value in np.isfinite(yearly[row])) for row in rows],
        }

    return {
        'first_year': first_year,
        'regions': [{
            **region,
            'area_million_km2': round(region_area(region), 3),
            'stations': [int(value) for value in np.isfinite(yearly[inside]).sum(axis=0)],
            'anomaly': rounded(mean, 3),
            'places': places(inside),
        } for region, inside, mean in zip(regions, members, means)],
        'pooled': rounded(pooled, 3),
        'by_region': rounded(by_region, 3),
    }


# ---------------------------------------------------------------- chapter 6: between thermometers

# Monthly anomalies over these years are what the correlations and the
# withheld-station experiment use: thirty recent years with dense coverage.
ESTIMATE_YEARS = (1991, 2020)
# The browser gets fewer years, to keep the file small.
SHOWN_YEARS = (2001, 2020)

# The estimate of a station's anomaly from its neighbours: the nearest
# MAX_NEIGHBOURS stations within RADIUS_KM that reported that month, each
# weighted by 1 - distance / RADIUS_KM. The radius and the linear weight are
# those Hansen and Lebedeff (1987) introduced and NASA's GISTEMP still uses
# to spread a station's anomaly; limiting the average to the nearest few
# stations is a simplification made here so that the browser can repeat the
# calculation from a short list of neighbours.
RADIUS_KM = 1200.0
MAX_NEIGHBOURS = 8

MIN_MONTHS_TARGET = 0.95   # share of ESTIMATE_YEARS a withheld station must have
MIN_MONTHS_NEIGHBOUR = 0.5


def taper_weights(distance_km, radius_km=RADIUS_KM):
    """Weight of a neighbour at each distance: 1 beside the target, falling in a straight line to 0 at the radius."""
    return np.clip(1 - np.asarray(distance_km, dtype=float) / radius_km, 0, None)


def estimate_from_neighbours(neighbour_values, distance_km, radius_km=RADIUS_KM, max_neighbours=MAX_NEIGHBOURS):
    """Estimate a station's anomaly, month by month, from its neighbours.

    neighbour_values is neighbours x months with NaN where a neighbour did not
    report; distance_km is each neighbour's distance from the target. For each
    month the nearest max_neighbours that reported and lie inside the radius
    are averaged with taper_weights. Returns (estimate, neighbours used), with
    NaN where no neighbour reported.
    """
    neighbour_values = np.asarray(neighbour_values, dtype=float)
    distance_km = np.asarray(distance_km, dtype=float)
    order = np.argsort(distance_km, kind='stable')
    values = neighbour_values[order]
    weights = taper_weights(distance_km[order], radius_km)
    usable = np.isfinite(values) & (weights > 0)[:, None]
    # Count the usable neighbours from the nearest outwards and stop at the limit.
    rank = np.cumsum(usable, axis=0)
    used = usable & (rank <= max_neighbours)
    weight = np.where(used, weights[:, None], 0.0)
    total = weight.sum(axis=0)
    with np.errstate(invalid='ignore', divide='ignore'):
        estimate = (weight * np.nan_to_num(values)).sum(axis=0) / total
    return np.where(total > 0, estimate, np.nan), used.sum(axis=0)


def eligible_stations(table, share):
    """Stations with at least this share of the months in the table."""
    return np.isfinite(table).sum(axis=1) >= share * table.shape[1]


def nearest_neighbours(lat, lon, candidates, targets, radius_km=RADIUS_KM, most=40):
    """For each target: (indices, distances) of the nearest candidate stations inside the radius.

    More than MAX_NEIGHBOURS are kept, because in any one month some of the
    nearest have no value and the next ones take their place.
    """
    found = []
    candidate_lat, candidate_lon = lat[candidates], lon[candidates]
    for target in targets:
        distance = great_circle_km(lat[target], lon[target], candidate_lat, candidate_lon)
        distance[candidates == target] = np.inf
        # Two records at one site (a station and its replacement) are one thermometer, not a neighbour.
        distance[distance < 1.0] = np.inf
        nearest = np.argsort(distance, kind='stable')[:most]
        nearest = nearest[distance[nearest] <= radius_km]
        found.append((candidates[nearest], distance[nearest]))
    return found


def leave_one_out(table, lat, lon, targets, candidates):
    """Withhold each target station in turn and estimate it from the others.

    Returns one record per target: its neighbours, the estimate for every
    month, and how the estimate did against what the station recorded.
    """
    records = []
    for target, (neighbours, distance) in zip(targets, nearest_neighbours(lat, lon, candidates, targets)):
        actual = table[target]
        if len(neighbours) == 0:
            records.append({'target': int(target), 'neighbours': neighbours, 'distance': distance,
                            'estimate': np.full_like(actual, np.nan), 'rmse': np.nan, 'spread': np.nan,
                            'correlation': np.nan, 'nearest_km': np.nan, 'mean_km': np.nan})
            continue
        estimate, used = estimate_from_neighbours(table[neighbours], distance)
        both = np.isfinite(actual) & np.isfinite(estimate)
        error = estimate[both] - actual[both]
        enough = both.sum() >= 24
        records.append({
            'target': int(target),
            'neighbours': neighbours,
            'distance': distance,
            'estimate': estimate,
            # Typical size of the miss, and of the anomaly itself: the miss made by assuming a normal month.
            'rmse': float(np.sqrt(np.mean(error ** 2))) if enough else np.nan,
            'spread': float(np.sqrt(np.mean(actual[both] ** 2))) if enough else np.nan,
            'correlation': float(np.corrcoef(estimate[both], actual[both])[0, 1]) if enough else np.nan,
            'nearest_km': float(distance[0]),
            'mean_km': float(distance[:MAX_NEIGHBOURS].mean()),
        })
    return records


def rmse_between(estimate, actual):
    """Root mean square difference over the months both have."""
    both = np.isfinite(estimate) & np.isfinite(actual)
    return float(np.sqrt(np.mean((estimate[both] - actual[both]) ** 2)))


# Bands of distance to the nearest neighbour, in km, from a dense network to
# an isolated station. The same number of stations is drawn from each band.
DENSITY_BANDS = [0, 25, 50, 100, 200, 400, RADIUS_KM]
PER_BAND = 4
SAMPLE_SEED = 20260101


def withheld_sample(records, rng):
    """PER_BAND stations drawn at random from each band of distance to the nearest neighbour."""
    nearest = np.array([record['nearest_km'] for record in records])
    scored = np.array([np.isfinite(record['rmse']) for record in records])
    chosen = []
    for low, high in zip(DENSITY_BANDS[:-1], DENSITY_BANDS[1:]):
        band = np.flatnonzero(scored & (nearest >= low) & (nearest < high))
        chosen.extend(sorted(rng.choice(band, size=min(PER_BAND, len(band)), replace=False).tolist()))
    return chosen


def skill_by_distance(records):
    """How the estimate does across every withheld station, by distance to the nearest neighbour."""
    nearest = np.array([record['nearest_km'] for record in records])
    rmse = np.array([record['rmse'] for record in records])
    spread = np.array([record['spread'] for record in records])
    rows = []
    for low, high in zip(DENSITY_BANDS[:-1], DENSITY_BANDS[1:]):
        band = np.isfinite(rmse) & (nearest >= low) & (nearest < high)
        if band.sum() < 5:
            continue
        rows.append({
            'from_km': low, 'to_km': int(high), 'stations': int(band.sum()),
            'rmse_median': round(float(np.median(rmse[band])), 3),
            'rmse_low': round(float(np.percentile(rmse[band], 10)), 3),
            'rmse_high': round(float(np.percentile(rmse[band], 90)), 3),
            'spread_median': round(float(np.median(spread[band])), 3),
        })
    return rows


def withheld_experiment(release, anomalies, inventory):
    """The "hide a thermometer" experiment: a sample for the page, and the summary over every station."""
    first_year, last_year = ESTIMATE_YEARS
    table = monthly_table(release, anomalies, first_year, last_year)
    located = np.isfinite(release.lat) & np.isfinite(release.lon)
    candidates = np.flatnonzero(located & eligible_stations(table, MIN_MONTHS_NEIGHBOUR))
    targets = np.flatnonzero(located & eligible_stations(table, MIN_MONTHS_TARGET))
    lat, lon = np.nan_to_num(release.lat), np.nan_to_num(release.lon)
    records = leave_one_out(table, lat, lon, targets, candidates)

    shown = slice((SHOWN_YEARS[0] - first_year) * 12, (SHOWN_YEARS[1] - first_year + 1) * 12)
    rng = np.random.default_rng(SAMPLE_SEED)
    sample = []
    for position in withheld_sample(records, rng):
        record = records[position]
        # The browser needs enough neighbours to repeat every month's estimate:
        # all those that were among the nearest MAX_NEIGHBOURS in any shown month.
        values = table[record['neighbours']][:, shown]
        usable = np.isfinite(values)
        needed = (usable & (np.cumsum(usable, axis=0) <= MAX_NEIGHBOURS)).any(axis=1)
        sample.append({
            **describe_station(release, inventory, record['target']),
            'nearest_km': int(round(record['nearest_km'])),
            # Over ESTIMATE_YEARS, so that the page can say how typical the months it shows are.
            'rmse': round(record['rmse'], 3),
            'spread': round(record['spread'], 3),
            'correlation': round(record['correlation'], 3),
            # The same miss over SHOWN_YEARS alone, which the browser can work out and compare.
            'rmse_shown': round(rmse_between(record['estimate'][shown], table[record['target'], shown]), 3),
            'anomaly': hundredths(table[record['target'], shown]),
            'neighbours': [{
                **describe_station(release, inventory, neighbour),
                'km': round(float(distance), 1),
                'anomaly': hundredths(table[neighbour, shown]),
            } for neighbour, distance, keep in zip(record['neighbours'], record['distance'], needed) if keep],
        })

    rmse = np.array([record['rmse'] for record in records])
    spread = np.array([record['spread'] for record in records])
    scored = np.isfinite(rmse)
    return {
        'method': {
            'radius_km': RADIUS_KM, 'max_neighbours': MAX_NEIGHBOURS,
            'weight': '1 - distance / radius_km',
            'years': list(ESTIMATE_YEARS), 'shown_years': list(SHOWN_YEARS),
            'baseline': list(BASELINE), 'seed': SAMPLE_SEED,
            'bands_km': [int(value) for value in DENSITY_BANDS], 'per_band': PER_BAND,
        },
        'first_year': SHOWN_YEARS[0],
        'months': (SHOWN_YEARS[1] - SHOWN_YEARS[0] + 1) * 12,
        'sample': sample,
        'everywhere': {
            'stations': int(scored.sum()),
            'without_neighbours': int((~scored).sum()),
            'rmse_median': round(float(np.median(rmse[scored])), 3),
            'spread_median': round(float(np.median(spread[scored])), 3),
            # Share of stations whose estimate misses by less than a normal month would.
            'better_than_normal': round(float((rmse[scored] < spread[scored]).mean()), 4),
            'by_distance': skill_by_distance(records),
        },
    }


# One well-known station and four others at increasing distance, to show
# what correlation between anomalies looks like before plotting thousands.
CORRELATION_HUB = ('AU000005901', 'Vienna')
CORRELATION_OTHERS = [
    ('LOM00011816', 'Bratislava'),
    ('GM000004199', 'Munich'),
    ('SP000003195', 'Madrid'),
    ('USW00094728', 'New York'),
]
EXAMPLE_YEARS = (2001, 2010)
EXAMPLE_CORRELATION_YEARS = (1981, 2010)

DISTANCE_BIN_KM = 250
MOST_DISTANCE_KM = 5000
PAIRS_PER_BIN = 1500
PAIRS_SHOWN_PER_BIN = 60
MIN_SHARED_MONTHS = 240
PAIR_SEED = 20260102


def correlations(a, b):
    """Row-wise Pearson correlation of two (pairs x months) arrays over the months both have."""
    both = np.isfinite(a) & np.isfinite(b)
    n = both.sum(axis=1)
    a = np.where(both, a, 0.0)
    b = np.where(both, b, 0.0)
    with np.errstate(invalid='ignore', divide='ignore'):
        mean_a = a.sum(axis=1) / n
        mean_b = b.sum(axis=1) / n
        da = np.where(both, a - mean_a[:, None], 0.0)
        db = np.where(both, b - mean_b[:, None], 0.0)
        r = (da * db).sum(axis=1) / np.sqrt((da ** 2).sum(axis=1) * (db ** 2).sum(axis=1))
    return r, n


def correlation_example(release, anomalies, inventory):
    """A hub station's monthly anomalies beside those of four stations at increasing distance."""
    table = monthly_table(release, anomalies, EXAMPLE_CORRELATION_YEARS[0], EXAMPLE_CORRELATION_YEARS[1])
    shown = slice((EXAMPLE_YEARS[0] - EXAMPLE_CORRELATION_YEARS[0]) * 12, None)
    hub = index_of(release, CORRELATION_HUB[0])
    others = []
    for station_id, name in CORRELATION_OTHERS:
        other = index_of(release, station_id)
        r, n = correlations(table[[hub]], table[[other]])
        others.append({
            **describe_station(release, inventory, other, name),
            'km': int(round(float(great_circle_km(release.lat[hub], release.lon[hub],
                                                  release.lat[other], release.lon[other])))),
            'correlation': round(float(r[0]), 2),
            'months': int(n[0]),
            'anomaly': rounded(table[other, shown], 2),
        })
    return {
        'first_year': EXAMPLE_YEARS[0],
        'correlation_years': list(EXAMPLE_CORRELATION_YEARS),
        'hub': {**describe_station(release, inventory, hub, CORRELATION_HUB[1]), 'anomaly': rounded(table[hub, shown], 2)},
        'others': others,
    }


def correlation_by_distance(release, anomalies):
    """Correlation of monthly anomalies between pairs of stations, against the distance between them.

    Pairs are drawn at random so that every DISTANCE_BIN_KM of distance has
    the same number. For each: the correlation over all months, over each
    station's three coldest and three warmest calendar months, and whether
    the pair is in the tropics or outside them. Returns the medians and
    quartiles per bin, and a thinned set of pairs for the scatter.
    """
    first_year, last_year = ESTIMATE_YEARS
    table = monthly_table(release, anomalies, first_year, last_year)
    located = np.isfinite(release.lat) & np.isfinite(release.lon)
    stations = np.flatnonzero(located & eligible_stations(table, MIN_MONTHS_NEIGHBOUR * 1.6))
    lat, lon = release.lat[stations], release.lon[stations]
    rng = np.random.default_rng(PAIR_SEED)

    n_bins = MOST_DISTANCE_KM // DISTANCE_BIN_KM
    pairs = [[] for _ in range(n_bins)]
    # Random pairs are mostly far apart, so near ones are found by drawing a
    # station and then one of the stations around it.
    while min(len(found) for found in pairs) < PAIRS_PER_BIN:
        first = rng.integers(0, len(stations), size=4000)
        second = rng.integers(0, len(stations), size=4000)
        # For half the draws, replace the partner with a station near the first.
        for i in range(0, 4000, 2):
            distance = great_circle_km(lat[first[i]], lon[first[i]], lat, lon)
            near = np.flatnonzero((distance > 1) & (distance < MOST_DISTANCE_KM / 3))
            if len(near):
                second[i] = rng.choice(near)
        distance = great_circle_km(lat[first], lon[first], lat[second], lon[second])
        for a, b, d in zip(first, second, distance):
            which = int(d // DISTANCE_BIN_KM)
            if a != b and d > 1 and which < n_bins and len(pairs[which]) < PAIRS_PER_BIN:
                pairs[which].append((a, b, d))

    flat = np.array([pair for found in pairs for pair in found])
    first, second, distance = flat[:, 0].astype(int), flat[:, 1].astype(int), flat[:, 2]
    a, b = table[stations[first]], table[stations[second]]
    r_all, n_all = correlations(a, b)

    # Each station's cold and warm season: December to February and June to
    # August, swapped south of the equator. A pair astride the equator has no
    # shared season and is left out of the seasonal curves.
    month = np.arange(table.shape[1]) % 12
    is_djf = np.isin(month, [11, 0, 1])
    is_jja = np.isin(month, [5, 6, 7])
    north = (lat[first] > 0) & (lat[second] > 0)
    south = (lat[first] < 0) & (lat[second] < 0)

    def seasonal(cold):
        northern, southern = (is_djf, is_jja) if cold else (is_jja, is_djf)
        r = np.full(len(first), np.nan)
        for hemisphere, months in ((north, northern), (south, southern)):
            found, n = correlations(a[hemisphere][:, months], b[hemisphere][:, months])
            r[hemisphere] = np.where(n >= MIN_SHARED_MONTHS // 4, found, np.nan)
        return r

    r_cold, r_warm = seasonal(True), seasonal(False)
    enough = n_all >= MIN_SHARED_MONTHS
    r_all = np.where(enough, r_all, np.nan)
    tropical = (np.abs(lat[first]) < 25) & (np.abs(lat[second]) < 25)
    outside = (np.abs(lat[first]) >= 35) & (np.abs(lat[second]) >= 35)

    which_bin = (distance // DISTANCE_BIN_KM).astype(int)

    def curve(values, members):
        rows = []
        for each in range(n_bins):
            inside = members & (which_bin == each) & np.isfinite(values)
            if inside.sum() < 30:
                rows.append(None)
                continue
            low, middle, high = np.percentile(values[inside], [25, 50, 75])
            rows.append([round(float(low), 3), round(float(middle), 3), round(float(high), 3), int(inside.sum())])
        return rows

    everything = np.ones(len(first), dtype=bool)
    shown = np.zeros(len(first), dtype=bool)
    for each in range(n_bins):
        inside = np.flatnonzero((which_bin == each) & np.isfinite(r_all))
        shown[rng.choice(inside, size=min(PAIRS_SHOWN_PER_BIN, len(inside)), replace=False)] = True

    return {
        'years': list(ESTIMATE_YEARS),
        'bin_km': DISTANCE_BIN_KM,
        'pairs_per_bin': PAIRS_PER_BIN,
        'min_shared_months': MIN_SHARED_MONTHS,
        'seed': PAIR_SEED,
        'stations': int(len(stations)),
        # Each curve: one [lower quartile, median, upper quartile, pairs] per bin of distance.
        'curves': {
            'all': curve(r_all, everything),
            'cold': curve(r_cold, everything),
            'warm': curve(r_warm, everything),
            'tropics': curve(r_all, tropical),
            'extratropics': curve(r_all, outside),
        },
        # A thinned set of pairs for the scatter: km, then correlation in hundredths.
        'pairs': {
            'km': [int(round(value)) for value in distance[shown]],
            'r': [int(round(value * 100)) for value in r_all[shown]],
            'zone': ''.join('t' if t else 'x' if x else '-' for t, x in zip(tropical[shown], outside[shown])),
        },
    }


# The patch of the network for the moving-grid picture: the southern Sahara
# and the Sahel, where 5-degree boxes with and without stations sit side by
# side. Stations are those reporting in GRID_DECADE.
GRID_PATCH = {'south': 10.0, 'north': 30.0, 'west': -10.0, 'east': 30.0}
GRID_DECADE = 2010


# ---------------------------------------------------------------- chapter 6 and 8: filling empty boxes

# How many of the nearest observed boxes an empty box is estimated from, and
# from how far. The same rule as for stations, applied to box centres.
FILL_REACH_KM = RADIUS_KM


def box_neighbours(lat, lon, reach_km=FILL_REACH_KM):
    """For each box, the other boxes whose centres are within reach, nearest first: (indices, distances)."""
    lat, lon = np.asarray(lat, float), np.asarray(lon, float)
    neighbours = []
    for i in range(len(lat)):
        distance = great_circle_km(lat[i], lon[i], lat, lon)
        distance[i] = np.inf
        near = np.flatnonzero(distance <= reach_km)
        order = near[np.argsort(distance[near], kind='stable')]
        neighbours.append((order, distance[order]))
    return neighbours


def fill_field(field, weights, neighbours, reach_km=FILL_REACH_KM, max_neighbours=MAX_NEIGHBOURS):
    """One year of the grid with its empty boxes estimated from the observed boxes around them.

    A box that has weight but no value takes the weighted mean of the nearest
    `max_neighbours` observed boxes within `reach_km`, each weighted by
    1 - distance / reach_km. Estimates are made from observed boxes only,
    never from other estimates. Returns (filled field, True where a value is
    an estimate); a box with nothing in reach stays empty.
    """
    field = np.asarray(field, float)
    filled = field.copy()
    estimated = np.zeros(len(field), dtype=bool)
    observed = np.isfinite(field)
    for i in np.flatnonzero(~observed & (np.asarray(weights) > 0)):
        others, distance = neighbours[i]
        within = distance <= reach_km
        usable = others[within][observed[others[within]]][:max_neighbours]
        if len(usable) == 0:
            continue
        weight = taper_weights(distance[within][observed[others[within]]][:max_neighbours], reach_km)
        if weight.sum() <= 0:
            continue
        filled[i] = float((weight * field[usable]).sum() / weight.sum())
        estimated[i] = True
    return filled, estimated


def hemispheric_mean(field, lat, weights):
    """Area-weighted mean of each hemisphere's boxes that have a value, joined by the hemispheres' share of the area."""
    field, lat, weights = np.asarray(field, float), np.asarray(lat, float), np.asarray(weights, float)
    total = 0.0
    for half in (lat > 0, lat < 0):
        present = half & np.isfinite(field) & (weights > 0)
        if not present.any():
            return np.nan
        share = weights[half].sum() / weights.sum()
        total += share * float((field[present] * weights[present]).sum() / weights[present].sum())
    return total


def gap_fill(grid, kind='adjusted'):
    """What estimating the empty boxes does to the global average, year by year.

    `grid` is a grid file as the site publishes it (yearly values per box),
    so this starts from exactly what the browser has. `plain` is the global
    mean of the observed boxes, `filled` the mean once empty boxes within
    reach have been estimated. Both are worked out from yearly box values,
    which is why `plain` is not identical to the record's own annual means
    (those average monthly global means).
    """
    lat, lon, weights = grid['lat'], grid['lon'], np.asarray(grid['weight'], float)
    neighbours = box_neighbours(lat, lon)
    plain, filled, observed_share, estimated_share = [], [], [], []
    for row in grid[kind]:
        field = np.array([np.nan if cell == '' else int(cell) / 100 for cell in row.split(',')])
        estimate, estimated = fill_field(field, weights, neighbours)
        plain.append(hemispheric_mean(field, lat, weights))
        filled.append(hemispheric_mean(estimate, lat, weights))
        observed_share.append(100 * weights[np.isfinite(field)].sum() / weights.sum())
        estimated_share.append(100 * weights[estimated].sum() / weights.sum())
    return {
        'first_year': grid['first_year'],
        'series': kind,
        'reach_km': FILL_REACH_KM,
        'max_neighbours': MAX_NEIGHBOURS,
        'plain': rounded(plain, 4),
        'filled': rounded(filled, 4),
        'observed_percent': rounded(observed_share, 1),
        'estimated_percent': rounded(estimated_share, 1),
    }


# ---------------------------------------------------------------- the file

def story_files(unadjusted, adjusted, last_year, combined_grid):
    """The story's data files, as {file name: content}.

    `unadjusted` and `adjusted` are NOAA's two releases as read, before
    match_releases: the examples here are about single stations, and are not
    compared between the two files except where a field says so.
    `combined_grid` is the land-and-ocean grid file as published.
    """
    inventory = read_inventory()
    anomalies = station_anomalies(unadjusted)
    source = 'NOAA GHCN-Monthly v4. Unadjusted (QCU) unless a field says adjusted (QCF).'
    positions, names = stations_file(unadjusted, anomalies)
    return {
        'story.json': {
            'schema': 1,
            'source': source,
            'baseline': list(BASELINE),
            'last_year': last_year,
            'thermometer': station_record(unadjusted, inventory, *THERMOMETER, first_year=1869, last_year=last_year),
            'climates': [station_record(unadjusted, inventory, station_id, name, first_year=1951, last_year=last_year)
                         for station_id, name in CLIMATES],
            'break': break_example(unadjusted, adjusted, inventory, last_year),
            'two_regions': two_regions(unadjusted, anomalies, 1951, last_year),
            'correlation': {
                'example': correlation_example(unadjusted, anomalies, inventory),
                'by_distance': correlation_by_distance(unadjusted, anomalies),
            },
            'grid_patch': {**GRID_PATCH, 'decade': GRID_DECADE, 'box_size': GRID_SIZE},
            'gap_fill': gap_fill(combined_grid),
        },
        # Its own file because it is the largest and only one figure reads it.
        'withheld.json': {'schema': 1, 'source': source, **withheld_experiment(unadjusted, anomalies, inventory)},
        'stations.json': positions,
        'station-names.json': names,
    }
