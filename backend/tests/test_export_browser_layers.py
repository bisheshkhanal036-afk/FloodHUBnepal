"""The packing used for the browser version's layers."""
import importlib.util
from pathlib import Path

import numpy as np
import pytest

_spec = importlib.util.spec_from_file_location(
    "export_browser_layers", Path(__file__).parents[1] / "scripts" / "export_browser_layers.py")
export = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(export)


@pytest.mark.parametrize("name, value, tolerance", [
    ("dem_elevation", 8848.8, 0.25), ("dem_slope", 89.9, 0.18), ("hand", 2.0, 0.2),
    ("dist_to_river", 100.0, 5.1), ("flood_hazard_meteor", 0.5, 0.012), ("ndvi", -0.4, 0.004),
])
def test_values_survive_packing(name, value, tolerance):
    encoding = export.ENCODINGS[name]
    codes, capped = export.pack(np.array([value]), None, encoding)
    _, kind, scale, offset = encoding
    back = (codes[0] / scale) ** 2 if kind == "sqrt" else offset + scale * codes[0]
    assert capped == 0
    assert back == pytest.approx(value, abs=tolerance)


def test_missing_cells_stay_missing_and_large_values_are_capped():
    codes, capped = export.pack(np.array([-9999.0, np.nan, np.inf, 1e6]), -9999.0, export.ENCODINGS["hand"])
    assert codes.tolist() == [255, 255, 255, 254]
    assert capped == 1
