// Pure number-crunching for the page. No DOM in here, so it runs under node too.
// Series are plain arrays with null where there is no value.

export const isNumber = (value) => value !== null && value !== undefined && Number.isFinite(value);

export function mean(values) {
  const present = values.filter(isNumber);
  if (present.length === 0) return null;
  return present.reduce((sum, value) => sum + value, 0) / present.length;
}

/**
 * Re-centre a monthly series (starting in January of firstYear) so that each
 * calendar month averages zero over [startYear, endYear]. Doing it month by
 * month keeps the seasons of two sources comparable.
 */
export function rebaselineMonthly(values, firstYear, [startYear, endYear]) {
  const offsets = [];
  for (let month = 0; month < 12; month++) {
    const inBaseline = [];
    for (let year = startYear; year <= endYear; year++) inBaseline.push(values[(year - firstYear) * 12 + month]);
    offsets.push(mean(inBaseline));
  }
  return values.map((value, i) => (isNumber(value) && offsets[i % 12] !== null ? value - offsets[i % 12] : null));
}

/**
 * One value per year from a monthly series: the mean of the listed calendar
 * months (1-12), or null if any is missing. `previousYear` lists the months
 * that belong to the year before, so winter can be December to February.
 */
export function periodMeans(values, yearCount, months, previousYear = []) {
  const result = [];
  for (let year = 0; year < yearCount; year++) {
    let total = 0;
    let complete = true;
    for (const month of months) {
      const index = (previousYear.includes(month) ? year - 1 : year) * 12 + month - 1;
      const value = index >= 0 ? values[index] : null;
      if (!isNumber(value)) {
        complete = false;
        break;
      }
      total += value;
    }
    result.push(complete ? total / months.length : null);
  }
  return result;
}

/**
 * How a part-finished year compares with the same months of earlier years.
 * Returns null if the year has no months yet.
 */
export function yearToDate(values, firstYear, year) {
  const start = (year - firstYear) * 12;
  let months = 0;
  while (months < 12 && isNumber(values[start + months])) months++;
  if (months === 0) return null;
  const meanOf = (y) => {
    let total = 0;
    for (let month = 0; month < months; month++) {
      const value = values[(y - firstYear) * 12 + month];
      if (!isNumber(value)) return null;
      total += value;
    }
    return total / months;
  };
  const current = meanOf(year);
  const earlier = [];
  for (let y = firstYear; y < year; y++) {
    const value = meanOf(y);
    if (value !== null) earlier.push({ year: y, value });
  }
  const warmer = earlier.filter((entry) => entry.value > current).length;
  const record = earlier.reduce((best, entry) => (best === null || entry.value > best.value ? entry : best), null);
  return {
    months,
    mean: current,
    rank: warmer + 1,
    of: earlier.length + 1,
    previous: meanOf(year - 1),
    record,
  };
}

/**
 * Centred moving average over exactly `size` years. An even window can't be
 * centred on a year, so it uses the standard 2 x N form: N + 1 points with the
 * two end points at half weight. Years without a full window are left empty.
 */
export function movingAverage(values, size) {
  if (size <= 1) return values.slice();
  const even = size % 2 === 0;
  const half = Math.floor(size / 2);
  return values.map((_, i) => {
    if (i - half < 0 || i + half >= values.length) return null;
    let total = 0;
    for (let j = i - half; j <= i + half; j++) {
      if (!isNumber(values[j])) return null;
      const atEdge = j === i - half || j === i + half;
      total += even && atEdge ? values[j] / 2 : values[j];
    }
    return total / size;
  });
}

/**
 * Ordinary least-squares line through the points that have a value.
 *
 * `interval` is a two-sigma range for the per-decade trend. Values in
 * neighbouring years or months are not independent, which makes the plain
 * least-squares error too small, so it is widened using the lag-one
 * autocorrelation of the residuals (an AR(1) correction).
 */
export function linearTrend(years, values) {
  const points = years.map((year, i) => [year, values[i]]).filter(([, value]) => isNumber(value));
  const n = points.length;
  if (n < 3) return null;
  const meanX = points.reduce((sum, [x]) => sum + x, 0) / n;
  const meanY = points.reduce((sum, [, y]) => sum + y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const [x, y] of points) {
    sxx += (x - meanX) ** 2;
    sxy += (x - meanX) * (y - meanY);
    syy += (y - meanY) ** 2;
  }
  if (sxx === 0) return null;
  const slope = sxy / sxx;
  const intercept = meanY - slope * meanX;

  let interval = null;
  if (n >= 5) {
    const residuals = points.map(([x, y]) => y - (slope * x + intercept));
    const squares = residuals.reduce((sum, r) => sum + r * r, 0);
    let lagged = 0;
    for (let i = 1; i < n; i++) lagged += residuals[i] * residuals[i - 1];
    const lagOne = squares > 0 ? Math.min(0.95, Math.max(0, lagged / squares)) : 0;
    const standardError = Math.sqrt(squares / (n - 2) / sxx);
    interval = 2 * standardError * Math.sqrt((1 + lagOne) / (1 - lagOne)) * 10;
  }

  return {
    slope,
    intercept,
    perDecade: slope * 10,
    interval,
    rSquared: syy === 0 ? 0 : (sxy * sxy) / (sxx * syy),
    firstYear: points[0][0],
    lastYear: points[n - 1][0],
    at: (year) => slope * year + intercept,
  };
}

