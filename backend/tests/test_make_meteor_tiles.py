"""METEOR's flood depth as map tiles."""
import importlib.util
import re
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.transform import from_origin

ROOT = Path(__file__).parents[2]
_spec = importlib.util.spec_from_file_location("make_meteor_tiles", ROOT / "backend/scripts/make_meteor_tiles.py")
tiles = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(tiles)


def test_depth_classes():
    depth = np.array([-9999, 0, 0.1, 0.49, 0.5, 1, 2, 5, 999], "float32")
    assert tiles.depth_class(depth).tolist() == [0, 0, 1, 1, 2, 3, 4, 4, 5]


def test_flood_is_kept_over_permanent_water_when_zoomed_out():
    classes = np.array([[5, 1, 5, 5], [0, 3, 0, 5], [0, 0, 5, 5], [0, 0, 5, 2]], "uint8")
    assert tiles.halve(classes).tolist() == [[3, 5], [0, 2]]


def test_a_place_is_on_the_right_tile_at_every_zoom(tmp_path):
    depth = np.full((600, 600), -9999.0, "float32")  # half a degree from 85 E, 28 N
    depth[300:303, 300:303] = 3.0  # around 85.25125 E, 27.74875 N
    with rasterio.open(tmp_path / "d.tif", "w", driver="GTiff", width=600, height=600, count=1, dtype="float32",
                       crs="EPSG:4326", transform=from_origin(85, 28, 1 / 1200, 1 / 1200)) as dst:
        dst.write(depth, 1)
    count = tiles.make_tiles(tmp_path / "d.tif", tmp_path / "out")
    assert count == len(list((tmp_path / "out").rglob("*.png")))
    lon, lat = 85.25125, 27.74875
    for zoom in range(tiles.MIN_ZOOM, tiles.MAX_ZOOM + 1):
        n = 2 ** zoom
        x = (lon + 180) / 360 * n
        y = (0.5 - np.log(np.tan(np.pi / 4 + np.radians(lat) / 2)) / (2 * np.pi)) * n
        image = np.array(Image.open(tmp_path / "out" / str(zoom) / str(int(x)) / f"{int(y)}.png"))
        assert image[int(y % 1 * tiles.SIZE), int(x % 1 * tiles.SIZE)] == 4
        assert (image > 0).sum() < 40


def test_the_legend_has_the_same_colours():
    config = (ROOT / "frontend/src/config/meteorFlood.js").read_text(encoding="utf-8")
    assert re.findall(r"#[0-9a-f]{6}", config) == tiles.COLOURS
