#!/usr/bin/env python3
"""Turn the Natural Earth 1:110m land polygons into the outline the map draws.

This is a one-off: the result, public/data/land.json, is committed and only
needs rebuilding if the outline itself should change. Natural Earth is in the
public domain (naturalearthdata.com). Download and unzip
https://naciscdn.org/naturalearth/110m/physical/ne_110m_land.zip, then run

    python3 -m scripts.build_land_outline path/to/ne_110m_land.shp
"""

import json
import struct
import sys
from pathlib import Path

OUTPUT_PATH = Path('public') / 'data' / 'land.json'
POLYGON = 5


def read_rings(shp_path):
    """Every ring of every polygon in a shapefile, as lists of (lon, lat)."""
    data = Path(shp_path).read_bytes()
    rings = []
    offset = 100  # fixed-length file header
    while offset < len(data):
        (content_words,) = struct.unpack('>i', data[offset + 4:offset + 8])
        record = data[offset + 8:offset + 8 + content_words * 2]
        offset += 8 + content_words * 2
        (shape_type,) = struct.unpack('<i', record[:4])
        if shape_type != POLYGON:
            continue
        n_parts, n_points = struct.unpack('<2i', record[36:44])
        starts = list(struct.unpack(f'<{n_parts}i', record[44:44 + 4 * n_parts])) + [n_points]
        points = struct.unpack(f'<{2 * n_points}d', record[44 + 4 * n_parts:44 + 4 * n_parts + 16 * n_points])
        for start, end in zip(starts[:-1], starts[1:]):
            rings.append([(points[2 * i], points[2 * i + 1]) for i in range(start, end)])
    return rings


def path_data(rings):
    """SVG path with x = longitude and y = -latitude, to one decimal place."""
    parts = []
    for ring in rings:
        rounded = []
        for lon, lat in ring:
            point = (round(lon, 1), round(-lat, 1))
            if not rounded or point != rounded[-1]:
                rounded.append(point)
        if len(rounded) < 4:
            continue
        parts.append('M' + 'L'.join(f'{x:g},{y:g}' for x, y in rounded[:-1]) + 'Z')
    return ''.join(parts)


def main():
    rings = read_rings(sys.argv[1])
    output = {
        'source': 'Natural Earth 1:110m land, public domain',
        'projection': 'x is longitude, y is minus latitude, in degrees',
        'path': path_data(rings),
    }
    OUTPUT_PATH.write_text(json.dumps(output, separators=(',', ':')) + '\n')
    print(f'Wrote {OUTPUT_PATH}: {len(rings)} rings')


if __name__ == '__main__':
    main()
