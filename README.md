# SimpleTemp

SimpleTemp is an interactive account of how a global temperature record is made from thermometer readings. It works the problem out first on **Simple World**, a simulated planet whose true temperature is known, so that every step of the method can be checked against the right answer. Then it does the same on Earth, where there is no answer to check against: it rebuilds a record of global temperature change from public archives of land and sea-surface observations with a method short enough to read in one sitting, twice (from the data before and after corrections for known measurement biases), and lets you test how much the answer depends on each choice.

The site is at https://simpletemp.alanjones.dev. This repository holds everything behind it: the model that makes Simple World, the pipeline that builds Earth's data, the website, the tests, and a private tool for reviewing the site's text and design.

The site has three parts:

- **The story** (`/`). One question, "how do you take the temperature of a planet?", answered in seven chapters on Simple World: the first thermometer, why a plain average misleads, a thermometer that moved, too many thermometers in one place, the places with none, the sea, and how close the finished record comes to the truth. Each chapter ends with the same problem in real measurements, and a last chapter builds Earth's record with the same steps, beside the published ones. Every figure says in words whether it is simulated or measured.
- **The data explorer** (`/explorer.html`). Earth's record by surface, region, season and period, before and after adjustments, on a map and by coverage; every land station on a map; six experiments that each change one choice and work the record out again; and Simple World, with every step of the method against the truth on seven different worlds, and every station's recorded and true temperature. Every setting of the Earth views is kept in the address, so a copied link reopens the same view.
- **Methods & sources** (`/methods.html`). How Simple World is made and what it cannot tell you, the data, the method, what each figure of Earth does and does not show, assumptions and limits, how to reproduce it, acknowledgments and references.

## Acknowledgments

The original simpleTemp analysis, from 2021, was adapted from an earlier analysis by the climate scientist Zeke Hausfather, written in R, which rebuilt a temperature record from unadjusted observations. I no longer have access to that original code, so I cannot say precisely how much of the 2021 analysis was adapted from it and how much was changed in the move to Python.

That reconstruction is the starting point for everything else here. The story, the data explorer and the rest of the site were built around it later.

## History

The project began in April 2021 as a Python script that rebuilt a global land record from the GHCN station file; the commit history of this repository records it from there. The method was written up later in 2021, a first dashboard followed in 2024, and in 2026 the sea surface, the combined land and ocean record, the matched comparison of adjusted and unadjusted data, a set of experiments ("the Lab") and a walkthrough were added. At the end of 2026 the site was rebuilt around a single story, with the experiments and the charts moved to a data explorer, and then the story was rebuilt again around Simple World.

## What "unadjusted" means

The unadjusted record is not untouched instrument output. Before this code sees them, the observations have been collected, digitised, merged from many national archives, averaged into monthly values and quality-controlled by NOAA and the Met Office, and values that fail those checks are left out here too.

What "unadjusted" leaves out is one later step: the corrections for identified measurement biases. On land those are NOAA's homogenization, which corrects for station moves, changes of instrument and changes in the time of observation. At sea they are the Met Office's corrections for the change from buckets to engine intakes to buoys. "Adjusted" is the same data with those corrections applied.

Throughout the site, the downloads and this repository, a difference is the **other record minus the unadjusted one**. A positive number means the other record is warmer, or warms more.

## Simple World

`simpleworld/` is a small model of a planet and of the people measuring it. It generates a temperature at every place and month for 150 years, generates stations, ships and buoys with realistic faults (moves, changes of instrument, growing towns, missing months, clustering, late and patchy coverage), and runs the reconstruction on what they recorded. Because the model also knows the temperature that was really there, each record can be compared with the true one.

```bash
python3 -m simpleworld                    # rebuild the files the site reads, in public/data/ (about a minute)
python3 -m simpleworld --validate 6       # also run all seven kinds of world with 6 seeds each (several minutes)
python3 -m simpleworld --scenario flat    # print how one kind of world's records did against the truth; writes nothing
python3 -m simpleworld --seed 7           # the story's kind of world with another seed
python3 -m simpleworld --tables out/      # a world as CSV files, to use outside the site (with --scenario or --seed for another)
python3 -m unittest tests.test_simpleworld
```

