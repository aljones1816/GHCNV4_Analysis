# GHCNV4_Analysis

## About

This project downloads the latest GHCN V4 QCU (quality controlled unadjusted, or raw) monthly station data and generates an annual, global, land-only mean temperature anomaly series using gridded anomalies. It also downloads the adjusted global land temperature anomaly series from NASA GISS and from the Climatic Research Unit at the University of East Anglia, so the raw series can be compared with them.

There are two parts:

- **The pipeline** (`main.py` and `scripts/`), written in Python with pandas. It downloads the source files, builds the three annual series and writes them to `public/data/temperature.json`. The intermediate series are also saved as CSV files in `data/clean/` for further analysis.
- **The website** (`public/`), a static page with no server behind it. It reads that one JSON file, puts the three series on a common baseline, and draws them along with the difference between the raw series and each adjusted record.

## Setup

Clone the repository

```bash
git clone https://github.com/aljones1816/GHCNV4_Analysis.git
```

```bash
cd GHCNV4_Analysis
```

Set up and activate a virtual environment (Python 3.13)

```bash
python3 -m venv venv
```

```bash
source venv/bin/activate
```

Install the required dependencies

```bash
pip3 install -r requirements-pipeline.txt
```

The file is not called `requirements.txt` on purpose: Cloudflare installs a root `requirements.txt` on every deploy, and the site itself needs no Python.

## To rebuild the data

```bash
python3 main.py
```

This downloads about 50 MB of source data into `data/raw/` and takes a minute or two. To rebuild from files you have already downloaded:

```bash
python3 main.py --skip-download
```

The run stops without touching the published file if a download fails or a series looks wrong (gaps, a stale source, or an end year earlier than the one already published). A year is only included once it is over and has all twelve months of data, so the previous year appears from February.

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

`.github/workflows/update-data.yml` runs the pipeline on the 20th of each month and commits the refreshed `public/data/temperature.json` to `main`, which triggers a redeploy. It can also be run on demand from the repository's **Actions** tab. GitHub pauses scheduled workflows in repositories with no activity for 60 days; the monthly data commit counts as activity.

## GHCN Analysis Overview

This dataset is a global land average. The method I used is extremely simple (so I've called the dataset simpleTemp), and applies no adjustments or corrections to the raw data whatsoever. The basic outline is as follows:

- The stations are averaged into 5x5 grids. This is because some areas of the globe have a higher station density than others, so those areas will be unequally weighted if the stations are simply averaged individually.
- The grid boxes are spatially weighted, since boxes nearer the poles are smaller than boxes nearer the equator, and some boxes are partially covered by ocean (this is only meant to be land temperature).
- The series represents the average of the monthly anomalies. This is because stations can be moved over time, or come on and offline, so the anomalies prevents spurious trends from being introduced into the data.

Importantly, I have omitted any additional processing steps (adjustments), including:

- There is no correction made for time of observation bias. This produces a very small bias for the whole globe, but is significant for regional changes, particularly in the contiguous US, where the station network is particularly dense and transient.
- There is no homogenization applied. This means that urbanization bias and station moves are not accounted for. This, again, only produces a slight bias for the global mean trend, but can be significant at the regional level.
- There is no spatial interpolation for grid boxes that have no stations - these cells are simply absent from the dataset. As a result, the polar regions are under-sampled, and because the Arctic is one of the fastest warming regions on Earth, this produces a negative bias in the global trend. This approach is similar to that used by HadCRUT in versions below 5, and consequently my analysis is most similar to HadCRUT.
