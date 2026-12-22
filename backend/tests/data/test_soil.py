from __future__ import annotations

import numpy as np
import pytest
import rasterio
from affine import Affine
from rasterio.crs import CRS

from app.data import config
from app.data.attribution import SOIL_ATTRIBUTION
from app.data.soil import SOIL_OUTPUT_NODATA, _mask_nodata, get_soil_infiltration

WGS84 = CRS.from_epsg(4326)


# --- _mask_nodata: OpenLandMap's plain 0-100% values, nodata=255 ---


def test_mask_nodata_passes_real_values_through_unscaled():
    """Unlike this module's original SoilGrids source (raw int16 g/kg,
    needing a ÷10 conversion), OpenLandMap's uint8 values are already the
    conventional 0-100 percent unit -- no scaling.
    """
    raw = np.array([[40, 57]], dtype=np.uint8)

    percent, _ = _mask_nodata(raw, src_nodata=255)

    assert percent[0, 0] == pytest.approx(40.0)
    assert percent[0, 1] == pytest.approx(57.0)


def test_mask_nodata_turns_source_nodata_into_nan():
    """255 (OpenLandMap's own nodata sentinel) must never survive
    reprojection as if it were a real "255% sand" value.
    """
    raw = np.array([[40, 255]], dtype=np.uint8)

    percent, working_nodata = _mask_nodata(raw, src_nodata=255)

    assert np.isnan(percent[0, 1])
    assert np.isnan(working_nodata)
    assert percent[0, 0] == pytest.approx(40.0)


# --- get_soil_infiltration: local-hit / cloud-fallback orchestration ---


def _write_fake_local_soil_tif(path):
    """A tiny synthetic GeoTIFF covering test_aoi's TEST_AOI_BBOX_4326, in
    plain EPSG:4326 (OpenLandMap's real CRS -- unlike this module's
    original SoilGrids source, no Homolosine reprojection is involved
    here at all) -- written on the fly rather than a checked-in binary
    fixture.
    """
    minx, miny, maxx, maxy = 85.30, 27.70, 85.32, 27.72
    width, height = 40, 40
    pixel_w = (maxx - minx) / width
    pixel_h = (maxy - miny) / height
    transform = Affine(pixel_w, 0, minx, 0, -pixel_h, maxy)
    array = np.full((height, width), 45, dtype=np.uint8)  # 45% sand
    array[0, 0] = 255
    with rasterio.open(
        path, "w", driver="GTiff", height=height, width=width, count=1,
        dtype="uint8", crs=WGS84, transform=transform, nodata=255,
    ) as ds:
        ds.write(array, 1)


def test_local_hit_produces_a_percentage_on_the_common_grid(test_aoi, monkeypatch, tmp_path):
    local_dir = tmp_path / "raw" / "soil"
    local_dir.mkdir(parents=True)
    _write_fake_local_soil_tif(local_dir / "fake_openlandmap.tif")
    monkeypatch.setattr(config, "LOCAL_SOIL_DIR", local_dir)

    result = get_soil_infiltration(test_aoi)

    assert result.source_used.startswith("local:")
    assert result.attribution == SOIL_ATTRIBUTION
    assert result.nodata == SOIL_OUTPUT_NODATA
    assert result.sand_pct.shape == (result.grid.height, result.grid.width)
    assert result.sand_pct.dtype == np.float32
    valid = result.sand_pct[result.sand_pct != SOIL_OUTPUT_NODATA]
    assert valid.size > 0
    # The fixture is a uniform 45% sand field (aside from one nodata
    # corner pixel) -- reprojecting onto the UTM 45N analysis grid must
    # preserve that value, not scramble or rescale it.
    assert valid.mean() == pytest.approx(45.0, abs=1.0)


def test_repeated_call_for_same_aoi_hits_the_processed_cache(test_aoi, monkeypatch, tmp_path):
    local_dir = tmp_path / "raw" / "soil"
    local_dir.mkdir(parents=True)
    _write_fake_local_soil_tif(local_dir / "fake_openlandmap.tif")
    monkeypatch.setattr(config, "LOCAL_SOIL_DIR", local_dir)

    first = get_soil_infiltration(test_aoi)
    second = get_soil_infiltration(test_aoi)

    assert np.array_equal(first.sand_pct, second.sand_pct, equal_nan=True)
    assert first.source_used == second.source_used