It needs numpy and pandas and no downloads. A world is a function of its configuration and seed; the story uses the `canonical` configuration with seed 1816. The site's figures draw the model's output files and do not recompute them, a fingerprint ties the files to the configuration, and a test rebuilds the story's world and checks that the published numbers are the ones the code makes.

The reconstruction uses the same functions as Earth's record (`scripts/ghcn_grid.py`, `scripts/regions.py`, the gap filling in `scripts/story_data.py`), so the method tested on Simple World is the method applied to Earth and cannot drift from it. Three steps have simple versions of their own in the model because on Earth SimpleTemp takes them from other groups or leaves them out: removing station shifts, removing the fleet's offsets, and estimating empty boxes.

**The experiment is not arranged to come out well.** The method was developed while running the story's world, so that world alone is not an independent test of it; the worlds made with other seeds (`--validate`) were first run after the method was finished, and it has not been changed since. The story's examples are picked by rules in `simpleworld/story.py`, not by eye. Results are reported as they came out: in the story's world, gridding makes the land record slightly worse than a plain average of anomalies (area weighting hands a third of the land to one isolated station with an uncorrected fault), the record with no corrections has almost exactly the right trend because two biases cancel, and the finished record's trend is too low because its first decades are too warm. The same method is run unchanged on six other kinds of world, including one with no long-term change and one that cools.

[`simpleworld/README.md`](simpleworld/README.md) documents every part: the geography, the temperature field, the network, the reconstruction, the scenarios, the files, the limits, and where the idea comes from (observing system simulation experiments and the benchmark tests of homogenization; it was not invented here). Simple World says nothing about Earth's climate and nothing about the size of the errors in Earth's record.

## Replicate it yourself

You need Python 3.11 or later and about 600 MB of free disk space. The whole thing takes a few minutes, nearly all of it downloading.

**1. Get the code**

```bash
git clone https://github.com/aljones1816/GHCNV4_Analysis.git
```

```bash
cd GHCNV4_Analysis
```

**2. Install the three libraries it uses** (numpy, pandas, and netCDF4 to read the sea surface files), in a virtual environment so nothing else on your machine changes

```bash
python3 -m venv venv
```

```bash
source venv/bin/activate
```

```bash
pip3 install -r requirements-pipeline.txt
```

The file is not called `requirements.txt` on purpose: Cloudflare installs a root `requirements.txt` on every deploy, and the site itself needs no Python.

**3. Run it**

```bash
python3 replicate.py
```

This downloads the land and the ocean files, runs the method on each, puts the two together, and prints something like:

```
Global temperature change along the fitted trend, 1900-2025
  Unadjusted:                 +1.46 C
  Adjusted:                   +1.29 C
  Adjusted minus unadjusted:  -0.16 C
Independent check on the unadjusted line, from NOAA's ICOADS box averages at sea
  Unadjusted, ICOADS at sea:  +1.46 C
  Typical gap between the two unadjusted lines in a year: 0.02 C
Yearly values are in data/clean/replication_combined_annual.csv
```

The difference is taken before rounding, which is why it prints as −0.16 and not as the −0.17 that the two rounded figures above it would give. The site says so wherever a difference sits beside the two numbers it comes from and the last digits disagree.

The first three are the numbers beside the first chart on the site. They shift slightly from month to month as the source files are updated. The third is worked out before rounding, so it can differ by one in the last digit from the difference of the two numbers above it. The site computes the same numbers in the browser from monthly values rounded to four decimals, so its last digit can also differ by one.

The difference is negative because, over the whole record, the corrections at sea remove more warming than the corrections on land add. From 1950 or 1980 the corrections add warming, as the site shows when you choose those years.

For the land on its own (`python3 replicate.py land`):

```
Global land temperature change along the fitted trend, 1900-2025
  Unadjusted:                 +1.54 C
  Adjusted:                   +1.78 C
  Adjusted minus unadjusted:  +0.24 C
```

For the sea surface on its own (`python3 replicate.py ocean`):

