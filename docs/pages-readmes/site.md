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
| **Source code, methods, validation and limitations** | [{source}](https://github.com/{owner}/{source}) |
| **Map layers** | {data_links} |
| **Data credits and licences** | [DATA-LICENCES.txt](DATA-LICENCES.txt) |

## What Khola does

Choose an area of Nepal, combine map layers such as elevation, slope and height above nearest drainage, set their weights, and get a map in five susceptibility classes. You can compare it with recorded floods and the METEOR flood model, summarise it by area, population and buildings, and download it as GeoTIFF. Citizen Mode gives a plain-language result for places in the Kathmandu Valley, in English and Nepali.

All calculations run in the visitor's browser. There is no server, account or database.

> [!IMPORTANT]
> Khola shows which places are more flood-prone than others in the chosen area. It does not predict flood probability, depth or timing. **It is not a flood warning service, and it has not been peer reviewed.**

## Cite

> Khanal, B., Roka, A., & Thapa, A. (2026). *Khola: flood susceptibility mapping for Nepal in the browser* (Version 1.0.0) [Computer software]. Zenodo. https://doi.org/10.5281/zenodo.25592973

## Licence

The code is under the [MIT License](LICENSE.txt). The data keep their own licences, listed in [DATA-LICENCES.txt](DATA-LICENCES.txt). The Rasuwa 2026 flood map is for non-commercial use only.
