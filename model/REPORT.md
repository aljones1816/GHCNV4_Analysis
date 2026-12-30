# Simple World: model report

This file is written by `python3 -m model.build`. Do not edit it by hand: every number below comes from the run that produced the files in `public/data/world/`.

|  |  |
|---|---|
| Model version | 1.2.0 |
| Configuration hash | `236b388043a2049f9fddc5d09416a475b294193389e883b621054c2933d7c4ad` |
| Code revision hash | `aeeecdbc3d5aea690fa87be12928cf1333181c50ce19f80834de764863caa15b` |
| Seed | 44173 |
| Time step and period | monthly, 1900-01 to 2020-12 |
| Reference period | 1951–1980, each calendar month separately |
| Canonical scenario | warming |

To reproduce: `python3 -m model.build`. To confirm the files on disk are what the code produces: `python3 -m model.build --check`.

## What the model is

Simple World is a sphere of Earth's radius with four landmasses covering 30.9% of its surface. Its climate is a statistical field, not climate dynamics: for land air temperature and for sea surface temperature separately, each point has a climatology for each calendar month, a long-term signal whose size varies with latitude and longitude, and smooth random variability with month-to-month persistence. The same function gives the value at a station and, averaged over the points inside each cell, the gridded truth.

22 land stations and 55 ocean sites record that field with instrument noise (standard deviation 0.25 °C on land, 0.4 °C for ships, 0.15 °C for buoys), missing months, and one station move. The reconstruction works from those records alone.

Simple World's weather is deliberately smoother over distance than Earth's. With 22 stations on a land area the size of Earth's, an Earth-like correlation length would leave nearly every cell unestimable and nothing to show. The smoothness is a design choice for legibility; it was not tuned to make any estimate look better, and the weak-correlation scenario below shows what happens without it.

## Validation gate

| Check | Result | Detail |
|---|---|---|
| Cell areas sum to the area of the sphere | pass | 5.100645e+08 km2 against 4 pi R^2 = 5.100645e+08 km2 |
| The grid holds exactly the land of the mask, and the mask matches the drawn coastlines | pass | grid 1.575537e+08 km2, mask 1.575537e+08 km2 (30.89% of the surface), area inside the outlines 1.574413e+08 km2 (mask differs by +0.07%) |
| Every shifted teaching grid holds the same total land | pass | 20 grid offsets, largest relative difference 0.0e+00 |
| A field with the same value everywhere averages to exactly that value | pass | land mean, combined land and ocean mean, and a mean over a third of the cells |
| Every station is on land and every ocean site is at sea | pass | 22 stations, 55 ocean sites |
| No station reports before its opening year, and each reports within its first year | pass | first recorded month of each station against world.json |
| Northhaven has no value before January 1931 | pass | record starts in 1931 |
| Hilltown changes position in January 1966 and not before | pass | position by month |
| True anomalies average to zero over the reference period for every calendar month | pass | largest residual 1.5e-14 deg C |
| Land is warmest in July north of 20 N and in January south of 20 S | pass | 94 northern and 52 southern land cells |
| Sea surface temperature stays above the freezing point of sea water | pass | lowest monthly value -1.07 deg C |
| Missing months are stored as missing, not as a number, at about the configured rate | pass | 2.3% of station-months missing after opening; configured chance 2% plus two outages |
| Configured outages are missing in the records | pass | 2 outages |
| Each recorded value is the true local value plus exposure offset plus noise, rounded | pass | largest rounding difference 0.050 deg C |
| Removing stations leaves the climate field unchanged | pass | 10 stations against 22: identical field |
| Removing stations leaves the remaining stations' records unchanged | pass | records of the stations kept |
| The reconstruction code imports neither the field nor the validation | pass | model/reconstruct.py takes records only |
| Land estimates exist only for cells with land, sea estimates only for cells with ocean | pass | cell estimates by domain |
| Cells without enough nearby observations have no value | pass | status and value agree for every cell and month |
| With no long-term signal, the estimate shows no trend beyond that of the weather it sampled | pass | 1950-2020 land: estimate -0.09, truth over the same cells -0.07 deg C per century (whole land, whole record: +0.07) |
| A cooling world is reconstructed as cooling | pass | 1950-2020 land: estimate -1.71, truth -1.57 deg C per century |