```
Global sea surface temperature change along the fitted trend, 1900-2025
  Unadjusted:                 +1.38 C
  Adjusted:                   +1.11 C
  Adjusted minus unadjusted:  -0.28 C
Independent check on the unadjusted line, from NOAA's ICOADS box averages at sea
  Unadjusted, ICOADS at sea:  +1.40 C
  Typical gap between the two unadjusted lines in a year: 0.03 C
```

These numbers are the rise of a straight line fitted to the yearly values from 1900. They are not warming since 1850–1900, the reference used for the 1.5 °C and 2 °C targets, which needs data from before this record begins and is a different quantity.

**4. Read what it did**

`replicate.py` runs the steps top to bottom. Each step is one function.

For the land:

| Step | What it does | Function | File |
|---|---|---|---|
| 1 | Read the stations from the unadjusted and the adjusted file, leaving out values NOAA marks as failing quality control, and keep the station-months both files have | `read_release`, `match_releases` | `scripts/ghcn_grid.py` |
| 2 | Turn each value into its difference from that station's own 1961–1990 average for the month | `station_anomalies` | `scripts/ghcn_grid.py` |
| 3 | Average the stations in each 5° grid box | `grid_release` | `scripts/ghcn_grid.py` |
| 4 | Average the boxes, weighted by land area, one hemisphere at a time | `regional_mean` | `scripts/regions.py` |

For the ocean, the Met Office publishes HadSST4 as anomalies on the same 5° grid, with and without its bias corrections:

| Step | What it does | Function | File |
|---|---|---|---|
| 1 | Read the unadjusted and the adjusted grid and keep the box-months both have | `read_hadsst_pair` | `scripts/ocean_grid.py` |
| 2 | Average the boxes, weighted by ocean area, one hemisphere at a time | `regional_mean` | `scripts/regions.py` |

For the independent check, the unadjusted sea surface is rebuilt from a different archive with the land code:

| Step | What it does | Function | File |
|---|---|---|---|
| 1 | Read NOAA's monthly average of the observations in each 2° box of ocean (ICOADS), and treat each box as a station | `read_icoads` | `scripts/ocean_grid.py` |
| 2 to 4 | The land steps 2 to 4, weighted by ocean area | as above | |

For land and ocean together, the land boxes and the ocean boxes are joined before the last step:

| Step | What it does | Function | File |
|---|---|---|---|
| 1 | Make the land boxes and the ocean boxes, as above | | |
| 2 | Put them together: a box with both a land and a sea value weighs each by how much of the box it covers | `blend_land_and_ocean` | `scripts/combined_grid.py` |
| 3 | Average the boxes, weighted by their whole area, one hemisphere at a time | `regional_mean` | `scripts/regions.py` |

**5. Check the method itself**

The Python tests run the same functions on small made-up inputs where the right answer is known in advance: station offsets cancel, a crowded grid box counts once, a known trend comes back exactly, values that fail quality control are dropped, the two files of a pair are matched value for value, a coastal box weighs land and sea by their share of it.

```bash
python3 -m unittest discover tests
```

The pages' own arithmetic has tests too: baselines, averages and trends; the experiments' grid averages, which are also checked against the published land series; and the story's demonstrations (the neighbour estimate, gap filling, the break search, the map projection), which are also checked against what the pipeline wrote.

```bash
node --test tests/*.mjs
```

## How the record is built

The method is deliberately simple, which is where the name comes from. Simple here means easy to inspect. It does not mean more accurate: the institutional records do considerably more, for reasons the site tries to show.

### Land

1. **Read the stations** (`read_release`). Every monthly mean temperature in NOAA's GHCN-Monthly v4 unadjusted file (QCU) is used, except values NOAA's quality control has flagged as failing a check (about 2% of them).
2. **Match the two files** (`match_releases`). The adjusted file (QCF) has no value for about one station-month in twenty of the unadjusted file's, mostly where NOAA's homogenization could not adjust a segment. Those station-months are set aside, so that both lines are made from exactly the same stations in the same months. Without this, part of the gap between the lines would be a difference in which data went in.
3. **Turn values into anomalies** (`station_anomalies`). Each value becomes its difference from that station's own 1961–1990 average for the same calendar month. A station needs at least 15 of those 30 years, month by month, to be used. Stations open, close and sit at different heights and latitudes; comparing each with itself keeps those differences out of the average.
4. **Average stations into grid boxes** (`grid_release`). Stations are averaged into 5° boxes, so that a region dense with stations counts once.
5. **Average the boxes** (`regional_mean`). Boxes are weighted by their area (boxes shrink towards the poles) and by how much of each is land. For the global series the two hemispheres are averaged separately and combined by land area, so that the better-observed north does not stand in for gaps in the south.

