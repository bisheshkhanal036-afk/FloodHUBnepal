"""FastAPI entrypoint.

Mounts the AHP engine (app/ahp/), the basins API (app/basins/, basin
levels 8 and 9) and the districts API (app/districts/, Nepal's 77 admin
districts) — two alternative AOI-selection paths alongside hand-drawn
bboxes — and the overlay engine (app/overlay/), which combines AHP
weights with Phase 2 data regardless of which AOI-selection path
produced the AOI. Shelter-identification logic described in SPEC.md is
still not implemented — that's a later phase.
"""

import logging
import os
import threading
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.ahp import router as ahp_router
from app.ahp.errors import AHPConsistencyError, AHPValidationError
from app.basins import router as basins_router
from app.citizen import router as citizen_router
from app.data.cache import CACHE_MAX_GB, keep_cache_trimmed
from app.data.errors import (
    BasinNotFoundError,
    DataSourceUnavailableError,
    DistrictNotFoundError,
    ReclassificationError,
)
from app.districts import router as districts_router
from app.limits import RateLimitMiddleware, ServerBusyError
from app.overlay import router as overlay_router
from app.overlay.errors import OverlayValidationError
from app.overlay.meteor_tile_proxy import MeteorTileNotFoundError

logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Warm Citizen Mode's pilot surface in the background at startup.

    That surface is ~215 MB and is needed by every /api/citizen/assess
    request. Loading it from the disk cache takes ~6.7 s cold, and
    computing it from scratch (fresh deployment, or after the cache is
    cleared) takes ~60 s. Without this, the first member of the public
    to open Citizen Mode paid that cost.

    Deliberately on a daemon thread rather than awaited here: the whole
    point is that the container reports ready and every other endpoint
    (AHP, basins, districts, overlay) serves immediately, while this
    loads behind them. Awaiting it would trade one slow request for a
    slow startup, which is worse -- it would also delay health checks.

    warm_pilot_surface() swallows and logs its own failures, so a
    missing or unreadable cache cannot prevent the app from starting;
    the first real request retries and surfaces a proper error.
    """
    from app.citizen.service import warm_pilot_surface

    if os.environ.get("CITIZEN_WARMUP", "1") != "0":
        threading.Thread(target=warm_pilot_surface, name="citizen-warmup", daemon=True).start()
        logger.info("citizen: pilot-surface warm-up started in background")
    else:
        logger.info("citizen: pilot-surface warm-up disabled (CITIZEN_WARMUP=0)")

    if CACHE_MAX_GB:
        threading.Thread(target=keep_cache_trimmed, name="cache-trim", daemon=True).start()

    yield


app = FastAPI(
    title="Flood Risk Mapping API — Kathmandu Valley",
    version="0.1.0",
    lifespan=lifespan,
)

# Off unless set, so local use and tests aren't limited; compose.prod.yml sets it.
if _per_minute := int(os.environ.get("RATE_LIMIT_PER_MINUTE", "0")):
    app.add_middleware(RateLimitMiddleware, per_minute=_per_minute)

# The frontend (Vite dev server) runs in the browser on a different origin
# (localhost:5173) than this API (localhost:8000), so every call it makes
# is cross-origin — without this, the browser blocks every fetch before
# it even reaches a route below. The two local dev origins
# docker-compose.yml actually exposes (both localhost and 127.0.0.1,
# since browsers treat them as distinct origins) are always allowed;
# CORS_EXTRA_ORIGINS (comma-separated) adds more without needing a code
# change — e.g. http://host.docker.internal:5173 when driving this app
# from a browser running in a sibling container rather than the host.
# Not a wildcard: this is a local-only dev stack (SPEC.md §4: "bound to
# 127.0.0.1 only"), so there's no real deployment origin to open up to.
_extra_origins = [o for o in os.environ.get("CORS_EXTRA_ORIGINS", "").split(",") if o]
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        *_extra_origins,
    ],
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

app.include_router(ahp_router)
app.include_router(basins_router)
app.include_router(citizen_router)
app.include_router(districts_router)
app.include_router(overlay_router)


# What each domain error means over HTTP. Routes catch one themselves only where its meaning differs.
_ERROR_RESPONSES = {
    OverlayValidationError: (422, "overlay_validation_error"),
    ReclassificationError: (422, "overlay_data_error"),
    AHPValidationError: (422, "ahp_validation_error"),
    AHPConsistencyError: (422, "ahp_consistency_check_failed"),
    MeteorTileNotFoundError: (404, "meteor_tile_not_found"),
    BasinNotFoundError: (404, "basin_not_found"),
    DistrictNotFoundError: (404, "district_not_found"),
    DataSourceUnavailableError: (503, "data_source_unavailable"),
    ServerBusyError: (503, "server_busy"),
}


def _error_response(_request: Request, exc: Exception) -> JSONResponse:
    status, code = _ERROR_RESPONSES[type(exc)]
    detail = {"error": code, "message": str(exc)}
    if isinstance(exc, AHPConsistencyError):
        detail["failures"] = exc.failures
    return JSONResponse({"detail": detail}, status_code=status)


for _error_type in _ERROR_RESPONSES:
    app.add_exception_handler(_error_type, _error_response)


@app.get("/")
def read_root() -> dict:
    return {"message": "Hello World", "service": "flood-risk-ktm-backend"}


@app.get("/health")
def health_check() -> dict:
    return {"status": "ok"}
