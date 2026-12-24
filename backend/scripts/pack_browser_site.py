"""Turn the finished national tiles and the raw data into the browser version's static files.

  python pack_browser_site.py --tiles DIR --census CSV --out DIR [--only layers places floods buildings]
                              [--skip-events KEY ...] [--allow-missing] [--work DIR]

Each part can be run by itself, in any order. Finished layers, flood events and building
tiles are skipped unless their source is newer, so a stopped run can be started again.

  manifest.json                     the grid, its regions and every complete layer
  layers/<layer>/<region>.tif       packed codes; a region is a strip 8 tiles wide
  places/                           districts and basins, as the API returns them
  floods/                           recorded floods, as the API returns them
  buildings/<region>.json           buildings large enough to be a shelter
  buildings/points/<block>.bin      every building's centre point; points.json lists the blocks

--skip-events leaves an event out, and removes the files an earlier run made for it.

--census is the UN Population Fund's table of people per district (COD-PS, columns
ADM2_PCODE and T_TL). HRSL gets Nepal's total about right but not its districts: it puts
4.8 million people in Kathmandu instead of 2.2 million. So each district's population is
scaled to that table; where people live within a district is still HRSL's.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
import zlib
from dataclasses import dataclass
from pathlib import Path

import geopandas as gpd
import numpy as np
import pyogrio
import shapely
from pyproj import Transformer
from rasterio.features import rasterize
from rasterio.transform import from_origin
from shapely.geometry import Polygon, mapping, shape

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import build_national_layers as national  # noqa: E402
from build_national_layers import CELL_M, LAYERS, TILE_CELLS, TILE_M  # noqa: E402
from export_browser_layers import ENCODINGS, PACKED_NODATA, pack, write_layer  # noqa: E402

from app.data import attribution as credit  # noqa: E402
from app.data import config, validation_extent  # noqa: E402
from app.data.districts import list_districts  # noqa: E402
from app.data.grid import AOIGrid, rasterize_features  # noqa: E402

PARTS = ["layers", "places", "floods", "buildings"]
REGION_TILES = 8
MAX_FILE_BYTES = 95e6
MAX_TOTAL_BYTES = 950e6
MAX_EXTENT_BYTES = 5e6
SIMPLIFY_DEG = 0.0001  # about 10 m
UTM = "EPSG:32645"
BLOCK_CELLS = 256  # one file of building points; 7,680 m, so 13 bits hold a position in metres
BUILDING_SCAN = 2  # raise when scan_buildings returns something new

DEM_CREDIT = ("This dataset is produced by Google. GEM-15 v1.1, licensed CC BY 4.0. "
              "Gaps filled from " + credit.DEM_ATTRIBUTION)
LAYER_CREDITS = {
    "dem_elevation": DEM_CREDIT, "dem_slope": DEM_CREDIT, "twi": DEM_CREDIT, "hand": DEM_CREDIT,
    "drainage_density": DEM_CREDIT,
    "dist_to_river": credit.OSM_ATTRIBUTION, "dist_to_road": credit.OSM_ATTRIBUTION,
    "building_density": credit.OSM_ATTRIBUTION,
    "population_density": credit.POPULATION_ATTRIBUTION + (
        " Scaled in each district to the 2023 population projection of the UN Population Fund (UNFPA, COD-PS),"
        " licensed CC BY 3.0 IGO. https://data.humdata.org/dataset/cod-ps-npl"),
    "worldcover_land_cover": credit.WORLDCOVER_ATTRIBUTION,
    "soil_infiltration": credit.SOIL_ATTRIBUTION,
    "precipitation_chirps": credit.CHIRPS_ATTRIBUTION,
    "flood_hazard_meteor": credit.METEOR_FLOOD_ATTRIBUTION,
}


@dataclass(frozen=True)
class Region:
    """A strip of tiles. col and row count 30 m cells from the national origin."""
    id: str
    col: int
    row: int
    width: int
    height: int
    tiles: tuple[str, ...]
    origin_x: int
    origin_y: int
    crs: str = UTM

    @property
    def transform(self):
        return from_origin(self.origin_x, self.origin_y, CELL_M, CELL_M)

    def window(self, tile: str) -> tuple[slice, slice]:
        """Where a tile sits in this region's array."""
        west, _, _, north = national.tile_bounds(*map(int, tile.split("_")))
        col, row = (west - self.origin_x) // CELL_M, (self.origin_y - north) // CELL_M
        return slice(row, row + TILE_CELLS), slice(col, col + TILE_CELLS)


