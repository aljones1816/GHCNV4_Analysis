"""Write a world out for the site, and as plain tables for anyone who wants to look at it without the site.

The site never works a Simple World out for itself. It reads the files made
here, so that what a figure shows and what the model computed cannot drift
apart. The light arithmetic the page does redo (an estimate from neighbours,
the filling of empty boxes) is checked against these files by the tests.
"""

import csv
import json
import os

import numpy as np

from simpleworld import story
from simpleworld.config import LANDMASSES, LANES, MODEL_VERSION, RADIUS_KM, SCENARIOS, SETTLEMENT, scenario
from simpleworld.network import METHODS, _great_circle
from simpleworld.reconstruct import reconstruct, reference, yearly
from simpleworld.story import cents, rounded, yearly_or_gap
from simpleworld.world import build

OUTPUT_FOLDER = os.path.join('public', 'data')
SCHEMA = 1
# The series a scenario is summarised by, for the comparisons at the end of the story and in the explorer.
SUMMARY_SERIES = ['naive_absolute', 'naive_anomaly', 'land_raw', 'land_homogenized', 'land_filled',
                  'ocean_raw', 'ocean_corrected', 'planet_raw', 'planet_adjusted', 'planet_filled']


def _score(score):
    if score is None:
        return None
    return {key: ([None if v is None else round(v, 4) for v in value] if isinstance(value, list)
                  else _score(value) if isinstance(value, dict)
                  else round(value, 4) if isinstance(value, float) else value) for key, value in score.items()}


def _breaks(found, world):
    """How the steps removed compare with the true changes, in counts and by size."""
    matches = found['matches']
    sizes = [(0, 0.2), (0.2, 0.4), (0.4, 0.6), (0.6, 1.0), (1.0, 99)]
    everything = [event for event, _ in matches] + found['missed']
    hit = {id(event) for event, _ in matches}
    error = [step['shift_c'] - event['shift_c'] for event, step in matches]
    return {
        'true_changes': len(everything), 'removed': len(matches) + len(found['false']),
        'matched': len(matches), 'missed': len(found['missed']), 'false': len(found['false']),
        'size_error_rms_c': round(float(np.sqrt(np.mean(np.square(error)))), 3) if error else None,
        'by_size': [{'from_c': low, 'to_c': None if high > 9 else high,
                     'true': sum(low <= abs(event['shift_c']) < high for event in everything),
                     'matched': sum(low <= abs(event['shift_c']) < high and id(event) in hit for event in everything)}
                    for low, high in sizes],
    }


def summary(world, results):
    """What a scenario is compared by: the known answer, the records and their scores."""
    return {
        'name': world.config['name'], 'title': world.config['title'], 'seed': world.config['seed'],
        'fingerprint': world.fingerprint,
        'station_count': len(world.stations), 'stations_used': results['stations_used'],
        'truth': {key: rounded(results['truth'][key]) for key in ('land', 'ocean', 'planet', 'land_absolute')},
        'series': {name: rounded(results['series'][name]) for name in SUMMARY_SERIES},
        'against': {name: results['against'][name] for name in SUMMARY_SERIES},
        'scores': {name: _score(score) for name, score in results['scores'].items()},
        'homogenization': {'with_histories': _breaks(results['break_score'], world),
                           'statistics_only': _breaks(results['unaided_break_score'], world)},
    }


