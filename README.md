# simpleTemp

simpleTemp rebuilds a record of global temperature change from public archives of land and sea-surface observations, with a method short enough to read in one sitting. It does this twice, from the data before and after corrections for known measurement biases, so that you can see what the observations show and what the corrections change. Then it gives you the tools to test how much the result depends on each analytical choice.

The site is at https://simpletemp.alanjones.dev. This repository holds everything behind it: the pipeline that builds the data, the website, and the tests.

The site has three pages:

- **The story** (`/`). One continuous investigation. It begins on Simple World, a simulated planet whose climate is known because it was generated, where scientists open an archive of weather records and ask whether their world is getting warmer. Each chapter starts from what the previous one left wrong: a colder station joins the average, a thermometer is moved, stations crowd one region, most cells have no station, and most of the planet is water. A method is named only after the need for it has been seen. In four chapters a figure changes with the text: on a wide screen it stays beside the text and follows the passage being read, and on a phone or tablet each event has its own compact figure in the flow of the text, which plays once when it is reached and can be replayed. Nothing waits for a task: every control is optional. The record built so far returns at the end of each chapter, and only in the last one is it compared with Simple World's known answer. The story then moves to Earth, with this repository's reconstruction of the real record beside the published ones, and closes by returning to its opening question. Simulated and real data are labelled wherever they appear. How the scenes are built, and what each one shows, is in [STORY.md](STORY.md).
- **Explorer** (`/explore/`). The same records laid out for inspection. Simple World by year, domain, map layer and scenario, with its station table; Earth by surface, region and year, with the gridded map, the published records, the trend from a chosen year, and two comparisons on real data (four ways of weighting the land stations, and six reference periods).
- **Methods** (`/methods/`). How Simple World is generated and validated, how the Earth record is built, how the two differ, what each leaves out, attribution, data and references.

Addresses from the earlier site (`#lab`, `#how-it-works`, `#about` and their sections) are sent to where each subject now lives.

There is also a private review tool for editing the site's text in place and commenting on its figures. It runs only on your own computer and is not deployed; see [review/README.md](review/README.md).

## Acknowledgments

The original simpleTemp analysis, from 2021, was adapted from an earlier analysis by the climate scientist Zeke Hausfather, written in R, which rebuilt a temperature record from unadjusted observations. I no longer have access to that original code, so I cannot say precisely how much of the 2021 analysis was adapted from it and how much was changed in the move to Python.

That reconstruction is the starting point for everything else here. Simple World, the story and the rest of the site were built around it later.

## History

The project began in April 2021 as a Python script that rebuilt a global land record from the GHCN station file; the commit history of this repository records it from there. The method was written up later in 2021, a first dashboard followed in 2024, and in 2026 the sea surface, the combined land and ocean record, the matched comparison of adjusted and unadjusted data, a Lab of experiments and a walkthrough were added. Later in 2026 the site was rebuilt as one story told through Simple World, with the Lab's real-data comparisons moved to the Explorer.

## What "unadjusted" means

The unadjusted record is not untouched instrument output. Before this code sees them, the observations have been collected, digitised, merged from many national archives, averaged into monthly values and quality-controlled by NOAA and the Met Office, and values that fail those checks are left out here too.

What "unadjusted" leaves out is one later step: the corrections for identified measurement biases. On land those are NOAA's homogenization, which corrects for station moves, changes of instrument and changes in the time of observation. At sea they are the Met Office's corrections for the change from buckets to engine intakes to buoys. "Adjusted" is the same data with those corrections applied.

Throughout the site, the downloads and this repository, a difference is the **other record minus the unadjusted one**. A positive number means the other record is warmer, or warms more.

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

The first three are the numbers the closing chapter of the story and the Explorer quote. They shift slightly from month to month as the source files are updated. The third is worked out before rounding, so it can differ by one in the last digit from the difference of the two numbers above it. The site computes the same numbers in the browser from monthly values rounded to four decimals, so its last digit can also differ by one.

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

The page's own arithmetic has tests too: baselines, averages and trends, and the grid averages, which are also checked against the published land series. Simple World has its own tests and a validation run; see the Simple World section below.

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

