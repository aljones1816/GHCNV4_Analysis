"""The reconstruction: an estimate of Simple World's temperature change made from the records alone.

Every function here takes recorded values, positions and dates. None of them
receives the climate field, the injected offsets or the noise. The steps, in
the order the story meets them:

    baselines and anomalies   each site compared with its own usual value for the calendar month
    pairwise homogenization   steps in a station's record found by comparing it with its neighbours
    gridding                  station anomalies averaged in cells, cells weighted by their land area
    spatial estimate          inverse-distance weighting inside a radius set by how far correlation reaches
    land and ocean            the two estimates joined by the area each stands for

These are simplified teaching versions of methods used on real data.
"""

from dataclasses import dataclass, field as dataclass_field

import numpy as np

from model.config import FIRST_YEAR, N_MONTHS, N_YEARS, REFERENCE_PERIOD, MethodSettings
from model.geometry import Grid, great_circle_km, teaching_cell_index, teaching_cells

INSUFFICIENT, ESTIMATED, OBSERVED = 0, 1, 2
STATUS_NAMES = {INSUFFICIENT: 'insufficient', ESTIMATED: 'estimated', OBSERVED: 'observed'}


# ---------------------------------------------------------------- baselines and anomalies

def by_calendar_month(values):
    """View months as (sites, years, 12)."""
    return values.reshape(values.shape[0], N_YEARS, 12)


def direct_baseline(values, method, reference=REFERENCE_PERIOD):
    """Each site's mean for each calendar month over the reference years (sites x 12).

    A month's mean counts only with at least method.min_baseline_years of the
    reference years present. A site has a direct baseline only if all twelve
    months do; otherwise its whole row is NaN.
    """
    selected = by_calendar_month(values)[:, reference[0] - FIRST_YEAR:reference[1] - FIRST_YEAR + 1, :]
    count = np.isfinite(selected).sum(axis=1)
    with np.errstate(invalid='ignore', divide='ignore'):
        means = np.nansum(selected, axis=1) / count
    complete = (count >= method.min_baseline_years).all(axis=1)
    return np.where(complete[:, None], means, np.nan), count


def anomalies_from(values, climatology):
    """Values minus the site's own climatology for the calendar month."""
    return values - np.tile(climatology, (1, N_YEARS))


# ---------------------------------------------------------------- how far correlation reaches

def year_on_year(anomalies):
    """Each month minus the same month a year earlier: removes slow change so that it cannot pass for agreement."""
    change = np.full_like(anomalies, np.nan)
    change[:, 12:] = anomalies[:, 12:] - anomalies[:, :-12]
    return change


def pair_correlations(anomalies, lat, lon, method):
    """Correlation of year-on-year changes for every pair of sites with enough months in common.

    Returns a list of (i, j, distance_km, correlation, months).
    """
    change = year_on_year(anomalies)
    pairs = []
    for i in range(len(change)):
        for j in range(i + 1, len(change)):
            both = np.isfinite(change[i]) & np.isfinite(change[j])
            if both.sum() < method.min_pair_months:
                continue
            a, b = change[i, both], change[j, both]
            if a.std() == 0 or b.std() == 0:
                continue
            pairs.append((i, j, float(great_circle_km(lat[i], lon[i], lat[j], lon[j])),
                          float(np.corrcoef(a, b)[0, 1]), int(both.sum())))
    return pairs


def fit_correlation_length(pairs):
    """Least-squares fit of correlation = c0 * exp(-distance / length) to the pairs.

    The length is searched on a fixed list of values and c0 follows in closed
    form, so the fit is exact and repeatable. Returns (c0, length_km), or
    None with fewer than three pairs.
    """
    if len(pairs) < 3:
        return None
    distance = np.array([pair[2] for pair in pairs])
    correlation = np.array([pair[3] for pair in pairs])
    best = None
    for length in np.arange(200.0, 12001.0, 50.0):
        shape = np.exp(-distance / length)
        c0 = float(np.clip((correlation * shape).sum() / (shape ** 2).sum(), 0.0, 1.0))
        error = float(((correlation - c0 * shape) ** 2).sum())
        if best is None or error < best[0]:
            best = (error, c0, float(length))
    return best[1], best[2]


