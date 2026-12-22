"""Soil-infiltration-capacity source: per-pixel topsoil sand content (%)
at 250m native resolution, local-check-first with a live cloud fallback
-- same shape as dem.py/worldcover.py/population.py.

Used as a flood-risk criterion via the standard soil-texture reasoning:
coarser (sandier) soil drains faster and infiltrates more, so higher sand
content means LOWER flood risk (frontend riskDirection: "descending", set
in config/criteria.js) -- the same relationship USDA Hydrologic Soil Group
classification is ultimately built on (Group A, mostly sand, has the
highest infiltration rate; Group D, mostly clay, the lowest). This module
deliberately stops at the raw sand-content proxy rather than deriving a
full Hydrologic Soil Group via the USDA texture triangle (which needs
clay% too, plus a lookup against non-trivial triangle boundaries) --
flagged as a decision to confirm; see this phase's closing decisions list.

--- Source swap: ISRIC SoilGrids 2.0 -> OpenLandMap (this session) ---

This module originally used ISRIC SoilGrids 2.0. It was replaced after a
real, independently-confirmed finding: SoilGrids returns nodata (-32768)
for EVERY soil property (sand, clay, silt, bulk density -- checked all
four, not just sand) over Kathmandu Valley's built-up urban core.
Confirmed three separate ways, none of them involving this codebase's own
read/reprojection path (i.e. this was never a windowing bug here):

1. A direct rasterio window read against the real SoilGrids VRT for a
   ~4.4km AOI centered on central Kathmandu came back 98% nodata (424 of
   432 raw source pixels) -- even the single pixel at the AOI's exact
   center was nodata.
2. ISRIC's OWN public REST API (rest.isric.org), queried directly with no
   involvement of this project's code at all, returned `"mean": null` for
   sand/clay/silt/bulk-density at that same point, and at 5 more points
   spread across the built-up valley floor -- while points just outside
   the urban extent in every direction (north, south, east, west) all
   returned real values (267-460 g/kg range).
3. Cross-referencing against ESA WorldCover confirmed the pattern is
   built-up-land-shaped, not random: every null point was dominated by
   WorldCover class 50 (366/422, 406/423, 420/430, 375/452 pixels
   built-up); every point with a real SoilGrids value had ZERO built-up
   pixels.

Conclusion: SoilGrids appears to mask its ML-predicted soil properties
over built-up/impervious land entirely (plausibly because "soil texture
under pavement" isn't something its training pipeline models) -- and
this project's AOIs are centered on exactly the kind of dense urban core
that triggers it. This is a materially bigger problem than a "small-AOI
edge case": an AOI centered on Kathmandu's built-up core could come back
almost entirely without soil data, which is precisely the geography this
tool is built for. (HYSOGs250m, the other live-fetchable soil dataset
evaluated when this criterion was first added, was already rejected for
requiring NASA Earthdata Login; Nepal's own NARC soil dataset was checked
during this same investigation and rejected too -- real, current, 100m
resolution, but its stated license, "Nepal Government," is non-commercial
and forbids redistributing modified data without permission, the same
restriction this project already rejected HERMES and GADM over.)

OpenLandMap's sand-content layer (Hengl/OpenGeoHub, DOI
10.5281/zenodo.2525662, CC-BY-SA-4.0 -- commercial use and redistribution
both permitted, with attribution + share-alike, the same license class as
OSM's ODbL and CHIRPS's own attribution requirement already used
elsewhere in this project) was live-verified as a real replacement, not
merely evaluated on paper: a live windowed read for the EXACT SAME
Kathmandu AOI/window that was 98% nodata under SoilGrids came back 0%
nodata (real values 40-57%) under OpenLandMap. Cross-checked against
SoilGrids at points where SoilGrids DOES have data (comparable ballpark:
41% vs. SoilGrids' 40.5%, 39% vs. 34.0%, 37% vs. 26.7% -- different
underlying ML models, so not identical, but the same physical quantity in
the same range) and against remote high-Himalaya points (Everest region
correctly comes back nodata -- permanent snow/rock, a legitimate "no
soil" case unlike urban masking). A full-Nepal window (80.0-88.3E,
26.3-30.5N) came back only 3.9% nodata nationwide.

--- Value scaling ---

Unlike SoilGrids (raw int16 g/kg, needing an explicit ÷10 conversion --
see this module's git history), OpenLandMap's sand-content GeoTIFF is
uint8 and already in the conventional 0-100 percentage unit directly --
no scaling step. Source nodata is 255 (uint8), converted to NaN before
reprojection (`_mask_nodata`) for the same reason the old SoilGrids
module did this: a continuous field's nodata sentinel must never survive
into the reprojected/resampled output as if it were a real value.

--- Source CRS ---

Plain EPSG:4326, unlike SoilGrids' Interrupted Goode Homolosine -- this
module no longer needs a source-CRS-aware window-bounds reprojection step
before reading (SoilGrids' own `_soilgrids_window_bounds` is gone); it now
reads windows the same direct way dem.py/worldcover.py/population.py do.
"""