## The canonical world at the story's years

| Year | Stations reporting | Ship waypoints | Buoys | Raw mean of recorded temperature (°C) | Land covered by the spatial estimate | Ocean covered |
|---|---|---|---|---|---|---|
| 1900 | 3 | 22 | 0 | 25.08 | 2% | 35% |
| 1930 | 3 | 28 | 0 | 25.11 | 2% | 48% |
| 1931 | 4 | 28 | 0 | 19.15 | 3% | 49% |
| 1966 | 18 | 45 | 0 | 14.60 | 63% | 70% |
| 1995 | 22 | 45 | 8 | 17.10 | 72% | 73% |
| 2020 | 22 | 45 | 10 | 17.13 | 71% | 73% |

**1931, a new station.** Over the 11 months of 1931 that all four stations reported, the mean recorded temperature is 19.73 °C with Northhaven and 25.49 °C without it. The mean anomaly is -0.52 °C with it and -0.37 °C without. The 1951–1980 baselines are computed with hindsight: nobody in 1931 could have known them.

**1966, Hilltown moves.** Comparing Hilltown with its neighbours, without using the documented date, finds a step beginning in February 1966 (5 of 6 neighbours agree) of -1.85 °C. The step actually put into the record was -1.80 °C on average over the year (-0.56 °C because the new position is cooler, -1.24 °C from its exposure), so the estimate is off by -0.05 °C and +1 month(s). The true step varies through the year from -2.04 to -1.56 °C; the method removes one constant, so a seasonal residual of up to 0.24 °C either way remains in the earlier part of Hilltown's record.

**1995, three ways to average.** 20 of 22 reporting stations have a usable baseline. Their plain average is +0.47 °C. Averaged in 20° cells and weighted by land area it is +0.43 °C, from cells holding 41% of the land. The spatial estimate is +0.45 °C over 73% of the land. The known land anomaly is +0.49 °C over all land, +0.47 °C over the cells the spatial estimate covers. Moving the 20° grid east one degree at a time changes the area-weighted result between +0.43 and +0.46 °C. The three estimates span 0.04 °C; the nearest to the whole-land truth is the plain average, 0.02 °C away.

**When weighting matters.** The story lets the reader rerun the two averages in three worlds that share the stations, the weather and the methods and differ only in where the long-term warming falls. The warming built into each place is the model's input, 1900–2020; the trends are since 1950, in °C per century.

| Pattern | Built-in warming, least to most (°C) | Station mean, 1995 (°C) | Area-weighted, 1995 (°C) | Gap (°C) | Known trend | Station mean trend, error | Area-weighted trend, error |
|---|---|---|---|---|---|---|---|
| Even warming | 1.3 to 1.3 | +0.43 | +0.43 | 0.00 | +1.59 | -0.05 | -0.07 |
| Canonical: gradual warming | 0.7 to 2.1 | +0.47 | +0.43 | 0.04 | +1.56 | +0.08 | -0.05 |
| Stronger regional contrast | 0.0 to 2.9 | +0.51 | +0.43 | 0.08 | +1.53 | +0.20 | -0.04 |

## Evaluation matrix for the story

Each chapter of the story is an experiment on this run. The table states what each one is meant to show, what is held fixed, and what the run shows, including the results that do not flatter the method. The story's copy is written from this table; alternate runs (the three patterns of change) are labelled as such.

