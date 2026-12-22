<div align="center">

<img src="ICON.png" alt="Khola logo" width="96">

# Khola: flood susceptibility mapping for Nepal

**An open, GIS-based tool to build, test and export flood susceptibility maps from terrain, river, rainfall and land-surface data.**

[Features](#features) ·
[Background](#background) ·
[Methods](#methods) ·
[Validation](#validation) ·
[Run it](#run-it) ·
[Static demo](https://bisheshkhanal036-afk.github.io/FloodHUBnepal/)

</div>

![Flood susceptibility map of the Kathmandu Valley in Khola, with the valley floor and river corridors in red and the surrounding hills in green](docs/figures/kathmandu-map.jpg)

*Kathmandu Valley (about 725 km²) mapped in Khola from five terrain and drainage criteria. Green is lower susceptibility, red is higher. Grey gaps have no valid value for at least one criterion.*

Khola takes you from choosing an area to a map you can check against recorded floods and open in any GIS. Every choice that shapes the map, including the criteria, class breaks and weights, is visible and can be changed.

> [!IMPORTANT]
> Khola maps *relative susceptibility*: which places are more flood-prone than others in the chosen area. It does not predict flood probability, depth or timing, and it is not a warning service. Use it for research and early screening, together with local knowledge and hydraulic modelling where decisions affect safety.

## Features

| Step | What you can do |
|---|---|
| **1. Choose an area** | Draw a rectangle (up to 1,000 km²), pick a river basin or district, or import a boundary file |
| **2. Select criteria** | Combine up to 15 layers covering terrain, water, land, infrastructure and exposure |
| **3. Set class breaks** | Quantile, Jenks natural breaks, equal interval or your own values, calculated for your area |
| **4. Set weights** | Equal weights, your own values, or AHP pairwise comparison with a consistency check (CR < 0.10) |
| **5. Map** | Compute a continuous score and five susceptibility classes on a 10 m grid |
| **6. Validate** | Score the map against observed floods in Nepal, using AUC and flood frequency per class |
| **7. Use the results** | Download GeoTIFFs, report area, population and buildings by class, and screen candidate shelter sites |

**Citizen Mode** offers a simpler view of the Kathmandu Valley: tap a place and get a plain-language result in English or Nepali.

## Background

Floods depend on where water collects and how easily it drains. GIS-based multi-criteria analysis captures this by scoring layers such as elevation, slope and drainage, then combining them into one map [1]. The analytic hierarchy process (AHP) is a common way to set each layer's weight [2]. It has been used for flood mapping in Nepal, including the Kathmandu Valley [3], the Bagmati [4], Indrawati [5] and Koshi [6] basins.

Khola is built around three problems in this kind of mapping:

- **Class breaks do not always transfer.** Breaks published for the whole Bagmati basin put 57% of the Kathmandu Valley in a single elevation class and left the highest-risk class empty. Khola can calculate breaks from the area being mapped.
- **Distance to a river can miss local drainage.** Height above nearest drainage (HAND) measures how far ground sits above the channel it drains to [7]. Khola includes it as a criterion.
- **Maps are often hard to check.** Khola builds validation against recorded floods into the workflow.

## Methods

```mermaid
flowchart TB
    A[Area of interest] --> B[Align layers to a 10 m grid]
    B --> C[Score each criterion 1 to 5]
    C --> D[Combine with weights]
    D --> E[Susceptibility map]
    E --> F[Validation against observed floods]
    E --> G[GeoTIFFs, reports and shelter screening]
```

1. **Alignment.** Layers are projected to UTM Zone 45N on a shared 10 m grid. Continuous layers use bilinear resampling and categories use nearest neighbour. This aligns the data but does not add detail to coarser sources.
2. **Scoring.** Each criterion is ranked into classes from 1 (lowest susceptibility) to 5 (highest).
3. **Combination.** The score is the weighted sum *S = Σ wⱼcⱼ*, rescaled to 0–1, with weights that add up to 1.
4. **Missing data.** Nodata values must be declared for each layer, so gaps are not silently treated as real values.
5. **Validation.** The success-rate curve [8] shows how much observed flooding falls in the highest-ranked land. An AUC of 0.5 is no better than chance and 1.0 is perfect.

<details>
<summary><b>Criteria and data sources</b></summary>

| Group | Criteria | Source |
|---|---|---|
| Terrain | Elevation, slope, topographic wetness index, HAND | Copernicus GLO-30 |
| Water | Distance to river | OpenStreetMap |
| | Drainage density | Copernicus GLO-30 |
| | Annual and recent 7-day rainfall | CHIRPS |
| | Modelled flood hazard (optional) | METEOR |
| Land | Land cover | ESA WorldCover |
| | Vegetation (NDVI) | Sentinel-2 |
| | Soil sand content | OpenLandMap |
| Infrastructure | Distance to road | OpenStreetMap |
| Exposure | Building density | OpenStreetMap |
| | Population density | HRSL |

Exposure and access layers describe who or what could be affected, not where water goes. Leave them out for a map of physical susceptibility only. If you use METEOR as a criterion, do not also use it as the comparison.

Validation data include satellite flood maps from UNOSAT, EOS-RS and Copernicus EMS, and incident records from the BIPAD portal. Each source keeps its own licence. Raw data are not included in this repository.

</details>

## Validation

### Kathmandu Valley

We checked the map at the top of this page with the tool's own validation step:

| Check | Result |
|---|---|
| **Recorded flood incidents** (BIPAD, 2011–2026) | AUC **0.77**, across 42 flooded map cells |
| **Share of those cells in the High and Very High classes** | **31 of 42 (74%)**, on 38% of the mapped land |
| **Flood frequency by class** | Rises at every step from Very Low to Very High |
| **Agreement with the METEOR flood model** (1-in-100-year river flood) | AUC **0.91** |

The settings for this map were chosen using the same incident records, so 0.77 shows how well it *fits* them, not how it would do on new floods. METEOR is another model, so that row shows agreement, not accuracy.

### Across Nepal

A separate study tested the approach in basins that were not used to design it. Performance depended strongly on the event:

| Flood event | Basins | AUC |
|---|---|---|
| Rasuwa 2026 | 1 | 0.85 |
| Terai 2024 | 2 | 0.85 |
| Other BIPAD incidents | 8 | 0.56 |
| Far-west 2024 | 45 | 0.55 |

*Equal weights over eight criteria. Results near 0.5 are little better than chance.*

**Validate the map in your own area before relying on it.** The study also found that published expert weights had no consistent advantage over equal weights, so equal weights are a sensible starting point. [Read the weighting study](docs/weighting-study.md).

### Known limitations

- Incident records favour populated places, and satellite flood maps can miss or misplace water.
- The Rasuwa footprint includes debris-flow damage, not only flooding.
- Population totals in reports are not adjusted to the census and can be well above official figures.
- Shelter results are candidate buildings only. They have not been checked for access, capacity, ownership or structural safety.
- The tool has not been peer reviewed.

## Run it

You need [Docker](https://www.docker.com/).

```bash
git clone https://github.com/bisheshkhanal036-afk/FloodHUBnepal.git
cd FloodHUBnepal
docker compose up --build
```

Open <http://localhost:5173> for the app, or <http://localhost:8000/docs> for the API, which lets you run the same workflow from scripts.

Elevation, land cover and several other layers download when needed, so the first run is slower. Basin and district selection, rivers, roads, buildings and validation need local files that are not included here. See [the data configuration](backend/app/data/config.py) for sources and paths.

### Repository layout

| Path | Contents |
|---|---|
| [`backend/`](backend) | FastAPI service: data layers, AHP, mapping, validation and tests |
| [`frontend/`](frontend) | React and MapLibre web app |
| [`schemas/`](schemas) | Shared data contracts |
| [`SPEC.md`](SPEC.md) | Technical conventions |
| [`docs/weighting-study.md`](docs/weighting-study.md) | Study comparing expert and equal weights |

## Team

Aayush Roka · Bishesh Khanal · Anuj Thapa

To cite Khola, please reference this repository and the date you accessed it. A manuscript is in preparation.

## License

Released under the [MIT License](LICENSE). Third-party data keep their own licences.

## References

1. Malczewski J (2006). GIS-based multicriteria decision analysis: a survey of the literature. *Int. J. Geographical Information Science* 20, 703–726. [doi](https://doi.org/10.1080/13658810600661508)
2. Saaty TL (1977). A scaling method for priorities in hierarchical structures. *J. Mathematical Psychology* 15, 234–281. [doi](https://doi.org/10.1016/0022-2496%2877%2990033-5)
3. Chaudhary U et al. (2024). Flood susceptibility and risk mapping of Kathmandu Valley Watershed, Nepal. *Sustainability* 16(16), 7101. [doi](https://doi.org/10.3390/su16167101)
4. Malla S, Ohgushi K (2024). Flood vulnerability map of the Bagmati River basin, Nepal. *Smart Construction and Sustainable Cities* 2, 16. [doi](https://doi.org/10.1007/s44268-024-00041-7)
5. Subedi B et al. (2023). Flood hazard mapping using a multi-criteria decision analysis approach over the Indrawati River Basin. *Jalawaayu* 3(1), 25–42. [doi](https://doi.org/10.3126/jalawaayu.v3i1.52058)
6. Karki AK et al. (2025). Comparative analysis between AHP & Fuzzy AHP: flood susceptibility of Koshi River Basin. *J. Land Management and Geomatics Education* 7(1), 49–54. [doi](https://doi.org/10.3126/jlmge.v7i1.83217)
7. Nobre AD et al. (2011). Height Above the Nearest Drainage: a hydrologically relevant new terrain model. *J. Hydrology* 404, 13–29. [doi](https://doi.org/10.1016/j.jhydrol.2011.03.051)
8. Chung CJF, Fabbri AG (2003). Validation of spatial prediction models for landslide hazard mapping. *Natural Hazards* 30, 451–472. [doi](https://doi.org/10.1023/B:NHAZ.0000007172.62651.2b)
