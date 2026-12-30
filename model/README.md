# Simple World model

Simple World is the fictional planet the SimpleTemp story investigates. This directory generates its climate, the imperfect records taken from it, the reconstruction made from those records, and the comparison with the known answer.

```bash
python3 -m model.build           # regenerate public/data/world/*.json and model/REPORT.md
python3 -m model.build --check   # confirm the files on disk are what the code produces
python3 -m unittest tests.test_world_model
```

The build needs only numpy (pinned in `requirements.txt`), takes about twenty seconds, and stops with a non-zero exit if any validation check fails. `REPORT.md` is its scientific summary: actual results, errors against the truth, scenarios and limitations.

## Order of dependency

```
world.json + observing.json + config.py      geography, station history, seed, scenarios, method settings
        │
field.py        the known climate            never sees the observing network
        │
observations.py imperfect records            truth + exposure + noise, rounded, with gaps
        │
reconstruct.py  the estimate                 takes records only; cannot import field or validate
        │
validate.py     the comparison               the only place truth and estimate meet
        │
build.py        published slices             public/data/world/*.json, REPORT.md
```

A test and a build check both confirm that `reconstruct.py` imports neither the field nor the validation code, and that removing stations changes nothing in the field or in the remaining records.

## Formulation

**Geography.** A sphere of radius 6371 km. Four land polygons from `world.json`, in geographic degrees. The coastlines are straight-edged outlines, some of them slanted, drawn to give each landmass a shape of its own. Land is defined once, on one-degree squares: a square is land when its centre lies inside a coastline, so stations, cell areas and the points the field is averaged over cannot disagree about where the coast is. A cell's land area is the exact sum of its land squares, and the mask's total is within half a percent of the area of the drawn outlines (a build check). Cell area is R² Δλ (sin φn − sin φs). Distances are great-circle. Cells hold their west and south edges.

**Climate field** (`field.py`). Land air temperature and sea surface temperature are separate fields with the same structure:

- a climatology for each calendar month: a latitude gradient, a seasonal cycle of opposite phase in the two hemispheres, a smaller cycle at sea;
- a long-term signal that follows one time course everywhere, multiplied by a pattern that grows with latitude and varies with longitude; the ocean gets 62% of the land's;
- three families of smooth random patterns (planetary, regional, local), each a set of Gaussian bumps on a Fibonacci lattice whose strengths follow AR(1) processes month to month. The sea shares the planetary and regional patterns at reduced strength and has a slow family of its own.