def make_regions(tiles: list[str]) -> tuple[dict, list[Region]]:
    """The national grid and its regions. Depends only on which tiles Nepal needs."""
    places = {t: tuple(map(int, t.split("_"))) for t in tiles}
    first_col, first_row = (min(p[i] for p in places.values()) for i in (0, 1))
    last_col, last_row = (max(p[i] for p in places.values()) for i in (0, 1))
    west, _, _, north = national.tile_bounds(first_col, first_row)
    grid = {"crs": UTM, "resolution": CELL_M, "origin": [west, north],
            "width": (last_col - first_col + 1) * TILE_CELLS, "height": (last_row - first_row + 1) * TILE_CELLS}
    regions = []
    for start in range(first_col, last_col + 1, REGION_TILES):
        inside = {t: p for t, p in places.items() if start <= p[0] < start + REGION_TILES}
        if not inside:
            continue
        c0, c1 = min(p[0] for p in inside.values()), max(p[0] for p in inside.values())
        r0, r1 = min(p[1] for p in inside.values()), max(p[1] for p in inside.values())
        x, _, _, y = national.tile_bounds(c0, r0)
        regions.append(Region(
            f"r{len(regions)}", (c0 - first_col) * TILE_CELLS, (r0 - first_row) * TILE_CELLS,
            (c1 - c0 + 1) * TILE_CELLS, (r1 - r0 + 1) * TILE_CELLS, tuple(inside), x, y))
    return grid, regions


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def is_fresh(path: Path, sources) -> bool:
    return path.exists() and all(path.stat().st_mtime > Path(s).stat().st_mtime for s in sources)


def save_region(path: Path, codes: np.ndarray, region: Region, nodata: int) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".tmp")
    write_layer(temporary, codes, region, nodata)
    temporary.replace(path)


def write_manifest(out: Path, grid: dict, regions: list[Region]) -> None:
    """Lists the layers that have a file for every region, whichever run made them."""
    known = [(name, ENCODINGS[name], LAYER_CREDITS[name], "criteria") for name in LAYERS]
    flag = ("uint8", "linear", 1.0, 0.0)
    known += [(f"observed_{key}", flag, meta["attribution"], "observed")
              for key, meta in config.VALIDATION_EVENTS.items()]
    known.append(("building_count", flag, credit.OSM_ATTRIBUTION, "extra"))
    layers = [
        {"id": name, "dtype": dtype, "kind": kind, "scale": scale, "offset": offset,
         "nodata": PACKED_NODATA[dtype], "attribution": text, "group": group}
        for name, (dtype, kind, scale, offset), text, group in known
        if all((out / "layers" / name / f"{r.id}.tif").exists() for r in regions)]
    files = [out / "layers" / layer["id"] / f"{r.id}.tif" for layer in layers for r in regions]
    write_json(out / "manifest.json", {
        # Part of every layer's address, so that a visitor's cache never mixes two versions of a file.
        "built": max((int(f.stat().st_mtime) for f in files), default=0),
        "version": 1, "dem": "gem15", "grid": grid,
        "regions": [{k: getattr(r, k) for k in ("id", "col", "row", "width", "height")} for r in regions],
        "layers": layers})
    print(f"manifest: {len(layers)} of {len(known)} layers", flush=True)


