# Validation Process — What We Did, Step by Step

**Read this together with:** `METEOR_VALIDATION_RESULTS.md` (the raw
results and numbers) and `LITERATURE_REVIEW_THRESHOLDS.md` (the
literature findings). This file is the narrative — what we did, in what
order, why each step happened, and what each one taught us.

> **Correction, 23 December 2026.** Earlier versions of this file reported an
> AUC of 0.81 confirmed by a holdout test. That claim was wrong. The supportable
> figure for the Citizen Mode map is **AUC 0.77** (0.769), from 42 flooded map
> cells, and it shows fit, not prediction, because the settings were chosen with
> the same records. No independent test exists yet. See
> [Why 0.81 became 0.77](#why-081-became-077). The finding that distance to a
> river scored "worse than random" was also wrong; see Step 3.

---

## Why this work happened at all

FloodHUB had 293+ software tests proving the code computes correctly, and
**zero** evidence that the resulting map corresponds to reality. Fifteen
criteria, roughly 75 reclassification thresholds, all either guessed or
borrowed — and no one had checked whether any of it actually predicts
flooding. That gap was the single biggest risk to the project's
credibility. This work narrows it but does not close it.

## The four steps, in order

```
1. Benchmark against METEOR (a model)
        ↓ found: model looks great against another model (0.95)
2. Literature review (published Kathmandu Valley study)
        ↓ found: borrowed thresholds destroy discrimination in our AOI
3. Find and validate against REAL flood records (BIPAD)
        ↓ found: reality is much harder than a model (0.72 per record, not 0.95)
4. Tune the citizen profile against that real data
        ↓ found: 0.77 per flooded cell, fitted to the same records
```

Each step's finding directly shaped the next step. This wasn't four
independent analyses — it was one investigation that kept correcting
itself.

---

## Step 1 — Benchmark against METEOR/Fathom

**What we did:** Downloaded METEOR's Nepal flood hazard package (335 MB,
30 GeoTIFFs — 3 flood types × 10 return periods), wrote
`backend/scripts/validate_against_meteor.py`, and compared our AHP risk
surface against METEOR's modeled water depth using AUC (area under the
ROC curve) and ablation testing (drop each criterion, measure the
change).

**Why METEOR first:** It was already sitting in the codebase as an
unused criterion, it's wall-to-wall for all of Nepal, and it needed no
sampling design — every pixel has a known depth. Cheapest possible first
check.

**What we found:**
- Ensemble AUC **0.9545** — looks excellent
- Ablation revealed 3 of 6 criteria (`twi`, `drainage_density`,
  `dem_slope`) were making the model *worse* — removing them improved
  agreement with METEOR
- A 3-criterion model beat the 6-criterion one (0.9627 vs 0.9545)
- Fluvial (river) flooding scored 0.95; pluvial (rainfall/drainage)
  scored only 0.90 — the model is much better at river floods than urban
  drainage floods

**The critical caveat we flagged immediately:** METEOR is itself a
model. Agreeing with it proves our surface *behaves like an expert flood
model* — it does not prove either one is *correct*. Both lean on
elevation data and can share blind spots. We were explicit about this
from the start: this is **benchmarking**, not **validation**.

Full numbers: `METEOR_VALIDATION_RESULTS.md`, Part 1.

---

## Step 2 — Literature review: do published thresholds transfer?

**What we did:** Searched for Kathmandu Valley-specific AHP flood
studies, extracted real numbers from a Bagmati River basin paper
(published class breaks, AHP weights, consistency ratio), then tested
those exact published thresholds against our own valley's actual data
distribution.

**What we found — the most important negative result in this whole
process:** The published elevation breaks, built with Jenks natural
breaks over the *entire Bagmati basin* (53–2,921 m elevation range), put
**56.9% of Kathmandu Valley into a single class** and left the highest-risk
class **completely empty** when applied to our valley (991–2,730 m
range). Same problem with slope.

**Why this mattered downstream:** It proved that "more rigorous" does
not mean "borrow someone else's numbers." A published threshold from a
differently-scaled study area is a *specific* wrong answer dressed up as
authority — worse than an estimate, because it looks credible. This
directly shaped Step 4's decision to use AOI-derived quantile breaks
instead of hardcoded ones.

**What we kept from the literature:** The AHP *weights* (which factor
matters how much) transferred better than the *thresholds* did, because
weights are relative judgments, not absolute cutoffs tied to a specific
elevation range. We used the published Kathmandu Valley weights
(Chaudhary et al. 2024) in Step 4.

Full findings: `LITERATURE_REVIEW_THRESHOLDS.md`.

---

## Step 3 — Find and validate against a REAL flood inventory

**What we did:** While reading the literature, noticed the Kathmandu
Valley paper validated against 156 flood sites from Nepal's official
disaster portal, BIPAD. Checked whether BIPAD exposes that data
programmatically — it does, as a public, unauthenticated JSON API.
Harvested it (62,635 incidents scanned) and filtered to flood/inundation
records around the valley: **145 real, dated, georeferenced points,
2011–2026**. Of these, 126 fall inside the mapped area, in only 42
different 10 m cells; 56 of them share one coordinate.

Wrote `backend/scripts/validate_against_inventory.py` using the
**success-rate curve method** (Chung & Fabbri 2003), the method named by
the published Kathmandu Valley paper. The two numbers are still not
directly comparable: the points, the study area and the handling of
repeated locations may differ.

**What we found** (every record counted separately, original 6-criterion
model):

| Reference | AUC |
|---|---|
| METEOR (a model) | 0.9545 |
| **Real flood inventory** | **0.7235** |
| Published paper, same valley | 0.83 |