| Chapter | Problem | Held fixed | Naive estimate | Changed method | Metric | Favourable result | Unfavourable result | Caveat stated in the story |
|---|---|---|---|---|---|---|---|---|
| Anomalies | A cold station joining changes the average of recorded temperatures although no place changed. | The 11 months of 1931 all four stations reported; the same records. | Mean of recorded temperature. | Mean of departures from each station's own 1951–1980 monthly means. | Change in the mean when Northhaven is included. | Recorded: -5.76 °C. Anomaly: -0.15 °C. Over the whole record the mean of recorded temperature ranges over 11.1 °C, the anomaly mean over 1.9 °C. | The anomaly mean still moves by -0.15 °C: the newcomer reports real weather from a new place. | Anomalies remove differences in usual temperature, not sampling bias. The baseline is computed with hindsight. |
| Homogenization | A station move puts a step into one record that its neighbours do not share. | The same records and neighbours; the documented date is not used. | Plain average of station anomalies, records as recorded. | Pairwise comparison with neighbours; one constant added before the detected step. | Step size and date against the step built in; change in the record; error of the record against the truth. | Step -1.85 °C found against -1.80 built in, +1 month(s) from the true date. The record changes by up to +0.20 °C (1939). 1950–2020 trend error against the whole land: -0.14 unadjusted, +0.08 adjusted (°C per century). | 1900–1949 trend error is larger after adjustment: -0.09 unadjusted against -0.45 adjusted. Small steps are mostly missed: ±0.3 °C found in 3 of 68; ±0.5 °C found in 40 of 68; ±1 °C found in 63 of 68. | One constant per step; a seasonal residual remains. Stations with fewer than two neighbours cannot be checked. This is a teaching method, not NOAA’s algorithm. |
| Weighting by area | A plain average gives every thermometer the same say, so crowded regions count for more than their area. | The 20 station anomalies of 1995. | Plain average of station anomalies. | Stations averaged in 20° cells; occupied cells weighted by their land area. | Each landmass’s share of the average beside its share of the land; the two means; their gap under three patterns of change. | Eastland holds 52% of the land and has 70% of the say in the plain average, 67% after weighting. Gap between the two means: 0.00 °C (even-warming), 0.04 °C (warming), 0.08 °C (strong-gradient). | In the reference run the two means differ by only 0.04 °C and the plain average (+0.47) is nearer the whole-land truth (+0.49) than the area-weighted mean (+0.43). Westland holds 32% of the land and still has only 25% of the say: its empty cells get no weight. | Occupied cells hold 41% of the land. Weighting defines a spatial mean over them; it does not promise a closer answer and says nothing about empty cells. |
| Empty cells | Most land cells have no station; the mean so far describes only the occupied ones. | The same adjusted anomalies; the hidden station is removed from every step before it is estimated. | Leave empty cells out (area-weighted occupied cells). | Inverse-distance estimate from two to 6 stations within 3050 km; cells out of reach left empty. | Error at withheld stations; share of land covered; where no estimate is possible. | Hilltown withheld, 1995: estimated +0.45 °C, recorded +0.55. Whole record, monthly: RMSE 0.50 °C against 0.66 for the network mean as a guess. Land covered rises from 41% to 73%. | Northhaven withheld: off by -0.55 °C. 7 stations in 1995 (WP, CW, NW, WS, BW, SP, OP) have too few neighbours for any estimate. Westland 58%, Eastland 94%, Southland 40%, Outer Isle 0% of the land estimated. | Withheld error is a check on the method at places that have stations. It is not an uncertainty interval and says nothing direct about places far from every station. |
| Ocean | Land is under a third of the surface; a land record is not a record of the planet. | The same method, applied to sea-surface records; no truth used. | Use the land estimate for the whole surface. | Estimate land and ocean separately; join them by the area each covers. | Fitted change of each estimate, 1950–2020; coverage through time. | Land estimate +1.54, ocean +0.85, combined +1.05 °C per century: land alone would overstate the surface by +0.49. | In 1900 the estimates cover 35% of the ocean and 25% of the surface; even in 2020, 73%. | Sea surface temperature is not air temperature. Route lines are not measurements. No bucket, intake or buoy bias is simulated. |
| Reconstruction | Does the chain of methods recover the climate that was built in? | Estimates finished before the truth is read. | Each simpler estimate, as an ablation. | Combined land and ocean spatial estimate. | Bias and RMSE over the same area and over the whole domain; trend error; two epochs. | 1950–2020, whole surface: bias -0.01 °C, RMSE 0.041 °C, trend error -0.07 °C per century. | 1900–1949, whole surface: bias +0.12 °C, RMSE 0.170 °C. On land since 1950 the plain station average (RMSE 0.070) is as close to the whole-land truth as the spatial estimate (0.071). | The early error is unobserved area, which no method here recovers. The truth exists only because the world is simulated. |

