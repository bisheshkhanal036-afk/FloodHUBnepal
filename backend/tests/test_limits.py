"""Tests for app/limits.py: the heavy-job queue and the per-visitor rate limit."""

from __future__ import annotations

import threading

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app import limits
from app.main import app


@pytest.fixture
def one_slot(monkeypatch):
    monkeypatch.setattr(limits, "_slots", threading.BoundedSemaphore(1))
    monkeypatch.setattr(limits, "_waiting", threading.BoundedSemaphore(1))
    monkeypatch.setattr(limits, "MAX_WAIT_S", 0.1)


def test_a_waiting_job_runs_once_the_slot_is_free(one_slot, monkeypatch):
    monkeypatch.setattr(limits, "MAX_WAIT_S", 10)
    waiting, ran = threading.Event(), threading.Event()

    def second():
        with limits.heavy_job_slot(on_wait=waiting.set):
            ran.set()

    with limits.heavy_job_slot():
        thread = threading.Thread(target=second)
        thread.start()
        assert waiting.wait(5)
        assert not ran.is_set()
    thread.join(5)
    assert ran.is_set()


def test_busy_server_answers_503_and_recovers(one_slot):
    body = {"aoi": {"bbox": [85.305, 27.702, 85.311, 27.708]}}
    client = TestClient(app)
    with limits.heavy_job_slot():
        response = client.post("/api/overlay/validation-events/matches", json=body)
        assert response.status_code == 503
        assert response.json()["detail"]["error"] == "server_busy"
        assert client.get("/health").status_code == 200
    assert client.post("/api/overlay/validation-events/matches", json=body).status_code == 200


def test_a_failed_job_frees_its_slot(one_slot):
    for _ in range(2):
        with pytest.raises(ValueError):
            with limits.heavy_job_slot():
                raise ValueError


def test_rate_limit_is_per_visitor_and_resets(monkeypatch):
    now = [1000.0]
    monkeypatch.setattr(limits.time, "monotonic", lambda: now[0])
    small = FastAPI()
    small.post("/x")(lambda: "ok")
    small.get("/x")(lambda: "ok")
    limited = limits.RateLimitMiddleware(small, per_minute=2)

    def visitor(ip):
        async def from_ip(scope, receive, send):
            await limited({**scope, "client": (ip, 1)}, receive, send)

        return TestClient(from_ip)

    first, other = visitor("10.0.0.1"), visitor("10.0.0.2")

    assert [first.post("/x").status_code for _ in range(3)] == [200, 200, 429]
    assert "retry-after" in first.post("/x").headers
    assert first.get("/x").status_code == 200
    assert other.post("/x").status_code == 200
    now[0] += 60
    assert first.post("/x").status_code == 200
