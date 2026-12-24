"""Prepare the browser version's layers for all of Nepal, one tile at a time (experimental).

Each tile is worked out by the app's own code on its usual 10 m grid, with a margin so
that neighbours agree, then averaged to 30 m and packed as in export_browser_layers.py.
Finished tiles are skipped, so the job can be stopped and started again.

  python build_national_layers.py --source SRC --out DIR [--workers 2] [--tiles 5_9 5_10]

Tiles made before TILE_VERSION 2 capped population at 64,516 people per km2 and had soil
up to half a source pixel out of place. --update remakes those two layers in such tiles.

SRC holds local copies: dem/ and worldcover/ tiles under their original names, and one
raster covering Nepal in each of population/, soil/, chirps/ and meteor/.

Elevation is Google's GEM-15 v1.1 terrain model from gem15/ (w85s27.tif, or w85s27.none
where Google has no tile), with its gaps (rivers, lakes, some steep slopes, China) filled
from Copernicus GLO-30. --dem glo30 uses GLO-30 alone, as the server version does.
"""

from __future__ import annotations

import argparse
import ctypes
import math
import os
import sys
import time
import traceback
from concurrent.futures import ProcessPoolExecutor, as_completed
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))

from export_browser_layers import ENCODINGS, PACKED_NODATA, pack  # noqa: E402

CELL_M = 30
TILE_CELLS = 512
TILE_M = TILE_CELLS * CELL_M
MARGIN_M = 2400
# Roads and rivers can be further away than the margin, so far distances are measured
# on a coarser and much wider grid.
FAR_MARGIN_M = 30_000
NEAR_LIMIT_M = 2000
ORIGIN = (-360_000, 3_440_000 // CELL_M * CELL_M)  # north-west corner of tile 0_0, UTM 45N
LAYERS = [name for name in ENCODINGS if name != "ndvi"]
TILE_VERSION = 2
CHANGED_IN_VERSION_2 = ["population_density", "soil_infiltration"]


def free_memory_gb() -> float:
    class Status(ctypes.Structure):
        _fields_ = [("length", ctypes.c_ulong), ("load", ctypes.c_ulong)] + [
            (n, ctypes.c_ulonglong) for n in ("total", "free", "tp", "fp", "tv", "fv", "fe")]
    status = Status(length=ctypes.sizeof(Status))
    ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(status))
    return status.free / 1e9


def tile_bounds(col: int, row: int) -> tuple[float, float, float, float]:
    west, north = ORIGIN[0] + col * TILE_M, ORIGIN[1] - row * TILE_M
    return west, north - TILE_M, west + TILE_M, north


def nepal():
    import geopandas as gpd

    from app.data import config
    return gpd.read_file(config.LOCAL_NEPAL_BOUNDARY_PATH).to_crs(32645).geometry.union_all()


def list_tiles() -> list[str]:
    from shapely.geometry import box
    from shapely.prepared import prep
    shape = nepal()
    inside = prep(shape)
    west, south, east, north = shape.bounds
    columns = range(math.floor((west - ORIGIN[0]) / TILE_M), math.ceil((east - ORIGIN[0]) / TILE_M))
    rows = range(math.floor((ORIGIN[1] - north) / TILE_M), math.ceil((ORIGIN[1] - south) / TILE_M))
    return [f"{c}_{r}" for c in columns for r in rows if inside.intersects(box(*tile_bounds(c, r)))]