from __future__ import annotations

import logging

import numpy as np
import rasterio
from rasterio.windows import from_bounds

from . import config
from .aoi import AOI
from .attribution import SOIL_ATTRIBUTION
from .cache import cached_or_compute
from .grid import AOIGrid, compute_aoi_grid, reproject_to_grid
from .local_source import find_local_raster_covering_aoi
from .nodata import require_defined_nodata

logger = logging.getLogger(__name__)

SOIL_OUTPUT_NODATA = -9999.0

# OpenLandMap's own source nodata for this layer (uint8), verified live
# against the real GeoTIFF.
_SOURCE_NODATA = 255


class SoilInfiltrationResult:
    def __init__(self, sand_pct: np.ndarray, grid: AOIGrid, nodata: float, source_used: str):
        self.sand_pct = sand_pct
        self.grid = grid
        self.nodata = nodata
        self.source_used = source_used
        self.attribution = SOIL_ATTRIBUTION


def _mask_nodata(raw: np.ndarray, src_nodata: float) -> tuple[np.ndarray, float]:
    """Converts a raw uint8 percentage array into a float32-ready array
    with nodata pixels carried through as NaN (rather than left as the
    raw 255 sentinel, which would otherwise silently reproject as if
    "255% sand" were a real value). Returns (percent_array,
    nan_as_the_working_nodata_sentinel) for reproject_to_grid's
    `src_nodata` to consume -- values themselves need no scaling
    (OpenLandMap already reports plain 0-100 percent), unlike the old
    SoilGrids source this module used to read.
    """
    nodata_mask = raw == src_nodata
    percent = raw.astype(np.float64)
    percent[nodata_mask] = np.nan
    return percent, float("nan")


def _fetch_sand_from_cloud(aoi: AOI):
    """Live windowed read from OpenLandMap's single global sand-content
    GeoTIFF (Cloud-Optimized). Isolated as its own function so tests can
    mock exactly this call for the cloud-fallback path without touching
    the network -- same pattern as dem.py/worldcover.py/population.py's
    own fetch functions.
    """
    logger.info("soil: cloud fallback, fetching window from %s", config.OPENLANDMAP_SAND_TIF_URL)
    with rasterio.Env(**config.GDAL_HTTP_RETRY_ENV):
        with rasterio.open(config.OPENLANDMAP_SAND_TIF_URL) as ds:
            window = from_bounds(*aoi.bbox_4326, transform=ds.transform)
            data = ds.read(1, window=window)
            window_transform = ds.window_transform(window)
            crs = ds.crs
            src_nodata = ds.nodata
    return data, window_transform, crs, src_nodata


def _read_local_window(path, aoi: AOI):
    with rasterio.open(path) as ds:
        window = from_bounds(*aoi.bbox_4326, transform=ds.transform)
        data = ds.read(1, window=window)
        window_transform = ds.window_transform(window)
        crs = ds.crs
        src_nodata = ds.nodata
    return data, window_transform, crs, src_nodata


def get_soil_infiltration(aoi: AOI) -> SoilInfiltrationResult:
    def _compute() -> SoilInfiltrationResult:
        match = find_local_raster_covering_aoi(config.LOCAL_SOIL_DIR, aoi)
        if match:
            logger.info("soil: LOCAL HIT for aoi=%s -> %s", aoi.bbox_4326, match.path)
            array, transform, crs, src_nodata = _read_local_window(match.path, aoi)
            source_used = f"local:{match.path.name}"
        else:
            logger.info("soil: no local coverage for aoi=%s, falling back to cloud (OpenLandMap)", aoi.bbox_4326)
            array, transform, crs, src_nodata = _fetch_sand_from_cloud(aoi)
            source_used = "openlandmap:sand.wfraction_usda.3a1a1a_m_250m_b0cm"

        percent_native, working_nodata = _mask_nodata(array, src_nodata if src_nodata is not None else _SOURCE_NODATA)

        grid = compute_aoi_grid(aoi.bounds_utm)
        percent_resampled = reproject_to_grid(
            percent_native, transform, crs, grid,
            kind="continuous", src_nodata=working_nodata, dst_nodata=SOIL_OUTPUT_NODATA, dtype=np.float32,
        )
        nodata = require_defined_nodata(SOIL_OUTPUT_NODATA, "soil")

        return SoilInfiltrationResult(sand_pct=percent_resampled, grid=grid, nodata=nodata, source_used=source_used)

    return cached_or_compute("soil_infiltration", aoi, _compute)