def check_tiles(tiles_dir: Path, regions: list[Region], allow_missing: bool) -> None:
    """Stop before packing a country with holes in it, or tiles in an outdated encoding."""
    names = [t for r in regions for t in r.tiles]
    missing = [t for t in names if not (tiles_dir / f"{t}.npz").exists()]
    if missing and not allow_missing:
        sys.exit(f"{len(missing)} tiles are missing: {' '.join(missing[:20])}. Build them, or use --allow-missing.")
    old = [t for t in names if t not in set(missing)
           and national.tile_version(tiles_dir / f"{t}.npz") != national.TILE_VERSION]
    if old:
        sys.exit(f"{len(old)} tiles are outdated: {' '.join(old[:20])}. Run build_national_layers.py --update.")


class CensusScale:
    """Scales each district's packed population to its total in the census table."""

    def __init__(self, tiles_dir: Path, tiles: list[str], districts: gpd.GeoDataFrame, census: dict[str, float]):
        utm = districts.to_crs(UTM).reset_index(drop=True)
        if missing := sorted(set(utm["adm2_pcode"]) - set(census)):
            sys.exit(f"The census table has no population for {' '.join(missing)}.")
        # Cells just outside the border take the scale of the district next to them.
        self.shapes = [(g.simplify(CELL_M).buffer(600), i) for i, g in enumerate(utm.geometry, 1)]
        self.shapes += [(g, i) for i, g in enumerate(utm.geometry, 1)]
        self.exact = self.shapes[len(utm):]
        self.factors = np.ones(len(utm) + 1)
        people = np.zeros(len(utm) + 1)
        for tile in tiles:
            with np.load(tiles_dir / f"{tile}.npz") as saved:
                density = self.decode(saved["population_density"])
            people += np.bincount(self.districts_of(tile, self.exact).ravel(),
                                  np.nan_to_num(density).ravel() * CELL_M ** 2 / 1e6, len(people))
        found = people[1:] > 0
        self.factors[1:][found] = np.array([census[p] for p in utm["adm2_pcode"]])[found] / people[1:][found]

    @staticmethod
    def decode(codes: np.ndarray) -> np.ndarray:
        dtype, _, scale, _ = ENCODINGS["population_density"]
        return np.where(codes == PACKED_NODATA[dtype], np.nan, (codes / scale) ** 2)

    @staticmethod
    def districts_of(tile: str, shapes) -> np.ndarray:
        west, south, east, north = national.tile_bounds(*map(int, tile.split("_")))
        # Cut to the tile first: drawing every whole district for every tile takes many minutes.
        near = [(cut, i) for g, i in shapes if not (cut := shapely.clip_by_rect(g, west, south, east, north)).is_empty]
        if not near:
            return np.zeros((TILE_CELLS, TILE_CELLS), "uint8")
        return rasterize(near, (TILE_CELLS, TILE_CELLS), transform=from_origin(west, north, CELL_M, CELL_M),
                         dtype="uint8")

    def apply(self, tile: str, codes: np.ndarray) -> np.ndarray:
        density = self.decode(codes) * self.factors[self.districts_of(tile, self.shapes)]
        scaled, capped = pack(density, None, ENCODINGS["population_density"])
        if capped:
            print(f"  {tile}: population capped in {capped} cells", flush=True)
        return scaled


def read_census(path: Path) -> dict[str, float]:
    with path.open(encoding="utf-8-sig", newline="") as f:
        return {row["ADM2_PCODE"]: float(row["T_TL"]) for row in csv.DictReader(f)}