def core(world, results):
    """The main file: the planet, its stations, the records, and the story's examples."""
    s, grid, config = world.stations, world.grid, world.config
    months = world.years * 12
    used = np.isfinite(results['station_anomalies']).any(axis=0)
    reporting = np.isfinite(s.recorded_c).reshape(world.years, 12, -1).any(axis=1)
    chosen = story.newcomer(world, results)
    return {
        'schema': SCHEMA, 'model_version': MODEL_VERSION, 'radius_km': RADIUS_KM,
        'years': world.years, 'baseline': list(config['baseline']), 'min_baseline_years': results['min_baseline_years'],
        'config': config,
        'grid': {'size': grid.size, 'fine': grid.fine, 'land_fraction': rounded(grid.land_fraction),
                 'land_percent': round(100 * float(grid.land_area.sum() / grid.area.sum()), 1)},
        'landmasses': [{**land, 'percent_of_planet': round(100 * float(grid.landmass_area(i).sum() / grid.area.sum()), 2)}
                       for i, land in enumerate(LANDMASSES)],
        'settlement': SETTLEMENT,
        'lanes': [{'from': lane['from'],
                   'path': [[round(float(lon), 1), round(float(lat), 1)]
                            for start, end in zip(lane['via'], lane['via'][1:])
                            for lat, lon in zip(*_great_circle(start, end, step_km=400))]} for lane in LANES],
        'stations': {
            'id': s.ids, 'name': s.names, 'region': s.region, 'landmass': s.landmass,
            'lat': rounded(s.lat, 2), 'lon': rounded(s.lon, 2),
            'ground_m': [int(round(v)) for v in s.ground_m], 'site_m': [int(round(v)) for v in s.site_m],
            'opened': [int(v // 12) + 1 for v in s.opened],
            'closed': [None if v >= months else int(v // 12) + 1 for v in s.closed],
            'used': [int(v) for v in used], 'urban': [int(v > 0) for v in s.urban],
            'events': [{'station': e['station'], 'year': e['month'] // 12 + 1, 'month': e['month'] % 12 + 1, 'kind': e['kind'],
                        'shift_c': round(e['shift_c'], 3), 'documented': e['documented'],
                        **({'from_m': int(round(e['from_m'])), 'to_m': int(round(e['to_m']))} if e['kind'] == 'relocation' else {})}
                       for e in s.events],
            'reporting': [int(v) for v in reporting.sum(axis=1)],
            'reporting_used': [int(v) for v in (reporting & used).sum(axis=1)],
        },
        **{key: value for key, value in summary(world, results).items() if key not in ('name', 'title')},
        'title': config['title'],
        'absolute': rounded(results['absolute']),
        'regions': {name: {'estimate': rounded(region['estimate']), 'truth': rounded(region['truth']), 'score': _score(region['score'])}
                    for name, region in results['regions'].items()},
        'story': {
            'first_station': story.first_station(world),
            'newcomer': chosen,
            'climate_pair': story.climate_pair(world, results, [story.warmest_early_station(world, results), chosen['station']]),
            'relocation': story.relocation(world, results),
            'two_regions': story.two_regions(world, results),
            'correlations': story.correlations(world, results),
            'withheld': story.withheld(world, results),
            'ocean': story.ocean_history(world, results),
            'lone_station': story.lone_station(world, results),
        },
    }


def _rows(boxes):
    """years x boxes as one string per year: hundredths of a degree, comma separated, empty for no value."""
    return [','.join('' if not np.isfinite(value) else str(int(round(float(value) * 100))) for value in year) for year in boxes]


def fields(world, results):
    """Yearly anomaly of every grid box: the known answer, and what was observed."""
    grid = world.grid
    return {
        'schema': SCHEMA, 'fingerprint': world.fingerprint, 'years': world.years, 'size': grid.size,
        'unit': 'hundredths of a degree C, anomaly from the reference period; empty where there is no value',
        'lat': [float(v) for v in grid.lat], 'lon': [float(v) for v in grid.lon],
        'land_weight': rounded(grid.land_area, 5), 'ocean_weight': rounded(grid.ocean_area, 5),
        'truth': {'land': _rows(results['truth']['land_boxes']), 'ocean': _rows(results['truth']['ocean_boxes'])},
        'observed': {'land': _rows(results['boxes']['land_homogenized']), 'land_raw': _rows(results['boxes']['land_raw']),
                     'ocean': _rows(results['boxes']['ocean_corrected'])},
    }


def station_series(world, results):
    """Every station year by year: what it recorded, as anomalies before and after homogenization, and the true air temperature at its location."""
    s = world.stations
    truth_here = yearly(reference(world, s.place_c()))
    return {
        'schema': SCHEMA, 'fingerprint': world.fingerprint, 'years': world.years,
        'unit': 'hundredths of a degree C; null where there is no value',
        # Mean of the twelve readings of a year, for years with all twelve.
        'recorded': [cents(column) for column in yearly_or_gap(s.recorded_c, least=12).T],
        'anomaly': [cents(column) for column in yearly_or_gap(results['station_anomalies']).T],
        'adjusted': [cents(column) for column in yearly_or_gap(results['adjusted_anomalies']).T],
        'truth': [cents(column) for column in truth_here.T],
    }


def write(name, content):
    path = os.path.join(OUTPUT_FOLDER, name)
    with open(path, 'w', encoding='utf-8') as out:
        json.dump(content, out, separators=(',', ':'), ensure_ascii=False)
    return path


def build_site_files(log=print):
    """Build the canonical world and a summary of every scenario, and write the site's three files."""
    canonical = None
    scenarios = {}
    for name in SCENARIOS:
        world = build(scenario(name))
        results = reconstruct(world)
        scenarios[name] = summary(world, results)
        log(f"  {name}: {len(world.stations)} stations, {results['stations_used']} used; "
            f"planet rmse {results['scores']['planet_filled']['rmse']:.3f} C")
        if name == 'canonical':
            canonical = (world, results)
    world, results = canonical
    main = core(world, results)
    main['scenarios'] = {name: {key: each[key] for key in ('title', 'fingerprint', 'station_count', 'stations_used', 'truth', 'series', 'scores', 'homogenization')}
                         for name, each in scenarios.items()}
    return [write('simpleworld.json', main), write('simpleworld-fields.json', fields(world, results)),
            write('simpleworld-stations.json', station_series(world, results))]


def validate(seeds, log=print):
    """Run every scenario with several seeds, and summarise how each record did against the known answer."""
    table = {}
    for name in SCENARIOS:
        runs = []
        for seed in seeds:
            results = reconstruct(build(scenario(name, seed)))
            runs.append(results['scores'])
            log(f'  {name}, seed {seed}: planet rmse {results["scores"]["planet_filled"]["rmse"]:.3f} C')
        table[name] = {}
        for record in runs[0]:
            scored = [run[record] for run in runs if run[record]]
            if not scored:
                continue
            column = lambda key: [each[key] for each in scored]
            trend_error = np.array(column('trend_c_per_century')) - np.array(column('true_trend_c_per_century'))
            shared = [each['common']['rmse'] for each in scored if each.get('common')]
            table[name][record] = {
                # In how many of the runs the record had a value at all; the rest of the row is over those runs only.
                'runs': len(scored),
                # The typical miss over the years that every record of the same surface has, which is what lets
                # one record be compared with another.
                'common_rmse_mean': round(float(np.mean(shared)), 4) if shared else None,
                'common_rmse_max': round(float(np.max(shared)), 4) if shared else None,
                'rmse_mean': round(float(np.mean(column('rmse'))), 4), 'rmse_max': round(float(np.max(column('rmse'))), 4),
                'bias_mean': round(float(np.mean(column('bias'))), 4),
                'trend_error_mean': round(float(trend_error.mean()), 4),
                'trend_error_worst': round(float(trend_error[np.argmax(np.abs(trend_error))]), 4),
                'true_trend_mean': round(float(np.mean(column('true_trend_c_per_century'))), 4),
            }
    return write('simpleworld-validation.json', {
        'schema': SCHEMA, 'model_version': MODEL_VERSION, 'seeds': list(seeds),
        'titles': {name: scenario(name)['title'] for name in SCENARIOS}, 'scenarios': table,
    })


def write_tables(world, results, folder):
    """The same world as CSV files, for use outside the site."""
    os.makedirs(folder, exist_ok=True)
    s = world.stations
    months = world.years * 12

    def table(name, header, rows):
        with open(os.path.join(folder, name), 'w', newline='', encoding='utf-8') as out:
            writer = csv.writer(out)
            writer.writerow(header)
            writer.writerows(rows)

    table('stations.csv', ['id', 'name', 'region', 'landmass', 'lat', 'lon', 'ground_m', 'first_site_m', 'opened_year', 'closed_year'],
          [[s.ids[i], s.names[i], s.region[i], s.landmass[i], round(s.lat[i], 3), round(s.lon[i], 3), round(s.ground_m[i]),
            round(s.site_m[i]), s.opened[i] // 12 + 1, '' if s.closed[i] >= months else s.closed[i] // 12 + 1] for i in range(len(s))])
    table('station_changes.csv', ['id', 'year', 'month', 'kind', 'true_shift_c', 'documented'],
          [[s.ids[e['station']], e['month'] // 12 + 1, e['month'] % 12 + 1, e['kind'], round(e['shift_c'], 3), int(e['documented'])]
           for e in s.events])
    show = lambda value: '' if not np.isfinite(value) else round(float(value), 2)
    table('station_months.csv',
          ['id', 'year', 'month', 'recorded_c', 'actual_c', 'field_c', 'site_effect_c', 'instrument_effect_c', 'adjusted_c'],
          [[s.ids[i], m // 12 + 1, m % 12 + 1, show(s.recorded_c[m, i]), show(s.actual_c[m, i]), show(s.field_c[m, i]),
            show(s.site_effect_c[m, i]), show(s.instrument_effect_c[m, i]), show(results['adjusted'][m, i])]
           for i in range(len(s)) for m in range(int(s.opened[i]), int(s.closed[i]))])
    names = list(results['series'])
    table('yearly_records.csv', ['year', 'true_land', 'true_ocean', 'true_planet', 'true_land_absolute_c'] + names,
          [[year + 1] + [show(results['truth'][key][year]) if key != 'land_absolute' else round(float(results['truth'][key][year]), 3)
                         for key in ('land', 'ocean', 'planet', 'land_absolute')]
           + ['' if not np.isfinite(results['series'][name][year]) else round(float(results['series'][name][year]), 3) for name in names]
           for year in range(world.years)])
    grid = world.grid
    table('grid_boxes.csv', ['box', 'lat', 'lon', 'land_fraction', 'relative_area'],
          [[i, grid.lat[i], grid.lon[i], round(float(grid.land_fraction[i]), 3), round(float(grid.area[i]), 5)] for i in range(grid.n)])
    for surface, values in (('land', world.land_c), ('ocean', world.ocean_c)):
        table(f'true_{surface}_temperature_by_box.csv', ['year'] + [f'box{i}' for i in range(grid.n)],
              [[year + 1] + [show(v) for v in row] for year, row in enumerate(yearly(values))])
    ocean = world.ocean
    sea_rows = []
    for m, method in enumerate(METHODS):
        month, box = np.nonzero(ocean.count[m])
        sea_rows += [[mo // 12 + 1, mo % 12 + 1, ocean.lat[b], ocean.lon[b], method, int(ocean.count[m][mo, b]),
                      round(float(ocean.value_c[m][mo, b]), 2), round(float(ocean.truth_c[mo, b]), 2)] for mo, b in zip(month, box)]
    table('sea_readings.csv', ['year', 'month', 'lat', 'lon', 'method', 'readings', 'mean_recorded_c', 'true_c'], sea_rows)
    return folder
