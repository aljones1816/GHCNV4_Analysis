# Simple World: model report

This file is written by `python3 -m model.build`. Do not edit it by hand: every number below comes from the run that produced the files in `public/data/world/`.

|  |  |
|---|---|
| Model version | 1.0.0 |
| Configuration hash | `d452389004932508689904d3900bf4529f68f4e9ef6e8798f1de92dbba29de53` |
| Code revision hash | `74f850f89a49eade9d5568ffa01428500f2d3e1eae717057ccc6af1abeb2922f` |
| Seed | 44173 |
| Time step and period | monthly, 1900-01 to 2020-12 |
| Reference period | 1951–1980, each calendar month separately |
| Canonical scenario | warming |

To reproduce: `python3 -m model.build`. To confirm the files on disk are what the code produces: `python3 -m model.build --check`.

## What the model is

Simple World is a sphere of Earth's radius with four landmasses covering 32.6% of its surface. Its climate is a statistical field, not climate dynamics: for land air temperature and for sea surface temperature separately, each point has a climatology for each calendar month, a long-term signal whose size varies with latitude and longitude, and smooth random variability with month-to-month persistence. The same function gives the value at a station and, averaged over the points inside each cell, the gridded truth.

22 land stations and 55 ocean sites record that field with instrument noise (standard deviation 0.25 °C on land, 0.4 °C for ships, 0.15 °C for buoys), missing months, and one station move. The reconstruction works from those records alone.

Simple World's weather is deliberately smoother over distance than Earth's. With 22 stations on a land area the size of Earth's, an Earth-like correlation length would leave nearly every cell unestimable and nothing to show. The smoothness is a design choice for legibility; it was not tuned to make any estimate look better, and the weak-correlation scenario below shows what happens without it.

## Validation gate

| Check | Result | Detail |
|---|---|---|
| Cell areas sum to the area of the sphere | pass | 5.100645e+08 km2 against 4 pi R^2 = 5.100645e+08 km2 |
| Land mask area equals the area inside the coastlines | pass | mask 1.664141e+08 km2, outlines 1.664141e+08 km2 (32.63% of the surface) |
| Every shifted teaching grid holds the same total land | pass | 20 grid offsets, largest relative difference 2.2e-16 |
| A field with the same value everywhere averages to exactly that value | pass | land mean, combined land and ocean mean, and a mean over a third of the cells |
| Every station is on land and every ocean site is at sea | pass | 22 stations, 55 ocean sites |
| No station reports before its opening year, and each reports within its first year | pass | first recorded month of each station against world.json |
| Northhaven has no value before January 1931 | pass | record starts in 1931 |
| Hilltown changes position in January 1966 and not before | pass | position by month |
| True anomalies average to zero over the reference period for every calendar month | pass | largest residual 1.2e-14 deg C |
| Land is warmest in July north of 20 N and in January south of 20 S | pass | 85 northern and 56 southern land cells |
| Sea surface temperature stays above the freezing point of sea water | pass | lowest monthly value -1.08 deg C |
| Missing months are stored as missing, not as a number, at about the configured rate | pass | 2.3% of station-months missing after opening; configured chance 2% plus two outages |
| Configured outages are missing in the records | pass | 2 outages |
| Each recorded value is the true local value plus exposure offset plus noise, rounded | pass | largest rounding difference 0.050 deg C |
| Removing stations leaves the climate field unchanged | pass | 10 stations against 22: identical field |
| Removing stations leaves the remaining stations' records unchanged | pass | records of the stations kept |
| The reconstruction code imports neither the field nor the validation | pass | model/reconstruct.py takes records only |
| Land estimates exist only for cells with land, sea estimates only for cells with ocean | pass | cell estimates by domain |
| Cells without enough nearby observations have no value | pass | status and value agree for every cell and month |
| With no long-term signal, the estimate shows no trend beyond that of the weather it sampled | pass | 1950-2020 land: estimate -0.08, truth over the same cells -0.06 deg C per century (whole land, whole record: +0.08) |
| A cooling world is reconstructed as cooling | pass | 1950-2020 land: estimate -1.70, truth -1.56 deg C per century |

