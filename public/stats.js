// Pure number-crunching for the page. No DOM in here, so it runs under node too.

const isNumber = (value) => value !== null && value !== undefined && Number.isFinite(value);

export function mean(values) {
  const present = values.filter(isNumber);
  if (present.length === 0) return null;
  return present.reduce((sum, value) => sum + value, 0) / present.length;
}

/** Shift a series so its average over [startYear, endYear] is zero. */
export function rebaseline(years, values, [startYear, endYear]) {
  const reference = mean(values.filter((_, i) => years[i] >= startYear && years[i] <= endYear));
  if (reference === null) return values.map(() => null);
  return values.map((value) => (isNumber(value) ? value - reference : null));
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

/** Ordinary least-squares line through the points that have a value. */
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
  return {
    slope,
    intercept,
    perDecade: slope * 10,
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

export { isNumber };
