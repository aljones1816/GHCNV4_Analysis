# GHCNV4_Analysis

## About

simpleTemp asks one question: what does global land warming look like if you average the thermometer readings with no adjustments at all?

It downloads the latest GHCN-Monthly v4 station data from NOAA and builds a land temperature series from the unadjusted readings. It then runs NOAA's adjusted readings for the same stations through exactly the same steps, so the gap between the two lines is the adjustments and nothing else. The published land records from NASA GISS and the Climatic Research Unit are shown alongside for reference.

The site is at https://simpletemp.alanjones.dev. Every view (region, years, baseline, map settings) is kept in the address, so a copied link reopens the same view.

There are two parts:

- **The pipeline** (`main.py` and `scripts/`), written in Python with numpy and pandas. It downloads the source files, builds the series and writes `public/data/temperature.json` (monthly series, coverage and uncertainty for each region) and `public/data/grid.json` (annual values per grid box, for the map). The monthly series are also saved as CSV files in `data/clean/` for further analysis.
- **The website** (`public/`), a static page with no server behind it. It reads those files, puts every series on a common baseline, and draws them.

## Replicate it yourself

You need Python 3.11 or later and about 500 MB of free disk space. The whole thing takes a few minutes, nearly all of it downloading.

**1. Get the code**

```bash
git clone https://github.com/aljones1816/GHCNV4_Analysis.git
```

```bash
cd GHCNV4_Analysis
```

**2. Install the two libraries it uses** (numpy and pandas), in a virtual environment so nothing else on your machine changes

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

This downloads NOAA's raw and adjusted station files, runs the method on each, and prints something like:

```
Global land warming, 1900-2025
  Raw readings:              +1.53 C
  Adjusted readings:         +1.78 C
  Added by the adjustments:  +0.25 C
Yearly values are in data/clean/replication_global_annual.csv
```

Those are the three numbers at the top of the site. They shift slightly from month to month as NOAA updates its files.

**4. Read what it did**

`replicate.py` is about 80 lines and runs four steps, top to bottom. Each step is one function:

| Step | What it does | Function | File |
|---|---|---|---|
| 1 | Read the stations, leaving out readings NOAA marks as faulty | `read_release` | `scripts/ghcn_grid.py` |
| 2 | Turn each reading into its difference from that station's own 1961-1990 average | `station_anomalies` | `scripts/ghcn_grid.py` |
| 3 | Average the stations in each 5x5 degree grid box | `grid_release` | `scripts/ghcn_grid.py` |
| 4 | Average the boxes, weighted by land area, one hemisphere at a time | `regional_mean` | `scripts/regions.py` |

The raw and the adjusted result come from the same four functions. The only difference is which NOAA file goes in: `qcu` (unadjusted) or `qcf` (adjusted).

**5. Check the method itself**

The tests run the same functions on small made-up inputs where the right answer is known in advance: station offsets cancel, a crowded grid box counts once, a known trend comes back exactly, faulty readings are dropped.

```bash
python3 -m unittest discover tests
```

## To rebuild the site's data

`replicate.py` covers the global result. `main.py` builds everything the site shows: every region, the monthly series, the coverage figures, the map, and the NASA and CRU records for comparison.

```bash
python3 main.py
```

To rebuild from files you have already downloaded:

```bash
python3 main.py --skip-download
```

The run stops without touching the published files if a download fails or a series looks wrong (gaps, a stale source, implausible values, or an end year earlier than the one already published).

The newest month is published once its land coverage reaches 80% of the average of the twelve months before it, because stations report late. A calendar year is only shown as an annual value once it is over and has all twelve months, from February onwards.

The page's own arithmetic (baselines, averages, trends) has tests too:

```bash
node --test tests/stats.test.mjs
```

## To view the site locally

```bash
python3 -m http.server 8000 --directory public
```

Then open http://localhost:8000 in your browser.

## Deployment

The site is hosted on Cloudflare Workers as static assets, which is free: there is no Worker script, so every request is a static-asset request. `wrangler.jsonc` points Cloudflare at the `public/` folder.

