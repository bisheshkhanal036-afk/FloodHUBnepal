"""The static site made for the browser version, on a small invented country."""
import importlib.util
import json
import sys
import zlib
from pathlib import Path

import geopandas as gpd
import numpy as np
import pytest
import rasterio
from shapely.geometry import Point, box

from app.data import config

_spec = importlib.util.spec_from_file_location(
    "pack_browser_site", Path(__file__).parents[1] / "scripts" / "pack_browser_site.py")
site = importlib.util.module_from_spec(_spec)
sys.modules["pack_browser_site"] = site
_spec.loader.exec_module(site)

# Two strips: columns 40-47 and 48. Tile 41_21 is needed but never made.
TILES = ["40_20", "41_21", "48_22"]
WEST, _, _, NORTH = site.national.tile_bounds(40, 20)
CELL = site.CELL_M


def cell_box(col, row, width, height):
    """A rectangle given in 30 m cells from the national corner."""
    return box(WEST + col * CELL, NORTH - (row + height) * CELL, WEST + (col + width) * CELL, NORTH - row * CELL)


def read(path):
    with rasterio.open(path) as src:
        return src.read(1), src.profile, src.transform


@pytest.fixture
def regions():
    return site.make_regions(TILES)[1]


def test_regions_cover_only_the_tiles_they_hold():
    grid, regions = site.make_regions(TILES)
    assert grid == {"crs": "EPSG:32645", "resolution": 30, "origin": [WEST, NORTH],
                    "width": 9 * 512, "height": 3 * 512}
    assert [(r.id, r.col, r.row, r.width, r.height) for r in regions] == [
        ("r0", 0, 0, 1024, 1024), ("r1", 8 * 512, 2 * 512, 512, 512)]


def test_layers_and_manifest(tmp_path, regions, capsys):
    tiles, out = tmp_path / "tiles", tmp_path / "out"
    tiles.mkdir()
    rng = np.random.default_rng(1)
    made = {}
    for tile in ("40_20", "48_22"):
        made[tile] = {name: rng.integers(0, 200, (512, 512)).astype(site.ENCODINGS[name][0]) for name in site.LAYERS}
        np.savez_compressed(tiles / f"{tile}.npz", **made[tile])
    site.pack_layers(tiles, out, regions)
    assert "1 missing 41_21" in capsys.readouterr().out

    for name in site.LAYERS:
        codes, profile, transform = read(out / "layers" / name / "r0.tif")
        empty = site.PACKED_NODATA[site.ENCODINGS[name][0]]
        assert (codes[:512, :512] == made["40_20"][name]).all()
        assert (codes[512:] == empty).all() and (codes[:, 512:] == empty).all()
        assert (profile["dtype"], profile["nodata"], profile["compress"]) == (site.ENCODINGS[name][0], empty, "deflate")
        assert profile["blockxsize"] == profile["blockysize"] == 256
        assert (transform.c, transform.f, transform.a) == (WEST, NORTH, 30)
    codes, _, transform = read(out / "layers" / "hand" / "r1.tif")
    assert (codes == made["48_22"]["hand"]).all()
    assert transform.c == WEST + 8 * 512 * 30

    # A tile finished later is picked up by the next run.
    np.savez_compressed(tiles / "41_21.npz", **made["48_22"])
    site.pack_layers(tiles, out, regions)
    assert (read(out / "layers" / "hand" / "r0.tif")[0][512:, 512:] == made["48_22"]["hand"]).all()

    (out / "layers" / "hand" / "r1.tif").unlink()
    site.write_manifest(out, *site.make_regions(TILES))
    manifest = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
    listed = {layer["id"]: layer for layer in manifest["layers"]}
    assert set(listed) == set(site.LAYERS) - {"hand"}  # an incomplete layer is left out
    assert listed["dem_elevation"]["scale"] == 0.5 and listed["dem_elevation"]["nodata"] == 65535
    for name in ("dem_elevation", "dem_slope", "twi", "drainage_density"):
        assert "GEM-15 v1.1, licensed CC BY 4.0." in listed[name]["attribution"]
        assert site.credit.DEM_ATTRIBUTION in listed[name]["attribution"]


