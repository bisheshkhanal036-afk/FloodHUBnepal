# How Khola works

This page describes the software behind Khola, how its map layers are made, and the method that turns them into a flood susceptibility map. It covers the [online version](https://bisheshkhanal036-afk.github.io/khola/), which runs in the visitor's browser. [Server version](#server-version) lists what differs in the other one.

[At a glance](#at-a-glance) · [Software](#software) · [Preparing the layers](#preparing-the-layers) · [Making a map](#making-a-map) · [Checking a map](#checking-a-map) · [Citizen Mode](#citizen-mode) · [Server version](#server-version) · [Known weaknesses](#known-weaknesses) · [References](#references)

## At a glance

```mermaid
flowchart TB
    subgraph once["Done once, on the team's computer"]
        A["Open data: elevation, OpenStreetMap,<br/>land cover, soil, rainfall, population"] --> B["Python: terrain and distance layers<br/>on a 10 m grid"]
        B --> C["Averaged to 30 m and packed<br/>as compressed GeoTIFF"]
    end
    C --> D[("GitHub Pages:<br/>static files only")]
    subgraph visit["Done in the visitor's browser"]
        E["Downloads only the parts<br/>that cover the chosen area"] --> F["Background worker: class breaks,<br/>weights, map, AUC, report"]
        F --> G["Map, charts and<br/>GeoTIFF downloads"]
    end
    D --> E
```

No server does any calculation. The chosen area, weights and results stay in the visitor's browser. Background map pictures come from OpenStreetMap, Esri and OpenTopoMap, and fonts from Google, so those services can see that a visitor asked for them.

## Software

| Task | Tool | Why |
|---|---|---|
| Interface | [React](https://react.dev) 18, built with [Vite](https://vite.dev) 5 | |
| Interactive map | [MapLibre GL JS](https://maplibre.org) 5 | Draws with the graphics chip, so hundreds of thousands of building dots stay smooth |
| Reading and writing rasters | [geotiff.js](https://geotiffjs.github.io) 2 | Reads single blocks of a GeoTIFF over the web, so whole files are never downloaded |
| Coordinates | [Proj4js](http://proj4js.org) 2 | Converts between longitude/latitude and UTM Zone 45N |
| Imported shapefiles | [shpjs](https://github.com/calvinmetcalf/shapefile-js) 6 | |
| Calculations | Khola's own JavaScript, in a [web worker](https://developer.mozilla.org/en-US/docs/Web/API/Web_Workers_API) | Runs in the background, so the page does not freeze |
| Preparing the layers | Python with [Rasterio](https://rasterio.readthedocs.io), [NumPy](https://numpy.org), [SciPy](https://scipy.org), [GeoPandas](https://geopandas.org) and [pysheds](https://github.com/mdbartos/pysheds) | pysheds does the water-flow analysis |
| Hosting | [GitHub Pages](https://pages.github.com) | Free, with no server to maintain |
| Tests | [Vitest](https://vitest.dev) and [pytest](https://pytest.org) | |

The calculation code is in [`frontend/src/browser/`](../frontend/src/browser): `engine.js` (classes and weighted sum), `jenks.js`, `ahp.js`, `analysis.js` (AUC, report and shelters) and `citizen.js`.

## Preparing the layers

[`build_national_layers.py`](../backend/scripts/build_national_layers.py) cuts Nepal into tiles of 15.36 km and works out each one on a 10 m grid with a 2.4 km margin around it. The results are averaged to 30 m. Everything uses UTM Zone 45N (EPSG:32645).

**Elevation.** Google's GEM-15 terrain model is the main source. Its gaps are filled from Copernicus GLO-30. The height difference between the two models is carried across each gap, so that filling does not leave a step at its edge.

**Layers calculated from elevation**

| Layer | How it is calculated |
|---|---|
| Slope | Horn's method on a 3 × 3 window [1] |
| Flow direction and accumulation | Pits and depressions filled, flat areas resolved, then each cell drains to one of its eight neighbours (D8) [2] |
| Topographic wetness index | ln(*a* / tan *β*), where *a* is the upslope area per metre of contour and *β* the slope [3] |
| Stream network | Cells that collect water from at least 500 cells of 10 m (0.05 km²) |
| HAND | Height above the stream cell that a place drains to, following the flow path [4] |
| Drainage density | Stream length per km² within 500 m |

**Other layers**

| Layer | How it is prepared |
|---|---|
| Distance to river, distance to road | Straight-line distance to the nearest OpenStreetMap feature |
| Building density | Share of the ground within 200 m that OpenStreetMap buildings cover |
| Population | HRSL, scaled so that each district matches its UNFPA 2023 projection |
| Land cover, soil, rainfall, METEOR flood depth | Resampled to the common grid |

Resampling lines the layers up. It does not add detail: rainfall, for example, is still much coarser than 30 m.

**Packing.** Values are rounded and stored as one- or two-byte codes, then compressed. The formulas that turn codes back into values are in the READMEs of [khola-data-1](https://github.com/bisheshkhanal036-afk/khola-data-1) and [khola-data-2](https://github.com/bisheshkhanal036-afk/khola-data-2).

## Making a map

1. **Load.** The browser downloads the blocks that cover the chosen area, up to a bounding box of 15,000 km². Cells outside a district, basin or imported boundary are ignored.
2. **Set class breaks.** Each continuous layer is split into five classes. The default is Jenks natural breaks, which keep similar values together, calculated with Fisher's exact method [5] from every cell in the area. Quantiles, equal intervals and typed values are also available. Land cover has a fixed class for each type.
3. **Score.** Class 5 is the most flood-prone. Low elevation, gentle slope, low HAND, high wetness, short distance to a river and high drainage density all score high.
4. **Weight.** Weights are equal, typed in, or derived by the analytic hierarchy process (AHP) [6]. AHP turns pairwise judgements ("slope matters twice as much as soil") into weights, using the principal eigenvector of the comparison matrix. Groups of criteria are compared first, then the criteria within each group. Khola also reports the consistency ratio, which should be below 0.10.
5. **Combine.** For each cell, *S = Σ wⱼcⱼ*, where *wⱼ* is the weight of criterion *j* and *cⱼ* its class. The score is shown on a scale from 0 to 1 as (*S* − 1) / 4. Rounding *S* to the nearest whole number gives the susceptibility class, from Very Low to Very High.
6. **Leave gaps blank.** If any chosen layer has no value in a cell, the cell gets no score.

**Example.** Two criteria: elevation in class 5 with weight 0.6, and slope in class 3 with weight 0.4. *S* = 0.6 × 5 + 0.4 × 3 = 4.2, so the score is (4.2 − 1) / 4 = 0.80 and the class is 4, High.

The recommended setup gives equal weights to seven criteria: elevation, slope, topographic wetness, HAND, distance to river, drainage density and land cover. It is a starting point, not the best set for every place.

## Checking a map

| Tool | What it does |
|---|---|
| **Recorded floods** | Ranks the land from highest to lowest score and counts how much of a mapped flood falls in the top part (success-rate curve [7]). The area under the curve (AUC) is 0.5 for chance and 1.0 for a perfect match. Cells with the same score share the flooding evenly |
| **METEOR comparison** | Compares the map with a model of a 1-in-100-year river flood. This shows agreement between two models, not accuracy. It is switched off if METEOR is one of the criteria |
| **Report** | Adds up area, population and buildings in each class |
| **Shelter screening** | Takes buildings of at least 250 m² outside the High and Very High classes. Ranks them by susceptibility class, distance to a road and nearby population. The results are candidates to visit, not approved shelters |

Results for the Kathmandu Valley are in the [README](../README.md#validation). [VALIDATION_PROCESS.md](../VALIDATION_PROCESS.md) records how they were reached, including mistakes that were found and corrected.

## Citizen Mode

Citizen Mode uses one fixed setup for the Kathmandu Valley: five layers, with quantile breaks taken from the valley itself.

| Layer | Points | Share of the score |
|---|---|---|
| Elevation | 22 | 37% |
| Slope | 16 | 27% |
| Topographic wetness | 10 | 17% |
| HAND | 8 | 13% |
| Drainage density | 4 | 7% |

The points come from a published study of the valley [8], with one exception. That study does not use HAND, so the team gave HAND the points the study gives to distance from rivers. The study's other criteria are left out. Shares are rounded, so they add up to 101%.

## Server version

The same repository holds a version that runs on a server. It uses [FastAPI](https://fastapi.tiangolo.com) with the Python tools above and [jenkspy](https://github.com/mthh/jenkspy) for natural breaks, and is packaged with [Docker](https://www.docker.com). It maps on a 10 m grid and adds NDVI and recent rainfall. The [README](../README.md#two-versions) compares the two. It is not online at present.

## Known weaknesses

- **Upstream area is cut off at tile edges.** Flow is worked out tile by tile, so water from beyond the 2.4 km margin is not counted. On large rivers this makes flow accumulation, and so the wetness index, too low.
- **Classes are relative.** Breaks come from the chosen area, so the same place can change class when the area changes.
- **Some criteria overlap.** Elevation, slope, wetness, HAND and drainage density all come from the same terrain model.
- **There is no hydraulic modelling.** Khola does not simulate water, so it cannot give depth, speed, timing or probability.
- **It has not been peer reviewed**, and it is not a flood warning service.

The [README](../README.md#limitations) lists further limitations.

## References

1. Horn BKP (1981). Hill shading and the reflectance map. *Proceedings of the IEEE* 69(1), 14–47. [doi](https://doi.org/10.1109/PROC.1981.11918)
2. O'Callaghan JF, Mark DM (1984). The extraction of drainage networks from digital elevation data. *Computer Vision, Graphics, and Image Processing* 28(3), 323–344. [doi](https://doi.org/10.1016/S0734-189X%2884%2980011-0)
3. Moore ID, Grayson RB, Ladson AR (1991). Digital terrain modelling: a review of hydrological, geomorphological, and biological applications. *Hydrological Processes* 5(1), 3–30. [doi](https://doi.org/10.1002/hyp.3360050103)
4. Nobre AD et al. (2011). Height Above the Nearest Drainage: a hydrologically relevant new terrain model. *J. Hydrology* 404, 13–29. [doi](https://doi.org/10.1016/j.jhydrol.2011.03.051)
5. Fisher WD (1958). On grouping for maximum homogeneity. *J. American Statistical Association* 53(284), 789–798. [doi](https://doi.org/10.1080/01621459.1958.10501479)
6. Saaty TL (1977). A scaling method for priorities in hierarchical structures. *J. Mathematical Psychology* 15, 234–281. [doi](https://doi.org/10.1016/0022-2496%2877%2990033-5)
7. Chung CJF, Fabbri AG (2003). Validation of spatial prediction models for landslide hazard mapping. *Natural Hazards* 30, 451–472. [doi](https://doi.org/10.1023/B:NHAZ.0000007172.62651.2b)
8. Chaudhary U et al. (2024). Flood susceptibility and risk mapping of Kathmandu Valley Watershed, Nepal. *Sustainability* 16(16), 7101. [doi](https://doi.org/10.3390/su16167101)
