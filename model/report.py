"""Write model/REPORT.md: what the model produced, how far the estimates are from the truth, and what it cannot do.

Every number in the report is read from the run that produced the data
files. Nothing is typed in by hand.
"""

from model import MODEL_VERSION
from model.config import CANONICAL, FIRST_YEAR, OBSERVING, REFERENCE_PERIOD, SCENARIOS, MethodSettings

MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October',
          'November', 'December']


def signed(value, decimals=2):
    return 'n/a' if value is None else f'{value:+.{decimals}f}'


def plain(value, decimals=2):
    return 'n/a' if value is None else f'{value:.{decimals}f}'


def percent(value):
    return 'n/a' if value is None else f'{100 * value:.0f}%'


def table(header, rows):
    lines = ['| ' + ' | '.join(header) + ' |', '|' + '|'.join(['---'] * len(header)) + '|']
    lines += ['| ' + ' | '.join(str(cell) for cell in row) + ' |' for row in rows]
    return '\n'.join(lines)


ESTIMATES = [
    ('land.stationsUnadjusted', 'Land: plain average of station anomalies, no homogenization'),
    ('land.stations', 'Land: plain average of station anomalies'),
    ('land.gridded', 'Land: occupied 20\u00b0 cells, weighted by land area'),
    ('land.spatial', 'Land: spatial estimate (inverse distance)'),
    ('land.spatialUnadjusted', 'Land: spatial estimate without homogenization'),
    ('ocean.stations', 'Ocean: plain average of site anomalies'),
    ('ocean.spatial', 'Ocean: spatial estimate (inverse distance)'),
    ('global.spatial', 'Whole surface: land and ocean estimates joined by area'),
]


