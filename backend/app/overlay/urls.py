"""URLs of the files a computation leaves behind, shared by the response models
(kept out of router.py and models.py to avoid a circular import).
"""

from __future__ import annotations

ROUTER_PREFIX = "/api/overlay"


def risk_surface_url(cache_key: str) -> str:
    return f"{ROUTER_PREFIX}/risk_surface/{cache_key}.tif"


def hazard_classes_url(cache_key: str) -> str:
    return f"{ROUTER_PREFIX}/hazard_classes/{cache_key}.tif"


def criterion_raster_url(cache_key: str, criterion_id: str) -> str:
    return f"{ROUTER_PREFIX}/criterion_raster/{cache_key}/{criterion_id}.tif"
