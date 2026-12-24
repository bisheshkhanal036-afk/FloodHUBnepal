import numpy as np
import pytest

from app.citizen import service
from app.data.grid import AOIGrid
from app.overlay.hazard_classes import risk_surface_to_hazard_classes


@pytest.mark.parametrize("score", [0.0, 0.1, 0.13, 0.37, 0.39, 0.5, 0.61, 0.63, 0.87, 0.88, 1.0])
def test_citizen_level_matches_researcher_class(monkeypatch, score):
    risk = np.array([[score]])
    grid = AOIGrid(crs="EPSG:32645", resolution_m=10.0, origin_x=0.0, origin_y=0.0, width=1, height=1)
    surface = service.PilotSurface(
        risk=risk, grid=grid, cache_key="k", criterion_rasters=[], raw={}, risk_sorted=risk[0], raw_sorted={}
    )
    monkeypatch.setattr(service, "get_pilot_surface", lambda: surface)
    monkeypatch.setattr(service, "_pixel_for", lambda *a: (0, 0))

    result = service.assess(85.32, 27.71)

    expected = int(risk_surface_to_hazard_classes(risk, -9999.0)[0, 0])
    assert result.hazard_class == expected
    assert result.risk_level == service.RISK_LEVEL_BY_CLASS[expected]