The two unadjusted versions of the global ocean differ in archive, quality control, gridding and coverage, and not in adjustments. Over 1900–2025 they differ by 0.03 °C in a typical year (root mean square), correlate at 0.997, and give changes along the trend of +1.38 °C (HadSST4 unadjusted) and +1.40 °C (ICOADS), against an effect of the adjustments of −0.28 °C. Restricting both to the box-months they share does not bring them closer (0.04 °C), so the remaining difference is mostly processing, not coverage. That difference is real and is shown on the site: the ICOADS line can be switched on in the first chart, and the Lab's last experiment sets it beside the adjustments. The pipeline stops, without publishing, if the two drift further apart than 0.08 °C or their correlation falls below 0.98.

The Arctic Ocean is not offered as a region, because too few ships went there in too few months of the year to give an unbroken series.

### Land and ocean together

The combined record starts from the 5° boxes the land and the ocean steps have already made (`transform_combined_data`).

**Joining the boxes** (`blend_land_and_ocean`). Most boxes have only a land value or only a sea value, and that value stands for the whole box. A box on a coast or with an island can have both. There the land value counts by the box's land area and the sea value by its ocean area. A box with neither stays empty.

**Averaging them** (`regional_mean`). Boxes are weighted by their whole area, one hemisphere at a time. Because a box with only a land station stands for all of its area, sea included, the combined result is not simply the land result and the ocean result weighted 29 to 71.

A month is shown once both the land and the ocean have published it. NASA's GISTEMP is shown for the globe, and HadCRUT5 for the globe and each hemisphere. Both estimate values for some boxes that have no observations, which this site does not.

### What a simple method leaves out