/** Pearson correlation over the years where both series have a value. */
export function correlation(a, b) {
  const pairs = a.map((value, i) => [value, b[i]]).filter(([x, y]) => isNumber(x) && isNumber(y));
  const n = pairs.length;
  if (n < 3) return null;
  const meanA = pairs.reduce((sum, [x]) => sum + x, 0) / n;
  const meanB = pairs.reduce((sum, [, y]) => sum + y, 0) / n;
  let saa = 0;
  let sbb = 0;
  let sab = 0;
  for (const [x, y] of pairs) {
    saa += (x - meanA) ** 2;
    sbb += (y - meanB) ** 2;
    sab += (x - meanA) * (y - meanB);
  }
  if (saa === 0 || sbb === 0) return null;
  return sab / Math.sqrt(saa * sbb);
}

/** Mean, spread and extremes of a series, with the years the extremes fell in. */
export function describe(years, values) {
  const points = years.map((year, i) => [year, values[i]]).filter(([, value]) => isNumber(value));
  if (points.length === 0) return null;
  const average = points.reduce((sum, [, value]) => sum + value, 0) / points.length;
  const variance = points.reduce((sum, [, value]) => sum + (value - average) ** 2, 0) / points.length;
  let low = points[0];
  let high = points[0];
  let widest = points[0];
  for (const point of points) {
    if (point[1] < low[1]) low = point;
    if (point[1] > high[1]) high = point;
    if (Math.abs(point[1]) > Math.abs(widest[1])) widest = point;
  }
  return {
    count: points.length,
    mean: average,
    stdDev: Math.sqrt(variance),
    min: { year: low[0], value: low[1] },
    max: { year: high[0], value: high[1] },
    widest: { year: widest[0], value: widest[1] },
  };
}

/** a minus b, year by year. */
export function difference(a, b) {
  return a.map((value, i) => (isNumber(value) && isNumber(b[i]) ? value - b[i] : null));
}

/** Round-number axis ticks covering [low, high]. */
export function niceTicks(low, high, target = 6) {
  const span = high - low || 1;
  const rough = span / target;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((candidate) => candidate >= rough);
  const first = Math.floor(low / step + 1e-9);
  const last = Math.ceil(high / step - 1e-9);
  const ticks = [];
  for (let k = first; k <= last; k++) ticks.push(Number((k * step).toFixed(10)));
  const decimals = Math.max(0, -Math.floor(Math.log10(step) + 1e-9));
  return { ticks, step, decimals: step === 2.5 * power ? decimals + 1 : decimals };
}


/** How much a fitted line rises from its first point to its last. */
export function changeAlong(fit) {
  return fit ? fit.slope * (fit.lastYear - fit.firstYear) : null;
}

/**
 * The trend over every run of `length` consecutive years: one entry per run,
 * { start, end, perDecade, interval }, for the runs that have every year.
 */
export function rollingTrends(years, values, length) {
  const runs = [];
  for (let first = 0; first + length <= years.length; first++) {
    const window = values.slice(first, first + length);
    if (!window.every(isNumber)) continue;
    const fit = linearTrend(years.slice(first, first + length), window);
    if (fit) runs.push({ start: years[first], end: years[first + length - 1], perDecade: fit.perDecade, interval: fit.interval });
  }
  return runs;
}

/**
 * Whether two figures, each rounded for display, fail to subtract to the
 * rounded difference shown beside them. Differences on this site are taken
 * before rounding, so the last digit shown can be one out.
 */
export function roundsApart(from, to, decimals = 2) {
  if (!isNumber(from) || !isNumber(to)) return false;
  const shown = (value) => Number(value.toFixed(decimals));
  return Math.abs((shown(to) - shown(from)) - shown(to - from)) > 0.5 * 10 ** -decimals;
}

/** The fewest decimals, above those displayed, at which the subtraction is seen to hold. */
export function digitsThatAgree(from, to, decimals = 2) {
  for (let digits = decimals + 1; digits < decimals + 4; digits++) {
    if (!roundsApart(from, to, digits)) return digits;
  }
  return decimals + 4;
}
