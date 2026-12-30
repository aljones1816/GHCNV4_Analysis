"""Regional averages, coverage and coverage uncertainty from gridded anomalies."""

from dataclasses import dataclass, field

import numpy as np

from scripts.ghcn_grid import BASELINE, N_LAT, N_LON, cell_centres
from scripts.periods import FIRST_YEAR


@dataclass(frozen=True)
class Region:
    id: str
    name: str
    south: float = -90
    north: float = 90
    # Average each hemisphere on its own, then combine them by land area.
    # Without this, boxes with no stations take on the average of the boxes
    # that have them, and most of those are in the Northern Hemisphere.
    by_hemisphere: bool = False
    # Use only stations in the lower 48 US states rather than every station in the boxes.
    contiguous_us: bool = False


# The land on its own.
REGIONS = [
    Region('global', 'Global land', by_hemisphere=True),
    Region('nh', 'Northern Hemisphere land', south=0),
    Region('sh', 'Southern Hemisphere land', north=0),
    Region('arctic', 'Arctic land, 65\u201390\u00b0N', south=65),
    Region('nmid', 'Northern mid-latitude land, 25\u201365\u00b0N', south=25, north=65),
    Region('tropics', 'Tropical land, 25\u00b0S\u201325\u00b0N', south=-25, north=25),
    Region('smid', 'Southern mid-latitude land, 60\u201325\u00b0S', south=-60, north=-25),
    Region('conus', 'Contiguous United States', south=20, north=50, contiguous_us=True),
]

# Land and ocean together, which is what the site opens on.
COMBINED_REGIONS = [
    Region('combined', 'Global', by_hemisphere=True),
    Region('combined_nh', 'Northern Hemisphere', south=0),
    Region('combined_sh', 'Southern Hemisphere', north=0),
    Region('combined_nmid', 'Northern mid-latitudes, 25\u201365\u00b0N', south=25, north=65),
    Region('combined_tropics', 'Tropics, 25\u00b0S\u201325\u00b0N', south=-25, north=25),
    Region('combined_smid', 'Southern mid-latitudes, 60\u201325\u00b0S', south=-60, north=-25),
]

# The same bands of latitude over the sea. The Arctic Ocean is left out: too
# few ships went there, for too few months of the year, to give an unbroken
# series. Ids carry the surface, so one id names one series.
OCEAN_REGIONS = [
    Region('ocean', 'Global ocean', by_hemisphere=True),
    Region('ocean_nh', 'Northern Hemisphere ocean', south=0),
    Region('ocean_sh', 'Southern Hemisphere ocean', north=0),
    Region('ocean_nmid', 'Northern mid-latitude ocean, 25\u201365\u00b0N', south=25, north=65),
    Region('ocean_tropics', 'Tropical ocean, 25\u00b0S\u201325\u00b0N', south=-25, north=25),
    Region('ocean_smid', 'Southern mid-latitude ocean, 60\u201325\u00b0S', south=-60, north=-25),
]

# The newest month is published once its coverage reaches this share of the
# average over the twelve months before it. Reports arrive late, and a month
# built from the early arrivals alone is not comparable with the rest.
MIN_SHARE_OF_USUAL_COVERAGE = 0.8


@dataclass
class RegionalSeries:
    """Everything built from one source (raw or adjusted; land, ocean or the two combined)."""
    kind: str
    version: str
    last_month: int                       # index of the newest published month
    weights: np.ndarray                   # land, ocean or whole area per grid box
    annual_grid: np.ndarray               # year x box annual mean anomaly
    grid: np.ndarray = None               # month x box anomaly, up to the newest published month
    monthly: dict = field(default_factory=dict)       # region id -> monthly mean anomaly
    coverage: dict = field(default_factory=dict)      # region id -> annual mean % of the area covered
    stations: dict = field(default_factory=dict)      # region id -> what was counted, by year: stations on land;
    #                                                   at sea, observations (HadSST4) or 2-degree boxes (ICOADS)
    uncertainty: dict = field(default_factory=dict)   # region id -> one-sigma coverage error, by year
    summary: dict = field(default_factory=dict)