def start_worker(source: str, dem_name: str, min_free_gb: float) -> None:
    """Point the app's code at the local files and keep results in memory, not in its cache."""
    if os.name == "nt":
        below_normal = 0x4000
        ctypes.windll.kernel32.SetPriorityClass(ctypes.windll.kernel32.GetCurrentProcess(), below_normal)
    np.seterr(all="ignore")
    from app.data import (chirps, config, dem, density_raster, distance_raster, hydrology,
                          local_source, meteor_flood, osm, population, soil, worldcover)
    src = Path(source)
    dem.S3_DEM_URL_TEMPLATE = str(src / "dem" / dem.S3_DEM_URL_TEMPLATE.rsplit("/", 1)[1])
    worldcover.S3_WORLDCOVER_URL_TEMPLATE = str(
        src / "worldcover" / worldcover.S3_WORLDCOVER_URL_TEMPLATE.rsplit("/", 1)[1])
    config.LOCAL_POPULATION_DIR = src / "population"
    config.LOCAL_SOIL_DIR = src / "soil"
    config.LOCAL_CHIRPS_DIR = src / "chirps"
    config.LOCAL_METEOR_FLOOD_DIR = src / "meteor"
    # Read whole source pixels: a fraction of one shifts the layer, by a different amount in each tile.
    local_source.read_local_or_cloud.__defaults__ = (chirps._whole_pixel_window,)
    hydrology._OWN_PROCESS_MIN_CELLS = math.inf  # this already is its own process

    def remember(name, _aoi, compute, *, version=""):
        if name not in MEMORY:
            MEMORY[name] = compute()
        return MEMORY[name]

    for module in (chirps, dem, density_raster, distance_raster, hydrology, meteor_flood,
                   osm, population, soil, worldcover):
        module.cached_or_compute = remember
    global DEM_NAME, GEM15, NEPAL, MIN_FREE_GB
    DEM_NAME, GEM15, NEPAL, MIN_FREE_GB = dem_name, src / "gem15", nepal().buffer(500), min_free_gb


MEMORY: dict = {}
DEM_NAME = "gem15"
GEM15 = Path("gem15")
NEPAL = None
MIN_FREE_GB = 2.0


def area(bounds):
    """An app AOI with exactly these UTM bounds, instead of ones derived from degrees."""
    from rasterio.warp import transform_bounds

    from app.data.aoi import AOI

    class TileAOI(AOI):
        bounds_utm = bounds

    w, s, e, n = transform_bounds("EPSG:32645", "EPSG:4326", *bounds)
    return TileAOI(bbox_4326=(w - 0.003, s - 0.003, e + 0.003, n + 0.003))


def grown(bounds, margin):
    return bounds[0] - margin, bounds[1] - margin, bounds[2] + margin, bounds[3] + margin


def use_gem15(aoi) -> None:
    """Replace the tile's elevation with GEM-15, filling its gaps from GLO-30."""
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.fill import fillnodata
    from rasterio.vrt import WarpedVRT

    from app.data import dem
    glo = dem.get_dem(aoi)
    grid, missing = glo.grid, glo.nodata
    gem = np.full(glo.elevation_m.shape, np.nan, np.float32)
    west, south, east, north = (math.floor(v) for v in aoi.bbox_4326)
    for lat in range(south, north + 1):
        for lon in range(west, east + 1):
            path = GEM15 / f"w{lon}s{lat}.tif"
            if path.with_suffix(".none").exists():
                continue
            with rasterio.open(path) as source, WarpedVRT(
                source, crs=grid.crs, transform=grid.transform, width=grid.width, height=grid.height,
                resampling=Resampling.bilinear, dtype="float32", nodata=missing,
            ) as view:
                values = view.read(1)
            take = (values != missing) & np.isfinite(values) & np.isnan(gem)
            gem[take] = values[take]
    gap = np.isnan(gem)
    if gap.all():
        return
    # Carry the difference between the two models across each gap, so there is no step at its edge.
    difference = fillnodata(np.where(gap, 0, gem - glo.elevation_m).astype(np.float32),
                            mask=(~gap).astype(np.uint8), max_search_distance=300)
    elevation = np.where(gap, glo.elevation_m + difference, gem).astype(np.float32)
    slope = dem.compute_slope_degrees(elevation, grid.resolution_m, missing)
    MEMORY["dem"] = dem.DEMResult(elevation, slope, grid, missing, "gem15")


def far_distances(bounds, name) -> np.ndarray:
    """Distance over the tile on a 30 m grid that also sees features far outside it."""
    from app.data import distance_raster, grid, osm
    aoi = area(grown(bounds, FAR_MARGIN_M))
    if name == "dist_to_river":
        features = osm._read_local_fgb(osm._local_processed_path("waterways.fgb"), aoi)
    else:
        features = osm._read_local_fgb(osm._local_processed_path("roads.fgb"), aoi)
    distance = distance_raster.compute_distance_raster(features, grid.compute_aoi_grid(aoi.bounds_utm, CELL_M))
    edge = FAR_MARGIN_M // CELL_M
    tile = distance[edge:-edge, edge:-edge]
    # Nothing within 30 km: use the largest distance, not "no data".
    return np.where(tile == distance_raster.DISTANCE_RASTER_NODATA, FAR_MARGIN_M, tile)