def evaluation_matrix(story):
    """One row per chapter of the story: what it claims to demonstrate, and what the run actually shows.

    Written before the story's copy and regenerated with it, so that no
    chapter can claim an effect the model does not produce.
    """
    anomaly, record, homog = story['anomaly'], story['record'], story['homogenization']
    weighting, field, withheld = story['weighting'], story['field'], story['withheld']
    metrics = story['reconstruction']['metrics']
    patterns = weighting['patterns']['byId']
    regions = weighting['influence']['byRegion']
    newcomer = record['newcomer']
    detection, known = homog['detection'], homog['evaluation']

    def whole(key, period, name, decimals=2):
        domain, estimator = key.split('.')
        value = metrics[domain][estimator][period]['againstWholeDomain'][name]
        return signed(value, decimals) if name != 'rmseC' else plain(value, 3)

    by_id = {each['id']: each for each in withheld['stations']}
    estimated = [each for each in withheld['stations'] if each['errorC'] is not None]
    worst = max(estimated, key=lambda each: abs(each['errorC']))
    none = [each['id'] for each in withheld['stations'] if each['status'] == 'too-few-neighbours']
    ocean = record['ocean']
    rows = [
        ['Anomalies',
         'A cold station joining changes the average of recorded temperatures although no place changed.',
         f"The {anomaly['monthCount']} months of {anomaly['year']} all four stations reported; the same records.",
         'Mean of recorded temperature.',
         f"Mean of departures from each station's own {REFERENCE_PERIOD[0]}\u2013{REFERENCE_PERIOD[1]} monthly means.",
         'Change in the mean when Northhaven is included.',
         f"Recorded: {signed(anomaly['effectOfNewcomer']['absoluteC'])} \u00b0C. Anomaly: "
         f"{signed(anomaly['effectOfNewcomer']['anomalyC'])} \u00b0C. Over the whole record the mean of recorded "
         f"temperature ranges over {plain(newcomer['absoluteSpreadC'], 1)} \u00b0C, the anomaly mean over "
         f"{plain(newcomer['anomalySpreadC'], 1)} \u00b0C.",
         f"The anomaly mean still moves by {signed(anomaly['effectOfNewcomer']['anomalyC'])} \u00b0C: the newcomer "
         'reports real weather from a new place.',
         'Anomalies remove differences in usual temperature, not sampling bias. The baseline is computed with '
         'hindsight.'],
        ['Homogenization',
         'A station move puts a step into one record that its neighbours do not share.',
         'The same records and neighbours; the documented date is not used.',
         'Plain average of station anomalies, records as recorded.',
         'Pairwise comparison with neighbours; one constant added before the detected step.',
         'Step size and date against the step built in; change in the record; error of the record against the truth.',
         f"Step {signed(detection['stepC'])} \u00b0C found against {signed(known['trueStepC'])} built in, "
         f"{known['dateErrorMonths']:+d} month(s) from the true date. The record changes by up to "
         f"{signed(record['homogenization']['before']['largestC'])} \u00b0C ({record['homogenization']['before']['largestYear']}). "
         f"{PERIODS_LABEL['late']} trend error against the whole land: {whole('land.stationsUnadjusted', 'late', 'trendErrorCPerCentury')} "
         f"unadjusted, {whole('land.stations', 'late', 'trendErrorCPerCentury')} adjusted (\u00b0C per century).",
         f"{PERIODS_LABEL['early']} trend error is larger after adjustment: "
         f"{whole('land.stationsUnadjusted', 'early', 'trendErrorCPerCentury')} unadjusted against "
         f"{whole('land.stations', 'early', 'trendErrorCPerCentury')} adjusted. Small steps are mostly missed: "
         + '; '.join(f"\u00b1{each['sizeC']:g} \u00b0C found in {each['found']} of {each['trials']}"
                     for each in homog['trials']['bySize']) + '.',
         'One constant per step; a seasonal residual remains. Stations with fewer than two neighbours cannot be checked. '
         'This is a teaching method, not NOAA\u2019s algorithm.'],
        ['Weighting by area',
         'A plain average gives every thermometer the same say, so crowded regions count for more than their area.',
         f"The {weighting['stationsUsed']} station anomalies of {weighting['year']}.",
         'Plain average of station anomalies.',
         f"Stations averaged in {weighting['gridDegrees']}\u00b0 cells; occupied cells weighted by their land area.",
         'Each landmass\u2019s share of the average beside its share of the land; the two means; their gap under three '
         'patterns of change.',
         f"Eastland holds {percent(regions['east']['landShare'])} of the land and has {percent(regions['east']['plainShare'])} "
         f"of the say in the plain average, {percent(regions['east']['areaWeightedShare'])} after weighting. Gap between "
         'the two means: ' + ', '.join(f"{patterns[key]['gapC']:.2f} \u00b0C ({key})" for key in weighting['patterns']['order'])
         + '.',
         f"In the reference run the two means differ by only "
         f"{abs(weighting['stationMeanC'] - weighting['areaWeightedC']):.2f} \u00b0C and the plain average "
         f"({signed(weighting['stationMeanC'])}) is nearer the whole-land truth ({signed(weighting['truth']['wholeLandC'])}) "
         f"than the area-weighted mean ({signed(weighting['areaWeightedC'])}). Westland holds "
         f"{percent(regions['west']['landShare'])} of the land and still has only {percent(regions['west']['areaWeightedShare'])} "
         'of the say: its empty cells get no weight.',
         f"Occupied cells hold {percent(weighting['coverage'])} of the land. Weighting defines a spatial mean over them; "
         'it does not promise a closer answer and says nothing about empty cells.'],
        ['Empty cells',
         'Most land cells have no station; the mean so far describes only the occupied ones.',
         'The same adjusted anomalies; the hidden station is removed from every step before it is estimated.',
         'Leave empty cells out (area-weighted occupied cells).',
         f"Inverse-distance estimate from two to {withheld['maxNeighbours']} stations within "
         f"{plain(field['radiusKm'], 0)} km; cells out of reach left empty.",
         'Error at withheld stations; share of land covered; where no estimate is possible.',
         f"Hilltown withheld, {withheld['year']}: estimated {signed(by_id['HL']['estimateC'])} \u00b0C, recorded "
         f"{signed(by_id['HL']['recordedC'])}. Whole record, monthly: RMSE {plain(withheld['wholeRecord']['rmseC'])} "
         f"\u00b0C against {plain(withheld['wholeRecord']['networkMeanRmseC'])} for the network mean as a guess. "
         f"Land covered rises from {percent(weighting['coverage'])} to {percent(field['coverage'])}.",
         f"{worst['name']} withheld: off by {signed(worst['errorC'])} \u00b0C. {len(none)} stations in {withheld['year']} "
         f"({', '.join(none)}) have too few neighbours for any estimate. "
         + ', '.join(f"{each['name']} {percent(each['coverage'])}" for each in field['byRegion'].values())
         + ' of the land estimated.',
         'Withheld error is a check on the method at places that have stations. It is not an uncertainty interval '
         'and says nothing direct about places far from every station.'],
        ['Ocean',
         'Land is under a third of the surface; a land record is not a record of the planet.',
         'The same method, applied to sea-surface records; no truth used.',
         'Use the land estimate for the whole surface.',
         'Estimate land and ocean separately; join them by the area each covers.',
         f"Fitted change of each estimate, {ocean['since']}\u2013{ocean['lastYear']}; coverage through time.",
         f"Land estimate {signed(ocean['trendCPerCentury']['land'])}, ocean {signed(ocean['trendCPerCentury']['ocean'])}, "
         f"combined {signed(ocean['trendCPerCentury']['global'])} \u00b0C per century: land alone would overstate the "
         f"surface by {signed(ocean['landMinusGlobalCPerCentury'])}.",
         f"In {FIRST_YEAR} the estimates cover {percent(ocean['coverage'][str(FIRST_YEAR)]['ocean'])} of the ocean and "
         f"{percent(ocean['coverage'][str(FIRST_YEAR)]['global'])} of the surface; even in {ocean['lastYear']}, "
         f"{percent(ocean['coverage'][str(ocean['lastYear'])]['global'])}.",
         'Sea surface temperature is not air temperature. Route lines are not measurements. No bucket, intake or buoy '
         'bias is simulated.'],
        ['Reconstruction',
         'Does the chain of methods recover the climate that was built in?',
         'Estimates finished before the truth is read.',
         'Each simpler estimate, as an ablation.',
         'Combined land and ocean spatial estimate.',
         'Bias and RMSE over the same area and over the whole domain; trend error; two epochs.',
         f"{PERIODS_LABEL['late']}, whole surface: bias {whole('global.spatial', 'late', 'biasC')} \u00b0C, RMSE "
         f"{whole('global.spatial', 'late', 'rmseC')} \u00b0C, trend error "
         f"{whole('global.spatial', 'late', 'trendErrorCPerCentury')} \u00b0C per century.",
         f"{PERIODS_LABEL['early']}, whole surface: bias {whole('global.spatial', 'early', 'biasC')} \u00b0C, RMSE "
         f"{whole('global.spatial', 'early', 'rmseC')} \u00b0C. On land since 1950 the plain station average (RMSE "
         f"{whole('land.stations', 'late', 'rmseC')}) is as close to the whole-land truth as the spatial estimate "
         f"({whole('land.spatial', 'late', 'rmseC')}).",
         'The early error is unobserved area, which no method here recovers. The truth exists only because the world '
         'is simulated.'],
    ]
    return table(['Chapter', 'Problem', 'Held fixed', 'Naive estimate', 'Changed method', 'Metric', 'Favourable result',
                  'Unfavourable result', 'Caveat stated in the story'], rows)