def search_radius(fit, method):
    """Distance at which the fitted correlation is the chosen share of its value at zero distance."""
    if fit is None:
        return None
    return float(fit[1] * np.log(1 / method.radius_correlation_share))


# ---------------------------------------------------------------- inverse-distance estimates

def idw_estimate(target_lat, target_lon, site_lat, site_lon, anomalies, radius, method, own=None):
    """Inverse-distance estimate at each target for every month.

    site_lat and site_lon are sites x months (a site may move). `own` gives,
    for each target, the sites that count as observing it directly (sites x
    months of target indices, or None). Returns (values, status), each
    targets x months: OBSERVED where one of the target's own sites reported,
    ESTIMATED where at least method.idw_min_neighbours sites inside the
    radius did, INSUFFICIENT (value NaN) otherwise.
    """
    n_targets = len(target_lat)
    values = np.full((n_targets, N_MONTHS), np.nan)
    status = np.zeros((n_targets, N_MONTHS), dtype=np.int8)
    if radius is None or anomalies.shape[0] == 0:
        return values, status
    available = np.isfinite(anomalies)
    filled = np.nan_to_num(anomalies)
    # Positions are constant between moves: split the record where any site moved.
    moved = np.flatnonzero((np.diff(site_lat, axis=1) != 0).any(axis=0) | (np.diff(site_lon, axis=1) != 0).any(axis=0))
    edges = [0, *(moved + 1), N_MONTHS]
    for start, end in zip(edges[:-1], edges[1:]):
        lat, lon = site_lat[:, start], site_lon[:, start]
        distance = great_circle_km(np.asarray(target_lat)[:, None], np.asarray(target_lon)[:, None], lat[None, :], lon[None, :])
        for target in range(n_targets):
            near = np.flatnonzero(distance[target] <= radius)
            if near.size == 0:
                continue
            near = near[np.argsort(distance[target, near], kind='stable')]
            present = available[near, start:end]
            use = present & (np.cumsum(present, axis=0) <= method.idw_max_neighbours)
            weight = 1 / np.maximum(distance[target, near], method.idw_min_distance_km) ** method.idw_power
            total = (use * weight[:, None]).sum(axis=0)
            count = use.sum(axis=0)
            with np.errstate(invalid='ignore', divide='ignore'):
                estimate = (use * weight[:, None] * filled[near, start:end]).sum(axis=0) / total
            observed = np.zeros(end - start, dtype=bool)
            if own is not None:
                mine = own[near, start] == target
                observed = (use & mine[:, None]).any(axis=0)
            enough = observed | (count >= method.idw_min_neighbours)
            values[target, start:end] = np.where(enough, estimate, np.nan)
            status[target, start:end] = np.where(observed, OBSERVED, np.where(enough, ESTIMATED, INSUFFICIENT))
    return values, status


# ---------------------------------------------------------------- pairwise homogenization

def deseasonalized_difference(a, b):
    """a minus b with the mean difference of each calendar month removed. NaN where either is missing."""
    difference = a - b
    by_month = difference.reshape(N_YEARS, 12)
    with np.errstate(invalid='ignore'):
        usual = np.nanmean(by_month, axis=0)
    return (by_month - usual[None, :]).reshape(-1)


