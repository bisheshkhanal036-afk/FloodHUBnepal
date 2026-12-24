"""Draw METEOR's modelled flood depth as map tiles for the browser version.

  python make_meteor_tiles.py --source FD_1in100.tif --out PACK/meteor

METEOR's own tile server is often down and cannot be read by a site without a server. The
tiles are 512 pixels wide, in Web Mercator, as <zoom>/<x>/<y>.png. At zoom 10 a pixel is about
as large as METEOR's cells (90 m); further out, a pixel shows the deepest flood within it, so
that narrow floodplains stay visible, and permanent water only where there is no flood. The colours must match METEOR_DEPTHS in
frontend/src/config/meteorFlood.js.
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.enums import Resampling
from rasterio.transform import from_bounds
from rasterio.vrt import WarpedVRT

SIZE = 512
MIN_ZOOM, MAX_ZOOM = 4, 10
WORLD = 20037508.342789244
PERMANENT_WATER = 999.0
DEPTH_EDGES = [0.5, 1.0, 2.0]  # metres; the file has no depth above 0 and below 0.1
COLOURS = ["#b3e5fc", "#4fc3f7", "#0288d1", "#01579b", "#78909c"]  # four depths, then permanent water


def depth_class(depth: np.ndarray) -> np.ndarray:
    """0 for dry or outside the model, 1 to 4 by depth, 5 for permanent water."""
    classes = np.where(depth > 0, 1 + np.digitize(depth, DEPTH_EDGES), 0)
    return np.where(depth == PERMANENT_WATER, 5, classes).astype("uint8")


def halve(classes: np.ndarray) -> np.ndarray:
    """Half the size: the deepest flood in each 2 x 2 square, or water where there is no flood."""
    height, width = classes.shape
    squares = classes.reshape(height // 2, 2, width // 2, 2)
    flood = np.where(squares == 5, 0, squares).max(axis=(1, 3))
    return np.where((flood == 0) & (squares == 5).any(axis=(1, 3)), 5, flood).astype("uint8")


def tile_range(bounds, zoom: int) -> tuple[range, range]:
    """The tiles, as x and y, that touch west, south, east, north."""
    west, south, east, north = bounds
    n = 2 ** zoom

    def y(lat: float) -> float:
        return (0.5 - math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) / (2 * math.pi)) * n
    return (range(math.floor((west + 180) / 360 * n), math.ceil((east + 180) / 360 * n)),
            range(math.floor(y(north)), math.ceil(y(south))))


def save(classes: np.ndarray, path: Path) -> None:
    image = Image.fromarray(classes, "P")
    palette = [0, 0, 0]
    for colour in COLOURS:
        palette += [int(colour[i:i + 2], 16) for i in (1, 3, 5)]
    image.putpalette(palette)
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, transparency=0, optimize=True)


def make_tiles(source: Path, out: Path) -> int:
    side = 2 * WORLD / 2 ** MAX_ZOOM
    count = 0
    with rasterio.open(source) as src:
        if src.crs.to_epsg() != 4326:
            raise ValueError(f"{source} must be in EPSG:4326")
        bounds = src.bounds
        xs, ys = tile_range(bounds, MAX_ZOOM)
        level = {}
        for y in ys:
            box = (xs.start * side - WORLD, WORLD - (y + 1) * side, xs.stop * side - WORLD, WORLD - y * side)
            width = len(xs) * SIZE
            with WarpedVRT(src, crs="EPSG:3857", transform=from_bounds(*box, width, SIZE), width=width, height=SIZE,
                           resampling=Resampling.nearest, src_nodata=-9999.0, nodata=-9999.0) as warped:
                row = depth_class(warped.read(1))
            for i, x in enumerate(xs):
                level[x, y] = row[:, i * SIZE:(i + 1) * SIZE].copy()
    for zoom in range(MAX_ZOOM, MIN_ZOOM - 1, -1):
        for (x, y), classes in level.items():
            save(classes, out / str(zoom) / str(x) / f"{y}.png")
        count += len(level)
        parents = {}
        for (x, y), classes in level.items():
            quarter = halve(classes)
            parent = parents.setdefault((x // 2, y // 2), np.zeros((SIZE, SIZE), "uint8"))
            top, left = y % 2 * SIZE // 2, x % 2 * SIZE // 2
            parent[top:top + SIZE // 2, left:left + SIZE // 2] = quarter
        level = parents
    return count


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    if args.out.exists() and any(args.out.iterdir()):
        parser.error(f"{args.out} is not empty")
    print(make_tiles(args.source, args.out), "tiles")