@pytest.fixture
def event(tmp_path, monkeypatch):
    # One rectangle crossing from tile 40_20 into 41_20 (not needed) and 40_21 (not needed),
    # and one that covers a single 10 m cell of tile 40_20.
    small = box(WEST + 3000, NORTH - 3010, WEST + 3010, NORTH - 3000)
    shapes = gpd.GeoDataFrame(geometry=[cell_box(500, 10, 40, 5), small], crs="EPSG:32645")
    shapes.to_file(tmp_path / "flood.shp")
    monkeypatch.setattr(config, "LOCAL_VALIDATION_EXTENTS_DIR", tmp_path)
    monkeypatch.setattr(config, "PROCESSED_CACHE_DIR", tmp_path / "cache")
    monkeypatch.setattr(config, "VALIDATION_EVENTS", {
        "test_event": {"label": "Test", "path": "flood.shp", "attribution": "Somebody"}})
    site.validation_extent.get_validation_extent_geojson.cache_clear()
    yield "test_event"
    site.validation_extent.get_validation_extent_geojson.cache_clear()


def test_flood_cell_is_set_if_most_of_its_10m_cells_are(tmp_path, regions, event):
    out = tmp_path / "out"
    site.pack_floods(out, regions, [])
    codes, profile, _ = read(out / "layers" / "observed_test_event" / "r0.tif")
    assert codes[10:15, 500:512].all()
    assert codes.sum() == 5 * 12  # one 10 m cell is not enough
    assert profile["nodata"] == 255
    assert not read(out / "layers" / "observed_test_event" / "r1.tif")[0].any()
    drawn = json.loads((out / "floods" / "test_event.geojson").read_text(encoding="utf-8"))
    assert len(drawn["features"]) == 2
    assert json.loads((out / "floods" / "events.json").read_text(encoding="utf-8")) == [
        {"key": "test_event", "label": "Test", "attribution": "Somebody"}]


def test_a_recorded_point_always_marks_its_cell(tmp_path, regions, event):
    point = Point(WEST + 3005, NORTH - 3005)
    gpd.GeoDataFrame(geometry=[point], crs="EPSG:32645").to_file(tmp_path / "flood.shp")
    out = tmp_path / "out"
    site.pack_floods(out, regions, [])
    codes = read(out / "layers" / "observed_test_event" / "r0.tif")[0]
    assert codes.sum() == 1 and codes[100, 100] == 1


def test_skipping_an_event_removes_what_was_made_for_it(tmp_path, regions, event):
    out = tmp_path / "out"
    site.pack_floods(out, regions, [])
    site.pack_floods(out, regions, [event])
    assert not (out / "floods" / "test_event.geojson").exists()
    assert not list((out / "layers").rglob("*.tif"))
    assert json.loads((out / "floods" / "events.json").read_text(encoding="utf-8")) == []


def test_buildings_are_counted_once_and_large_ones_listed(tmp_path, regions, monkeypatch):
    def building(x, y, size):
        return box(x - size / 2, y - size / 2, x + size / 2, y + size / 2)
    edge = WEST + 512 * CELL
    shapes = [
        building(WEST + 1005, NORTH - 1005, 10), building(WEST + 1006, NORTH - 1008, 8),  # same cell
        building(WEST + 5000, NORTH - 5000, 20),  # large
        building(WEST + 6000, NORTH - 200, 20),  # large but outside the country
        building(edge - 1, NORTH - 2000, 10),  # crosses into the next tile
    ]
    buildings = gpd.GeoDataFrame(geometry=shapes, crs=32645).to_crs(4326)
    buildings.to_file(tmp_path / "buildings.fgb", driver="FlatGeobuf")
    monkeypatch.setattr(config, "LOCAL_OSM_PROCESSED_DIR", tmp_path)
    monkeypatch.setattr(site.national, "nepal", lambda: box(WEST, NORTH - 90_000, WEST + 200_000, NORTH - 500))
    out = tmp_path / "out"
    site.pack_buildings(out, tmp_path / "work", regions)
    codes = read(out / "layers" / "building_count" / "r0.tif")[0]
    assert codes[33, 33] == 2 and codes[66, 511] == 1 and codes.sum() == 5
    index = json.loads((out / "buildings" / "points.json").read_text(encoding="utf-8"))
    assert index == {"block_cells": 256, "blocks": ["0_0", "1_0"]}
    data = zlib.decompress((out / "buildings" / "points" / "0_0.bin").read_bytes())
    n = len(data) // 5
    steps = np.frombuffer(data[:4 * n], np.uint8).reshape(4, n).T.copy().view("<u4").ravel()
    where = {(int(x), int(y)) for x in range(1003, 1008) for y in range(1003, 1010)
             if site.spread_bits(np.array([x]))[0] | site.spread_bits(np.array([y]))[0] << np.uint32(1) in np.cumsum(steps)}
    assert n == 4 and len(where) == 2 and sorted(data[4 * n:]) == [16, 20, 40, 40]  # sides in half metres
    listed = json.loads((out / "buildings" / "r0.json").read_text(encoding="utf-8"))
    assert listed["area"] == [400] and len(listed["lon"]) == len(listed["lat"]) == 1
    back = gpd.GeoSeries([Point(listed["lon"][0], listed["lat"][0])], crs=4326).to_crs(32645).iloc[0]
    assert back.distance(Point(WEST + 5000, NORTH - 5000)) < 1