def to_30m(values: np.ndarray, nodata, categorical: bool) -> np.ndarray:
    """The tile without its margin, 3 x 3 cells averaged into one; NaN where any is missing."""
    edge = MARGIN_M // 10
    v = values[edge:-edge, edge:-edge].astype(np.float32)
    if nodata is not None:
        v[v == np.float32(nodata)] = np.nan
    if categorical:
        return v[1::3, 1::3]
    return v.reshape(TILE_CELLS, 3, TILE_CELLS, 3).mean(axis=(1, 3))


def tile_version(path: Path) -> int:
    with np.load(path) as saved:
        return int(saved["version"]) if "version" in saved.files else 1


def build_tile(name: str, out: str, layers: list[str] = LAYERS) -> str:
    """Make a tile, or only some of its layers and keep the rest of the finished tile."""
    from rasterio.features import geometry_mask
    from rasterio.transform import from_origin

    from app.overlay.sources import _raw_layer_for_source
    while free_memory_gb() < MIN_FREE_GB:
        time.sleep(15)
    started = time.time()
    MEMORY.clear()
    bounds = tile_bounds(*map(int, name.split("_")))
    aoi = area(grown(bounds, MARGIN_M))
    path = Path(out) / f"{name}.npz"
    packed = {}
    if layers != LAYERS:
        with np.load(path) as saved:
            packed = {k: saved[k] for k in saved.files}
    elif DEM_NAME == "gem15":
        use_gem15(aoi)
    outside = geometry_mask([NEPAL], (TILE_CELLS, TILE_CELLS), from_origin(bounds[0], bounds[3], CELL_M, CELL_M))
    for layer in layers:
        values, _, nodata, _, _ = _raw_layer_for_source(aoi, layer)
        v = to_30m(values, nodata, layer == "worldcover_land_cover")
        if layer.startswith("dist_to_"):
            far = far_distances(bounds, layer)
            v = np.where(v < NEAR_LIMIT_M, v, far)
        codes, _ = pack(v, None, ENCODINGS[layer])
        codes[outside] = PACKED_NODATA[ENCODINGS[layer][0]]
        packed[layer] = codes
    MEMORY.clear()
    packed["version"] = np.array(TILE_VERSION)
    temporary = path.with_suffix(".tmp")
    with temporary.open("wb") as f:
        np.savez_compressed(f, **packed)
    temporary.replace(path)
    return f"{name} {time.time() - started:.0f}s"


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--source", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--workers", type=int, default=2)
    p.add_argument("--tiles", nargs="+")
    p.add_argument("--min-free-gb", type=float, default=2.0, help="wait for this much free memory before each tile")
    p.add_argument("--dem", choices=["glo30", "gem15"], default="gem15")
    p.add_argument("--update", action="store_true", help="only bring finished tiles up to TILE_VERSION")
    args = p.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    tiles = args.tiles or list_tiles()
    finished = [t for t in tiles if (args.out / f"{t}.npz").exists()]
    if args.update:
        todo = [t for t in finished if tile_version(args.out / f"{t}.npz") < TILE_VERSION]
    else:
        todo = sorted(set(tiles) - set(finished), key=tiles.index)
    layers = CHANGED_IN_VERSION_2 if args.update else LAYERS
    print(f"{len(tiles)} tiles, {len(todo)} to do", flush=True)
    failed = 0
    with ProcessPoolExecutor(args.workers, initializer=start_worker,
                             initargs=(str(args.source.resolve()), args.dem, args.min_free_gb)) as pool:
        jobs = {pool.submit(build_tile, t, str(args.out), layers): t for t in todo}
        for done, job in enumerate(as_completed(jobs), 1):
            try:
                message = job.result()
            except Exception:  # one bad tile must not stop the rest
                failed += 1
                message = f"{jobs[job]} FAILED\n{traceback.format_exc()}"
            print(f"{time.strftime('%Y-%m-%d %H:%M:%S')} {done}/{len(todo)} {message}", flush=True)
    print(f"FINISHED, {failed} failed", flush=True)
    sys.exit(bool(failed))


if __name__ == "__main__":
    main()
