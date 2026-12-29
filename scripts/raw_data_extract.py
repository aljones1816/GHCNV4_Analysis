"""Download the raw source files into data/raw.

Any failed download raises, so a scheduled run stops instead of
publishing a partial update.
"""

import re
import shutil
import tarfile
import time
import urllib.request
from pathlib import Path

RAW_DIR = Path('data') / 'raw'
CLEAN_DIR = Path('data') / 'clean'

# QCU is the unadjusted file, QCF the same stations after NOAA's homogenization.
GHCN_URL = 'https://www.ncei.noaa.gov/pub/data/ghcn/v4/ghcnm.tavg.latest.{kind}.tar.gz'
GHCN_KINDS = ('qcu', 'qcf')
GISS_URL = ('https://data.giss.nasa.gov/gistemp/graphs_v4/graph_data/'
            'Monthly_Mean_Global_Surface_Temperature/graph.csv')
# CRUTEM5.0_gl.txt stopped updating in mid-2025; 5.2 is the maintained file.
CRUTEM_URL = 'https://crudata.uea.ac.uk/cru/data/temperature/CRUTEM5.2_{area}.txt'
CRUTEM_AREAS = ('gl', 'nh', 'sh')
# HadCRUT5 is the same group's land and ocean record, in the same layout.
HADCRUT_URL = 'https://crudata.uea.ac.uk/cru/data/temperature/HadCRUT5.2Analysis_{area}.txt'

# Sea surface temperature. ICOADS is NOAA's archive of ship and buoy reports,
# here as the plain monthly average of the readings in each 2x2 degree box,
# with no adjustments: "enh" from every kind of instrument, "std" from ships
# alone. HadSST4 is the Met Office's record on a 5x5 degree grid, published
# with its bias adjustments (the "median" file), without them ("unadjusted")
# and with the number of observations behind each box. The file names carry a
# version number, so the version is read off the download page.
ICOADS_URL = 'https://downloads.psl.noaa.gov/Datasets/icoads/2degree/{kind}/sst.mean.nc'
ICOADS_KINDS = ('enh', 'std')
HADSST_PAGE = 'https://www.metoffice.gov.uk/hadobs/hadsst4/data/download.html'
HADSST_FILE = re.compile(r'href="([^"]*/)?(HadSST\.[\d.]+)_median\.nc"')
# What each file is saved as. All three are of the same version.
HADSST_FILES = {
    'median': 'hadsst_adjusted.nc',
    'unadjusted': 'hadsst_unadjusted.nc',
    'number_of_observations': 'hadsst_observations.nc',
}

USER_AGENT = 'ghcnv4-analysis-pipeline'


def fetch(url, destination, attempts=4):
    """Download url to destination, retrying with backoff."""
    destination = Path(destination)
    partial = destination.with_name(destination.name + '.part')
    for attempt in range(1, attempts + 1):
        try:
            request = urllib.request.Request(url, headers={'User-Agent': USER_AGENT})
            with urllib.request.urlopen(request, timeout=120) as response, open(partial, 'wb') as out:
                shutil.copyfileobj(response, out)
            partial.replace(destination)
            return destination
        except Exception as error:
            partial.unlink(missing_ok=True)
            if attempt == attempts:
                raise RuntimeError(f'Could not download {url}: {error}') from error
            time.sleep(5 * 2 ** (attempt - 1))


def clean_previous_data():
    shutil.rmtree(RAW_DIR, ignore_errors=True)
    shutil.rmtree(CLEAN_DIR, ignore_errors=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    CLEAN_DIR.mkdir(parents=True, exist_ok=True)


def download_ghcn_data():
    for kind in GHCN_KINDS:
        folder = RAW_DIR / kind
        folder.mkdir(parents=True, exist_ok=True)
        archive = fetch(GHCN_URL.format(kind=kind), folder / 'ghcnm.tar.gz')
        with tarfile.open(archive, mode='r:gz') as tar:
            tar.extractall(path=folder, filter='data')
        archive.unlink()


def download_giss_data():
    fetch(GISS_URL, RAW_DIR / 'giss_temp_data.csv')


def download_crutem_data():
    for area in CRUTEM_AREAS:
        fetch(CRUTEM_URL.format(area=area), RAW_DIR / f'crutem_{area}.txt')
        fetch(HADCRUT_URL.format(area=area), RAW_DIR / f'hadcrut_{area}.txt')


def download_icoads_data():
    for kind in ICOADS_KINDS:
        fetch(ICOADS_URL.format(kind=kind), RAW_DIR / f'icoads_{kind}.nc')


def download_hadsst_data():
    page = fetch(HADSST_PAGE, RAW_DIR / 'hadsst_download_page.html')
    match = HADSST_FILE.search(page.read_text(errors='replace'))
    if not match:
        raise RuntimeError(f'No adjusted HadSST file is linked from {HADSST_PAGE}')
    folder, version = match.group(1) or '', match.group(2)
    for suffix, name in HADSST_FILES.items():
        fetch(f'{HADSST_PAGE.rsplit("/", 1)[0]}/{folder}{version}_{suffix}.nc', RAW_DIR / name)
    (RAW_DIR / 'hadsst_version.txt').write_text(version + '\n')
    page.unlink()


def download_ocean_data():
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    download_icoads_data()
    download_hadsst_data()


def download_all_data():
    clean_previous_data()
    download_ghcn_data()
    download_giss_data()
    download_crutem_data()
    download_ocean_data()


if __name__ == '__main__':
    download_all_data()