One function, `ClimateField.values(lat, lon, kind)`, gives the value at a station and, averaged over one-degree points (the centres of the mask's squares) separately over the land and ocean part of each 10° cell, the gridded truth.

**Records** (`observations.py`). 22 land stations and 55 ocean sites (ships reporting at fixed waypoints along seven lanes that open between 1900 and 1962, then ten buoys from 1980). A recorded value is the true local value, plus an exposure offset, plus instrument noise, rounded to 0.1 °C. Missing months are NaN in memory and `null` in the files, never zero. Noise and gaps come from a random stream separate from the climate's.

Hilltown's move in 1966 changes two things, kept apart so neither is counted twice: the thermometer samples a different point of the same field (0.56 °C cooler on average), and its new exposure reads 1.24 °C lower. Together they give the 1.8 °C step in `world.json`.

**Reconstruction** (`reconstruct.py`).

1. *Homogenization.* Each station is compared with up to six neighbours. For each difference series the single best step is found and tested against a gradual drift. A step is attributed to a station when at least two neighbours, and at least half of those compared, place it within twelve months of each other; its size is the median over those neighbours, and the earlier segment is adjusted. Neither the documented date nor the injected offset is used.
2. *Baselines.* A station has a baseline of its own when every calendar month has at least 20 of the 30 years 1951–1980. A later station may take a transferred baseline: its own mean for a calendar month, less the anomaly its neighbours show at its position over the same months (at least 15 years, at least two neighbours). A station with neither is left out of every anomaly calculation.
3. *Correlation and radius.* An exponential is fitted to the correlation of year-on-year anomaly changes against distance. The search radius is the distance at which the fitted correlation falls to one half.
4. *Spatial estimate.* A 10° cell containing a usable station takes the mean of its stations ("observed"). Otherwise it is estimated at its centre by inverse-distance weighting (power 2, at most six neighbours inside the radius, at least two) or left without a value ("insufficient").
5. *Averages.* Land air over land and sea surface temperature over ocean are averaged by area separately. The whole-surface index is their area-weighted combination over the cells that have an estimate, and is compared only with the same combination of the truth.

Withheld-station tests rerun every step, including the homogenization, the baselines, the correlation fit and the radius, without the target.

## Land and sea

The two are simulated, observed and reconstructed separately and are different quantities: near-surface air temperature over land, sea surface temperature over the ocean. They are joined only in the whole-surface index, by area, on the same 1951–1980 baseline. Simple World's ships are noisier than its buoys but not biased against them; the corrections Earth's sea record needs are named in the story and Methods page, not simulated.

## Published files

All in `public/data/world/`, all written by one run, all listed with SHA-256 in `manifest.json`.

| File | For | Contents |
|---|---|---|
| `story.json` | the story's figures | geography, station and ocean-site histories, and one slice per figure |
| `explorer.json` | the Explorer | annual station and cell values for every year, every scenario's series |
| `observations.json` | download | every monthly recorded value |
| `validation.json` | Methods, audit | check results, metrics per scenario, withheld errors, step-recovery trials |
| `manifest.json` | provenance | model version, configuration hash, code hash, seed, grids, mask policy, file hashes |

Anything known only because the world is simulated is stored under a key named `truth` or `evaluation`. The story shows it in three places only, and says so each time: the size of the step put into Hilltown (after the step has been estimated), the pattern of change put into the three alternate runs of the weighting chapter (an input, shown to the reader and never to a method), and the last chapter, where the estimates are finished before the known climate is revealed.

Slices of `story.json` added in model version 1.2.0, none of which changes the field, the records or any method:

| Slice | Used for |
|---|---|
| `record` | the "record so far" panels: how far each step moved the record, and the coverage of each version. Estimates only |
| `weighting.influence` | each landmass's and each station's share of the plain and of the area-weighted average |
| `field.counts`, `field.byRegion`, `field.observedCoverage` | the three layers of the filled map |
| `reconstruction.land.stationsUnadjusted` | the plain station average before homogenization, for the record panels and the table of what each step was worth |

`REPORT.md` opens its comparison with an evaluation matrix: for each chapter, what is held fixed, the naive and the changed estimate, the metric, and the favourable and unfavourable results from this run. The story's copy is written from it.

## Which figures are computed

Every number and every map in the story's Simple World chapters is read from `story.json`. Nothing is recalculated in the browser: a control, a beat of the text or a frame of an animation only chooses which precomputed slice to show (a year, a grid offset, a station, a mean with or without Northhaven). The opening map carries no temperature at all: it shows where stations were, by year.

Conceptual only: the dashed lane lines on the ocean map are the routes the waypoints lie on, drawn for legibility. They are not data.

## Scenarios

`config.py` defines seven: the canonical warming world, no long-term change, cooling, even warming (the same change everywhere on land), a stronger contrast toward the poles, a sparse network (the twelve stations opened after 1950 removed) and weak spatial correlation. The story is told in the first. Its chapter on weighting also shows the even and the stronger-contrast worlds as alternate runs, which differ from it only in where the long-term warming falls: the stations, their weather and the methods are the same, so the gap between a plain station average and an area-weighted one can be seen to follow the pattern (`story.json`, `weighting.patterns`). The others exist to show that the method follows the data: it reports no trend where there is none and cooling where there is cooling.

## Changing the model

Change `world.json`, `observing.json` or `config.py`, run `python3 -m model.build`, read `REPORT.md`, and revise any sentence of the story that no longer matches. The story's numbers are filled in from `story.json` when the page loads, so they follow automatically; the surrounding wording does not.