## The canonical world at the story's years

| Year | Stations reporting | Ship waypoints | Buoys | Raw mean of recorded temperature (°C) | Land covered by the spatial estimate | Ocean covered |
|---|---|---|---|---|---|---|
| 1900 | 3 | 22 | 0 | 25.08 | 2% | 35% |
| 1930 | 3 | 28 | 0 | 25.11 | 2% | 48% |
| 1931 | 4 | 28 | 0 | 19.15 | 3% | 49% |
| 1966 | 18 | 45 | 0 | 14.60 | 59% | 69% |
| 1995 | 22 | 45 | 8 | 17.10 | 68% | 72% |
| 2020 | 22 | 45 | 10 | 17.13 | 67% | 72% |

**1931, a new station.** Over the 11 months of 1931 that all four stations reported, the mean recorded temperature is 19.73 °C with Northhaven and 25.49 °C without it. The mean anomaly is -0.52 °C with it and -0.37 °C without. The 1951–1980 baselines are computed with hindsight: nobody in 1931 could have known them.

**1966, Hilltown moves.** Comparing Hilltown with its neighbours, without using the documented date, finds a step beginning in February 1966 (5 of 6 neighbours agree) of -1.85 °C. The step actually put into the record was -1.80 °C on average over the year (-0.56 °C because the new position is cooler, -1.24 °C from its exposure), so the estimate is off by -0.05 °C and +1 month(s). The true step varies through the year from -2.04 to -1.56 °C; the method removes one constant, so a seasonal residual of up to 0.24 °C either way remains in the earlier part of Hilltown's record.

**1995, three ways to average.** 20 of 22 reporting stations have a usable baseline. Their plain average is +0.47 °C. Averaged in 20° cells and weighted by land area it is +0.43 °C, from cells holding 39% of the land. The spatial estimate is +0.45 °C over 69% of the land. The known land anomaly is +0.51 °C over all land, +0.47 °C over the cells the spatial estimate covers. Moving the 20° grid east one degree at a time changes the area-weighted result between +0.43 and +0.46 °C. The three estimates span 0.04 °C; the nearest to the whole-land truth is the plain average, 0.04 °C away.

## Known-answer comparison, canonical world

Annual means, °C. "Same area" compares each estimate with the known climate over exactly the cells and months the estimate covers: it isolates measurement, baseline and interpolation error. "Whole domain" compares it with the known climate everywhere, so it also includes what was never observed.

### 1900–2020

| Estimate | Mean coverage | Bias, same area | RMSE, same area | Bias, whole domain | RMSE, whole domain | Trend error, whole domain (°C per century) |
|---|---|---|---|---|---|---|
| Land: plain average of station anomalies | n/a | +0.003 | 0.034 | +0.032 | 0.101 | -0.08 |
| Land: occupied 20° cells, weighted by land area | 24% | +0.006 | 0.055 | +0.024 | 0.106 | -0.16 |
| Land: spatial estimate (inverse distance) | 40% | -0.003 | 0.044 | +0.018 | 0.114 | -0.12 |
| Land: spatial estimate without homogenization | 40% | +0.009 | 0.115 | +0.029 | 0.136 | -0.24 |
| Ocean: plain average of site anomalies | n/a | +0.001 | 0.022 | +0.024 | 0.097 | -0.14 |
| Ocean: spatial estimate (inverse distance) | 60% | +0.005 | 0.029 | +0.024 | 0.091 | -0.14 |
| Whole surface: land and ocean estimates joined by area | 53% | +0.003 | 0.027 | +0.044 | 0.117 | -0.21 |

### 1950–2020

