"""Maps a criterion's declared `source` name to the function that produces
its raw physical layer, then applies the criterion's reclassification rules.

To add a source: write `get_x(aoi)` in app/data/ returning an object with
the layer array plus `grid`, `nodata`, `attribution` and optionally `warning`
(a caveat about result quality, passed through to the API response), and add
one line to _SOURCES. Nothing else in the overlay engine interprets `source`.
"""

from __future__ import annotations

import numpy as np

from app.data.aoi import AOI
from app.data.chirps import get_chirps_precipitation
from app.data.dem import get_dem
from app.data.density_raster import get_building_density
from app.data.distance_raster import get_distance_to_river, get_distance_to_road
from app.data.grid import AOIGrid
from app.data.hydrology import get_drainage_density, get_hand, get_twi
from app.data.meteor_flood import get_meteor_flood_hazard
from app.data.ndvi import get_ndvi
from app.data.population import get_population
from app.data.recent_rainfall import get_recent_rainfall
from app.data.reclassify import apply_reclassification_cached
from app.data.soil import get_soil_infiltration
from app.data.worldcover import get_worldcover

from .errors import OverlayValidationError

# name -> (fetch, attribute holding the layer). The lambdas take
# (aoi, stream_threshold_cells); only the two sources measured against the
# synthetic stream network use the threshold.
_SOURCES = {
    "dem_elevation": (lambda aoi, _: get_dem(aoi), "elevation_m"),
    "dem_slope": (lambda aoi, _: get_dem(aoi), "slope_degrees"),
    "worldcover_land_cover": (lambda aoi, _: get_worldcover(aoi), "land_cover_class"),
    "dist_to_river": (lambda aoi, _: get_distance_to_river(aoi), "distance_m"),
    "dist_to_road": (lambda aoi, _: get_distance_to_road(aoi), "distance_m"),
    "twi": (lambda aoi, _: get_twi(aoi), "twi"),
    "drainage_density": (lambda aoi, cells: get_drainage_density(aoi, threshold_cells=cells), "drainage_density"),
    "hand": (lambda aoi, cells: get_hand(aoi, threshold_cells=cells), "hand"),
    "building_density": (lambda aoi, _: get_building_density(aoi), "density"),
    "population_density": (lambda aoi, _: get_population(aoi), "density"),
    "ndvi": (lambda aoi, _: get_ndvi(aoi), "ndvi"),
    "recent_rainfall": (lambda aoi, _: get_recent_rainfall(aoi), "rainfall_mm"),
    "soil_infiltration": (lambda aoi, _: get_soil_infiltration(aoi), "sand_pct"),
    "precipitation_chirps": (lambda aoi, _: get_chirps_precipitation(aoi), "precipitation_mm"),
    "flood_hazard_meteor": (lambda aoi, _: get_meteor_flood_hazard(aoi), "depth_m"),
}

SUPPORTED_SOURCES: tuple[str, ...] = tuple(sorted(_SOURCES))


def _raw_layer_for_source(
    aoi: AOI,
    source: str,
    stream_threshold_cells: int | None = None,
) -> tuple[np.ndarray, AOIGrid, float, str, "str | None"]:
    """(raw_array, grid, nodata, attribution, warning) -- the not-yet-reclassified physical layer."""
    if source not in _SOURCES:
        raise OverlayValidationError(
            f"unrecognized criterion source {source!r}; supported sources are {SUPPORTED_SOURCES!r}"
        )
    fetch, layer = _SOURCES[source]
    r = fetch(aoi, stream_threshold_cells)
    return getattr(r, layer), r.grid, r.nodata, r.attribution, getattr(r, "warning", None)


def resolve_criterion_raster(
    aoi: AOI,
    criterion_id: str,
    source: str,
    reclassification_rules: list[dict],
    stream_threshold_cells: int | None = None,
) -> tuple[np.ndarray, AOIGrid, str, "str | None"]:
    """Fetch the raw physical layer for `source` (via whatever app/data/
    function is registered for it, which handles its own local-check/
    cloud-fallback and AOI-caching) and apply `reclassification_rules`
    (via Phase 2's cached reclassification). Returns (reclassified_array,
    grid, attribution, warning).

    `stream_threshold_cells`: only meaningful for `drainage_density`/
    `hand` (both measured against the same synthetic stream network,
    see hydrology.py) — `None` (every other source, and these two when
    the caller doesn't override it) falls back to
    config.DRAINAGE_DENSITY_THRESHOLD_CELLS.
    """
    raw, grid, nodata, attribution, warning = _raw_layer_for_source(aoi, source, stream_threshold_cells)
    reclassified = apply_reclassification_cached(source, aoi, raw, reclassification_rules, nodata)
    return reclassified, grid, attribution, warning
