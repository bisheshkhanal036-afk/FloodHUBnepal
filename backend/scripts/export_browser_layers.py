"""Prepare criterion layers for the browser version of Khola (experimental).

Runs the app's own layer code on a 30 m grid instead of 10 m, packs each layer
into one or two bytes per cell and writes it as a tiled GeoTIFF that geotiff.js
can read piece by piece. The browser then does what the server does today: class
breaks, scoring and the weighted sum.

  python export_browser_layers.py --district Kaski --out DIR --cache DIR
  python export_browser_layers.py --bbox 83.9 28.1 84.0 28.2 --out DIR --cache DIR

--resolution 10 --float writes the app's own unpacked values, for comparison.
Results are cached in --cache, never in the app's data folder.
"""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

import numpy as np
import rasterio
from shapely.geometry import mapping

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.data import config, grid as grid_module  # noqa: E402
from app.data.aoi import AOI  # noqa: E402
from app.data.districts import list_districts  # noqa: E402
from app.overlay.sources import _raw_layer_for_source  # noqa: E402

PACKED_NODATA = {"uint8": 255, "uint16": 65535}

# How each layer is packed. "linear": value = offset + scale * code.
# "sqrt": value = (code / scale) ** 2, which keeps small values precise.
ENCODINGS = {
    "dem_elevation": ("uint16", "linear", 0.5, 0.0),
    "dem_slope": ("uint8", "linear", 0.36, 0.0),
    "twi": ("uint8", "linear", 0.125, 0.0),
    "hand": ("uint8", "sqrt", 8.0, 0.0),
    "drainage_density": ("uint8", "linear", 0.1, 0.0),
    "dist_to_river": ("uint8", "sqrt", 2.0, 0.0),
    "dist_to_road": ("uint8", "sqrt", 1.5, 0.0),
    "building_density": ("uint8", "sqrt", 254.0, 0.0),
    "population_density": ("uint16", "sqrt", 40.0, 0.0),
    "worldcover_land_cover": ("uint8", "linear", 1.0, 0.0),
    "ndvi": ("uint8", "linear", 0.008, -1.0),
    "soil_infiltration": ("uint8", "linear", 1.0, 0.0),
    "precipitation_chirps": ("uint8", "linear", 25.0, 0.0),
    "flood_hazard_meteor": ("uint8", "sqrt", 60.0, 0.0),
}


def pack(values: np.ndarray, nodata, encoding) -> tuple[np.ndarray, int]:
    """Values -> packed codes, plus how many cells were too large and got capped."""
    dtype, kind, scale, offset = encoding
    empty = PACKED_NODATA[dtype]
    missing = ~np.isfinite(values) if nodata is None else (values == nodata) | ~np.isfinite(values)
    v = np.where(missing, 0, values).astype(np.float64)
    codes = np.sqrt(np.maximum(v, 0)) * scale if kind == "sqrt" else (v - offset) / scale
    codes = np.round(codes)
    capped = int(((codes > empty - 1) & ~missing).sum())
    codes = np.clip(codes, 0, empty - 1).astype(dtype)
    codes[missing] = empty
    return codes, capped


def write_layer(path: Path, codes: np.ndarray, grid, nodata: int) -> None:
    with rasterio.open(
        path, "w", driver="COG", height=grid.height, width=grid.width, count=1, dtype=codes.dtype,
        crs=grid.crs, transform=grid.transform, nodata=nodata,
        blocksize=256, compress="DEFLATE", level=9, predictor="STANDARD", overviews="NONE",
    ) as dst:
        dst.write(codes, 1)


def parse_args():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    where = p.add_mutually_exclusive_group(required=True)
    where.add_argument("--district")
    where.add_argument("--bbox", nargs=4, type=float)
    p.add_argument("--buffer", type=float, default=0.03, help="degrees added around a district")
    p.add_argument("--resolution", type=float, default=30.0)
    p.add_argument("--layers", nargs="+", default=[k for k in ENCODINGS if k != "ndvi"])
    p.add_argument("--float", action="store_true", help="write unpacked .npy files instead")
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--cache", type=Path, required=True)
    return p.parse_args()


def main() -> None:
    args = parse_args()
    # The cache key does not include the resolution, so each one gets its own folder.
    config.PROCESSED_CACHE_DIR = args.cache.resolve() / f"{args.resolution:g}m"
    grid_module.compute_aoi_grid.__defaults__ = (args.resolution,)
    # The app starts a stream at 500 cells of 10 m; keep the same upstream area.
    config.DRAINAGE_DENSITY_THRESHOLD_CELLS = round(500 * (10 / args.resolution) ** 2)

    if args.district:
        districts = list_districts()
        shape = districts[districts["adm2_name"] == args.district].geometry.iloc[0]
        aoi = AOI(bbox_4326=shape.buffer(args.buffer).bounds)
    else:
        aoi = AOI(bbox_4326=tuple(args.bbox))

    args.out.mkdir(parents=True, exist_ok=True)
    for name in args.layers:
        started = time.time()
        values, grid, nodata, attribution, _ = _raw_layer_for_source(aoi, name)
        meta = {
            "id": name, "attribution": attribution, "cells": int(values.size),
            "origin": [grid.origin_x, grid.origin_y], "resolution": grid.resolution_m,
            "width": grid.width, "height": grid.height,
        }
        if args.float:
            np.save(args.out / f"{name}.npy", values)
            meta["nodata"] = nodata
        else:
            dtype, kind, scale, offset = ENCODINGS[name]
            codes, capped = pack(values, nodata, ENCODINGS[name])
            path = args.out / f"{name}.tif"
            write_layer(path, codes, grid, PACKED_NODATA[dtype])
            meta |= {"dtype": dtype, "kind": kind, "scale": scale, "offset": offset,
                     "nodata": PACKED_NODATA[dtype], "capped": capped, "bytes": path.stat().st_size}
        (args.out / f"{name}.json").write_text(json.dumps(meta, indent=1), encoding="utf-8")
        print(f"{name}: {values.shape} {meta.get('bytes', values.nbytes) / 1e6:.2f} MB, "
              f"capped {meta.get('capped', 0)}, {time.time() - started:.0f}s", flush=True)

    if not args.float:
        # Everything the page needs to know, in one file. Reads the folder, so
        # layers can be prepared in several runs.
        layers = [json.loads(p.read_text(encoding="utf-8")) for p in sorted(args.out.glob("*.json"))
                  if p.stem in ENCODINGS]
        manifest = {"name": args.district or "area", "bbox": aoi.bbox_4326, "layers": layers}
        if args.district:
            manifest["bbox"] = shape.bounds
            manifest["boundary"] = mapping(shape.simplify(0.0002))
        (args.out / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")


if __name__ == "__main__":
    main()
