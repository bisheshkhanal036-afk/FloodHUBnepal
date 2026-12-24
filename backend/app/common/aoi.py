"""Shared AOI request input, with the area-cap enforced once here rather
than re-implemented per endpoint. Every endpoint that accepts an AOI in
its request body should use this `AOIInput` model for that field — the
cap check then applies automatically, the same way, everywhere, without
each route author having to remember to add it.

Per schemas/aoi.schema.json: `max_area_km2` defaults to 1000 km^2 for a
plain bbox-only AOI (raised from an initial 500 km^2 — real HydroBASINS
basins routinely exceed 500 km^2, which rejected legitimate basin
selections outright). A request whose bbox-only AOI exceeds the cap is
rejected with a clear 422, not silently clipped.

An AOI with `polygon` set (a basin, district or imported shape) may exceed
that cap, but its bounding box may not exceed MAX_GRID_KM2. The bounding box
is what counts because every layer is computed on a 10 m grid covering all
of it: memory grows by roughly 1 GB per 1,000 km^2.

`polygon` is optional and additive: omitting it (the original shape of
this model) gives a plain bbox-only AOI exactly as before. Passing a
GeoJSON polygon/multipolygon — e.g. copied straight from
GET /api/basins/{hybas_id}/aoi's response — carries the true shape
through into the domain AOI too (see app/data/aoi.py), so a basin
selection round-trips into POST /api/overlay/compute unchanged.
"""

from __future__ import annotations

import os
from typing import Any

from pydantic import BaseModel, Field, FiniteFloat, model_validator
from shapely.geometry import shape

from app.data.aoi import AOI

MAX_AREA_KM2 = 1000.0
MAX_GRID_KM2 = float(os.environ.get("MAX_GRID_KM2", "3000"))


class AOIInput(BaseModel):
    bbox: list[FiniteFloat] = Field(..., min_length=4, max_length=4, description="[minx, miny, maxx, maxy] in EPSG:4326.")
    polygon: dict[str, Any] | None = Field(
        None,
        description=(
            "Optional GeoJSON Polygon/MultiPolygon geometry, EPSG:4326 (e.g. from a basin "
            "selection). Omit for a plain bbox-only AOI. An AOI with polygon set has a "
            "higher area cap (see this module's docstring)."
        ),
    )

    @model_validator(mode="after")
    def _check_area_cap(self) -> "AOIInput":
        grid_km2 = AOI(bbox_4326=tuple(self.bbox)).area_km2
        cap = MAX_AREA_KM2 if self.polygon is None else MAX_GRID_KM2
        if not grid_km2 <= cap:  # "not <=" also refuses NaN
            what = "AOI area" if self.polygon is None else "the area's bounding box"
            raise ValueError(f"{what} {grid_km2:.1f} km² exceeds the {cap:.0f} km² cap; choose a smaller area")
        return self

    def to_domain(self) -> AOI:
        polygon_geom = shape(self.polygon) if self.polygon is not None else None
        return AOI(bbox_4326=tuple(self.bbox), polygon=polygon_geom)
