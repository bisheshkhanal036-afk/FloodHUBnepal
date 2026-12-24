# {repo}: map layers for Khola

Prepared map layers of Nepal, read by the [Khola website](https://{owner}.github.io/{name}/). The layers are shared between {data_links} to keep each repository small enough for GitHub Pages.

| To find | Go to |
|---|---|
| **The website** | [Open Khola](https://{owner}.github.io/{name}/) |
| **Source code, methods and limitations** | [{source}](https://github.com/{owner}/{source}) |
| **Full credits and licences** | [DATA-LICENCES.txt](DATA-LICENCES.txt) |

## Layers in this repository

| Folder in `layers/` | Contents | Unit | Type | Value from stored code *c* | No data | Licence |
|---|---|---|---|---|---|---|
{layers}

## Format

- **Files:** each layer is split into {regions} GeoTIFF files, `r0.tif` to `r{last_region}.tif`, which together cover Nepal.
- **Grid:** {resolution} m cells in UTM Zone 45N ({crs}).
- **Values:** stored as whole-number codes to keep the files small. Use the formula in the table to get real values. They are rounded, so do not treat them as exact copies of the sources.

```python
import numpy as np
import rasterio

with rasterio.open("layers/{example}/r0.tif") as src:
    c = src.read(1).astype(float)
c[c == {example_nodata}] = np.nan
values = {example_code}
```

## Before you use them

The layers were cut, resampled and rounded for flood susceptibility mapping. For other work, go to the original sources. The providers do not endorse Khola. Each layer keeps its source's licence, and the MIT licence of the Khola code does not cover them.
