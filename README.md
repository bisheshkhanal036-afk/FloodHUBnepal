<div align="center">

<img src="ICON.png" alt="Khola logo" width="96">

# Khola

**Open flood susceptibility mapping for Nepal**

Choose an area, combine terrain, river, rainfall and land-surface data, and check the map against recorded floods. It all runs in your browser.

[![Use Khola](https://img.shields.io/badge/Use_Khola-online-1f7a8c)](https://bisheshkhanal036-afk.github.io/khola/)
[![Code licence: MIT](https://img.shields.io/badge/code-MIT-blue)](LICENSE)
[![Data licences](https://img.shields.io/badge/data-see_licences-lightgrey)](DATA-LICENCES.txt)
[![DOI](https://img.shields.io/badge/DOI-10.5281%2Fzenodo.25592973-orange)](https://doi.org/10.5281/zenodo.25592973)

[Use it](https://bisheshkhanal036-afk.github.io/khola/) ·
[Features](#features) ·
[Methods](#methods) ·
[Data](#data) ·
[Technology](#technology) ·
[Validation](#validation) ·
[Limitations](#limitations) ·
[Run it](#run-it) ·
[Cite](#cite)

</div>

![Khola in a browser, showing a flood susceptibility map of the Kathmandu Valley](docs/figures/khola-research-tool.jpg)

*The research tool with a map of the Kathmandu Valley from five terrain and drainage criteria. Green is lower susceptibility and red is higher.*

> [!IMPORTANT]
> Khola maps *relative susceptibility*: which places are more flood-prone than others in the chosen area. It does not predict flood probability, depth or timing. **It is not a flood warning service, and it has not been peer reviewed.** Where decisions affect safety, use it only together with local knowledge and hydraulic modelling.

## Features

| Step | What you can do |
|---|---|
| **1. Choose an area** | Draw a rectangle, pick one of 77 districts or a river basin, or import a boundary file |
| **2. Select criteria** | Combine up to 13 layers covering terrain, water, land, infrastructure and exposure, or start from a recommended set of seven |
| **3. Set class breaks** | Jenks natural breaks, quantiles, equal intervals or your own values, calculated for your area |
| **4. Set weights** | Equal weights, your own values, or AHP pairwise comparison with a consistency check (CR < 0.10) |
| **5. Map** | Compute a continuous score and five susceptibility classes |
| **6. Validate** | Compare the map with observed floods, using the success-rate curve and the flooded share of each class. Compare it with the METEOR flood model, or show that model on the map |
| **7. Use the results** | Download GeoTIFFs, report area, population and buildings by class, and screen candidate shelter sites |

**Citizen Mode** is a simpler view of the Kathmandu Valley. Tap a place to get a plain-language result in English or Nepali. It downloads about 5 MB of map data the first time.

![Citizen Mode, showing the result for one place in the Kathmandu Valley](docs/figures/khola-citizen-mode.jpg)

## Methods

```mermaid
flowchart LR
    A[Area of interest] --> B[Layers on one grid]
    B --> C[Score each criterion 1 to 5]
    C --> D[Weighted sum]
    D --> E[Susceptibility map]
    E --> F[Validation against observed floods]
    E --> G[GeoTIFFs, reports, shelter screening]
```

Khola uses GIS-based multi-criteria analysis [1], an approach already applied to floods in the Kathmandu Valley [3] and the Bagmati [4], Indrawati [5] and Koshi [6] basins.

1. **Alignment.** All layers share one grid in UTM Zone 45N (EPSG:32645). Resampling aligns the data but does not add detail to coarser sources.
2. **Scoring.** Each criterion is divided into classes from 1 (lowest susceptibility) to 5 (highest). By default the breaks come from the chosen area, because published breaks do not always transfer: those for the whole Bagmati basin put 57% of the Kathmandu Valley in a single elevation class.
3. **Weights.** Weights are equal, set by the user, or derived by the analytic hierarchy process [2]. The recommended setup gives equal weights to elevation, slope, topographic wetness, HAND, distance to river, drainage density and land cover. It is a starting point, not the best set for every place.
4. **Combination.** The score is the weighted sum *S = Σ wⱼcⱼ*, with weights that add up to 1.
5. **Missing data.** A cell with no value for any chosen criterion is left blank. Gaps are never treated as real values.
6. **Validation.** The success-rate curve [8] shows how much observed flooding falls in the highest-ranked land. An area under the curve (AUC) of 0.5 is no better than chance and 1.0 is perfect.

Height above nearest drainage (HAND) [7] is included because distance to a river can miss local drainage: HAND measures how far ground sits above the channel it drains to.

### Two versions

This repository holds both versions of Khola. The one [online](https://bisheshkhanal036-afk.github.io/khola/) is the browser version.

| | Browser version (online) | Server version |
|---|---|---|
| Runs on | The visitor's own device | A server with Docker |
| Grid | 30 m | 10 m |
| Elevation | Google GEM-15, gaps filled from Copernicus GLO-30 | Copernicus GLO-30 |
| Largest area | 15,000 km² (its bounding box) | 1,000 km² drawn |
| Population | HRSL, scaled in each district to the UNFPA 2023 projection | HRSL, not adjusted to official totals |
| NDVI and recent rainfall | No | Yes |
| Automatic class breaks | From land inside the area only | From the box around the area |
| Tied scores in the AUC | Shared evenly | Counted in map order |

## Technology

The online version has no server. The map layers are prepared once in Python and stored as compressed GeoTIFFs on GitHub Pages. The visitor's browser downloads only the parts it needs and does all the calculations itself.

| Part | Built with |
|---|---|
| Interface | React, Vite |
| Map | MapLibre GL JS |
| Raster files and coordinates | geotiff.js, Proj4js |
| Classes, AHP, map, AUC, report | Khola's own JavaScript, in a background web worker |
| Preparing the layers | Python with Rasterio, NumPy, SciPy, GeoPandas and pysheds |
| Server version | FastAPI, Docker |

**[How Khola works](docs/how-it-works.md)** explains the full process: how each layer is made, the formulas, a worked example and the known weaknesses.

## Data

| Group | Criterion | Source of the online layer | Licence |
|---|---|---|---|
| Terrain | Elevation, slope, topographic wetness index, HAND | Google GEM-15 v1.1, with Copernicus GLO-30 | CC BY 4.0; Copernicus terms |
| Water | Drainage density | Same as terrain | Same as terrain |
| | Distance to river | OpenStreetMap | ODbL 1.0 |
| | Annual rainfall | CHIRPS 2.0 | Public domain |
| | Modelled flood hazard (optional) | METEOR | ODbL 1.0 |
| Land | Land cover | ESA WorldCover 2021 | CC BY 4.0 |
| | Soil sand content | OpenLandMap | CC BY-SA 4.0 |
| Infrastructure | Distance to road | OpenStreetMap | ODbL 1.0 |
| Exposure | Building density | OpenStreetMap | ODbL 1.0 |
| | Population density | HRSL, scaled to UNFPA projections | CC BY 4.0; CC BY 3.0 IGO |

The exposure and infrastructure layers describe who or what could be affected, not where water goes. Leave them out for a map of physical susceptibility only. If you use METEOR as a criterion, do not also use it to check the map; the online version does not allow that comparison.

The full credits are in [DATA-LICENCES.txt](DATA-LICENCES.txt). The prepared layers are in [khola-data-1](https://github.com/bisheshkhanal036-afk/khola-data-1) and [khola-data-2](https://github.com/bisheshkhanal036-afk/khola-data-2).

## Validation

These figures are for the Kathmandu Valley, from the server version with five terrain and drainage criteria:

| Check | Result |
|---|---|
| **Recorded flood incidents** (BIPAD, 2011–2026) | AUC **0.77**, across 42 flooded map cells (126 records, many at the same place) |
| **Share of those cells in the High and Very High classes** | **31 of 42 (74%)**, on 38% of the mapped land |
| **Agreement with the METEOR flood model** (1-in-100-year river flood) | AUC **0.91** |

Citizen Mode in the browser version scores **0.75** against the same kind of records, in 43 cells.

**How to read them**

- The settings were chosen using the same incident records. The scores show how well the maps *fit* past floods, not how they would do on new ones.
- With only 42 cells, 0.77 is uncertain: its 95% range is about 0.71 to 0.82.
- METEOR is another model, so that row shows agreement, not accuracy.
- Results vary a lot from place to place. The maps match recorded floods well in some steep river valleys and much less well on the plains.

**Validate the map in your own area before relying on it.** How these figures were reached, including mistakes found and corrected on the way, is recorded in [VALIDATION_PROCESS.md](VALIDATION_PROCESS.md).

## Limitations

- Classes compare places within the chosen area. The same place can change class when the area changes.
- A 30 m cell is larger than most houses. Building dots take the class of their cell and are not an assessment of a building.
- Four of the seven recommended criteria describe closeness to water, so they overlap and together make up more than half of the score.
- A layer that hardly varies in the chosen area gets fixed breaks chosen for the Kathmandu Valley. The tool names any layer this happens to.
- Incident records favour populated places, and satellite flood maps can miss or misplace water.
- The Rasuwa 2026 footprint includes debris-flow damage, not only flooding.
- Shelter results are candidate buildings only. They have not been checked for access, capacity, ownership or structural safety.
- Buildings, roads and rivers missing from OpenStreetMap are missing here too.
- A fluent reader has not yet checked all of the Nepali text.

## Run it

**To use Khola, you do not need to install anything:** open <https://bisheshkhanal036-afk.github.io/khola/>.

<details>
<summary><b>Browser version: build and publish your own copy</b></summary>

[docs/browser-version.md](docs/browser-version.md) explains how to prepare the map layers, build the site, check it and publish it on GitHub Pages.

</details>

<details>
<summary><b>Server version: run it with Docker</b></summary>

```bash
docker compose up --build
```

Open <http://localhost:5173> for the app, or <http://localhost:8000/docs> for the API, which lets you run the same workflow from scripts.

Elevation, land cover and several other layers download when needed, so the first run is slower. Basin and district selection, rivers, roads, buildings and validation need local files that are not included here. See [the data configuration](backend/app/data/config.py) for sources and paths.

To host it publicly, on a server with your domain pointing to it and ports 80 and 443 open:

```bash
SITE_ADDRESS=your-domain.org docker compose -f compose.prod.yml up -d --build
```

This sets up HTTPS automatically and limits map size, simultaneous jobs, requests per visitor and disk use. See [`.env.example`](.env.example) for the settings and memory needs.

</details>

<details>
<summary><b>Tests</b></summary>

```bash
cd frontend && npm ci && npx vitest run
cd backend && python -m pytest
```

</details>

### Repository layout

| Path | Contents |
|---|---|
| [`frontend/`](frontend) | React and MapLibre web app |
| [`frontend/src/browser/`](frontend/src/browser) | The calculations of the browser version |
| [`backend/`](backend) | FastAPI service of the server version, and its tests |
| [`backend/scripts/`](backend/scripts) | Preparation of the national map layers |
| [`scripts/`](scripts) | Checks and staging before publishing |
| [`schemas/`](schemas) | Shared data contracts |
| [`SPEC.md`](SPEC.md) | Technical conventions |

### Related repositories

| Repository | Contents |
|---|---|
| [khola](https://github.com/bisheshkhanal036-afk/khola) | The published website |
| [khola-data-1](https://github.com/bisheshkhanal036-afk/khola-data-1), [khola-data-2](https://github.com/bisheshkhanal036-afk/khola-data-2) | The map layers that the website reads |

An [earlier demo](https://bisheshkhanal036-afk.github.io/FloodHUBnepal/) with fixed example maps is also still online.

## Cite

> Khanal, B., Roka, A., & Thapa, A. (2026). *Khola: flood susceptibility mapping for Nepal in the browser* (Version 1.0.0) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.25592973

The same details are in [CITATION.cff](CITATION.cff). Please also credit the [sources of the data](DATA-LICENCES.txt) you use.

## Licence

The code is under the [MIT License](LICENSE). It does not cover the data, which keep their own licences. The named waterways of the Kathmandu Valley in `ktm_waterways.json` and `ktm_named_waterways.geojson` are © OpenStreetMap contributors, under the [ODbL](https://www.openstreetmap.org/copyright).

The flood incident records from Nepal's BIPAD portal are not included, so Citizen Mode does not list past floods near a place. The Rasuwa 2026 flood map in the online data is for non-commercial use only.

## References

1. Malczewski J (2006). GIS-based multicriteria decision analysis: a survey of the literature. *Int. J. Geographical Information Science* 20, 703–726. [doi](https://doi.org/10.1080/13658810600661508)
2. Saaty TL (1977). A scaling method for priorities in hierarchical structures. *J. Mathematical Psychology* 15, 234–281. [doi](https://doi.org/10.1016/0022-2496%2877%2990033-5)
3. Chaudhary U et al. (2024). Flood susceptibility and risk mapping of Kathmandu Valley Watershed, Nepal. *Sustainability* 16(16), 7101. [doi](https://doi.org/10.3390/su16167101)
4. Malla S, Ohgushi K (2024). Flood vulnerability map of the Bagmati River basin, Nepal. *Smart Construction and Sustainable Cities* 2, 16. [doi](https://doi.org/10.1007/s44268-024-00041-7)
5. Subedi B et al. (2023). Flood hazard mapping using a multi-criteria decision analysis approach over the Indrawati River Basin. *Jalawaayu* 3(1), 25–42. [doi](https://doi.org/10.3126/jalawaayu.v3i1.52058)
6. Karki AK et al. (2025). Comparative analysis between AHP & Fuzzy AHP: flood susceptibility of Koshi River Basin. *J. Land Management and Geomatics Education* 7(1), 49–54. [doi](https://doi.org/10.3126/jlmge.v7i1.83217)
7. Nobre AD et al. (2011). Height Above the Nearest Drainage: a hydrologically relevant new terrain model. *J. Hydrology* 404, 13–29. [doi](https://doi.org/10.1016/j.jhydrol.2011.03.051)
8. Chung CJF, Fabbri AG (2003). Validation of spatial prediction models for landslide hazard mapping. *Natural Hazards* 30, 451–472. [doi](https://doi.org/10.1023/B:NHAZ.0000007172.62651.2b)