def pack_layers(tiles_dir: Path, out: Path, regions: list[Region], population: CensusScale | None = None) -> None:
    for region in regions:
        started = time.time()
        found = [t for t in region.tiles if (tiles_dir / f"{t}.npz").exists()]
        missing = sorted(set(region.tiles) - set(found))
        print(f"{region.id}: {len(found)} tiles, {len(missing)} missing {' '.join(missing)}", flush=True)
        for name in LAYERS:
            path = out / "layers" / name / f"{region.id}.tif"
            if is_fresh(path, [tiles_dir / f"{t}.npz" for t in found]):
                continue
            dtype = ENCODINGS[name][0]
            codes = np.full((region.height, region.width), PACKED_NODATA[dtype], dtype)
            for tile in found:
                with np.load(tiles_dir / f"{tile}.npz") as saved:
                    values = saved[name]
                if population and name == "population_density":
                    values = population.apply(tile, values)
                codes[region.window(tile)] = values
            save_region(path, codes, region, PACKED_NODATA[dtype])
            os.utime(path, (started, started))  # a tile finished since then counts as newer
            print(f"  {name}: {path.stat().st_size / 1e6:.2f} MB", flush=True)


def tidy(geometry: dict) -> dict:
    """The outline simplified by about 10 m, with 6 decimals (0.1 m) instead of 15."""
    simple = shapely.set_precision(shape(geometry).simplify(SIMPLIFY_DEG), 1e-6)
    return rounded(mapping(simple), 6)