| Estimate | Mean coverage | Bias, same area | RMSE, same area | Bias, whole domain | RMSE, whole domain | Trend error, whole domain (°C per century) |
|---|---|---|---|---|---|---|
| Land: plain average of station anomalies | n/a | -0.008 | 0.021 | +0.010 | 0.077 | +0.07 |
| Land: occupied 20° cells, weighted by land area | 24% | -0.008 | 0.032 | -0.016 | 0.071 | -0.05 |
| Land: spatial estimate (inverse distance) | 40% | -0.012 | 0.030 | -0.006 | 0.077 | -0.03 |
| Land: spatial estimate without homogenization | 40% | -0.043 | 0.073 | -0.037 | 0.106 | -0.21 |
| Ocean: plain average of site anomalies | n/a | -0.002 | 0.017 | -0.016 | 0.058 | -0.06 |
| Ocean: spatial estimate (inverse distance) | 60% | -0.005 | 0.023 | -0.014 | 0.047 | -0.08 |
| Whole surface: land and ocean estimates joined by area | 53% | -0.007 | 0.020 | -0.012 | 0.043 | -0.08 |

### 1900–1949

| Estimate | Mean coverage | Bias, same area | RMSE, same area | Bias, whole domain | RMSE, whole domain | Trend error, whole domain (°C per century) |
|---|---|---|---|---|---|---|
| Land: plain average of station anomalies | n/a | +0.019 | 0.046 | +0.062 | 0.127 | -0.45 |
| Land: occupied 20° cells, weighted by land area | 24% | +0.025 | 0.076 | +0.081 | 0.142 | -0.46 |
| Land: spatial estimate (inverse distance) | 40% | +0.010 | 0.059 | +0.051 | 0.152 | -0.62 |
| Land: spatial estimate without homogenization | 40% | +0.083 | 0.156 | +0.123 | 0.169 | -0.06 |
| Ocean: plain average of site anomalies | n/a | +0.005 | 0.028 | +0.082 | 0.134 | -0.20 |
| Ocean: spatial estimate (inverse distance) | 60% | +0.019 | 0.036 | +0.079 | 0.130 | -0.22 |
| Whole surface: land and ocean estimates joined by area | 53% | +0.018 | 0.035 | +0.124 | 0.174 | -0.41 |

Until 1931 the land network is three stations, all within 16° of the equator, where the long-term change is smallest. Estimates for those decades are too warm against the whole land by +0.05 °C on average, which makes the reconstructed change since 1900 too small. No method here corrects that: the information is not in the records.

Coverage figures are the share of the domain's area with an estimate. The plain station average has no area, so it has no coverage figure. No uncertainty interval is estimated for any series; the errors above are measured against the truth and are not available on Earth.

## Scenarios

The same seed and network throughout, except where the scenario says otherwise. Land, 1950–2020, against the whole land.

| Scenario | True land trend (°C per century) | Spatial estimate: trend error / RMSE | Station average: trend error / RMSE | Land covered in 1995 | Search radius (km) | Hilltown step found (true −1.80) | False steps | Withheld-station RMSE (°C, monthly) |
|---|---|---|---|---|---|---|---|---|
| Canonical: gradual warming | +1.57 | -0.03 / 0.077 | +0.07 / 0.077 | 68% | 3050 | -1.85 | 0 | 0.50 |
| No long-term change | +0.00 | -0.09 / 0.080 | -0.06 / 0.077 | 68% | 3050 | -1.81 | 0 | 0.50 |
| Gradual cooling | -1.56 | -0.14 / 0.084 | -0.20 / 0.092 | 68% | 3050 | -1.76 | 0 | 0.50 |
| Stronger regional contrast | +1.53 | +0.03 / 0.078 | +0.20 / 0.095 | 68% | 3050 | -1.85 | 0 | 0.51 |
| Sparse network | +1.57 | -0.01 / 0.107 | +0.06 / 0.080 | 42% | 3085 | -1.86 | 0 | 0.61 |
| Weak spatial correlation | +1.54 | +0.03 / 0.095 | +0.04 / 0.074 | 12% | 1352 | -1.67 | 0 | no station estimable |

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

447 station-months and 4,457 ocean site-months are missing after the sites opened. Putting them all back (same climate, same noise) changes the annual land estimate by 0.015 °C (RMS) and the ocean estimate by 0.008 °C. Error against the whole land is 0.114 °C with the gaps and 0.115 °C without. Baselines: 14 direct, 6 transferred and 2 none with the gaps; 16, 4 and 2 without.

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