def add_regions(result, regions, gridded):
    """Fill in a RegionalSeries, region by region, from monthly anomalies per box."""
    result.grid = gridded
    for region in regions:
        parts = region_parts(region, result.weights)
        result.monthly[region.id] = regional_mean(gridded, parts)
        result.coverage[region.id] = 100 * coverage_fraction(gridded, parts).reshape(-1, 12).mean(axis=1)
        result.uncertainty[region.id] = coverage_uncertainty(gridded, parts)


def newest_reported_month(coverage, limit):
    """Step back from `limit` past months whose coverage is still filling in."""
    index = limit
    while index >= 12:
        usual = coverage[index - 12:index].mean()
        if usual > 0 and coverage[index] >= MIN_SHARE_OF_USUAL_COVERAGE * usual:
            return index
        index -= 1
    raise ValueError('No month has enough coverage to publish')


# Bounding box of the lower 48 states. Alaska and Hawaii fall outside it; the
# station id prefix keeps out Canada and Mexico.
CONUS_BOUNDS = {'south': 24, 'north': 50, 'west': -125, 'east': -66}


def contiguous_us_stations(release):
    """Boolean array over the release's stations: True for those in the lower 48 states."""
    is_us = np.char.startswith(release.station_ids, 'US')
    with np.errstate(invalid='ignore'):
        in_box = ((release.lat >= CONUS_BOUNDS['south']) & (release.lat <= CONUS_BOUNDS['north'])
                  & (release.lon >= CONUS_BOUNDS['west']) & (release.lon <= CONUS_BOUNDS['east']))
    return is_us & in_box


def region_parts(region, weights, occupied=None, lat=None):
    """Split a region into the weight vectors that are averaged separately.

    Returns a list of (cell weights, share of the regional mean). Most regions
    are one part; the global mean is two hemispheres weighted by land area.
    `occupied` limits the region to some boxes (those the US stations sit in).
    `lat` is the latitude of each box's centre, for a grid other than Earth's.
    """
    if lat is None:
        lat, _ = cell_centres()
    inside = (lat > region.south) & (lat < region.north)
    if occupied is not None:
        inside &= occupied
    whole = np.where(inside, weights, 0.0)
    if not region.by_hemisphere:
        return [(whole, 1.0)]
    halves = [np.where(lat > 0, whole, 0.0), np.where(lat < 0, whole, 0.0)]
    total = whole.sum()
    return [(half, half.sum() / total) for half in halves]


def _weighted_mean(anomalies, cell_weights):
    """Area-weighted mean over the boxes that have a value, month by month."""
    valid = np.isfinite(anomalies)
    weight_present = valid @ cell_weights
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(weight_present > 0, np.nan_to_num(anomalies) @ cell_weights / weight_present, np.nan)


def regional_mean(anomalies, parts):
    """Monthly regional mean anomaly; NaN where any part has no data."""
    return sum(share * _weighted_mean(anomalies, cell_weights) for cell_weights, share in parts)


def blend_by_area(land, ocean, land_area, ocean_area):
    """One value per box from a land and an ocean value (any shape ending in boxes).

    Where a box has both, each counts by the area it covers; where it has only
    one, that one stands for the whole box; a box with neither stays empty.
    """
    land_weight = np.where(np.isfinite(land), land_area, 0.0)
    ocean_weight = np.where(np.isfinite(ocean), ocean_area, 0.0)
    total = land_weight + ocean_weight
    with np.errstate(invalid='ignore', divide='ignore'):
        blended = (land_weight * np.nan_to_num(land) + ocean_weight * np.nan_to_num(ocean)) / total
    return np.where(total > 0, blended, np.nan)


def coverage_fraction(anomalies, parts):
    """Share of the region's land area in boxes that reported, month by month."""
    whole = sum(cell_weights for cell_weights, _ in parts)
    return (np.isfinite(anomalies) @ whole) / whole.sum()


