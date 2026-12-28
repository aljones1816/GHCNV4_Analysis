"""Download the raw source files into data/raw.

Any failed download raises, so a scheduled run stops instead of
publishing a partial update.
"""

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


def download_all_data():
    clean_previous_data()
    download_ghcn_data()
    download_giss_data()
    download_crutem_data()


if __name__ == '__main__':
    download_all_data()
