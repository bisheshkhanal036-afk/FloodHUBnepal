"""The fixed criteria profile Citizen Mode computes with, and why each
part of it is what it is.

Citizen Mode gives a member of the public one tap and one answer. It does
not ask them to pick criteria, choose a weighting method, fill a Saaty
pairwise matrix, or tune class breaks — the researcher tool
(app/overlay/) still does all of that. Several configurations were
compared against recorded floods and this one was chosen from among the
best scoring.

How well it matches recorded floods: **AUC 0.769** in the Kathmandu
Valley pilot area, by the app's own success-rate method
(app/overlay/success_rate.py). That counts each flooded 10 m map cell
once: 126 BIPAD/NDRRMA records, 2011-2026, fall in only 42 cells.
Resampling the 42 cells gives a 95% range of about 0.71 to 0.82.

This is a measure of FIT, not of prediction. The criteria, weights and
break method were chosen by comparing scores on these same records, so
no independent test exists yet.

Earlier versions reported 0.8112, "confirmed" by 0.8110 on a holdout.
Neither should be quoted:

  * It scored every record separately. 56 of the 126 share one
    coordinate, which the map ranks above about 88% of the valley, so
    that one place supplied 44% of the score.
  * scripts/tune_citizen_profile.py has no weight for `hand` and falls
    back to 1, not the 8 used below, so it scored a different map. With
    8 the per-record figure is 0.8173; per cell it is 0.769.
  * The "holdout" was the 80 records from 2020 onward. They were part of
    the 126 used to choose the profile, and 38 of them are in cells that
    also flooded before 2020.

The per-record comparison that led to this profile (`hand` weighted 1 in
the "published" rows; only the 5- and 4-criterion rows were re-run):

    profile                      weights    breaks       AUC per record
    6-criterion                  equal      hardcoded    0.7235
    6-criterion                  published  hardcoded    0.7399
    6-criterion                  equal      quantile     0.7594
    6-criterion                  published  quantile     0.7966
    5-criterion (no dist_river)  equal      quantile     0.7768
    5-criterion (no dist_river)  published  quantile     0.8112
    4-criterion HAND-led         published  quantile     0.8066

--- Why dist_to_river is excluded ---

Leaving it out raised the per-record score. The evidence is weak, and it
does NOT show that rivers are unrelated to flooding here. The AUC of
0.2420 once reported for this criterion came from counting every tied
cell against it (63% of the valley shares its lowest class) and from the
56 records at one point. With ties averaged and each cell counted once,
its classes score 0.54 and raw distance 0.60: a weak signal in the
expected direction. The records do not give the cause of each flood, so
they cannot show how many were drainage failures.

--- Why HAND is included ---

The 42 flooded cells sit at a median HAND of 2.5 m, against 23.6 m for
the valley overall. On its own it scores about as well as elevation
(0.74 and 0.75 per cell). Neither Nepali AHP study reviewed for this
project (Chaudhary et al. 2024; the Bagmati basin study) uses HAND.

Since HAND does not appear in the published weight table, it is assigned
the weight the table gives distance-from-river (8), which it replaces as
this profile's channel-proximity term. That is a judgement, not a
published value.
"""

from __future__ import annotations

# Criteria, in the order shown to the user.
CITIZEN_CRITERIA: tuple[str, ...] = (
    "hand",
    "dem_elevation",
    "dem_slope",
    "twi",
    "drainage_density",
)

# Chaudhary, U., Shah, M.A.R., Shakya, B.M., & Aryal, A. (2024). Flood
# Susceptibility and Risk Mapping of Kathmandu Valley Watershed, Nepal.
# Sustainability, 16(16), 7101. https://doi.org/10.3390/su16167101
# Table 4, criteria weights (%), AHP eigenvector method, CR = 0.052.
#
# Derived for THIS study area specifically, which is why they are used
# here rather than an equal split (0.769 against 0.742 per cell) and
# rather than weights from a study of a differently-scaled basin.
#
# `hand` is not in the published table; it takes distance-from-river's
# weight (8) as the channel-proximity term it replaces here.
PUBLISHED_WEIGHTS_KV: dict[str, int] = {
    "dem_elevation": 22,
    "dem_slope": 16,
    "twi": 10,
    "hand": 8,
    "drainage_density": 4,
}

# Number of classes each criterion is reclassified into.
N_CLASSES = 5

# ascending  = high raw value -> high flood risk
# descending = low raw value  -> high flood risk
# Physics, not a tuned parameter.
RISK_DIRECTION: dict[str, str] = {
    "hand": "descending",
    "dem_elevation": "descending",
    "dem_slope": "descending",
    "twi": "ascending",
    "drainage_density": "ascending",
}

# Hazard class (1-5) -> the three labels a citizen actually sees.
#
# Three rather than five deliberately: the METEOR benchmarking found this
# model separates flooded from dry ground well but barely distinguishes
# severity (mean hazard class 4.18 / 4.25 / 4.26 / 4.32 across four
# increasing depth bands). Showing five gradations would imply a severity
# resolution the model does not have.
RISK_LEVEL_BY_CLASS: dict[int, str] = {
    1: "low",
    2: "low",
    3: "moderate",
    4: "high",
    5: "high",
}

# How well the map fits recorded floods, surfaced through the API so the
# UI can state it. See this module's docstring for how it was measured.
VALIDATION = {
    "auc_success_rate": 0.769,
    # No independent test exists: the profile was chosen on all the records.
    "auc_prediction_rate_2020plus": None,
    "n_flood_points": 126,
    "n_flood_cells": 42,
    "inventory_years": "2011-2026",
    "inventory_source": {
        "en": "BIPAD / NDRRMA incident records, Government of Nepal",
        "ne": "BIPAD / NDRRMA का घटना अभिलेख, नेपाल सरकार",
    },
    "method": "success-rate curve (Chung & Fabbri 2003), each flooded 10 m cell counted once",
    # Shown to visitors after the score.
    "comparison": {
        "en": (
            "These records fall in only 42 map cells, and each cell is counted once. "
            "The map's settings were chosen using the same records, so this shows how well "
            "the map fits past floods, not how well it would do on new ones."
        ),
        "ne": (
            "यी अभिलेख नक्साका 42 वटा कोठामा मात्र पर्छन् र हरेक कोठा एक पटक मात्र गनिएको छ। "
            "नक्साका सेटिङ यिनै अभिलेख हेरेर छानिएका हुन्। "
            "त्यसैले यो अंकले नक्सा विगतका बाढीसँग कति मिल्छ भन्ने मात्र देखाउँछ, नयाँ बाढीमा कति मिल्छ भन्ने देखाउँदैन।"
        ),
    },
}


def normalized_weights(criteria: tuple[str, ...] = CITIZEN_CRITERIA) -> dict[str, float]:
    """Published weights renormalised to sum to 1 over `criteria`."""
    raw = {c: PUBLISHED_WEIGHTS_KV[c] for c in criteria}
    total = sum(raw.values())
    return {c: v / total for c, v in raw.items()}
