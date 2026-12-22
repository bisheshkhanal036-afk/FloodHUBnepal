<div align="center">

<img src="ICON.png" alt="Khola logo" width="96">

# Khola: FloodHUB Nepal

**Do expert weights improve flood susceptibility maps? A test across Nepal, with an open web tool.**

[**Explore the live demo**](https://bisheshkhanal036-afk.github.io/FloodHUBnepal/) ·
[Background](#background) ·
[Methods](#methods) ·
[Results](#results) ·
[Run the app](#run-the-app)

</div>

> [!IMPORTANT]
> This is research, not a flood warning service. The maps rank *relative susceptibility*. They do not give flood probability, water depth or a forecast, and they do not certify any building or shelter as safe. The study is unpublished and has not been peer reviewed.

[![The Khola research demo](docs/figures/demo.png)](https://bisheshkhanal036-afk.github.io/FloodHUBnepal/)

## Overview

Many flood maps combine layers such as elevation, slope and distance to rivers, then use expert judgement to decide how much each layer counts. We took 11 published sets of expert weights and compared them with the simplest alternative: giving every layer the same weight.

| | |
|---|---|
| **Study area** | Nepal, with 69 river basins that have usable flood observations |
| **Compared** | 11 published expert weight sets, equal weights and fitted weights |
| **Checked against** | Satellite flood maps and recorded flood incidents |
| **Main finding** | Expert weights showed no consistent predictive advantage over equal weights, but the choice of weights still changed who and what the maps flagged |

## Background

**Weighting by expert judgement.** GIS-based multi-criteria analysis combines terrain, drainage and land-surface layers into one score [1]. The analytic hierarchy process (AHP) sets the weights by asking experts to compare criteria in pairs [2]. It has been applied across Nepal, from the Kathmandu Valley [3] to the Bagmati [4], Indrawati [5] and Koshi [6] basins, with markedly different weights.

**Reasons to question the weights.** Work on decision-making has long shown that equal-weight models can perform well against more elaborate ones [7, 8]. Earlier studies have compared expert and equal weights for natural hazards along roads [9] and tested how sensitive AHP flood maps are to their weights [10].

**The gap.** A comparison only tests the *weights* if both maps use the *same criteria*. Otherwise an extra layer can look like better judgement. We compare many published weight sets in one workflow with matched criteria, then ask what the differences mean for exposure estimates and shelter planning.

## Methods

```mermaid
flowchart LR
    A[Open data<br/>terrain, rivers,<br/>soil, land cover] --> B[8 criteria<br/>scored 1 to 5]
    B --> C{Weights}
    C --> D[11 expert sets]
    C --> E[Equal]
    C --> F[Fitted]
    D & E & F --> G[Susceptibility maps]
    G --> H[Checked against<br/>observed floods]
    G --> I[Population exposure<br/>and shelter lists]
```

1. **Criteria.** Elevation, slope, topographic wetness, height above nearest drainage (HAND), drainage density, distance to river, soil sand content and land cover, on a 10 m grid. The grid aligns the layers; it does not add detail to coarser sources.
2. **Score.** Each criterion is ranked into five classes. The susceptibility score is their weighted sum, *S = Σ wⱼcⱼ*.
3. **Fair comparison.** Each expert set is compared with equal weights over exactly the criteria that set uses.
4. **Validation.** We measure how well each map ranks flooded above non-flooded locations (AUC), using spatial-block bootstrap intervals. Fitted weights are tested on flood events they were not trained on.
5. **Equivalence rule.** Two maps count as equivalent only if the whole 90% interval of their AUC difference lies within ±0.02 in every event group.
6. **Consequences.** We compare population in high-susceptibility areas (classes 4–5) nationally, and top-20 candidate shelter lists in the Kathmandu basin.

A 13-basin pilot informed the design. The main plan was recorded in the project repository before the main analysis; it was not registered externally.

<details>
<summary><b>Data sources</b></summary>

| Data | Source |
|---|---|
| Elevation and terrain | Copernicus GLO-30 |
| Land cover | ESA WorldCover 2021 |
| Soil sand content | OpenLandMap |
| Rivers, roads, buildings | OpenStreetMap |
| Basins | HydroBASINS |
| Population | HRSL, calibrated to UNFPA 2023 district projections |
| District boundaries | Survey Department of Nepal and UN Resident Coordinator's Office, via OCHA HDX |
| Flood observations | UNOSAT, EOS-RS (via Sentinel Asia), Copernicus EMS, project digitisation, and BIPAD incident records |

Each source keeps its own licence. Raw data are not included in this repository.

</details>

## Results

### 1. Expert weights had no consistent advantage

Only **2 of 11** expert sets met the equivalence rule in every event group, and both were close to equal weights already. The others were mixed: some did better than equal weights in places, others worse. Not meeting the rule does not show that a set is better or worse.

![AUC difference between equal and expert weights for 11 published weight sets across four event groups](docs/figures/fig3_equivalence.png)

*Difference in AUC, equal minus expert weights, over the same criteria. Right of zero favours equal weights. Shaded band: ±0.02 margin.*

In a follow-up test on flood maps from other years, adding the HAND layer improved AUC by 0.020 (95% CI 0.005 to 0.034). This comparison was added after the original plan.

### 2. The weights change how many people appear exposed

Depending on the weights, high-susceptibility areas covered **12–31%** of the mapped land and held **11.6 to 22.4 million people**. District *rankings* were much steadier (median Kendall's τ 0.91).

![Population in high-susceptibility areas by district, and agreement between district rankings](docs/figures/fig6_exposure.png)

*(a) People in classes 4–5 by district, using the median expert weights. (b) Agreement between district rankings under different weights. These are people living in areas ranked as susceptible, not people expected to flood.*

### 3. Shelter shortlists are fragile

Expert sets rarely agreed on the best candidate shelter buildings in the Kathmandu basin. The median overlap between two top-20 lists was only **0.14** (Jaccard index, where 1 means identical).

![Overlap between top-20 candidate shelter lists](docs/figures/fig7_shelters.png)

### What this suggests

- Report an equal-weight map with the same criteria as a baseline.
- Test maps on flood events that were not used to build them.
- Show how exposure totals and shortlists change with the weights, not just one map.

### Limitations

- Evidence is uneven: 45 of the 56 non-pilot basins come from one far-west flood event, where all maps performed weakly.
- Satellite flood maps and incident reports are imperfect, and unflagged locations are not confirmed dry.
- The Rasuwa 2026 footprint includes mass-movement damage, not only flooding.
- Shelter candidates were not checked in the field for access, capacity, ownership or structural safety.

## The web app

The repository contains the interactive tool:

- **Citizen Mode:** tap a point in the Kathmandu Valley for a plain-language susceptibility result, in English or Nepali.
- **Researcher tool:** choose an area, select criteria, set weights (equal, manual or AHP) and compute a map, with reports and validation.

The app and the study share the same approach but differ in details such as criteria, class breaks and population data, so app results will not match the figures above exactly.

### Run the app

You need [Docker](https://www.docker.com/).

```bash
git clone https://github.com/bisheshkhanal036-afk/FloodHUBnepal.git
cd FloodHUBnepal
docker compose up --build
```

Then open <http://localhost:5173>. The API documentation is at <http://localhost:8000/docs>.

Elevation, land cover and several other layers download when needed, so the first run is slower. Basin and district selection, rivers, roads, buildings and flood validation need local files that are not included here. See [the data configuration](backend/app/data/config.py) for sources and paths.

### Repository layout

| Path | Contents |
|---|---|
| [`backend/`](backend) | FastAPI service: data, AHP, mapping and validation |
| [`frontend/`](frontend) | React and MapLibre web client |
| [`schemas/`](schemas) | Shared data contracts |
| [`docs/figures/`](docs/figures) | Figures on this page |
| [`SPEC.md`](SPEC.md) | Technical conventions |

The study's analysis code, full results and manuscript are not in this branch yet.

## Team

Aayush Roka · Bishesh Khanal · Anuj Thapa

## Citing this work

A manuscript is in preparation. Until it is available, please cite this repository and the date you accessed it.

## References

1. Malczewski J (2006). GIS-based multicriteria decision analysis: a survey of the literature. *Int. J. Geographical Information Science* 20, 703–726. [doi](https://doi.org/10.1080/13658810600661508)
2. Saaty TL (1977). A scaling method for priorities in hierarchical structures. *J. Mathematical Psychology* 15, 234–281. [doi](https://doi.org/10.1016/0022-2496%2877%2990033-5)
3. Chaudhary U et al. (2024). Flood susceptibility and risk mapping of Kathmandu Valley Watershed, Nepal. *Sustainability* 16(16), 7101. [doi](https://doi.org/10.3390/su16167101)
4. Malla S, Ohgushi K (2024). Flood vulnerability map of the Bagmati River basin, Nepal. *Smart Construction and Sustainable Cities* 2, 16. [doi](https://doi.org/10.1007/s44268-024-00041-7)
5. Subedi B et al. (2023). Flood hazard mapping using a multi-criteria decision analysis approach over the Indrawati River Basin. *Jalawaayu* 3(1), 25–42. [doi](https://doi.org/10.3126/jalawaayu.v3i1.52058)
6. Karki AK et al. (2025). Comparative analysis between AHP & Fuzzy AHP: flood susceptibility of Koshi River Basin. *J. Land Management and Geomatics Education* 7(1), 49–54. [doi](https://doi.org/10.3126/jlmge.v7i1.83217)
7. Einhorn HJ, Hogarth RM (1975). Unit weighting schemes for decision making. *Organizational Behavior and Human Performance* 13, 171–192. [doi](https://doi.org/10.1016/0030-5073%2875%2990044-6)
8. Dawes RM (1979). The robust beauty of improper linear models in decision making. *American Psychologist* 34, 571–582. [doi](https://doi.org/10.1037/0003-066X.34.7.571)
9. Karlsson CSJ et al. (2017). Natural hazard susceptibility assessment for road planning using spatial multi-criteria analysis. *Environmental Management* 60, 823–851. [doi](https://doi.org/10.1007/s00267-017-0912-6)
10. Zhang H et al. (2021). Evaluating the weight sensitivity in AHP-based flood risk estimation models. *arXiv* 2107.13368 (preprint). [doi](https://doi.org/10.48550/arXiv.2107.13368)
