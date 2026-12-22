"""ESA WorldCover 10m source: land cover class raster, local-check-first
with a live S3 fallback — same shape as dem.py, sharing
local_source.find_local_raster_covering_aoi for the local-vs-cloud
decision.

Tile naming (verified live against the bucket, 2026): 3x3 degree cells
snapped to multiples of 3, e.g. .../ESA_WorldCover_10m_2021_v200_
N27E084_Map.tif for the cell covering 27-30N, 84-87E (contains Kathmandu
Valley). Nodata is 0 (also verified live, and declared in the source
file's own metadata — unlike GLO-30, WorldCover does tag nodata).
"""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from . import config
from .aoi import AOI
from .attribution import WORLDCOVER_ATTRIBUTION
from .cache import cached_or_compute
from .grid import AOIGrid, compute_aoi_grid, reproject_to_grid
from .local_source import read_local_or_cloud, read_tile_mosaic

WORLDCOVER_OUTPUT_NODATA = 0  # matches the source's own nodata class code

S3_WORLDCOVER_URL_TEMPLATE = (
    "https://esa-worldcover.s3.amazonaws.com/v200/2021/map/"
    "ESA_WorldCover_10m_2021_v200_{ns}{lat:02d}{ew}{lon:03d}_Map.tif"
)


@dataclass
class WorldCoverResult:
    land_cover_class: np.ndarray
    grid: AOIGrid
    nodata: int
    source_used: str
    attribution: str = WORLDCOVER_ATTRIBUTION


def _fetch_worldcover_from_s3(aoi: AOI):
    return read_tile_mosaic(S3_WORLDCOVER_URL_TEMPLATE, 3, aoi)


def get_worldcover(aoi: AOI) -> WorldCoverResult:
    def _compute() -> WorldCoverResult:
        array, transform, crs, src_nodata, source_used = read_local_or_cloud(
            "worldcover", config.LOCAL_WORLDCOVER_DIR, aoi, _fetch_worldcover_from_s3, "s3://esa-worldcover"
        )
        grid = compute_aoi_grid(aoi.bounds_utm)
        # Discrete class codes: nearest-neighbor only, never averaged.
        land_cover_class = reproject_to_grid(
            array, transform, crs, grid,
            kind="categorical", src_nodata=src_nodata, dst_nodata=WORLDCOVER_OUTPUT_NODATA, dtype=np.uint8,
        )
        return WorldCoverResult(land_cover_class, grid, WORLDCOVER_OUTPUT_NODATA, source_used)

    return cached_or_compute("worldcover", aoi, _compute)