The adjusted line goes through the same steps from NOAA's adjusted file. Regional series use the same steps over fewer boxes. The contiguous US series uses only stations in the lower 48 states.

### The sea surface

There are no fixed stations at sea, and this project does not process individual ship and buoy reports. It uses two published products.

**The comparison pair is HadSST4, with and without bias corrections.** The Met Office publishes HadSST.4 as monthly anomalies from 1961–1990 on a 5° grid, in two versions built from the same reports with the same quality control and gridding: one with its bias corrections, and one "unadjusted" that the user guide provides for quantifying those corrections. `read_hadsst_pair` reads both and keeps the box-months both have (the adjusted grid is a subset of the unadjusted one; about 9,900 box-months are set aside). Both then go through the same area-weighted average. The gap between the two ocean lines is therefore the Met Office's bias corrections and nothing else that this project can identify: same reports, same gridding, same boxes, same averaging.

**The check is an independent reconstruction from ICOADS.** NOAA's ICOADS archive publishes the plain monthly average of the observations in each 2° box of ocean. `read_icoads` hands each box to the land code as if it were a station: its anomalies are taken from its own 1961–1990 average, and the 2° boxes are averaged into the 5° grid. NOAA builds the box averages from every kind of instrument and from ships alone; the all-instruments file is used, and where it has no value for a box and month (five months in it are nearly empty through a fault in the file) the ships-only value is used. `main.py` prints how many values were filled.

The two unadjusted versions of the global ocean differ in archive, quality control, gridding and coverage, and not in adjustments. Over 1900–2025 they differ by 0.03 °C in a typical year (root mean square), correlate at 0.997, and give changes along the trend of +1.38 °C (HadSST4 unadjusted) and +1.40 °C (ICOADS), against an effect of the adjustments of −0.28 °C. Restricting both to the box-months they share does not bring them closer (0.04 °C), so the remaining difference is mostly processing, not coverage. That difference is real and is shown on the site: the ICOADS line can be switched on in the explorer's first chart, and its last experiment sets it beside the adjustments. The pipeline stops, without publishing, if the two drift further apart than 0.08 °C or their correlation falls below 0.98.

The Arctic Ocean is not offered as a region, because too few ships went there in too few months of the year to give an unbroken series.

### Land and ocean together

The combined record starts from the 5° boxes the land and the ocean steps have already made (`transform_combined_data`).

**Joining the boxes** (`blend_land_and_ocean`). Most boxes have only a land value or only a sea value, and that value stands for the whole box. A box on a coast or with an island can have both. There the land value counts by the box's land area and the sea value by its ocean area. A box with neither stays empty.

**Averaging them** (`regional_mean`). Boxes are weighted by their whole area, one hemisphere at a time. Because a box with only a land station stands for all of its area, sea included, the combined result is not simply the land result and the ocean result weighted 29 to 71.

A month is shown once both the land and the ocean have published it. NASA's GISTEMP is shown for the globe, and HadCRUT5 for the globe and each hemisphere. Both estimate values for some boxes that have no observations, which this site does not.

### What a simple method leaves out

