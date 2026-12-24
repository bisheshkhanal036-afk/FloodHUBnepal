import numpy as np

from app.data import hydrology
from app.data.grid import AOIGrid


def test_own_process_gives_the_same_result(monkeypatch):
    elevation = np.random.default_rng(0).normal(1000, 20, (40, 50))
    grid = AOIGrid(crs="EPSG:32645", resolution_m=10.0, origin_x=300000.0, origin_y=3000000.0, width=50, height=40)
    here = hydrology._route_flow(elevation, grid, -9999.0, None)
    monkeypatch.setattr(hydrology, "_OWN_PROCESS_MIN_CELLS", 0)
    for a, b in zip(here, hydrology._route_flow(elevation, grid, -9999.0, None), strict=True):
        assert a.dtype == b.dtype
        np.testing.assert_array_equal(a, b)
