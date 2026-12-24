"""Protection against overload: a cap on simultaneous heavy jobs and on
requests per visitor. The area cap lives in app/common/aoi.py and the disk
cap in app/data/cache.py. State is per process, so run a single worker.
"""

from __future__ import annotations

import os
import threading
import time
from collections import Counter
from collections.abc import Callable, Iterator
from contextlib import contextmanager

from fastapi.responses import JSONResponse

MAX_HEAVY_JOBS = int(os.environ.get("MAX_HEAVY_JOBS", "2"))
# Waiting requests hold a server thread (40 in total), so most must be turned away.
MAX_WAITING_JOBS = 20
MAX_WAIT_S = 60.0

RATE_WINDOW_S = 60.0


class ServerBusyError(Exception):
    """Every heavy-job slot is taken and the queue is full or too slow."""


_slots = threading.BoundedSemaphore(MAX_HEAVY_JOBS)
_waiting = threading.BoundedSemaphore(MAX_WAITING_JOBS)


@contextmanager
def heavy_job_slot(on_wait: Callable[[], None] | None = None) -> Iterator[None]:
    if not _slots.acquire(blocking=False):
        if not _waiting.acquire(blocking=False):
            raise ServerBusyError("The server is busy with other maps. Please try again in a minute.")
        try:
            if on_wait is not None:
                on_wait()
            if not _slots.acquire(timeout=MAX_WAIT_S):
                raise ServerBusyError("The server is busy with other maps. Please try again in a minute.")
        finally:
            _waiting.release()
    try:
        yield
    finally:
        _slots.release()


def heavy_job() -> Iterator[None]:
    """Route dependency: holds one slot for the whole request."""
    with heavy_job_slot():
        yield


class RateLimitMiddleware:
    """At most `per_minute` POSTs per visitor per minute, and five times as
    many GETs, since one map view loads dozens of tiles.
    """

    def __init__(self, app, per_minute: int):
        self.app = app
        self.limits = {"POST": per_minute, "GET": per_minute * 5}
        self.counts: Counter = Counter()
        self.window_start = 0.0

    async def __call__(self, scope, receive, send):
        limit = self.limits.get(scope.get("method"))
        if limit is None:
            return await self.app(scope, receive, send)
        now = time.monotonic()
        if now - self.window_start >= RATE_WINDOW_S:
            self.counts.clear()
            self.window_start = now
        visitor = (scope["client"][0] if scope["client"] else None, scope["method"])
        self.counts[visitor] += 1
        if self.counts[visitor] <= limit:
            return await self.app(scope, receive, send)
        retry_after = int(self.window_start + RATE_WINDOW_S - now) + 1
        detail = {"error": "rate_limited", "message": f"Too many requests. Please try again in {retry_after} seconds."}
        response = JSONResponse({"detail": detail}, status_code=429, headers={"Retry-After": str(retry_after)})
        await response(scope, receive, send)
