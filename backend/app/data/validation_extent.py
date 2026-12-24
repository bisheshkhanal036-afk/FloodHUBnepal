"""Real, satellite-observed flood extent polygons -- for validating a
computed risk surface against actual ground truth, a fundamentally
different role from every criterion source registered in
overlay/sources.py (all of which feed the risk surface itself; this
data never does, and is never registered as a criterion).

This is also methodologically distinct from using METEOR's own modeled
flood hazard as either a criterion or a validation reference (see this
project's own discussion on that): METEOR is itself a model's output,
so comparing FloodHUB's computed surface against it only checks
agreement between two models. This module instead reads a real
satellite-detected flood extent -- an actual historical event, not
another model's estimate.

Local-only, no cloud fallback, same reasoning as basins.py/
meteor_flood.py: no live windowed-read endpoint exists for any of these
event-specific products -- each is a one-time downloaded rapid-mapping
deliverable. See config.py's VALIDATION_EVENTS for the registered
events, their sources, and (critically) their real geographic
coverage -- not every event covers this project's Kathmandu Valley
study area, and that's stated explicitly per event rather than left for
a caller to assume from a dataset's own title (config.py's own comment
on `nepal_2024_terai` documents a real case where the title was
misleading: named for "the Capital city of Kathmandu" but its actual
geometry never reaches Kathmandu Valley).
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
from shapely.geometry import box

from . import config
from .aoi import AOI
from .cache import cached_or_compute
from .errors import DataSourceUnavailableError
from .grid import AOIGrid, compute_aoi_grid, rasterize_features

logger = logging.getLogger(__name__)

# Simplification tolerance (degrees) for the GeoJSON this module serves
# for *map display* (get_validation_extent_geojson, below) -- NOT used
# anywhere in the actual validation math (get_observed_flood_mask reads
# the raw, unsimplified shapefile directly). ~0.0001 deg is ~11m at this
# latitude, matching -- not arbitrary -- the project's own 10m analysis
# grid resolution (grid.py's RESOLUTION_M): simplifying a display copy
# below the resolution the validation itself actually operates at loses
# no information that would ever show up in a computed result, while
# cutting real payload size live-verified during implementation (the
# real nepal_2024_terai polygon, 2084 parts: 9.75MB geometry-only at
# full precision, 2.47MB simplified to this tolerance).
EXTENT_DISPLAY_SIMPLIFY_TOLERANCE_DEG = 0.0001


def _read_and_merge(paths: list[Path], target_crs: str, near: gpd.GeoSeries | None = None) -> gpd.GeoDataFrame:
    """Reads every shapefile in `paths` and merges them into one
    GeoDataFrame in `target_crs`. Each file is reprojected
    INDEPENDENTLY before merging -- never assuming every path in a
    multi-file event shares one native CRS, since this project's other
    events already don't (nepal_2024_west_mbrsc is EPSG:32644,
    rasuwa_2026 is EPSG:32645) -- so a future multi-file event mixing
    native CRSs is handled correctly by construction, not by accident.

    `near` skips features outside its bounds, so a small AOI doesn't pay
    for loading a whole national product.
    """
    frames = []
    for path in paths:
        gdf = gpd.read_file(path, bbox=near)
        if gdf.crs is not None and str(gdf.crs) != target_crs:
            gdf = gdf.to_crs(target_crs)
        frames.append(gdf)
    if len(frames) == 1:
        return frames[0]
    # ignore_index=True: each source file's own row index is meaningless
    # once merged, and would otherwise produce duplicate index values
    # across files.
    return gpd.GeoDataFrame(pd.concat(frames, ignore_index=True), crs=target_crs)


def _event_files(event: str) -> tuple[dict, list[Path]]:
    meta = config.VALIDATION_EVENTS.get(event)
    if meta is None:
        raise DataSourceUnavailableError(
            f"validation_extent: unrecognized event {event!r}; registered events are "
            f"{sorted(config.VALIDATION_EVENTS)!r}"
        )
    names = meta["path"] if isinstance(meta["path"], list) else [meta["path"]]
    paths = [config.LOCAL_VALIDATION_EXTENTS_DIR / name for name in names]
    missing = [p for p in paths if not p.exists()]
    if missing:
        raise DataSourceUnavailableError(
            f"validation_extent: no local flood-extent shapefile for event {event!r} -- missing "
            f"{[str(p) for p in missing]} (of {len(paths)} file(s) this event is registered "
            "against). There is no cloud fallback for this one-time downloaded product. See "
            "config.py's VALIDATION_EVENTS for where to obtain it."
        )
    return meta, paths


def _features_near(paths: list[Path], grid: AOIGrid) -> gpd.GeoDataFrame:
    # The 1 km margin covers straight grid edges becoming curves in another CRS.
    minx, maxy = grid.origin_x, grid.origin_y
    extent = box(minx, maxy - grid.height * grid.resolution_m, minx + grid.width * grid.resolution_m, maxy)
    return _read_and_merge(paths, grid.crs, near=gpd.GeoSeries([extent.buffer(1000)], crs=grid.crs))


def event_has_features_near(aoi: AOI, event: str) -> bool:
    """Quick check that rules out events nowhere near `aoi`, without rasterizing anything."""
    _, paths = _event_files(event)
    return not _features_near(paths, compute_aoi_grid(aoi.bounds_utm)).empty


def list_validation_events() -> dict[str, str]:
    """{event_key: label} for every registered event -- for an API
    caller (or a future frontend selector) to list what's available
    without needing to know config.VALIDATION_EVENTS' own shape.
    """
    return {key: meta["label"] for key, meta in config.VALIDATION_EVENTS.items()}


@dataclass
class ObservedFloodMaskResult:
    # uint8: 1 = observed flooded, 0 = not. No nodata value: a pixel outside
    # the analysed swath is "not detected as flooded", not "unknown".
    observed_flooded: np.ndarray
    grid: AOIGrid
    attribution: str
    event: str
    label: str


def get_observed_flood_mask(aoi: AOI, event: str) -> ObservedFloodMaskResult:
    """Rasterize the named validation event's real flood-extent polygon
    onto `aoi`'s own analysis grid (the exact same `compute_aoi_grid`
    every criterion source uses, so this always lines up pixel-for-pixel
    with a risk surface computed for the same AOI -- no reprojection or
    resampling needed downstream).

    Raises DataSourceUnavailableError if `event` isn't registered, or
    its shapefile isn't present locally (there is no cloud fallback for
    any of these one-time downloaded products).
    """

    def _compute() -> ObservedFloodMaskResult:
        meta, paths = _event_files(event)

        logger.info("validation_extent: LOCAL HIT for event=%s aoi=%s -> %s", event, aoi.bbox_4326, paths)
        grid = compute_aoi_grid(aoi.bounds_utm)
        gdf = _features_near(paths, grid)

        observed_flooded = rasterize_features(gdf, grid, all_touched=False)
        if observed_flooded is None:
            observed_flooded = np.zeros((grid.height, grid.width), dtype=np.uint8)

        return ObservedFloodMaskResult(
            observed_flooded=observed_flooded, grid=grid, attribution=meta["attribution"], event=event, label=meta["label"]
        )

    # cached_or_compute uses source_name as a literal cache-directory
    # name (cache.py: `config.PROCESSED_CACHE_DIR / source_name`) -- a
    # colon there would break on Windows filesystems, so this is joined
    # with an underscore, not the `module:event`-style separator used
    # elsewhere in this codebase for purely-in-memory keys.
    return cached_or_compute(f"validation_extent_{event}", aoi, _compute)


@lru_cache(maxsize=16)
def get_validation_extent_geojson(event: str) -> dict:
    """The named event's real flood-extent polygon as a plain GeoJSON
    FeatureCollection dict, ready to hand straight to a MapLibre GeoJSON
    source for map display -- the reference-overlay counterpart to
    get_observed_flood_mask's own AOI-rasterized validation-math use of
    the same underlying file (see this module's own docstring for why
    the two are architecturally separate: one is what the map shows, the
    other is what the actual AUC number is computed from).

    Geometry-only (no attribute columns) and simplified to
    EXTENT_DISPLAY_SIMPLIFY_TOLERANCE_DEG for display -- the raw
    shapefile's own attribute table isn't just unnecessary here, one of
    its columns (a datetime field) isn't even JSON-serializable via
    geopandas' own to_json() without being dropped or converted first
    (confirmed live during implementation), so dropping every column but
    geometry sidesteps that rather than working around it column by
    column.

    lru_cache, not cached_or_compute: this has no AOI to key by at all
    (unlike every other cache in this package) -- it's the same static
    result for the whole process lifetime, the same "bounded in-process
    cache" pattern osm.py's own local .pbf parser cache already
    establishes (reset_local_osm_parser_cache there; there is
    deliberately no equivalent reset function here, since nothing in
    this package ever mutates a validation event's source file at
    runtime the way a test suite's own local-source monkeypatching would
    need to account for -- tests exercise this function directly against
    their own fixtures instead).

    Raises DataSourceUnavailableError, same as get_observed_flood_mask,
    for an unrecognized event or a missing local file.
    """
    _, paths = _event_files(event)

    logger.info("validation_extent: building display GeoJSON for event=%s -> %s", event, paths)
    gdf = _read_and_merge(paths, "EPSG:4326")

    simplified = gdf.geometry.simplify(EXTENT_DISPLAY_SIMPLIFY_TOLERANCE_DEG)
    geom_only = gpd.GeoDataFrame(geometry=simplified, crs="EPSG:4326")
    return json.loads(geom_only.to_json())