- **Boxes without observations are left out of the average, not estimated.** Institutional analyses estimate them from surrounding data, using the fact that anomalies are correlated over long distances. That matters most in the Arctic, which is thinly observed and has warmed faster than the global average in recent decades, so leaving it out lowers the recent trend. Estimating unobserved regions is a statistical method with its own tested assumptions; it is a different choice, not a guess.
- **The adjusted line relies on NOAA's and the Met Office's corrections.** This project applies none of its own. Homogenization and marine bias correction are documented, tested methods (see the references on the site's methods page); showing the record with and without them is a way to see their size, not a judgement that either version is the true one.
- **The record starts in 1900**, so it cannot give warming relative to 1850–1900.
- **Measurement and bias-correction uncertainty are not estimated.** HadSST4 and HadCRUT5 publish ensembles that do this.

### Uncertainty

Several different things are called uncertainty, and the site shows two of them.

- **The trend fit.** Each trend comes with a two-sigma interval from the least-squares fit, widened for the fact that one year resembles the next (an AR(1) correction using the lag-one autocorrelation of the residuals). It says how well a straight line is pinned down by scattered values. It says nothing about whether the values are right.
- **Coverage** (`coverage_uncertainty` in `scripts/regions.py`). For each year, that year's pattern of boxes with data is laid over every year of 1961–1990, the best-observed period, and the average of what is left is compared with the average of the whole field. The root mean square of those differences is the one-sigma error for a year with that coverage. It is a lower bound: the 1961–1990 fields have gaps of their own. The explorer's second experiment does the same thing interactively.
- **Measurement**, random and systematic: not estimated here.
- **Method and bias correction**: not estimated here. The published records in the first chart and the explorer's experiments give a sense of its size.

None of these is the whole uncertainty, and they do not add up to one number.

### Data made for the explorer's experiments

`scripts/lab_data.py` precomputes what the experiments cannot work out in a browser, because it needs the stations themselves:

- the global land average by four methods (a plain mean of stations, a mean of grid boxes, area-weighted boxes, and hemispheres averaged separately), with the share of stations and of land in each 30° band of latitude;
- the land and the ICOADS ocean record with station anomalies recomputed from six reference periods, with the number of stations that qualify for each;
- the share of area with data in each 5° band of latitude, for the explorer's coverage heat map.

These are written to `public/data/lab.json`. The first two experiments redo the final area-weighted average in the browser (`public/gridmath.js`) from the yearly box values the map uses. Because those are yearly and the site's series are monthly, an experiment's totals can differ from the record's own charts by a few hundredths of a degree; each experiment compares like with like.

### Data made for the story

`scripts/story_data.py` makes what the story's figures of Earth draw. **None of it feeds the record.** The record is built by the steps above and does not estimate values for places without observations; the spatial estimates below demonstrate a method the record does not use, and the story says so wherever they appear.

- **Example stations** (`story.json`). Central Park for the first chapter; Yakutsk, Manaus and Alice Springs for anomalies; Garmisch-Partenkirchen and its long-lived neighbours within 100 km for the chapter on the thermometer that moved, with NOAA's own adjustment of it for comparison. Every station is named in the code. The break example was chosen because it is unusually clear, and the story says that too.
- **Two regions of equal area** (`story.json`): central Europe and a rectangle of the Congo Basin sized to match it on the sphere, with their stations and their yearly anomalies. The story now makes this point on Simple World and no longer draws these; the pipeline still writes them.
- **Correlation against distance** (`story.json`). Pairs of stations drawn at random (seed 20260102) so that every 250 km of separation up to 5,000 km has 1,500 pairs; for each, the correlation of monthly anomalies over 1991–2020 in the months both reported (at least 240), over all months, over each hemisphere's cold and warm seasons, and for pairs inside and outside the tropics.
- **The withheld-station experiment** (`withheld.json`). Every station with at least 95% of the months of 1991–2020 is withheld in turn and estimated from the nearest eight stations within 1,200 km that reported that month, each weighted by 1 − distance/1,200 km. The radius and the taper are Hansen and Lebedeff's (1987), as used by GISTEMP; the limit of eight is a simplification so that a browser can repeat the calculation. The file holds the summary over all of them and 24 stations to explore, drawn at random (seed 20260101), four from each of six bands of distance to the nearest neighbour, so that poorly estimated stations appear alongside well estimated ones.
- **Gap filling** (`story.json`, `gap_fill`). The same rule applied to grid boxes: an empty box takes the weighted mean of the nearest eight observed boxes within reach, never of other estimates, and a box with nothing in reach stays unknown. The pipeline records what this does to the yearly global mean of the combined adjusted grid; the story's last figure adds that difference to the record as a separate, labelled line. It is a demonstration of the direction and rough size of the effect, not part of the record and not a reproduction of any published method.
- **Stations** (`stations.json`, `station-names.json`): position, decades with data, first and last year, elevation, name, country and whether each has 1961–1990 normals, for the story's map of the network and the explorer's station view. Country names come from NOAA's `ghcnm-countries.txt`, kept as `scripts/ghcn_countries.txt`.

`scripts/build_daily_example.py` writes `public/data/daily-example.json`: one year of daily highs and lows at Central Park from NOAA's GHCN-Daily, for the story's first figure. It is run by hand, not by the monthly refresh.

The interactive figures repeat these calculations in the browser (`public/story/estimate.js`), and `tests/story.test.mjs` checks that the browser's results match the pipeline's from the published files, and Simple World's figures against the model's.

## What changed in the 2026 revision

Before December 2026 the ocean comparison set this project's ICOADS reconstruction (unadjusted) against HadSST4 (adjusted), and the land comparison used every value in each of NOAA's files. Both comparisons mixed the effect of the adjustments with differences in which data went in and, at sea, how it was processed. The matched pairs described above replace them. The ICOADS reconstruction is kept as a check and as a line on the charts.

The consequences for the numbers the site leads with (change along the fitted trend, in °C, old → new):

| | Unadjusted | Adjusted minus unadjusted |
|---|---|---|
| Land and ocean, 1900–2025 | +1.46 → +1.46 | −0.17 → −0.16 |
| Land and ocean, 1950–2025 | | +0.15 → +0.16 |
| Land and ocean, 1980–2025 | +0.84 → +0.81 | +0.06 → +0.09 |
| Land, 1900–2025 | +1.53 → +1.54 | +0.25 → +0.24 |
| Land, 1980–2025 | | +0.03 → +0.04 |
| Ocean, 1900–2025 | +1.40 → +1.38 | −0.29 → −0.28 |
| Ocean, 1980–2025 | | +0.09 → +0.11 |

The global results move by a few hundredths. The largest regional change is in the southern mid-latitudes of the combined record, where sparse coverage made the old comparison most sensitive to the difference between the two ocean products: the effect of the adjustments there went from −0.20 to −0.13 over 1900–2025 and from +0.01 to +0.11 over 1980–2025.

Two other things changed at the same time. The sign convention for differences is now the same everywhere (other record minus unadjusted; one chart used to show the reverse). And the coverage count at sea is now the number of observations in HadSST4, not the number of 2° boxes in ICOADS.

## The parts of the repository

- **Simple World** (`simpleworld/`), described above. It writes `public/data/simpleworld.json` (the story's world and the six others: the truth, every record, the scores and the story's examples), `simpleworld-fields.json` (the true and reconstructed value of every grid box and year), `simpleworld-stations.json` (every station's recorded, adjusted and true series) and `simpleworld-validation.json`.
- **The pipeline** (`main.py` and `scripts/`), in Python with numpy and pandas. It downloads the source files, builds the series and writes `public/data/temperature.json` (monthly series, coverage and uncertainty for each region, and the agreement between the two unadjusted ocean versions), `grid-combined.json`, `grid.json` and `grid-ocean.json` (yearly values per grid box, for the maps and the experiments), `lab.json`, and the story's files described above (`story.json`, `withheld.json`, `stations.json`, `station-names.json`). The monthly series are also saved as CSV files in `data/clean/`.
- **The website** (`public/`), three static pages with no server and no build step.
  - `index.html` is the story. Its figures are in `story/`: `story.js` mounts them as they come into view, `stepper.js` holds what stepped figures share, `estimate.js` the arithmetic of the demonstrations, `projection.js` and `worldmap.js` the maps (the world maps are Equal Earth, so that area is drawn truthfully), `plot.js` small SVG plots, `figures/` the figures of Earth, and `sw/` the figures of Simple World (`world.js` draws the planet, `quote.js` supplies every number the prose quotes about it).
  - `explorer.html` is the data explorer: `app.js` the record's charts and the routing between the explorer's four parts, `lab.js` the experiments, `stations.js` the station view, `simple.js` Simple World, `nav.js` the list of experiments, `ui.js` the pieces the phone layout shares.
  - `methods.html` is the methods page; `story/page.js` fills in the figures it quotes from the data files and Simple World's validation tables.
  - Shared: `chart.js`, `map.js` and `heat.js` draw; `stats.js` and `gridmath.js` do the arithmetic; `tokens.css` holds the fonts and colour roles, `site.css` styles the story and the methods page, `styles.css` the explorer.
- **The tests** (`tests/`): the pipeline on made-up inputs and the Simple World model (`test_*.py`), and the pages' arithmetic and the review tool's logic under node (`*.test.mjs`).
- **The review tool** (`review/`), described below. It is not part of the deployed site.

### How the words are kept apart from the code

All of the site's prose is in the three HTML files, not in JavaScript. Every piece of text has a stable `data-id`, every figure a `data-component` with a `data-label` and the `data-source` file that draws it, and every section a `data-section`. Numbers that a figure works out are `<span data-value="name">` inside the sentence that uses them, and the scripts change nothing else in the text. Where a figure's text depends on its state (which step is showing, which view is selected), each version is written out in the HTML with `data-when="group:state"` and the script only shows or hides it. So copy can be rewritten without touching a script, and a figure can be rebuilt without touching the copy.

Colour means the same thing everywhere, on both planets: blue is unadjusted observations, orange adjusted, green another group's published record, violet something estimated and not observed, and the ink colour, on Simple World only, the truth. Which planet a figure shows is never left to colour: every figure carries the words "Simple World · simulated" with an open diamond and a double rule, or "Earth · measured" with a solid disc and a single rule.

Numbers the prose quotes about Simple World are `<span data-value="sw-…">` filled from the model's file by `public/story/sw/quote.js`, so the text cannot disagree with the model; a test checks that every such name has a value.

Old addresses still work: `/#lab…` and `/#q-…` open the explorer, `/#about` the methods page, and the earlier story's chapter anchors go to the chapters that now cover the same ground.

## The editorial review tool

`review/` is a private workspace for revising the site: it shows the real pages, lets you rewrite text in place, pin notes to figures at desktop, tablet or phone width, and export everything as a packet (Markdown for reading, JSON for the record) that can be handed to Claude to apply to the source. It never writes to the site's files. `wrangler.jsonc` deploys `public/` only, so the tool and any feedback in it are not part of the public site.

```bash
node review/serve.mjs      # http://localhost:8787/, reviewing public/ as it is on disk
node review/build.mjs      # writes review/dist/, a self-contained copy to publish as a private artifact
```

The local server listens on this machine only (127.0.0.1) and is the recommended way to use it. Edits and notes are kept in the browser and leave it only when you copy or download the packet; nothing is sent anywhere or published. If you publish `review/dist/` as an artifact, keep it private to your own account: it then sits behind your sign-in. Do not put it on any public host, including an unlisted address, and do not copy it into `public/`.

`review/README.md` has the details: the modes, the packet format, how a later build is checked against earlier feedback, and what has not been verified.

## Decisions and limits of the Simple World revision

- **One model, many figures.** Every Simple World figure reads the same generated history. Nothing is drawn from numbers written for a single chapter.
- **Precomputed, not simulated in the browser.** The model runs in Python and publishes files; the pages draw them. That keeps the pages fast, keeps one implementation of the science, and means a video or a notebook can use the same files or the CSV tables.
- **A statistical field, not a climate model.** It has what makes the measurement problem hard and nothing else. It is cheap to run, fully known and easy to read, and it is not evidence about Earth.
- **A coarser grid than Earth's.** 10° boxes, so that a reader can see every box on a phone. The functions are the same ones Earth's 5° record uses.
- **Earth appears twice in each chapter's worth of ground, not as a second walkthrough.** A short passage and at most two figures of real data end each chapter; the full Earth record is one chapter at the end.
- **The honest results are kept.** See "Simple World" above. A further one: in the world whose stations are all in the north, the method reports no land-only average at all, because it will not average a hemisphere with no measurement in it. The explorer shows that as it is.
- **Not done.** Simple World's uncertainty is shown only as error against the truth, not as a method for estimating uncertainty without the truth. The validation varies the random numbers but not the geography. The homogenization does not look for slow drifts, so the stations in growing towns are not corrected. The review tool's artifact code paths have still not been run inside an artifact. The pipeline still writes a few items for figures the story no longer draws (`two_regions`, `correlation.example` and `grid_patch` in `story.json`).

## To rebuild the site's data

`replicate.py` covers the three global results. `main.py` builds everything the site shows: every region, the monthly series, the coverage figures, the maps, the data for the experiments and for the story, and the published records for comparison.

```bash
python3 main.py
```

To rebuild from files you have already downloaded:

```bash
python3 main.py --skip-download
```

The run stops without touching the published files if a download fails or a series looks wrong (gaps, a stale source, implausible values, an end year earlier than the one already published, or the two unadjusted ocean versions disagreeing by more than the limits above).

The newest month is published once its coverage reaches 80% of the average of the twelve months before it, because stations and ships report late. A calendar year is only shown as an annual value once it is over and has all twelve months.

## To view the site locally

```bash
python3 -m http.server 8000 --directory public
```

Then open http://localhost:8000 in your browser.

## Deployment

The site is hosted on Cloudflare Workers as static assets: there is no Worker script, so every request is a static-asset request. `wrangler.jsonc` points Cloudflare at the `public/` folder.

One-time setup, in the Cloudflare dashboard:

1. Go to **Workers & Pages**, select **Create application**, choose GitHub and pick this repository.
2. Name the project `ghcnv4-analysis`. The name has to match the one in `wrangler.jsonc` or the build fails. Leave the build command empty and the deploy command as `npx wrangler deploy`.
3. Select **Save and Deploy**. Every push to `main` then redeploys the site.

The site is served at https://simpletemp.alanjones.dev, set as a custom domain in `wrangler.jsonc`. Cloudflare creates the DNS record and certificate on deploy, provided `alanjones.dev` is a zone on the same Cloudflare account and `simpletemp` has no existing CNAME record.

To deploy by hand instead:

```bash
npx wrangler deploy
```

## Keeping the data current

`.github/workflows/update-data.yml` runs the tests and then the pipeline on the 20th of each month and commits the refreshed files in `public/data/` to `main`, which triggers a redeploy. It can also be run on demand from the repository's **Actions** tab. GitHub pauses scheduled workflows in repositories with no activity for 60 days; the monthly data commit counts as activity.

The link-preview picture (`public/share.png`) and the map's land outline (`public/data/land.json`, from Natural Earth, public domain) are not rebuilt each month. `scripts/make_share_image.js` and `scripts/build_land_outline.py` recreate them if the look of the site changes.

## Data sources

- [GHCN-Monthly version 4](https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-monthly), NOAA National Centers for Environmental Information.
- [GHCN-Daily](https://www.ncei.noaa.gov/products/land-based-station/global-historical-climatology-network-daily), NOAA National Centers for Environmental Information: one station and one year, for the story's first figure.
- [HadSST.4](https://www.metoffice.gov.uk/hadobs/hadsst4/), Met Office Hadley Centre. © British Crown copyright, Met Office, provided under the Open Government Licence v3.0.
- [ICOADS 2° monthly summaries](https://psl.noaa.gov/data/gridded/data.coads.2deg.html), provided by NOAA PSL.
- [GISTEMP v4](https://data.giss.nasa.gov/gistemp/), NASA Goddard Institute for Space Studies; [HadCRUT5](https://www.metoffice.gov.uk/hadobs/hadcrut5/) and [CRUTEM5](https://crudata.uea.ac.uk/cru/data/temperature/), Met Office Hadley Centre and the Climatic Research Unit, University of East Anglia. Shown for comparison.

The papers that describe these datasets and the methods the site explains are listed, with links, on the site's [methods page](https://simpletemp.alanjones.dev/methods.html#references).