**The model looks dramatically better against another model (0.95) than
against reality (0.72).** This is the single clearest demonstration of
why Step 1's caveat was necessary and correct — if we had stopped after
Step 1 and reported "0.95 validated," that claim would have been false.

**Distance to river: the first reading was wrong.** `dist_to_river` alone
was reported as AUC 0.24, "far worse than random". That number came from
the scoring script, not from the floods. The script counts every tied cell
against the map, and 63% of the valley shares this criterion's lowest
class. It also counted the 56 records at one coordinate, 620 m from a
river, 56 times. Scored again:

| How `dist_to_river` is scored | AUC |
|---|---|
| Original script: classes, every record, ties counted against | 0.24 |
| Classes, every record, ties averaged | 0.47 |
| Classes, each flooded cell once, ties averaged | 0.54 |
| Raw distance, each flooded cell once | 0.60 (95% range about 0.53 to 0.66) |

Flooded cells sit at a median 452 m from a river, against 581 m
valley-wide. That is a weak signal in the expected direction. The records
do not state what caused each flood, so they do not show how much of the
valley's flooding is drainage failure.

**HAND showed a clear signal:** flooded cells sit at a median 2.5 m above
nearest drainage vs. 23.6 m valley-wide. Scored alone it does about as well
as elevation (0.74 and 0.75, each cell once). Neither Nepali paper we
reviewed uses HAND.

Full numbers: `METEOR_VALIDATION_RESULTS.md`, Part 2.

---

## Step 4 — Tune the citizen profile against real data

**What we did:** Wrote `backend/scripts/tune_citizen_profile.py` to
systematically test combinations of what Step 1–3 had taught us, all
scored against the real BIPAD inventory (not METEOR):

- Equal weights vs. published Kathmandu Valley weights
- Hardcoded (guessed) breaks vs. AOI-derived quantile breaks
- Including vs. excluding `dist_to_river`

**What we found** (every record counted separately, and with HAND weighted
1 in the "published weights" rows, not the 8 Citizen Mode uses):

| Configuration | AUC per record |
|---|---|
| Original defaults (equal weights, hardcoded breaks, 6 criteria) | 0.7235 |
| + published weights | 0.7399 |
| + quantile breaks | 0.7966 |
| + drop `dist_to_river` | 0.8112 |

**End state:** a 5-criterion profile (`hand`, `dem_elevation`,
`dem_slope`, `twi`, `drainage_density`) with published weights and
AOI-derived breaks. This is the configuration Citizen Mode runs (see
`backend/app/citizen/profile.py`). By the app's own method it scores
**AUC 0.77**.

### Why 0.81 became 0.77

Both numbers were reproduced on 23 December 2026 from the same 10 m
Copernicus layers and the same records:

| Step | Counted as | AUC |
|---|---|---|
| Tuning script, as reported (HAND weight 1) | 126 records | 0.8112 |
| Same script, HAND weight 8 as Citizen Mode uses | 126 records | 0.8173 |
| Same map, each flooded cell counted once | 42 cells | 0.7720 |
| Same, with the app's scoring code | 42 cells | **0.7693** |

- **Repeated locations explain nearly all of the gap.** 56 of the 126
  records share one coordinate, which the map ranks above about 88% of the
  valley. Counting each record separately lets that one place supply 44% of
  the score. Many records appear to be placed at a ward's centre, so the
  repeats are not 56 separate tests of the map.
- **The script scored a slightly different map.** It has no published weight
  for HAND and silently used 1.
- **The number of points was overstated.** The file holds 145 records, but 19
  are outside the mapped area.

**The "holdout" was not a holdout.** The 0.8110 came from scoring only the 80
records from 2020 onward. Those records were already part of the 126 used to
choose the criteria, weights and breaks, and 38 of them are in cells that
also flooded before 2020. Matching the first score was expected and says
nothing about new floods.

With only 42 cells the 0.77 is also uncertain: resampling the cells gives a
95% range of about 0.71 to 0.82.

---

## What this process demonstrates, in one paragraph

Citizen Mode's settings were compared against recorded floods rather than
guessed, and the map ranks flooded places clearly better than chance. The
supportable number is **AUC 0.77 across 42 flooded map cells**, not the 0.95
from comparing against another model. It describes how well the map fits
floods already used to choose its settings. How well it does on new floods is
not known.

## What's still missing (be honest about this too)

- **An independent test.** Choosing settings on one set of records and scoring
  on places and years not used for that choice has not been done.
- **Reporting bias in the inventory.** BIPAD records where people are, so
  dense urban areas are over-represented regardless of true hazard.
- **Point records, not flood extents.** Each BIPAD entry is one
  coordinate, not a mapped inundation boundary.
- **Only tested on Kathmandu Valley.** Nothing here has been checked
  against any other part of Nepal.
- **Rainfall is still not in the profile.** Four independent sources
  (Parajuli/Siraha, Bagmati basin, Lamjung, and this project's own
  literature review) all rank precipitation as a top factor.

## Files this process produced

| File | What it is |
|---|---|
| `backend/scripts/validate_against_meteor.py` | Step 1: METEOR benchmarking script |
| `backend/scripts/validate_against_inventory.py` | Step 3: real flood inventory validation script |
| `backend/scripts/tune_citizen_profile.py` | Step 4: profile tuning/selection script |
| `backend/data/raw/flood_inventory/ktm_flood_inventory.json` | The 145 harvested BIPAD flood points (a copy ships in `backend/app/citizen/resources/`) |
| `METEOR_VALIDATION_RESULTS.md` | Full numeric results, Parts 1 (METEOR) and 2 (inventory) |
| `LITERATURE_REVIEW_THRESHOLDS.md` | Literature findings and the borrowed-thresholds problem |
| `VALIDATION_PROCESS.md` | This file |