def stations_reporting(grid, parts):
    """Number of stations in the region with at least one value, year by year."""
    whole = sum(cell_weights for cell_weights, _ in parts)
    in_region = (grid.station_cell >= 0) & (whole[np.clip(grid.station_cell, 0, None)] > 0)
    return grid.station_years[:, in_region].sum(axis=1)


def observations_per_year(counts, parts):
    """Observations made in the region's boxes, year by year. `counts` is months x boxes."""
    whole = sum(cell_weights for cell_weights, _ in parts)
    n_years = counts.shape[0] // 12
    return (counts[:n_years * 12] @ (whole > 0)).reshape(n_years, 12).sum(axis=1)


def coverage_by_latitude(anomalies, weights):
    """Share of each 5-degree band of latitude that reported, year by year, in percent.

    Returns years x bands, south to north, with NaN for a band that has none
    of the surface in question (no land at the South Pole's edge of the sea,
    no sea in the middle of Antarctica).
    """
    n_years = anomalies.shape[0] // 12
    by_band = weights.reshape(N_LAT, N_LON)
    covered = (np.isfinite(anomalies[:n_years * 12]) * weights).reshape(n_years * 12, *by_band.shape).sum(axis=2)
    total = by_band.sum(axis=1)
    with np.errstate(invalid='ignore', divide='ignore'):
        share = np.where(total > 0, covered / total, np.nan)
    return 100 * share.reshape(n_years, 12, -1).mean(axis=1)


def coverage_uncertainty(anomalies, parts):
    """One-sigma error in each annual mean from the boxes that had no stations.

    For every year, that year's pattern of occupied boxes is laid over each
    year of the well-observed baseline period. The regional mean of what is
    left is compared with the mean of the whole baseline field. The root mean
    square of those differences says how far a year with that coverage
    typically lands from a fully sampled one. It is a floor: the baseline
    fields have gaps of their own, and measurement error is not included.
    """
    n_years = anomalies.shape[0] // 12
    reference = np.arange(BASELINE[0] - FIRST_YEAR, BASELINE[1] - FIRST_YEAR + 1)
    valid = np.isfinite(anomalies)
    filled = np.nan_to_num(anomalies)

    masked_sum = np.zeros((n_years, len(reference)))
    full_sum = np.zeros(len(reference))
    for month in range(12):
        month_valid = valid[month::12][:n_years].astype(float)
        month_values = filled[month::12][:n_years]
        ref_valid = month_valid[reference]
        ref_values = month_values[reference]
        for cell_weights, share in parts:
            weighted_mask = month_valid * cell_weights
            with np.errstate(invalid='ignore', divide='ignore'):
                masked = (weighted_mask @ ref_values.T) / (weighted_mask @ ref_valid.T)
                full = (ref_values @ cell_weights) / (ref_valid @ cell_weights)
            masked_sum += share * masked
            full_sum += share * full

    error = (masked_sum - full_sum[None, :]) / 12
    # A baseline year tells nothing about its own coverage: the difference is zero by construction.
    for position, year_index in enumerate(reference):
        error[year_index, position] = np.nan
    usable = np.isfinite(error)
    with np.errstate(invalid='ignore', divide='ignore'):
        sigma = np.sqrt(np.nansum(error ** 2, axis=1) / usable.sum(axis=1))
    return np.where(usable.sum(axis=1) >= len(reference) // 2, sigma, np.nan)


def annual_grid(anomalies, min_months=10):
    """Annual mean anomaly per box, for boxes with at least min_months of the year."""
    n_years = anomalies.shape[0] // 12
    by_year = anomalies[:n_years * 12].reshape(n_years, 12, -1)
    months = np.isfinite(by_year).sum(axis=1)
    with np.errstate(invalid='ignore', divide='ignore'):
        means = np.nansum(by_year, axis=1) / months
    return np.where(months >= min_months, means, np.nan)