def rounded(geometry: dict, decimals: int) -> dict:
    def walk(c):
        return [walk(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(x, decimals) for x in c]
    return {"type": geometry["type"], "coordinates": walk(geometry["coordinates"])}


def pack_places(out: Path) -> None:
    from app.basins.router import get_basin_aoi, list_basins
    from app.districts.router import get_district_aoi, list_all_districts

    def save(path: Path, response) -> None:
        value = response.model_dump(mode="json")
        for item in value.get("features", [value]):
            key = "geometry" if "geometry" in item else "polygon"
            item[key] = tidy(item[key])
        write_json(path, value)

    places = out / "places"
    districts = list_all_districts()
    save(places / "districts.json", districts)
    for feature in districts.features:
        pcode = feature.properties.pcode
        save(places / "districts" / f"{pcode}.json", get_district_aoi(pcode))
    print(f"districts: {len(districts.features)}", flush=True)
    for level in (8, 9):
        basins = list_basins(level=level)
        save(places / f"basins_{level}.json", basins)
        for feature in basins.features:
            hybas_id = feature.properties.hybas_id
            save(places / "basins" / str(level) / f"{hybas_id}.json", get_basin_aoi(hybas_id, level=level))
        print(f"level {level} basins: {len(basins.features)}", flush=True)


def fill_small_holes(polygon, min_m2: float):
    if not polygon.interiors:
        return polygon
    return Polygon(polygon.exterior, [h for h in polygon.interiors if Polygon(h).area >= min_m2])


def compact_extent(geometry: gpd.GeoSeries, max_bytes: float) -> dict:
    """A smaller drawing of a very detailed event: only what touches Nepal, simplified by about
    20 m. If that is still too much, by about 60 m without small holes, and only the largest
    areas that fit. The mask layer keeps everything."""
    polygons = geometry.to_crs(UTM).explode(ignore_index=True)
    nepal = national.nepal()
    shapely.prepare(nepal)
    near = shapely.intersects(nepal, polygons.values)
    polygons = polygons[near].reset_index(drop=True)
    area = polygons.area.to_numpy()
    order = np.argsort(-area, kind="stable")
    for tolerance, hole in ((20, 0), (60, 3000)):
        simple = gpd.GeoSeries([fill_small_holes(p, hole) for p in polygons], crs=UTM).simplify(tolerance)
        # A corner takes about 20 characters with 5 decimals (1 m).
        sizes = shapely.get_num_coordinates(simple.values)[order] * 20 + 4
        keep = order[np.cumsum(sizes) < max_bytes * 0.98]
        if len(keep) == len(order):
            break
    print(f"  drawn at {tolerance} m: {len(keep)} of {len(order)} areas in Nepal, "
          f"{area[keep].sum() / area.sum():.0%} of their surface; {(~near).sum()} areas outside Nepal left out",
          flush=True)
    shown = rounded(mapping(shapely.multipolygons(simple.iloc[keep].to_crs(4326).values)), 5)
    return {"type": "FeatureCollection", "features": [
        {"id": "0", "type": "Feature", "properties": {}, "geometry": shown}]}


def flood_tile(features: gpd.GeoDataFrame, bounds) -> np.ndarray:
    """1 in every 30 m cell where most of its nine 10 m cells were flooded, which keeps the flooded
    area right. Recorded incidents are single points, so there any one cell is enough."""
    grid = AOIGrid(UTM, 10.0, bounds[0], bounds[3], TILE_CELLS * 3, TILE_CELLS * 3)
    fine = rasterize_features(features, grid, all_touched=False)
    if fine is None:
        return np.zeros((TILE_CELLS, TILE_CELLS), np.uint8)
    needed = 1 if features.geom_type.str.contains("Point").any() else 5
    return (fine.reshape(TILE_CELLS, 3, TILE_CELLS, 3).sum(axis=(1, 3)) >= needed).astype(np.uint8)


def remove_event(out: Path, key: str) -> None:
    (out / "floods" / f"{key}.geojson").unlink(missing_ok=True)
    for path in (out / "layers" / f"observed_{key}").glob("r*.tif"):
        path.unlink()


def pack_floods(out: Path, regions: list[Region], skip: list[str]) -> None:
    for key in config.VALIDATION_EVENTS:
        if key in skip:
            remove_event(out, key)
            print(f"{key}: skipped", flush=True)
            continue
        _, paths = validation_extent._event_files(key)
        drawing = out / "floods" / f"{key}.geojson"
        masks = [out / "layers" / f"observed_{key}" / f"{r.id}.tif" for r in regions]
        if all(is_fresh(p, paths) for p in [drawing, *masks]):
            continue
        features = validation_extent._read_and_merge(paths, "EPSG:4326")
        # The app's own version of a huge event would not fit in memory, so look before asking for it.
        simple = features.geometry.simplify(validation_extent.EXTENT_DISPLAY_SIMPLIFY_TOLERANCE_DEG)
        if shapely.get_num_coordinates(simple.values).sum() * 38 < MAX_EXTENT_BYTES:
            write_json(drawing, validation_extent.get_validation_extent_geojson(key))
        if not is_fresh(drawing, paths) or drawing.stat().st_size > MAX_EXTENT_BYTES:
            write_json(drawing, compact_extent(features.geometry, MAX_EXTENT_BYTES))
        del simple, features
        features = validation_extent._read_and_merge(paths, UTM)
        cells = 0
        for region, path in zip(regions, masks):
            codes = np.zeros((region.height, region.width), np.uint8)
            for tile in region.tiles:
                bounds = national.tile_bounds(*map(int, tile.split("_")))
                near = features.sindex.intersection(bounds)
                if len(near):
                    codes[region.window(tile)] = flood_tile(features.iloc[np.sort(near)], bounds)
            cells += int(codes.sum())
            save_region(path, codes, region, PACKED_NODATA["uint8"])
        print(f"{key}: {drawing.stat().st_size / 1e6:.2f} MB drawing, {cells} cells flooded "
              f"({cells * CELL_M ** 2 / 1e6:.1f} km2)", flush=True)
    events = [{"key": key, "label": meta["label"], "attribution": meta["attribution"]}
              for key, meta in config.VALIDATION_EVENTS.items() if (out / "floods" / f"{key}.geojson").exists()]
    write_json(out / "floods" / "events.json", events)


def scan_buildings(source: Path, tile: str, nepal) -> dict:
    """Buildings whose representative point is in this tile: a count per cell, all points, and the large ones."""
    from rasterio.warp import transform_bounds
    west, south, east, north = bounds = national.tile_bounds(*map(int, tile.split("_")))
    wkb = pyogrio.raw.read(source, bbox=transform_bounds(UTM, "EPSG:4326", *bounds))[2]
    to_utm = Transformer.from_crs("EPSG:4326", UTM, always_xy=True)
    shapes = shapely.transform(shapely.from_wkb(wkb), to_utm.transform, interleaved=False)
    points = shapely.point_on_surface(shapes)
    x, y = shapely.get_x(points), shapely.get_y(points)
    inside = (x >= west) & (x < east) & (y > south) & (y <= north)
    x, y, area = x[inside], y[inside], shapely.area(shapes[inside])
    counts = np.zeros((TILE_CELLS, TILE_CELLS), np.int32)
    np.add.at(counts, (((north - y) // CELL_M).astype(int), ((x - west) // CELL_M).astype(int)), 1)
    large = area >= config.SHELTER_MIN_FOOTPRINT_AREA_M2
    large[large] = shapely.contains_xy(nepal, x[large], y[large])
    lon, lat = to_utm.transform(x[large], y[large], direction="INVERSE")
    return {"counts": np.minimum(counts, 254).astype(np.uint8), "total": np.array(inside.sum()),
            # Whole metres from the tile's north-west corner, and the footprint's side in half metres.
            "x": np.floor(x - west).astype(np.uint16), "y": np.floor(north - y).astype(np.uint16),
            "side": np.clip(np.round(2 * np.sqrt(area)), 1, 255).astype(np.uint8),
            "lon": np.round(lon, 5), "lat": np.round(lat, 5), "area": np.round(area[large]).astype(np.int64)}


def spread_bits(values: np.ndarray) -> np.ndarray:
    v = values.astype(np.uint32)
    for shift, mask in ((8, 0x00FF00FF), (4, 0x0F0F0F0F), (2, 0x33333333), (1, 0x55555555)):
        v = (v | (v << np.uint32(shift))) & np.uint32(mask)
    return v


def encode_points(x: np.ndarray, y: np.ndarray, side: np.ndarray) -> bytes:
    """One block of points. frontend/src/browser/buildings.js explains and reads the format."""
    codes = spread_bits(x) | (spread_bits(y) << np.uint32(1))
    order = np.lexsort((side, codes))
    steps = np.diff(codes[order], prepend=np.uint32(0)).astype("<u4")
    planes = steps.view(np.uint8).reshape(-1, 4).T.tobytes()
    return zlib.compress(planes + side[order].tobytes(), 9)


def write_points(folder: Path, col: int, row: int, found) -> list[str]:
    """Write a tile's points in blocks. col and row are the tile's first cell in the national grid."""
    span = BLOCK_CELLS * CELL_M
    names = []
    for down in range(TILE_CELLS // BLOCK_CELLS):
        for across in range(TILE_CELLS // BLOCK_CELLS):
            here = (found["x"] // span == across) & (found["y"] // span == down)
            if here.any():
                names.append(f"{col // BLOCK_CELLS + across}_{row // BLOCK_CELLS + down}")
                (folder / f"{names[-1]}.bin").write_bytes(
                    encode_points(found["x"][here] % span, found["y"][here] % span, found["side"][here]))
    return names


def pack_buildings(out: Path, work: Path, regions: list[Region]) -> None:
    source = config.LOCAL_OSM_PROCESSED_DIR / "buildings.fgb"
    nepal = national.nepal()
    shapely.prepare(nepal)
    work.mkdir(parents=True, exist_ok=True)
    points = out / "buildings" / "points"
    points.mkdir(parents=True, exist_ok=True)
    blocks = []
    total = listed = capped = 0
    for region in regions:
        started = time.time()
        codes = np.zeros((region.height, region.width), np.uint8)
        columns = {"lon": [], "lat": [], "area": []}
        for tile in region.tiles:
            saved = work / f"{tile}_{BUILDING_SCAN}.npz"
            if not is_fresh(saved, [source]):
                temporary = saved.with_suffix(".tmp")
                with temporary.open("wb") as f:
                    np.savez_compressed(f, **scan_buildings(source, tile, nepal))
                temporary.replace(saved)
            with np.load(saved) as found:
                rows, cols = region.window(tile)
                codes[rows, cols] = found["counts"]
                blocks += write_points(points, region.col + cols.start, region.row + rows.start, found)
                total += int(found["total"])
                for name, values in columns.items():
                    values += found[name].tolist()
        capped += int((codes == 254).sum())
        listed += len(columns["area"])
        save_region(out / "layers" / "building_count" / f"{region.id}.tif", codes, region, PACKED_NODATA["uint8"])
        write_json(out / "buildings" / f"{region.id}.json", columns)
        print(f"{region.id}: {len(columns['area'])} large buildings, {time.time() - started:.0f}s", flush=True)
    for old in points.glob("*.bin"):
        if old.stem not in set(blocks):
            old.unlink()
    write_json(out / "buildings" / "points.json", {"block_cells": BLOCK_CELLS, "blocks": blocks})
    print(f"buildings: {total} counted, {listed} of at least {config.SHELTER_MIN_FOOTPRINT_AREA_M2:g} m2, "
          f"{capped} cells at the cap", flush=True)


def check_sizes(out: Path) -> bool:
    """Print the sizes. False if the site would not fit on GitHub Pages."""
    files = {p: p.stat().st_size for p in out.rglob("*") if p.is_file()}
    for part in [p for p in sorted(out.iterdir()) if p.is_dir()]:
        inside = [size for p, size in files.items() if part in p.parents]
        print(f"{part.name}: {sum(inside) / 1e6:.1f} MB in {len(inside)} files")
    largest = max(files, key=files.get)
    total = sum(files.values())
    print(f"total: {total / 1e6:.1f} MB, largest: {largest.relative_to(out)} {files[largest] / 1e6:.1f} MB")
    too_large = [p for p, size in files.items() if size > MAX_FILE_BYTES]
    for path in too_large:
        print(f"TOO LARGE: {path.relative_to(out)}")
    if total > MAX_TOTAL_BYTES:
        print("TOO LARGE: the whole site")
    return not too_large and total <= MAX_TOTAL_BYTES


def main() -> None:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--tiles", type=Path, help="finished national tiles, for the layers part")
    p.add_argument("--census", type=Path, help="people per district, for the layers part")
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--only", nargs="+", choices=PARTS, default=PARTS)
    p.add_argument("--skip-events", nargs="+", default=[], choices=list(config.VALIDATION_EVENTS), metavar="KEY")
    p.add_argument("--allow-missing", action="store_true", help="pack the layers even if tiles are missing")
    p.add_argument("--work", type=Path, help="unfinished work, not for publishing (default: OUT_work)")
    args = p.parse_args()
    if "layers" in args.only and not (args.tiles and args.tiles.is_dir()):
        p.error("the layers part needs --tiles, a folder that exists")
    if "layers" in args.only and not (args.census and args.census.is_file()):
        p.error("the layers part needs --census, a file that exists")
    out = args.out.resolve()
    work = (args.work or out.with_name(out.name + "_work")).resolve()
    if work == out or out in work.parents:
        p.error("--work must be outside --out")
    out.mkdir(parents=True, exist_ok=True)
    config.PROCESSED_CACHE_DIR = work / "cache"  # never the app's own data folder

    grid, regions = make_regions(national.list_tiles())
    if "layers" in args.only:
        check_tiles(args.tiles, regions, args.allow_missing)
        made = [t for r in regions for t in r.tiles if (args.tiles / f"{t}.npz").exists()]
        pack_layers(args.tiles, out, regions, CensusScale(args.tiles, made, list_districts(), read_census(args.census)))
    if "places" in args.only:
        pack_places(out)
    if "floods" in args.only:
        pack_floods(out, regions, args.skip_events)
    if "buildings" in args.only:
        pack_buildings(out, work / "buildings", regions)
    write_manifest(out, grid, regions)
    sys.exit(not check_sizes(out))


if __name__ == "__main__":
    main()