## Known-answer comparison, canonical world

Annual means, °C. "Same area" compares each estimate with the known climate over exactly the cells and months the estimate covers: it isolates measurement, baseline and interpolation error. "Whole domain" compares it with the known climate everywhere, so it also includes what was never observed.

### 1900–2020

| Estimate | Mean coverage | Bias, same area | RMSE, same area | Bias, whole domain | RMSE, whole domain | Trend error, whole domain (°C per century) |
|---|---|---|---|---|---|---|
| Land: plain average of station anomalies, no homogenization | n/a | -0.005 | 0.089 | +0.024 | 0.115 | -0.21 |
| Land: plain average of station anomalies | n/a | +0.003 | 0.034 | +0.032 | 0.097 | -0.08 |
| Land: occupied 20° cells, weighted by land area | 25% | +0.006 | 0.056 | +0.023 | 0.105 | -0.16 |
| Land: spatial estimate (inverse distance) | 43% | -0.004 | 0.043 | +0.019 | 0.108 | -0.12 |
| Land: spatial estimate without homogenization | 43% | +0.009 | 0.116 | +0.032 | 0.135 | -0.24 |
| Ocean: plain average of site anomalies | n/a | +0.001 | 0.022 | +0.024 | 0.097 | -0.15 |
| Ocean: spatial estimate (inverse distance) | 60% | +0.005 | 0.030 | +0.024 | 0.090 | -0.14 |
| Whole surface: land and ocean estimates joined by area | 55% | +0.004 | 0.027 | +0.044 | 0.114 | -0.20 |

### 1950–2020

| Estimate | Mean coverage | Bias, same area | RMSE, same area | Bias, whole domain | RMSE, whole domain | Trend error, whole domain (°C per century) |
|---|---|---|---|---|---|---|
| Land: plain average of station anomalies, no homogenization | n/a | -0.054 | 0.080 | -0.035 | 0.091 | -0.14 |
| Land: plain average of station anomalies | n/a | -0.008 | 0.021 | +0.011 | 0.070 | +0.08 |
| Land: occupied 20° cells, weighted by land area | 25% | -0.008 | 0.033 | -0.018 | 0.065 | -0.05 |
| Land: spatial estimate (inverse distance) | 43% | -0.013 | 0.031 | -0.005 | 0.071 | -0.02 |
| Land: spatial estimate without homogenization | 43% | -0.043 | 0.073 | -0.036 | 0.100 | -0.20 |
| Ocean: plain average of site anomalies | n/a | -0.002 | 0.017 | -0.016 | 0.058 | -0.07 |
| Ocean: spatial estimate (inverse distance) | 60% | -0.005 | 0.024 | -0.014 | 0.046 | -0.08 |
| Whole surface: land and ocean estimates joined by area | 55% | -0.007 | 0.020 | -0.011 | 0.041 | -0.07 |

### 1900–1949

| Estimate | Mean coverage | Bias, same area | RMSE, same area | Bias, whole domain | RMSE, whole domain | Trend error, whole domain (°C per century) |
|---|---|---|---|---|---|---|
| Land: plain average of station anomalies, no homogenization | n/a | +0.064 | 0.100 | +0.107 | 0.142 | -0.09 |
| Land: plain average of station anomalies | n/a | +0.019 | 0.046 | +0.063 | 0.126 | -0.45 |
| Land: occupied 20° cells, weighted by land area | 25% | +0.026 | 0.077 | +0.082 | 0.144 | -0.47 |
| Land: spatial estimate (inverse distance) | 43% | +0.009 | 0.057 | +0.054 | 0.146 | -0.59 |
| Land: spatial estimate without homogenization | 43% | +0.084 | 0.158 | +0.128 | 0.172 | -0.02 |
| Ocean: plain average of site anomalies | n/a | +0.005 | 0.028 | +0.082 | 0.134 | -0.20 |
| Ocean: spatial estimate (inverse distance) | 60% | +0.020 | 0.037 | +0.078 | 0.129 | -0.22 |
| Whole surface: land and ocean estimates joined by area | 55% | +0.019 | 0.035 | +0.122 | 0.170 | -0.40 |

