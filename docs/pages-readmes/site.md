<div align="center">

<img src="icon-small.png" alt="Khola logo" width="72">

# Khola

**Open flood susceptibility mapping for Nepal**

### [Open the website](https://{owner}.github.io/{name}/)

</div>

![Khola in a browser, showing a flood susceptibility map of the Kathmandu Valley]({figures}/khola-research-tool.jpg)

This repository holds the **published website**: the built program, the district and basin outlines, the recorded floods, the building points and the picture of the METEOR flood model. It is made by a script, so please do not edit the files here.

| To find | Go to |
|---|---|
| **Full explanation of the software and methods** | [How Khola works](https://github.com/{owner}/{source}/blob/launch/app/docs/how-it-works.md) |
| **Source code, validation and limitations** | [{source}](https://github.com/{owner}/{source}) |
| **Map layers** | {data_links} |
| **Data credits and licences** | [DATA-LICENCES.txt](DATA-LICENCES.txt) |

## What Khola does

Choose an area of Nepal, combine map layers such as elevation, slope and height above nearest drainage, set their weights, and get a map in five susceptibility classes. You can compare it with recorded floods and the METEOR flood model, summarise it by area, population and buildings, and download it as GeoTIFF. Citizen Mode gives a plain-language result for places in the Kathmandu Valley, in English and Nepali.

## How it works

```mermaid
flowchart LR
    A[Choose an area] --> B[Download only the<br/>layers for that area]
    B --> C[Score each layer 1 to 5]
    C --> D[Weighted sum]
    D --> E[Map in five classes]
    E --> F[Compare with recorded floods]
    E --> G[Report and GeoTIFFs]
```

| Part | How it is done |
|---|---|
| **Where it runs** | In the visitor's browser. There is no server, account or database |
| **Map and interface** | MapLibre GL JS and React |
| **Map layers** | Compressed 30 m GeoTIFFs, prepared in Python and read in small pieces with geotiff.js |
| **Terrain and water flow** | Google GEM-15 elevation, with slope, wetness, drainage and height above nearest drainage worked out from it |
| **Class breaks** | Jenks natural breaks from the chosen area, or quantiles, equal intervals or typed values |
| **Weights** | Equal, typed in, or from the analytic hierarchy process (AHP) with a consistency check |
| **Checking** | Success-rate curve and its AUC against recorded floods |

> [!IMPORTANT]
> Khola shows which places are more flood-prone than others in the chosen area. It does not predict flood probability, depth or timing. **It is not a flood warning service, and it has not been peer reviewed.**

## Cite

> Khanal, B., Roka, A., & Thapa, A. (2026). *Khola: flood susceptibility mapping for Nepal in the browser* (Version 1.0.0) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.25592973

## Licence

The code is under the [MIT License](LICENSE.txt). The data keep their own licences, listed in [DATA-LICENCES.txt](DATA-LICENCES.txt). The Rasuwa 2026 flood map is for non-commercial use only.