One-time setup, in the Cloudflare dashboard:

1. Go to **Workers & Pages**, select **Create application**, choose GitHub and pick this repository.
2. Name the project `ghcnv4-analysis`. The name has to match the one in `wrangler.jsonc` or the build fails. Leave the build command empty and the deploy command as `npx wrangler deploy`.
3. Select **Save and Deploy**. Every push to `main` then redeploys the site.

The site is served at https://simpletemp.alanjones.dev, set as a custom domain in `wrangler.jsonc`. Cloudflare creates the DNS record and certificate on deploy, provided `alanjones.dev` is a zone on the same Cloudflare account and `simpletemp` has no existing CNAME record. It is also reachable at `ghcnv4-analysis.<your-subdomain>.workers.dev`.

To deploy by hand instead:

```bash
npx wrangler deploy
```

## Keeping the data current

`.github/workflows/update-data.yml` runs the tests and then the pipeline on the 20th of each month and commits the refreshed files in `public/data/` to `main`, which triggers a redeploy. It can also be run on demand from the repository's **Actions** tab. GitHub pauses scheduled workflows in repositories with no activity for 60 days; the monthly data commit counts as activity.

The link-preview picture (`public/share.png`) and the map's land outline (`public/data/land.json`, from Natural Earth, public domain) are not rebuilt each month. `scripts/make_share_image.js` and `scripts/build_land_outline.py` recreate them if the look of the site changes.

## How the series is built

The method is deliberately simple, which is where the name comes from. These are the four steps `replicate.py` runs, in more detail; the site describes the same four in the same order.

1. **Read the stations** (`read_release`). Every monthly mean temperature in the unadjusted file (QCU) is used as reported. The only readings left out are the ones NOAA's own quality control has flagged as failing a check. The unadjusted file keeps those readings and marks them with a flag; about 2% of values carry one.
2. **Turn readings into anomalies** (`station_anomalies`). Each reading becomes its difference from that station's own 1961-1990 average for the same calendar month. A station needs at least 15 of those 30 years, month by month, to be used. Stations move, open and close over time, and anomalies keep that from introducing false trends.
3. **Average stations into grid boxes** (`grid_release`). Stations are averaged into 5x5 degree boxes, because some areas have far more stations than others and would otherwise dominate.
4. **Average the boxes** (`regional_mean`). Boxes are weighted by their area (boxes shrink towards the poles) and by how much of each is land. For the global series the two hemispheres are averaged separately and combined by land area, so that the better-covered Northern Hemisphere does not stand in for the gaps in the Southern.

The adjusted series goes through the same four steps, starting from NOAA's adjusted file (QCF) instead.

Regional series use the same steps over fewer boxes. The contiguous US series uses only stations in the lower 48 states.

### What it leaves out

- There is no correction for time of observation bias. This is small for the globe but large for the contiguous US, where it accounts for most of the gap between the raw and adjusted lines.
- There is no homogenization, so station moves, instrument changes and urban growth are left in. This, again, is a slight effect on the global trend and can be significant regionally.
- There is no interpolation into grid boxes without stations: those boxes are simply absent. The polar regions are under-sampled, and because the Arctic is one of the fastest warming regions on Earth, this biases the global trend low. This is the approach HadCRUT took before version 5, so the result is closest to CRUTEM.

### Uncertainty

Two kinds are shown.

- **Trend intervals.** Each trend comes with a two-sigma interval from the least-squares fit, widened for the fact that one year resembles the next (an AR(1) correction using the lag-one autocorrelation of the residuals).
- **Coverage uncertainty** (`scripts/regions.py`, `coverage_uncertainty`). For each year, that year's pattern of occupied boxes is laid over every year of 1961-1990, the best-observed period, and the average of what is left is compared with the average of the whole field. The root mean square of those differences is the one-sigma error for a year with that coverage. It is a lower bound: the 1961-1990 fields have gaps of their own, and measurement error is not included.