Until 1931 the land network is three stations, all within 16° of the equator, where the long-term change is smallest. Estimates for those decades are too warm against the whole land by +0.05 °C on average, which makes the reconstructed change since 1900 too small. No method here corrects that: the information is not in the records.

Coverage figures are the share of the domain's area with an estimate. The plain station average has no area, so it has no coverage figure. No uncertainty interval is estimated for any series; the errors above are measured against the truth and are not available on Earth.

## Scenarios

The same seed and network throughout, except where the scenario says otherwise. Land, 1950–2020, against the whole land.

| Scenario | True land trend (°C per century) | Spatial estimate: trend error / RMSE | Station average: trend error / RMSE | Land covered in 1995 | Search radius (km) | Hilltown step found (true −1.80) | False steps | Withheld-station RMSE (°C, monthly) |
|---|---|---|---|---|---|---|---|---|
| Canonical: gradual warming | +1.56 | -0.02 / 0.071 | +0.08 / 0.070 | 72% | 3050 | -1.85 | 0 | 0.50 |
| No long-term change | -0.01 | -0.08 / 0.073 | -0.05 / 0.069 | 72% | 3050 | -1.81 | 0 | 0.50 |
| Gradual cooling | -1.57 | -0.13 / 0.077 | -0.18 / 0.083 | 72% | 3050 | -1.76 | 0 | 0.50 |
| Even warming | +1.59 | -0.08 / 0.075 | -0.05 / 0.070 | 72% | 3050 | -1.82 | 0 | 0.50 |
| Stronger regional contrast | +1.53 | +0.03 / 0.071 | +0.20 / 0.089 | 72% | 3050 | -1.85 | 0 | 0.51 |
| Sparse network | +1.56 | -0.01 / 0.098 | +0.06 / 0.075 | 44% | 3085 | -1.86 | 0 | 0.61 |
| Weak spatial correlation | +1.54 | +0.03 / 0.090 | +0.05 / 0.070 | 13% | 1352 | -1.67 | 0 | no station estimable |

Results do not improve step by step. In the canonical world the plain station average is as close to the whole-land truth as either area-weighted estimate. Where the change is concentrated at high latitudes (the stronger-contrast scenario) the station average's 1950–2020 trend is off by +0.20 °C per century and the spatial estimate's by +0.03. With weak spatial correlation the search radius shrinks, late stations can no longer borrow a baseline, and most of the land is left without an estimate: the method declines to guess.

## Homogenization

The pairwise method compares each station with up to 6 neighbours within 4000 km, looks for the single step that best splits each difference series, and attributes a step to a station when at least 2 neighbours and at least half of them show it within 12 months of each other. It is a simplified teaching version of the pairwise approach used on real data: one constant per step, no seasonal structure, no trend changes.

To measure what it can and cannot find, a step of known size was added to one station at a time (19 stations, two dates each):

| Size of the added step (°C) | Trials | Found | Mean absolute error of the size when found (°C) | Other steps reported in those trials |
|---|---|---|---|---|
| ±0.3 | 68 | 3 | 0.19 | 2 |
| ±0.5 | 68 | 40 | 0.07 | 2 |
| ±1 | 68 | 63 | 0.08 | 0 |

Steps of ±0.3 °C were found in 3 of 68 trials; ±0.5 °C were found in 40 of 68 trials; ±1 °C were found in 63 of 68 trials. CW, SP, OP have fewer than two neighbours in range and cannot be checked by this method at all; neither can any station before the 1940s, when the network was three or four stations thousands of kilometres apart.

## Withheld stations

Each station in turn is removed from every step (homogenization, baselines, the correlation fit, the radius) and estimated from the others. Monthly anomalies, whole record:

