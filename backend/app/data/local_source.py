"""Raster reading shared by every source module: the local-check-first
decision (is there a pre-downloaded raster that fully covers this AOI?),
the windowed read, and the tile mosaic used for cloud fallbacks.
"""

from __future__ import annotations

import logging
import math
from collections.abc import Callable
from pathlib import Path

import rasterio
from rasterio.merge import merge as rio_merge
from rasterio.warp import transform_bounds
from rasterio.windows import from_bounds

from . import config
from .aoi import AOI

logger = logging.getLogger(__name__)


def find_local_raster_covering_aoi(
    local_dir: Path, aoi: AOI, patterns: tuple[str, ...] = ("*.tif", "*.tiff")
) -> Path | None:
    """None means "no usable local file" — either the directory doesn't
    exist, has no raster files, or none of the files fully cover the AOI.
    Every one of those is the normal, expected case in a fresh
    environment, not a failure.
    """
    if not local_dir.exists():
        return None

    candidates = sorted({p for pattern in patterns for p in local_dir.glob(pattern)})
    if not candidates:
        return None

    aoi_minx, aoi_miny, aoi_maxx, aoi_maxy = aoi.bbox_4326
    for path in candidates:
        try:
            with rasterio.open(path) as ds:
                left, bottom, right, top = transform_bounds(ds.crs, "EPSG:4326", *ds.bounds)
        except rasterio.errors.RasterioIOError as exc:
            logger.warning("local raster %s could not be opened, skipping: %s", path, exc)
            continue

        if left <= aoi_minx and bottom <= aoi_miny and right >= aoi_maxx and top >= aoi_maxy:
            return path

    return None


def aoi_window(aoi: AOI, ds):
    return from_bounds(*aoi.bbox_4326, transform=ds.transform)


def read_window(path, aoi: AOI, window_for=aoi_window):
    """Band 1 over the AOI, from a local path or URL: (array, transform, crs, nodata)."""
    with rasterio.open(path) as ds:
        window = window_for(aoi, ds)
        return ds.read(1, window=window), ds.window_transform(window), ds.crs, ds.nodata


def read_local_or_cloud(name: str, local_dir: Path, aoi: AOI, fetch_cloud: Callable, cloud_label: str, window_for=aoi_window):
    """(array, transform, crs, nodata, source_used), preferring a local file that covers the AOI."""
    path = find_local_raster_covering_aoi(local_dir, aoi)
    if path is not None:
        logger.info("%s: LOCAL HIT for aoi=%s -> %s", name, aoi.bbox_4326, path)
        return (*read_window(path, aoi, window_for), f"local:{path.name}")
    logger.info("%s: no local coverage for aoi=%s, falling back to %s", name, aoi.bbox_4326, cloud_label)
    return (*fetch_cloud(aoi), cloud_label)


def read_tile_mosaic(url_template: str, step_deg: int, aoi: AOI):
    """Mosaic of the step_deg x step_deg tiles (named by their SW corner) that the AOI touches."""
    minx, miny, maxx, maxy = (math.floor(v / step_deg) * step_deg for v in aoi.bbox_4326)
    urls = [
        url_template.format(lat=abs(lat), lon=abs(lon), ns="N" if lat >= 0 else "S", ew="E" if lon >= 0 else "W")
        for lat in range(miny, maxy + 1, step_deg)
        for lon in range(minx, maxx + 1, step_deg)
    ]
    with rasterio.Env(**config.GDAL_HTTP_RETRY_ENV):
        datasets = [rasterio.open(url) for url in urls]
        try:
            mosaic, transform = rio_merge(datasets, bounds=aoi.bbox_4326)
            return mosaic[0], transform, datasets[0].crs, datasets[0].nodata
        finally:
            for ds in datasets:
                ds.close()