def test_compact_extent_keeps_the_largest_areas_in_nepal(monkeypatch):
    shapes = [cell_box(30 * i, 0, 10 + i % 3, 10) for i in range(50)] + [cell_box(5000, 0, 20, 20)]
    monkeypatch.setattr(site.national, "nepal", lambda: cell_box(0, 0, 2000, 10))
    geometry = gpd.GeoSeries(shapes, crs=32645).to_crs(4326)
    result = site.compact_extent(geometry, 1700)
    assert len(json.dumps(result, separators=(",", ":"))) < 2000
    drawn = result["features"][0]["geometry"]
    area = gpd.GeoSeries([site.shape(drawn)], crs=4326).to_crs(32645)
    assert len(drawn["coordinates"]) == 16  # as many of the 12-cell wide ones as fit
    assert area.area.iloc[0] == pytest.approx(16 * 120 * 900, rel=0.02)


def test_sizes_over_the_limit_fail(tmp_path, monkeypatch):
    (tmp_path / "places").mkdir()
    (tmp_path / "places" / "a.json").write_text("x" * 100)
    assert site.check_sizes(tmp_path)
    monkeypatch.setattr(site, "MAX_FILE_BYTES", 99)
    assert not site.check_sizes(tmp_path)
    monkeypatch.setattr(site, "MAX_FILE_BYTES", 1000)
    monkeypatch.setattr(site, "MAX_TOTAL_BYTES", 99)
    assert not site.check_sizes(tmp_path)


def test_missing_or_outdated_tiles_stop_the_packing(tmp_path, regions):
    for tile in ("40_20", "48_22"):
        np.savez(tmp_path / f"{tile}.npz", version=np.array(site.national.TILE_VERSION))
    with pytest.raises(SystemExit, match="1 tiles are missing: 41_21"):
        site.check_tiles(tmp_path, regions, allow_missing=False)
    site.check_tiles(tmp_path, regions, allow_missing=True)

    np.savez(tmp_path / "48_22.npz", hand=np.zeros(1))  # as made before tiles had a version
    with pytest.raises(SystemExit, match="1 tiles are outdated: 48_22"):
        site.check_tiles(tmp_path, regions, allow_missing=True)


def test_population_encoding_holds_the_densest_places():
    density = np.array([0.0, 3.0, 64_516.0, 400_000.0])
    encoding = site.ENCODINGS["population_density"]
    codes, capped = site.national.pack(density, None, encoding)
    assert capped == 0
    assert (codes / encoding[2]) ** 2 == pytest.approx(density, rel=0.01)


def test_population_is_scaled_to_each_districts_census_total(tmp_path):
    encoding = site.ENCODINGS["population_density"]
    codes, _ = site.national.pack(np.full((512, 512), 1000.0), None, encoding)
    np.savez(tmp_path / "40_20.npz", population_density=codes)
    districts = gpd.GeoDataFrame({"adm2_pcode": ["A", "B"]}, crs="EPSG:32645",
                                 geometry=[cell_box(0, 0, 256, 500), cell_box(256, 0, 256, 500)])
    scale = site.CensusScale(tmp_path, ["40_20"], districts, {"A": 50_000.0, "B": 400_000.0})
    people = site.CensusScale.decode(scale.apply("40_20", codes)) * 0.0009
    assert people[:500, :256].sum() == pytest.approx(50_000, rel=0.005)
    assert people[:500, 256:].sum() == pytest.approx(400_000, rel=0.005)
    assert people[505, 10] == pytest.approx(people[499, 10])  # just outside the border

    with pytest.raises(SystemExit, match="no population for B"):
        site.CensusScale(tmp_path, ["40_20"], districts, {"A": 1.0})