def best_step(difference, method):
    """The single step that best splits a difference series, and how convincing it is.

    Returns None, or a dict with the month the later segment begins, the step
    (later minus earlier, deg C), `score` (the step in standard errors, reduced
    for month-to-month persistence) and `beats_drift` (the same scale, for how
    much better a step fits than a straight line: two stations whose climates
    drift apart steadily should not be read as one of them having jumped).
    """
    months = np.flatnonzero(np.isfinite(difference))
    n = months.size
    least = method.pair_min_segment_months
    if n < max(method.pair_min_overlap_months, 2 * least + 1):
        return None
    x = difference[months]
    x = x - x.mean()
    k = np.arange(least, n - least + 1)
    cumulative = np.cumsum(x)
    before = cumulative[k - 1] / k
    after = (cumulative[-1] - cumulative[k - 1]) / (n - k)
    sse = (x ** 2).sum() - k * before ** 2 - (n - k) * after ** 2
    variance = sse / (n - 2)
    with np.errstate(invalid='ignore', divide='ignore'):
        t = (after - before) / np.sqrt(variance * (1 / k + 1 / (n - k)))
    pick = int(np.nanargmax(np.abs(t)))
    split = int(k[pick])
    residual = x - np.where(np.arange(n) < split, before[pick], after[pick])
    lag = float(np.clip((residual[1:] * residual[:-1]).sum() / (residual ** 2).sum(), 0.0, 0.9))
    persistence = np.sqrt((1 - lag) / (1 + lag))
    time = months - months.mean()
    slope = (time * x).sum() / (time ** 2).sum()
    sse_line = ((x - slope * time) ** 2).sum()
    gain = max(0.0, (sse_line - sse[pick]) / variance[pick])
    return {
        'month': int(months[split]),
        'step': float(after[pick] - before[pick]),
        'score': float(abs(t[pick]) * persistence),
        'beats_drift': float(np.sqrt(gain) * persistence),
    }


def step_at(difference, month, method):
    """Mean of a difference series after `month` minus its mean before, over a window each side."""
    window = method.pair_window_months
    before = difference[max(0, month - window):month]
    after = difference[month:month + window]
    least = method.pair_min_segment_months
    if np.isfinite(before).sum() < least or np.isfinite(after).sum() < least:
        return None
    return float(np.nanmean(after) - np.nanmean(before))


@dataclass
class Homogenization:
    adjusted: np.ndarray            # sites x months: the records after adjustment
    adjustment: np.ndarray          # sites x months: what was added
    breaks: list                    # one dict per adjusted step
    neighbours: dict                # site index -> list of neighbour indices compared


def pair_neighbours(records, method):
    """For each site, the nearest sites inside the comparison radius with enough months in common."""
    lat, lon = records.lat[:, -1], records.lon[:, -1]
    present = np.isfinite(records.recorded)
    neighbours = {}
    for i in range(records.n_sites):
        distance = great_circle_km(lat[i], lon[i], lat, lon)
        order = [int(j) for j in np.argsort(distance, kind='stable')
                 if j != i and distance[j] <= method.pair_radius_km
                 and (present[i] & present[j]).sum() >= method.pair_min_overlap_months]
        neighbours[i] = order[:method.pair_max_neighbours]
    return neighbours


def homogenize(records, method, max_steps=8):
    """Find and remove steps in station records by comparing each station with its neighbours.

    Detection is blind: it uses the recorded values and the stations'
    positions, not the documented date of any move and not the size of any
    injected offset. A step is attributed to a station when at least
    method.pair_min_agreeing of its neighbours, and at least half of them,
    show a convincing step at the same date (within
    method.pair_date_tolerance_months). Its size is the median, over the
    neighbours, of the change in the difference series across the date. The
    earlier part of the record is moved to agree with the later part.
    """
    values = records.recorded.copy()
    neighbours = pair_neighbours(records, method)
    breaks = []
    for _ in range(max_steps):
        strongest = None
        for i, others in neighbours.items():
            found = []
            for j in others:
                step = best_step(deseasonalized_difference(values[i], values[j]), method)
                if step and step['score'] >= method.pair_threshold and step['beats_drift'] >= method.pair_drift_margin:
                    found.append({'neighbour': j, **step})
            for anchor in found:
                agreeing = [each for each in found
                            if abs(each['month'] - anchor['month']) <= method.pair_date_tolerance_months]
                if len(agreeing) < method.pair_min_agreeing or 2 * len(agreeing) < len(others):
                    continue
                rank = (len(agreeing) / len(others), float(np.median([each['score'] for each in agreeing])))
                if strongest is None or rank > strongest[0]:
                    strongest = (rank, i, agreeing)
        if strongest is None:
            break
        _, i, agreeing = strongest
        month = int(np.median([each['month'] for each in agreeing]))
        if any(found['site'] == i and abs(found['month'] - month) <= method.pair_date_tolerance_months
               for found in breaks):
            break
        sizes = []
        for j in neighbours[i]:
            size = step_at(deseasonalized_difference(values[i], values[j]), month, method)
            if size is not None:
                sizes.append({'neighbour': records.ids[j], 'stepC': size})
        estimate = float(np.median([each['stepC'] for each in sizes]))
        values[i, :month] += estimate
        breaks.append({
            'site': i, 'siteId': records.ids[i], 'month': month,
            'year': FIRST_YEAR + month // 12, 'monthOfYear': month % 12 + 1,
            'stepC': estimate,
            'spreadC': float(np.std([each['stepC'] for each in sizes])) if len(sizes) > 1 else None,
            'neighboursAgreeing': len(agreeing), 'neighboursCompared': len(neighbours[i]),
            'pairs': sizes,
            'detections': [{'neighbour': records.ids[each['neighbour']], 'month': each['month'],
                            'stepC': each['step'], 'score': each['score']} for each in agreeing],
        })
    return Homogenization(values, values - records.recorded, breaks, neighbours)