def _fake_openlandmap_window():
    minx, miny, maxx, maxy = 85.30, 27.70, 85.32, 27.72
    width, height = 40, 40
    pixel_w = (maxx - minx) / width
    pixel_h = (maxy - miny) / height
    transform = Affine(pixel_w, 0, minx, 0, -pixel_h, maxy)
    array = np.full((height, width), 30, dtype=np.uint8)  # 30% sand
    return array, transform, WGS84, 255


def test_falls_back_to_cloud_when_no_local_coverage(test_aoi, monkeypatch):
    """No local file at all (the default, per conftest's
    no_local_sources_by_default) -> clean fallback to the (mocked)
    cloud read, no error.
    """
    called = []

    def fake_fetch(aoi):
        called.append(aoi)
        return _fake_openlandmap_window()

    monkeypatch.setattr("app.data.soil._fetch_sand_from_cloud", fake_fetch)

    result = get_soil_infiltration(test_aoi)

    assert len(called) == 1
    assert result.source_used == "openlandmap:sand.wfraction_usda.3a1a1a_m_250m_b0cm"
    assert result.attribution == SOIL_ATTRIBUTION
    valid = result.sand_pct[result.sand_pct != SOIL_OUTPUT_NODATA]
    assert valid.size > 0
    assert valid.mean() == pytest.approx(30.0, abs=1.0)


def test_falls_back_to_cloud_when_local_dir_has_no_covering_file(test_aoi, monkeypatch, tmp_path):
    empty_dir = tmp_path / "raw" / "soil"
    empty_dir.mkdir(parents=True)
    monkeypatch.setattr(config, "LOCAL_SOIL_DIR", empty_dir)
    monkeypatch.setattr("app.data.soil._fetch_sand_from_cloud", lambda aoi: _fake_openlandmap_window())

    result = get_soil_infiltration(test_aoi)

    assert result.source_used == "openlandmap:sand.wfraction_usda.3a1a1a_m_250m_b0cm"


def test_fetch_from_cloud_opens_the_dataset_with_the_shared_retry_env(test_aoi, monkeypatch):
    """_fetch_sand_from_cloud must open the dataset inside a rasterio.Env
    using config.GDAL_HTTP_RETRY_ENV -- the same transient-failure
    workaround dem.py/worldcover.py/population.py's own fetch functions
    already rely on (see config.py's own docstring).
    """
    import app.data.soil as soil_module

    seen_env = {}
    original_env_cls = rasterio.Env

    class RecordingEnv(original_env_cls):
        def __init__(self, **kwargs):
            seen_env.update(kwargs)
            super().__init__(**kwargs)

    monkeypatch.setattr(rasterio, "Env", RecordingEnv)

    minx, miny, maxx, maxy = 85.30, 27.70, 85.32, 27.72
    transform = Affine((maxx - minx) / 40, 0, minx, 0, -(maxy - miny) / 40, maxy)

    class FakeDataset:
        crs = WGS84
        nodata = 255

        def read(self, band, window):
            return np.full((40, 40), 45, dtype=np.uint8)

        @property
        def transform(self):
            return transform

        def window_transform(self, window):
            return transform

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(rasterio, "open", lambda url: FakeDataset())

    soil_module._fetch_sand_from_cloud(test_aoi)

    for key, value in config.GDAL_HTTP_RETRY_ENV.items():
        assert seen_env.get(key) == value


@pytest.mark.slow
def test_real_cloud_read_over_kathmandu_urban_core():
    """Real network call against the actual OpenLandMap-hosted GeoTIFF,
    over the EXACT bbox that was independently confirmed (via this
    project's own investigation, and via ISRIC's own REST API directly)
    to be ~98% nodata under this criterion's ORIGINAL source, SoilGrids
    -- SoilGrids masks all soil properties over built-up/urban land, and
    this bbox sits almost entirely inside Kathmandu's urban core.
    OpenLandMap does not have this gap: this test's whole point is
    confirming that live, not just on a wider/easier bbox.
    """
    from app.data.aoi import AOI

    urban_core_aoi = AOI(bbox_4326=(85.29, 27.69, 85.33, 27.73))

    result = get_soil_infiltration(urban_core_aoi)
    assert result.source_used == "openlandmap:sand.wfraction_usda.3a1a1a_m_250m_b0cm"
    valid = result.sand_pct[result.sand_pct != SOIL_OUTPUT_NODATA]
    assert valid.size > 0
    assert (0.0 <= valid).all() and (valid <= 100.0).all()
    # Confirms this isn't just "some" coverage -- the whole point of the
    # swap was that this exact AOI came back ~98% NODATA under SoilGrids.
    assert valid.size / result.sand_pct.size > 0.9
