// Map projections, as plain arithmetic. A projection turns longitude and
// latitude in degrees into x and y in its own units, x to the right and y
// upwards, and says how big the whole picture is in those units.

const radians = (degrees) => (degrees * Math.PI) / 180;

// Equal Earth (Šavrič, Patterson and Jenny, 2018): an equal-area projection
// of the whole world. Every part of the surface is drawn at its true share
// of the map, which is the point of using it here: a map on which Greenland
// looked as large as Africa would mislead about how much of the planet the
// thermometers cover.
const A1 = 1.340264;
const A2 = -0.081106;
const A3 = 0.000893;
const A4 = 0.003796;
const M = Math.sqrt(3) / 2;

function equalEarthPoint(lon, lat) {
  const theta = Math.asin(M * Math.sin(radians(lat)));
  const t2 = theta * theta;
  const t6 = t2 * t2 * t2;
  return [
    (radians(lon) * Math.cos(theta)) / (M * (A1 + 3 * A2 * t2 + t6 * (7 * A3 + 9 * A4 * t2))),
    theta * (A1 + A2 * t2 + t6 * (A3 + A4 * t2)),
  ];
}

export function equalEarth() {
  const [right] = equalEarthPoint(180, 0);
  const [, top] = equalEarthPoint(0, 90);
  return {
    name: 'Equal Earth',
    point: equalEarthPoint,
    left: -right, right, bottom: -top, top,
    whole: true,
  };
}

/**
 * A small region drawn with straight, evenly spaced lines of latitude and
 * longitude, squeezed sideways by the cosine of its middle latitude so that
 * shapes at its centre are right. Fine for a patch a few thousand kilometres
 * across; not used for the whole world.
 */
export function regional({ south, north, west, east }) {
  const squeeze = Math.cos(radians((south + north) / 2));
  return {
    name: 'regional',
    point: (lon, lat) => [lon * squeeze, lat],
    left: west * squeeze, right: east * squeeze, bottom: south, top: north,
    whole: false,
    bounds: { south, north, west, east },
  };
}

/** Fit a projection into a rectangle of the given width: returns { height, place(lon, lat) → [x, y] down the page }. */
export function fit(projection, width, padding = 0) {
  const scale = (width - 2 * padding) / (projection.right - projection.left);
  const height = (projection.top - projection.bottom) * scale + 2 * padding;
  return {
    scale,
    height,
    place(lon, lat) {
      const [x, y] = projection.point(lon, lat);
      return [padding + (x - projection.left) * scale, padding + (projection.top - y) * scale];
    },
  };
}

/** A land outline file's path ("M lon,-lat L …") as a list of rings of [lon, lat]. */
export function parseOutline(path) {
  return path.split('M').filter(Boolean).map((ring) => ring.replace(/Z/g, '').split('L').map((pair) => {
    const [x, y] = pair.split(',').map(Number);
    return [x, -y];
  }));
}