# ---------------------------------------------------------------- one surface, start to finish

@dataclass
class Surface:
    """Everything derived from one kind of record (land air temperature, or sea surface temperature)."""
    kind: str
    records: object
    homogenization: Homogenization
    climatology: np.ndarray          # sites x 12, NaN where the site has no baseline
    baseline: list                   # per site: 'direct', 'transfer' or 'none'
    baseline_years: np.ndarray       # per site: fewest years behind any calendar month's mean
    anomalies: np.ndarray            # sites x months, from the adjusted records
    pairs: list                      # (i, j, km, correlation, months) behind the correlation fit
    correlation_fit: tuple           # (c0, length_km) or None
    radius_km: float
    cells: np.ndarray = None         # cells x months: estimate for the cell's land (or ocean) part
    status: np.ndarray = None        # cells x months: INSUFFICIENT, ESTIMATED or OBSERVED
    notes: dict = dataclass_field(default_factory=dict)


def process_surface(records, grid: Grid, method: MethodSettings, homogenise=True, estimate_cells=True):
    """Baselines, anomalies and, optionally, the cell estimates for one kind of record."""
    if homogenise:
        homogenization = homogenize(records, method)
    else:
        homogenization = Homogenization(records.recorded.copy(), np.zeros_like(records.recorded), [], {})
    values = homogenization.adjusted

    climatology, counts = direct_baseline(values, method)
    direct = np.isfinite(climatology).all(axis=1)
    anomalies = anomalies_from(values, climatology)
    baseline = ['direct' if each else 'none' for each in direct]
    baseline_years = counts.min(axis=1)

    # How far correlation reaches is judged from the sites with a baseline of their own.
    pairs = pair_correlations(anomalies[direct], records.lat[direct, -1], records.lon[direct, -1], method)
    index = np.flatnonzero(direct)
    pairs = [(int(index[i]), int(index[j]), km, r, months) for i, j, km, r, months in pairs]
    fit = fit_correlation_length(pairs)
    radius = search_radius(fit, method)

    # Late sites: transfer the baseline from the network. The site's usual
    # value for a calendar month is its mean over the years it has, less the
    # mean anomaly its neighbours (with baselines of their own) show at its
    # position over the same months.
    late = np.flatnonzero(~direct & np.isfinite(values).any(axis=1))
    if late.size and radius is not None:
        nearby, _ = idw_estimate(records.lat[late, -1], records.lon[late, -1], records.lat[direct], records.lon[direct],
                                 anomalies[direct], radius, method)
        gap = by_calendar_month(values[late] - nearby)
        years = np.isfinite(gap).sum(axis=1)
        with np.errstate(invalid='ignore', divide='ignore'):
            transferred = np.nansum(gap, axis=1) / years
        for row, site in enumerate(late):
            baseline_years[site] = years[row].min()
            if (years[row] >= method.min_transfer_years).all():
                climatology[site] = transferred[row]
                baseline[site] = 'transfer'
        anomalies = anomalies_from(values, climatology)

    surface = Surface(records.kind, records, homogenization, climatology, baseline, baseline_years, anomalies,
                      pairs, fit, radius)
    if estimate_cells:
        estimate_surface_cells(surface, grid, method)
    return surface