PERIODS_LABEL = {'early': '1900\u20131949', 'late': '1950\u20132020'}


def closest_sentence(weighting, field):
    """Which of the three 1995 estimates is nearest the whole-land truth, stated from the numbers."""
    truth = weighting['truth']['wholeLandC']
    estimates = {'the plain average': weighting['stationMeanC'], 'the area-weighted cells': weighting['areaWeightedC'],
                 'the spatial estimate': field['estimateMeanC']}
    nearest = min(estimates, key=lambda name: abs(estimates[name] - truth))
    spread = max(estimates.values()) - min(estimates.values())
    return (f"The three estimates span {spread:.2f} \u00b0C; the nearest to the whole-land truth is {nearest}, "
            f"{abs(estimates[nearest] - truth):.2f} \u00b0C away.")


def write_report(path, material):
    story, manifest = material['story'], material['manifest']
    found, gate, recovery, gaps = material['metrics'], material['checks'], material['recovery'], material['gaps']
    canonical = found[CANONICAL.id]
    method = MethodSettings()
    out = []
    add = out.append

    add('# Simple World: model report')
    add('')
    add('This file is written by `python3 -m model.build`. Do not edit it by hand: every number below comes from the '
        'run that produced the files in `public/data/world/`.')
    add('')
    add(table(['', ''], [
        ['Model version', MODEL_VERSION],
        ['Configuration hash', f"`{manifest['configHash']}`"],
        ['Code revision hash', f"`{manifest['generationRevision']}`"],
        ['Seed', manifest['seed']],
        ['Time step and period', f"monthly, {manifest['period']['first']} to {manifest['period']['last']}"],
        ['Reference period', f'{REFERENCE_PERIOD[0]}\u2013{REFERENCE_PERIOD[1]}, each calendar month separately'],
        ['Canonical scenario', CANONICAL.id],
    ]))
    add('')
    add('To reproduce: `python3 -m model.build`. To confirm the files on disk are what the code produces: '
        '`python3 -m model.build --check`.')
    add('')

    add('## What the model is')
    add('')
    add(f"Simple World is a sphere of Earth's radius with four landmasses covering "
        f"{100 * story['world']['landShare']:.1f}% of its surface. Its climate is a statistical field, not climate "
        'dynamics: for land air temperature and for sea surface temperature separately, each point has a climatology '
        'for each calendar month, a long-term signal whose size varies with latitude and longitude, and smooth random '
        'variability with month-to-month persistence. The same function gives the value at a station and, averaged '
        'over the points inside each cell, the gridded truth.')
    add('')
    add(f"{len(story['stations'])} land stations and {len(story['oceanSites'])} ocean sites record that field with "
        f"instrument noise (standard deviation {OBSERVING['land']['noiseSdC']} \u00b0C on land, "
        f"{OBSERVING['ocean']['ship']['noiseSdC']} \u00b0C for ships, {OBSERVING['ocean']['buoy']['noiseSdC']} \u00b0C "
        'for buoys), missing months, and one station move. The reconstruction works from those records alone.')
    add('')
    add('Simple World\'s weather is deliberately smoother over distance than Earth\'s. With 22 stations on a land '
        'area the size of Earth\'s, an Earth-like correlation length would leave nearly every cell unestimable and '
        'nothing to show. The smoothness is a design choice for legibility; it was not tuned to make any estimate '
        'look better, and the weak-correlation scenario below shows what happens without it.')
    add('')

    add('## Validation gate')
    add('')
    add(table(['Check', 'Result', 'Detail'],
              [[each['name'], 'pass' if each['passed'] else '**FAIL**', each['detail']] for each in gate]))
    add('')

    add('## The canonical world at the story\'s years')
    add('')
    absolute = story['absoluteMean']
    reporting = story['ocean']['reporting']

    def at(year, values):
        return values[year - FIRST_YEAR]

    add(table(['Year', 'Stations reporting', 'Ship waypoints', 'Buoys', 'Raw mean of recorded temperature (\u00b0C)',
               'Land covered by the spatial estimate', 'Ocean covered'],
              [[year, at(year, reporting['stations']), at(year, reporting['shipWaypoints']), at(year, reporting['buoys']),
                plain(at(year, absolute['meanC'])), percent(at(year, story['ocean']['coverage']['land'])),
                percent(at(year, story['ocean']['coverage']['ocean']))]
               for year in (1900, 1930, 1931, 1966, 1995, 2020)]))
    add('')
    figure = story['anomaly']
    add(f"**{figure['year']}, a new station.** Over the {figure['monthCount']} months of {figure['year']} that all four "
        f"stations reported, the mean recorded temperature is {plain(figure['withAll']['absoluteC'])} \u00b0C with "
        f"Northhaven and {plain(figure['withoutNewcomer']['absoluteC'])} \u00b0C without it. The mean anomaly is "
        f"{signed(figure['withAll']['anomalyC'])} \u00b0C with it and {signed(figure['withoutNewcomer']['anomalyC'])} "
        '\u00b0C without. The 1951\u20131980 baselines are computed with hindsight: nobody in 1931 could have known them.')
    add('')
    homog = story['homogenization']
    detection, evaluation = homog['detection'], homog['evaluation']
    if detection:
        add(f"**{homog['documented']['year']}, Hilltown moves.** Comparing Hilltown with its neighbours, without using "
            f"the documented date, finds a step beginning in {MONTHS[detection['month'] - 1]} {detection['year']} "
            f"({detection['neighboursAgreeing']} of {detection['neighboursCompared']} neighbours agree) of "
            f"{signed(detection['stepC'])} \u00b0C. The step actually put into the record was "
            f"{signed(evaluation['trueStepC'])} \u00b0C on average over the year "
            f"({signed(evaluation['ofWhichNewPositionC'])} \u00b0C because the new position is cooler, "
            f"{signed(evaluation['ofWhichExposureC'])} \u00b0C from its exposure), so the estimate is off by "
            f"{signed(evaluation['errorC'])} \u00b0C and {evaluation['dateErrorMonths']:+d} month(s). The true step "
            f"varies through the year from {signed(min(evaluation['trueStepByCalendarMonthC']))} to "
            f"{signed(max(evaluation['trueStepByCalendarMonthC']))} \u00b0C; the method removes one constant, so a "
            f"seasonal residual of up to "
            f"{plain((max(evaluation['trueStepByCalendarMonthC']) - min(evaluation['trueStepByCalendarMonthC'])) / 2)} "
            '\u00b0C either way remains in the earlier part of Hilltown\'s record.')
        add('')
    weighting, field = story['weighting'], story['field']
    add(f"**{weighting['year']}, three ways to average.** {weighting['stationsUsed']} of "
        f"{weighting['stationsReporting']} reporting stations have a usable baseline. Their plain average is "
        f"{signed(weighting['stationMeanC'])} \u00b0C. Averaged in 20\u00b0 cells and weighted by land area it is "
        f"{signed(weighting['areaWeightedC'])} \u00b0C, from cells holding {percent(weighting['coverage'])} of the land. "
        f"The spatial estimate is {signed(field['estimateMeanC'])} \u00b0C over {percent(field['coverage'])} of the land. "
        f"The known land anomaly is {signed(weighting['truth']['wholeLandC'])} \u00b0C over all land, "
        f"{signed(field['truth']['overEstimatedCellsC'])} \u00b0C over the cells the spatial estimate covers. Moving the "
        f"20\u00b0 grid east one degree at a time changes the area-weighted result between "
        f"{signed(story['gridShift']['rangeC'][0])} and {signed(story['gridShift']['rangeC'][1])} \u00b0C. "
        + closest_sentence(weighting, field))
    add('')
    patterns = weighting['patterns']
    add('**When weighting matters.** The story lets the reader rerun the two averages in three worlds that share the '
        'stations, the weather and the methods and differ only in where the long-term warming falls. The warming built '
        f"into each place is the model's input, {patterns['byId'][patterns['canonical']]['builtIn']['firstYear']}–"
        f"{patterns['byId'][patterns['canonical']]['builtIn']['lastYear']}; the trends are since "
        f"{patterns['byId'][patterns['canonical']]['since1950']['firstYear']}, in °C per century.")
    add('')
    add('| Pattern | Built-in warming, least to most (°C) | Station mean, ' + str(patterns['year'])
        + ' (°C) | Area-weighted, ' + str(patterns['year'])
        + ' (°C) | Gap (°C) | Known trend | Station mean trend, error | Area-weighted trend, error |')
    add('|---|---|---|---|---|---|---|---|')
    names = {each.id: each.name for each in SCENARIOS}
    for each_id in patterns['order']:
        each = patterns['byId'][each_id]
        trend = each['since1950']
        add(f"| {names[each_id]} | {each['builtIn']['leastC']:.1f} to {each['builtIn']['mostC']:.1f} | "
            f"{signed(each['stationMeanC'])} | {signed(each['areaWeightedC'])} | {each['gapC']:.2f} | "
            f"{signed(trend['knownCPerCentury'])} | {signed(trend['stationMeanErrorCPerCentury'])} | "
            f"{signed(trend['areaWeightedErrorCPerCentury'])} |")
    add('')

    add('## Evaluation matrix for the story')
    add('')
    add('Each chapter of the story is an experiment on this run. The table states what each one is meant to show, '
        'what is held fixed, and what the run shows, including the results that do not flatter the method. The '
        'story\'s copy is written from this table; alternate runs (the three patterns of change) are labelled as such.')
    add('')
    add(evaluation_matrix(story))
    add('')

    add('## Known-answer comparison, canonical world')
    add('')
    add('Annual means, \u00b0C. "Same area" compares each estimate with the known climate over exactly the cells and '
        'months the estimate covers: it isolates measurement, baseline and interpolation error. "Whole domain" '
        'compares it with the known climate everywhere, so it also includes what was never observed.')
    add('')

    def metric_rows(entry_set, period):
        rows = []
        for key, label in ESTIMATES:
            entry = entry_set['series'].get(key)
            if not entry:
                continue
            same, whole = entry[period]['againstMatched'], entry[period]['againstWholeDomain']
            if whole is None:
                continue
            rows.append([label, percent(entry['coverageMean']) if entry['coverageMean'] is not None else 'n/a',
                         signed(same['biasC'], 3), plain(same['rmseC'], 3), signed(whole['biasC'], 3),
                         plain(whole['rmseC'], 3), signed(whole['trendErrorCPerCentury'])])
        return rows

    header = ['Estimate', 'Mean coverage', 'Bias, same area', 'RMSE, same area', 'Bias, whole domain',
              'RMSE, whole domain', 'Trend error, whole domain (\u00b0C per century)']
    add('### 1900\u20132020')
    add('')
    add(table(header, metric_rows(canonical, 'all')))
    add('')
    add('### 1950\u20132020')
    add('')
    add(table(header, metric_rows(canonical, 'late')))
    add('')
    add('### 1900\u20131949')
    add('')
    add(table(header, metric_rows(canonical, 'early')))
    add('')
    early = canonical['series']['land.spatial']['early']['againstWholeDomain']
    add(f"Until 1931 the land network is three stations, all within 16\u00b0 of the equator, where the long-term change "
        f"is smallest. Estimates for those decades are too warm against the whole land by {signed(early['biasC'])} "
        '\u00b0C on average, which makes the reconstructed change since 1900 too small. No method here corrects that: '
        'the information is not in the records.')
    add('')
    add('Coverage figures are the share of the domain\'s area with an estimate. The plain station average has no '
        'area, so it has no coverage figure. No uncertainty interval is estimated for any series; the errors above '
        'are measured against the truth and are not available on Earth.')
    add('')

    add('## Scenarios')
    add('')
    add('The same seed and network throughout, except where the scenario says otherwise. Land, 1950\u20132020, against '
        'the whole land.')
    add('')
    rows = []
    for each in SCENARIOS:
        entry = found[each.id]
        spatial = entry['series']['land.spatial']['late']['againstWholeDomain']
        stations = entry['series']['land.stations']['late']['againstWholeDomain']
        detected = entry['homogenization']['detected']
        withheld = entry.get('withheld', {}).get('overall')
        rows.append([
            each.name, signed(spatial['trendReferenceCPerCentury']),
            f"{signed(spatial['trendErrorCPerCentury'])} / {plain(spatial['rmseC'], 3)}",
            f"{signed(stations['trendErrorCPerCentury'])} / {plain(stations['rmseC'], 3)}",
            percent(entry['series']['land.spatial']['coverage1995']),
            f"{plain(entry['network']['landRadiusKm'], 0)}",
            f"{signed(detected[0]['estimatedStepC'])}" if detected else 'not found',
            len(entry['homogenization']['falseDetections']),
            plain(withheld['rmseC']) if withheld else 'no station estimable',
        ])
    add(table(['Scenario', 'True land trend (\u00b0C per century)', 'Spatial estimate: trend error / RMSE',
               'Station average: trend error / RMSE', 'Land covered in 1995', 'Search radius (km)',
               'Hilltown step found (true \u22121.80)', 'False steps', 'Withheld-station RMSE (\u00b0C, monthly)'], rows))
    add('')
    strong = found['strong-gradient']['series']
    add('Results do not improve step by step. In the canonical world the plain station average is as close to the '
        'whole-land truth as either area-weighted estimate. Where the change is concentrated at high latitudes '
        f"(the stronger-contrast scenario) the station average's 1950\u20132020 trend is off by "
        f"{signed(strong['land.stations']['late']['againstWholeDomain']['trendErrorCPerCentury'])} \u00b0C per century "
        f"and the spatial estimate's by "
        f"{signed(strong['land.spatial']['late']['againstWholeDomain']['trendErrorCPerCentury'])}. With weak spatial "
        'correlation the search radius shrinks, late stations can no longer borrow a baseline, and most of the land '
        'is left without an estimate: the method declines to guess.')
    add('')

    add('## Homogenization')
    add('')
    add(f"The pairwise method compares each station with up to {method.pair_max_neighbours} neighbours within "
        f"{method.pair_radius_km:.0f} km, looks for the single step that best splits each difference series, and "
        f"attributes a step to a station when at least {method.pair_min_agreeing} neighbours and at least half of them "
        f"show it within {method.pair_date_tolerance_months} months of each other. It is a simplified teaching version "
        'of the pairwise approach used on real data: one constant per step, no seasonal structure, no trend changes.')
    add('')
    add('To measure what it can and cannot find, a step of known size was added to one station at a time '
        f"({len(recovery['stationsTestable'])} stations, two dates each):")
    add('')
    add(table(['Size of the added step (\u00b0C)', 'Trials', 'Found', 'Mean absolute error of the size when found (\u00b0C)',
               'Other steps reported in those trials'],
              [[f'\u00b1{size}', each['trials'], each['detected'], plain(each['meanAbsoluteErrorC']), each['otherDetections']]
               for size, each in recovery['bySize'].items()]))
    add('')
    add('Steps of ' + '; '.join(f"\u00b1{size} \u00b0C were found in {each['detected']} of {each['trials']} trials"
                                for size, each in recovery['bySize'].items()) + '. '
        f"{', '.join(recovery['stationsNotTestable'])} have fewer than two neighbours in range and cannot be checked by "
        'this method at all; neither can any station before the 1940s, when the network was three or four stations '
        'thousands of kilometres apart.')
    add('')

    add('## Withheld stations')
    add('')
    withheld = canonical['withheld']
    overall = withheld['overall']
    add('Each station in turn is removed from every step (homogenization, baselines, the correlation fit, the radius) '
        'and estimated from the others. Monthly anomalies, whole record:')
    add('')
    add(table(['Station', 'Baseline', 'Months estimated / reported', 'RMSE against its record (\u00b0C)',
               'RMSE of the network mean as a guess (\u00b0C)', 'RMSE against the true local value (\u00b0C)'],
              [[row['id'], row['baseline'], f"{row['monthsEstimated']} / {row['monthsReported']}", plain(row['rmseC']),
                plain(row['rmseOfNetworkMeanC']), plain(row['rmseAgainstTrueC'])] for row in withheld['stations']]))
    add('')
    add(f"Over the {overall['months']:,} station-months that could be estimated, the error is "
        f"{plain(overall['rmseC'])} \u00b0C, against {plain(overall['rmseOfNetworkMeanC'])} \u00b0C for guessing the "
        f"network mean and {plain(overall['rmseOfZeroC'])} \u00b0C for guessing no anomaly. "
        f"{len(withheld['stationsNeverEstimated'])} stations ({', '.join(withheld['stationsNeverEstimated'])}) could "
        f"never be estimated: fewer than {method.idw_min_neighbours} stations with a baseline lie within the radius. "
        'The radius and weights are not tuned on these errors.')
    add('')

    add('## What the missing months cost')
    add('')
    add(f"{gaps['stationMonthsMissing']:,} station-months and {gaps['oceanSiteMonthsMissing']:,} ocean site-months are "
        'missing after the sites opened. Putting them all back (same climate, same noise) changes the annual land '
        f"estimate by {plain(gaps['land']['rmseBetweenEstimatesC'], 3)} \u00b0C (RMS) and the ocean estimate by "
        f"{plain(gaps['ocean']['rmseBetweenEstimatesC'], 3)} \u00b0C. Error against the whole land is "
        f"{plain(gaps['land']['rmseAgainstWholeDomainWithGapsC'], 3)} \u00b0C with the gaps and "
        f"{plain(gaps['land']['rmseAgainstWholeDomainWithoutGapsC'], 3)} \u00b0C without. Baselines: "
        f"{gaps['landBaselinesWithGaps']['direct']} direct, {gaps['landBaselinesWithGaps']['transfer']} transferred and "
        f"{gaps['landBaselinesWithGaps']['none']} none with the gaps; "
        f"{gaps['landBaselinesWithoutGaps']['direct']}, {gaps['landBaselinesWithoutGaps']['transfer']} and "
        f"{gaps['landBaselinesWithoutGaps']['none']} without.")
    add('')

    add('## Baselines')
    add('')
    network = canonical['network']
    add(f"A station has a baseline of its own when every calendar month has at least {method.min_baseline_years} of "
        f"the 30 reference years. {network['landBaselines']['direct']} stations do. "
        f"{network['landBaselines']['transfer']} opened too late and take a transferred baseline: their usual value for "
        'a calendar month is their own mean over the years they have, less the mean anomaly their neighbours show at '
        f"their position over the same months (at least {method.min_transfer_years} years, at least "
        f"{method.idw_min_neighbours} neighbours). {network['landBaselines']['none']} "
        f"({', '.join(network['landWithoutBaseline'])}) have too few neighbours for that and are left out of every "
        'anomaly calculation: they report, and are shown on the maps, but contribute nothing to the estimates. '
        f"At sea, {network['oceanBaselines']['direct']} sites have a baseline of their own, "
        f"{network['oceanBaselines']['transfer']} a transferred one and {network['oceanBaselines']['none']} none.")
    add('')

    add('## Limitations')
    add('')
    for line in [
        'The field is statistical. It has no physics, no circulation, no sea ice, no elevation and no real geography. '
        'It cannot be used to learn anything about Earth\'s climate, only about what an observing network and a method '
        'do to a known signal.',
        'Spatial correlation is much longer than on Earth, by design. Distances and coverage figures do not transfer.',
        'The reconstruction methods are simplified: one constant per station move, inverse-distance weighting inside a '
        'single radius, baselines by simple means. Operational methods do considerably more.',
        'No systematic instrument bias is simulated at sea. Ships are noisier than buoys but not biased against them. '
        'On Earth the change from buckets to engine intakes to buoys needs corrections that Simple World does not need.',
        'Ocean sites are fixed: ships report at waypoints along lanes. Real ships do not.',
        'Land air temperature and sea surface temperature share part of their variability by assumption. The combined '
        'index is defined as their area-weighted mean and is compared only with the same combination of the truth.',
        'No uncertainty interval is estimated. Coverage is reported, and error is measured against the truth, but '
        'neither is a confidence statement.',
        'Stations with fewer than two neighbours in range cannot be homogenized or tested by withholding. That '
        'includes the whole network before the 1940s.',
        'Results are exactly reproducible with the pinned numpy on one platform. A different numpy or processor may '
        'change the last decimal place of a value, and with it a file hash.',
    ]:
        add(f'- {line}')
    add('')
    path.write_text('\n'.join(out), encoding='utf-8')