| Station | Baseline | Months estimated / reported | RMSE against its record (°C) | RMSE of the network mean as a guess (°C) | RMSE against the true local value (°C) |
|---|---|---|---|---|---|
| WP | direct | 0 / 1428 | n/a | n/a | n/a |
| EP | direct | 780 / 1410 | 0.43 | 0.64 | 0.35 |
| LF | direct | 683 / 1418 | 0.52 | 0.61 | 0.44 |
| NH | direct | 938 / 1051 | 0.67 | 0.83 | 0.60 |
| HL | direct | 950 / 1011 | 0.45 | 0.62 | 0.35 |
| BM | direct | 950 / 957 | 0.50 | 0.65 | 0.43 |
| FR | direct | 914 / 921 | 0.50 | 0.61 | 0.43 |
| CW | direct | 0 / 861 | n/a | n/a | n/a |
| NW | direct | 0 / 850 | n/a | n/a | n/a |
| WS | direct | 0 / 837 | n/a | n/a | n/a |
| ML | direct | 805 / 805 | 0.48 | 0.67 | 0.41 |
| BW | direct | 0 / 796 | n/a | n/a | n/a |
| CR | direct | 732 / 762 | 0.54 | 0.68 | 0.46 |
| SP | direct | 0 / 745 | n/a | n/a | n/a |
| OT | transfer | 714 / 714 | 0.46 | 0.63 | 0.40 |
| RB | transfer | 720 / 721 | 0.50 | 0.55 | 0.43 |
| OP | none | 0 / 0 | n/a | n/a | n/a |
| GL | transfer | 654 / 656 | 0.54 | 0.74 | 0.48 |
| SR | none | 0 / 0 | n/a | n/a | n/a |
| NT | transfer | 582 / 582 | 0.38 | 0.56 | 0.29 |
| EC | transfer | 517 / 539 | 0.50 | 0.62 | 0.45 |
| PR | transfer | 509 / 509 | 0.46 | 0.80 | 0.40 |

Over the 10,448 station-months that could be estimated, the error is 0.50 °C, against 0.66 °C for guessing the network mean and 0.95 °C for guessing no anomaly. 8 stations (WP, CW, NW, WS, BW, SP, OP, SR) could never be estimated: fewer than 2 stations with a baseline lie within the radius. The radius and weights are not tuned on these errors.

## What the missing months cost

447 station-months and 4,457 ocean site-months are missing after the sites opened. Putting them all back (same climate, same noise) changes the annual land estimate by 0.015 °C (RMS) and the ocean estimate by 0.008 °C. Error against the whole land is 0.108 °C with the gaps and 0.109 °C without. Baselines: 14 direct, 6 transferred and 2 none with the gaps; 16, 4 and 2 without.

## Baselines

A station has a baseline of its own when every calendar month has at least 20 of the 30 reference years. 14 stations do. 6 opened too late and take a transferred baseline: their usual value for a calendar month is their own mean over the years they have, less the mean anomaly their neighbours show at their position over the same months (at least 15 years, at least 2 neighbours). 2 (OP, SR) have too few neighbours for that and are left out of every anomaly calculation: they report, and are shown on the maps, but contribute nothing to the estimates. At sea, 40 sites have a baseline of their own, 8 a transferred one and 7 none.

## Limitations

- The field is statistical. It has no physics, no circulation, no sea ice, no elevation and no real geography. It cannot be used to learn anything about Earth's climate, only about what an observing network and a method do to a known signal.
- Spatial correlation is much longer than on Earth, by design. Distances and coverage figures do not transfer.
- The reconstruction methods are simplified: one constant per station move, inverse-distance weighting inside a single radius, baselines by simple means. Operational methods do considerably more.
- No systematic instrument bias is simulated at sea. Ships are noisier than buoys but not biased against them. On Earth the change from buckets to engine intakes to buoys needs corrections that Simple World does not need.
- Ocean sites are fixed: ships report at waypoints along lanes. Real ships do not.
- Land air temperature and sea surface temperature share part of their variability by assumption. The combined index is defined as their area-weighted mean and is compared only with the same combination of the truth.
- No uncertainty interval is estimated. Coverage is reported, and error is measured against the truth, but neither is a confidence statement.
- Stations with fewer than two neighbours in range cannot be homogenized or tested by withholding. That includes the whole network before the 1940s.
- Results are exactly reproducible with the pinned numpy on one platform. A different numpy or processor may change the last decimal place of a value, and with it a file hash.