- **Boxes without observations are left out of the average, not estimated.** Institutional analyses estimate them from surrounding data, using the fact that anomalies are correlated over long distances. That matters most in the Arctic, which is thinly observed and has warmed faster than the global average in recent decades, so leaving it out lowers the recent trend. Estimating unobserved regions is a statistical method with its own tested assumptions; it is a different choice, not a guess.
- **The adjusted line relies on NOAA's and the Met Office's corrections.** This project applies none of its own. Homogenization and marine bias correction are documented, tested methods (see the references on the site's About page); showing the record with and without them is a way to see their size, not a judgement that either version is the true one.
- **The record starts in 1900**, so it cannot give warming relative to 1850–1900.
- **Measurement and bias-correction uncertainty are not estimated.** HadSST4 and HadCRUT5 publish ensembles that do this.

### Uncertainty

Several different things are called uncertainty, and the site shows two of them.

- **The trend fit.** Each trend comes with a two-sigma interval from the least-squares fit, widened for the fact that one year resembles the next (an AR(1) correction using the lag-one autocorrelation of the residuals). It says how well a straight line is pinned down by scattered values. It says nothing about whether the values are right.
- **Coverage** (`coverage_uncertainty` in `scripts/regions.py`). For each year, that year's pattern of boxes with data is laid over every year of 1961–1990, the best-observed period, and the average of what is left is compared with the average of the whole field. The root mean square of those differences is the one-sigma error for a year with that coverage. It is a lower bound: the 1961–1990 fields have gaps of their own.
- **Measurement**, random and systematic: not estimated here.
- **Method and bias correction**: not estimated here. The published records drawn beside this one, and the Explorer's comparisons, give a sense of its size.

None of these is the whole uncertainty, and they do not add up to one number.

### Data made for the Explorer's comparisons

`scripts/lab_data.py` precomputes what cannot be worked out in a browser, because it needs the stations themselves:

- the global land average by four methods (a plain mean of stations, a mean of grid boxes, area-weighted boxes, and hemispheres averaged separately), with the share of stations and of land in each 30° band of latitude;
- the land and the ICOADS ocean record with station anomalies recomputed from six reference periods, with the number of stations that qualify for each;
- the share of area with data in each 5° band of latitude.

These are written to `public/data/lab.json`. The Explorer draws the first two.

### Real stations in the story

`scripts/earth_story.py` writes `public/data/earth-story.json` for the story's two "On Earth" figures, from the same GHCN-Monthly release as the land record:

- annual temperatures and anomalies for Key West, Florida and Tromsø, Norway, from the unadjusted file, as means of twelve monthly values and departures from each station's own 1961–1990 monthly averages;
- for each year from 1900, the one-degree squares that hold at least one station with a usable baseline that reported that year: the stations of the land record.

## Simple World

The story's simulated planet is built by `model/`, separately from the Earth pipeline and with no data from Earth.

```bash
python3 -m model.build          # generate the world, rebuild the record, validate, write the files and the report
python3 -m model.build --check  # confirm the published files are what the code produces
```

The model generates a monthly climate for 1900–2020 on a sphere with four landmasses, samples it with 22 land stations and 55 ship and buoy sites that open over time, and then rebuilds the record from those observations alone: pairwise homogenization, anomalies from 1951–1980, a correlation distance fitted from the records, estimates between stations within that distance, and area-weighted land, ocean and global averages. The known climate is used only to score the result.

It writes `public/data/world/` (`story.json` for the story's figures, `explorer.json`, `observations.json`, `validation.json`, `manifest.json`) and `model/REPORT.md`, which gives every number the story quotes with the check behind it. The same seed always gives the same files. [model/README.md](model/README.md) describes the formulation, what is computed and what is only illustrated, and the seven scenarios the methods were tried on.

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

- **The pipeline** (`main.py` and `scripts/`), in Python with numpy and pandas. It downloads the source files, builds the series and writes `public/data/temperature.json` (monthly series, coverage and uncertainty for each region, and the agreement between the two unadjusted ocean versions), `grid-combined.json`, `grid.json` and `grid-ocean.json` (yearly values per grid box, for the Explorer's map), `lab.json` and `earth-story.json`. The monthly series are also saved as CSV files in `data/clean/`.
- **Simple World** (`model/`), in Python with numpy. `python3 -m model.build` writes `public/data/world/` and `model/REPORT.md`. See the section above.
- **The website** (`public/`), static pages with no server and no build step: `index.html` (the story), `explore/` and `methods/`. In `public/js/`, `story.js` draws the Simple World figures, `scene.js` ties a figure to the steps of the text beside it, `earth.js` the story's real-data figures, `explore.js` the Explorer and `methods.js` the tables on Methods; `draw.js` holds the maps and charts, `content.js` the text, `data.js` the loading. `stats.js` and `gridmath.js` are the arithmetic. `site.css` follows the design kit's reference stylesheet, with its tokens and fonts in `public/assets/`.
- **The words** (`public/content/*.json`). Every piece of text on the site has a key there, and the pages fill themselves in from those files. A number in the prose is written as a token, such as `{{world.weighting.stationMeanC|d2}}`, and filled from the data, so the text cannot quote a figure the data no longer supports. `**bold**` and `[words](address)` are the only markup.
- **The review tool** (`review/`), which is not deployed. See [review/README.md](review/README.md).
- **The tests** (`tests/`). `python3 -m unittest discover tests` checks the pipeline and the model on made-up inputs; `node --test tests/*.mjs` checks the browser arithmetic, that every content key and every number token resolves against the published data, the names the design fixes, that every scene has a state for each step of its text and that nothing before the last chapter quotes the known climate, and the review tool's export.

## To rebuild the site's data

`replicate.py` covers the three global results. `main.py` builds everything the site shows: every region, the monthly series, the coverage figures, the maps, the Explorer's comparisons, the real stations in the story and the published records for comparison.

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

To review and edit the text, start the review tool instead. It serves the same site and adds `/review/`:

```bash
python3 review/serve.py
```

Then open http://127.0.0.1:8788/review/.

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
- [HadSST.4](https://www.metoffice.gov.uk/hadobs/hadsst4/), Met Office Hadley Centre. © British Crown copyright, Met Office, provided under the Open Government Licence v3.0.
- [ICOADS 2° monthly summaries](https://psl.noaa.gov/data/gridded/data.coads.2deg.html), provided by NOAA PSL.
- [GISTEMP v4](https://data.giss.nasa.gov/gistemp/), NASA Goddard Institute for Space Studies; [HadCRUT5](https://www.metoffice.gov.uk/hadobs/hadcrut5/) and [CRUTEM5](https://crudata.uea.ac.uk/cru/data/temperature/), Met Office Hadley Centre and the Climatic Research Unit, University of East Anglia. Shown for comparison.

The papers that describe these datasets and the methods the site explains are listed, with links, under "Sources and further reading" on the site's [About page](https://simpletemp.alanjones.dev/#further-reading).
