"""Writes a single-band result raster as a GeoTIFF."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import rasterio

from app.data.grid import AOIGrid


def write_geotiff(path: Path, array: np.ndarray, grid: AOIGrid, nodata: float) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with rasterio.open(
        path,
        "w",
        driver="GTiff",
        height=grid.height,
        width=grid.width,
        count=1,
        dtype=array.dtype,
        crs=grid.crs,
        transform=grid.transform,
        nodata=nodata,
    ) as dst:
        dst.write(array, 1)
