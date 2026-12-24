import json

import pytest

from app.citizen.context import FLOOD_INVENTORY_PATH
from app.citizen.models import CitizenAssessResponse
from app.citizen.profile import VALIDATION
from app.citizen.service import PILOT_BBOX, Assessment


@pytest.mark.skipif(not FLOOD_INVENTORY_PATH.exists(), reason="BIPAD's records are not in this archive")
def test_validation_counts_match_the_shipped_inventory():
    west, south, east, north = PILOT_BBOX
    records = json.loads(FLOOD_INVENTORY_PATH.read_text(encoding="utf-8"))
    inside = [(r["lon"], r["lat"]) for r in records if west <= r["lon"] <= east and south <= r["lat"] <= north]
    assert len(inside) == VALIDATION["n_flood_points"]
    # Each distinct coordinate falls in its own 10 m cell, checked when 0.769 was measured.
    assert len(set(inside)) == VALIDATION["n_flood_cells"]


@pytest.mark.parametrize("lang", ["en", "ne"])
def test_answer_states_fit_and_claims_no_holdout(lang):
    assessment = Assessment(covered=True, lon=85.32, lat=27.71, risk_level="high", hazard_class=4, risk_score=0.7)
    validation = CitizenAssessResponse.from_assessment(assessment, lang).model_dump(mode="json")["validation"]
    assert validation["auc"] == 0.769
    assert validation["auc_holdout"] is None
    assert {"en": "chosen using the same records", "ne": "यिनै अभिलेख हेरेर"}[lang] in validation["note"]