def estimate_surface_cells(surface, grid, method):
    """Inverse-distance estimate for the land (or ocean) part of every cell that has one."""
    records = surface.records
    if surface.kind == 'land':
        lat, lon, has = grid.land_lat, grid.land_lon, grid.land_area > 0
    else:
        lat, lon, has = grid.ocean_lat, grid.ocean_lon, grid.ocean_area > 0
    targets = np.flatnonzero(has)
    own = np.full((records.n_sites, N_MONTHS), -1)
    position = {int(cell): place for place, cell in enumerate(targets)}
    site_cell = grid.cell_of(records.lat, records.lon)
    for site in range(records.n_sites):
        own[site] = [position.get(int(cell), -1) for cell in site_cell[site]]
    usable = np.isfinite(surface.climatology).all(axis=1)
    values, status = idw_estimate(lat[targets], lon[targets], records.lat[usable], records.lon[usable],
                                  surface.anomalies[usable], surface.radius_km, method, own=own[usable])
    surface.cells = np.full((grid.n_cells, N_MONTHS), np.nan)
    surface.status = np.zeros((grid.n_cells, N_MONTHS), dtype=np.int8)
    surface.cells[targets] = values
    surface.status[targets] = status


def estimate_at_site(surface_without, lat, lon, method):
    """Inverse-distance estimate at one position (months,), from a surface processed without that site."""
    usable = np.isfinite(surface_without.climatology).all(axis=1)
    records = surface_without.records
    values, status = idw_estimate(np.array([lat]), np.array([lon]), records.lat[usable], records.lon[usable],
                                  surface_without.anomalies[usable], surface_without.radius_km, method)
    return values[0], status[0]


# ---------------------------------------------------------------- averages over area

def annual_from_monthly(monthly, min_months=12):
    """Mean of each year's months (..., years). A year needs min_months of them."""
    by_year = monthly.reshape(*monthly.shape[:-1], N_YEARS, 12)
    present = np.isfinite(by_year).sum(axis=-1)
    with np.errstate(invalid='ignore', divide='ignore'):
        means = np.nansum(by_year, axis=-1) / present
    return np.where(present >= min_months, means, np.nan)


def area_mean(cells, area, mask=None):
    """Area-weighted mean over the cells that have a value, month by month, and the area share they cover.

    `mask` (cells x months, boolean) restricts the mean further: it is how the
    known climate is averaged over exactly the cells an estimate covers.
    """
    valid = np.isfinite(cells) & (area[:, None] > 0)
    if mask is not None:
        valid &= mask
    covered = (valid * area[:, None]).sum(axis=0)
    with np.errstate(invalid='ignore', divide='ignore'):
        mean = np.where(covered > 0, (np.where(valid, cells, 0.0) * area[:, None]).sum(axis=0) / covered, np.nan)
    return mean, covered / area.sum()


def blended_mean(land_cells, ocean_cells, grid, land_mask=None, ocean_mask=None):
    """The combined surface index, month by month, and the share of the whole surface it covers.

    Defined as the mean of land air temperature anomaly over land and sea
    surface temperature anomaly over ocean, each cell part weighted by its
    own area. Parts without a value are left out, not filled.
    """
    stacked = np.concatenate([land_cells, ocean_cells])
    area = np.concatenate([grid.land_area, grid.ocean_area])
    mask = None
    if land_mask is not None:
        mask = np.concatenate([land_mask, ocean_mask])
    return area_mean(stacked, area, mask)


def station_average(anomalies):
    """Plain mean of the station anomalies present each month, and how many there were."""
    count = np.isfinite(anomalies).sum(axis=0)
    with np.errstate(invalid='ignore', divide='ignore'):
        return np.where(count > 0, np.nansum(anomalies, axis=0) / count, np.nan), count


def gridded_cells(anomalies, lat, lon, shift=0):
    """Station anomalies averaged in the cells of the teaching grid, month by month.

    Returns (cell means, cells x months with NaN where no station reported;
    land area of each cell; cell index of each site by month).
    """
    cells = teaching_cells(shift)
    index = teaching_cell_index(lat, lon, shift)
    n_cells = len(cells)
    total = np.zeros((n_cells, N_MONTHS))
    count = np.zeros((n_cells, N_MONTHS))
    valid = np.isfinite(anomalies)
    months = np.tile(np.arange(N_MONTHS), (anomalies.shape[0], 1))
    np.add.at(total, (index[valid], months[valid]), anomalies[valid])
    np.add.at(count, (index[valid], months[valid]), 1)
    with np.errstate(invalid='ignore', divide='ignore'):
        means = np.where(count > 0, total / count, np.nan)
    return means, np.array([cell['landAreaKm2'] for cell in cells]), index


def gridded_average(anomalies, lat, lon, shift=0):
    """Area-weighted mean of the occupied teaching-grid cells, and the share of the land they hold."""
    means, land_area, _ = gridded_cells(anomalies, lat, lon, shift)
    return area_mean(means, land_area)


# ---------------------------------------------------------------- the whole reconstruction

@dataclass
class Reconstruction:
    land: Surface
    ocean: Surface
    grid: Grid
    method: MethodSettings


def reconstruct(land_records, ocean_records, grid, method=MethodSettings()):
    """Run every step on the land and the ocean records. The field is not an input."""
    land = process_surface(land_records, grid, method, homogenise=True)
    ocean = process_surface(ocean_records, grid, method, homogenise=False)
    return Reconstruction(land, ocean, grid, method)


@dataclass
class Withheld:
    """One station estimated from the others, with the station itself removed from every step."""
    estimate: np.ndarray        # months, NaN where there were too few neighbours
    status: np.ndarray          # months
    radius_km: float
    neighbour_ids: list         # stations with a baseline inside the radius, nearest first
    neighbour_km: list
    neighbour_anomalies: np.ndarray  # neighbours x months, as computed without the hidden station


def withheld_estimates(land_records, grid, method=MethodSettings()):
    """Hide each station in turn, rebuild everything without it, and estimate it from the others.

    The hidden station is removed before homogenization, baselines, the
    correlation fit and the radius, so nothing that predicts it has seen it.
    Returns {station id: Withheld}.
    """
    results = {}
    for site, site_id in enumerate(land_records.ids):
        others = process_surface(land_records.without([site_id]), grid, method, homogenise=True, estimate_cells=False)
        # Estimate at where the station was each month (it may have moved once).
        estimate = np.full(N_MONTHS, np.nan)
        status = np.zeros(N_MONTHS, dtype=np.int8)
        positions = sorted(set(zip(land_records.lat[site], land_records.lon[site])))
        for lat, lon in positions:
            here = (land_records.lat[site] == lat) & (land_records.lon[site] == lon)
            values, flags = estimate_at_site(others, lat, lon, method)
            estimate[here], status[here] = values[here], flags[here]
        neighbours, distances, rows = [], [], np.empty((0, N_MONTHS))
        if others.radius_km is not None:
            usable = np.flatnonzero(np.isfinite(others.climatology).all(axis=1))
            km = great_circle_km(land_records.lat[site, -1], land_records.lon[site, -1],
                                 others.records.lat[usable, -1], others.records.lon[usable, -1])
            order = [int(i) for i in np.argsort(km, kind='stable') if km[i] <= others.radius_km]
            neighbours = [others.records.ids[usable[i]] for i in order]
            distances = [float(km[i]) for i in order]
            rows = others.anomalies[usable[order]]
        results[site_id] = Withheld(estimate, status, others.radius_km, neighbours, distances, rows)
    return results
