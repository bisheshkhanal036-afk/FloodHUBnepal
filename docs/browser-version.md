# The browser version of Khola

This version of Khola needs no server. It is a set of files on GitHub Pages: the program, and map layers of Nepal prepared in advance. The visitor's browser downloads the parts it needs and makes the maps itself.

## How it differs from the server version

| | Server version | Browser version |
|---|---|---|
| Grid | 10 m | 30 m |
| Elevation | Copernicus GLO-30 | Google GEM-15, gaps filled from GLO-30 |
| Population | HRSL | HRSL, scaled in each district to the UNFPA 2023 projection |
| NDVI and recent rainfall | Yes | No |
| Buildings on the map | Outlines | A dot for each, coloured by its 30 m cell |
| River network | Your own stream threshold | One fixed threshold |
| Largest area | 1,000 km² drawn | 15,000 km² (its bounding box) |
| Cost | A server | None, within the limits below |

The two versions give slightly different results for the same area, because the grid and elevation differ.

## Where it lives

Three public repositories, each with its own GitHub Pages site under the same `github.io` address:

| Repository | Holds |
|---|---|
| `khola` | The site, the list of layers, places, recorded floods, buildings |
| `khola-data-1`, `khola-data-2` | The map layers, about half each |

The site can then be corrected without sending the map layers again. **These repositories hold only what the staging script makes. Never add another branch, folder or remote to them, and never push this repository's history there.** The older demo in `FloodHUBnepal` is separate and is not touched.

GitHub's limits: 1 GB for a site, 10 minutes for a deployment, 100 MiB for a file, 2 GB for a push, and about 100 GB of downloads a month ([Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits), [files](https://docs.github.com/en/repositories/working-with-files/managing-large-files/about-large-files-on-github), [pushes](https://docs.github.com/en/repositories/creating-and-managing-repositories/repository-limits)).

## 1. Make the data and the site

All commands are for PowerShell, from the top folder of this repository. Choose a work folder outside it.

```powershell
$work = "D:\khola-work"
$py = ".venv\Scripts\python.exe"

# Basin outlines of levels 8 and 9 from BasinATLAS (CC BY 4.0). HydroBASINS has the same
# outlines, but its licence does not allow handing them out as files.
$env:BASINS_SHAPEFILE_PATH = "$work\basinatlas_nepal_lev08.gpkg"
$env:BASINS_LEV09_SHAPEFILE_PATH = "$work\basinatlas_nepal_lev09.gpkg"

# The map tiles of Nepal (many hours), then the files for the site
& $py backend\scripts\build_national_layers.py --source "$work\src" --out "$work\tiles"
& $py backend\scripts\pack_browser_site.py --tiles "$work\tiles" --census "$work\npl_admpop_adm2_2023.csv" --out "$work\nepal" `
    --skip-events nepal_bipad_flood_points nepal_2024_west_eosrs nepal_2024_west_mbrsc

# The picture of METEOR's flood model
& $py backend\scripts\make_meteor_tiles.py --source "$work\src\meteor\FD_1in100.tif" --out "$work\nepal\meteor"

# The site
cd frontend
npx vite build -c vite.browser.config.js --outDir "$work\build" --emptyOutDir
cd ..
```

The three skipped floods have no confirmed licence. Leave them out until their owners agree.

## 2. Stage and check

```powershell
& $py scripts\stage_pages_site.py --site "$work\build" --data "$work\nepal" --out "$work\staging" `
    --data-repos khola-data-1 khola-data-2 --allow-email FIRST@ADDRESS SECOND@ADDRESS
```

The script refuses, with reasons, if something is missing, too large or private. `--allow-email` lists the addresses that the credits page shows on purpose. Go on only if the last line starts with `Ready`.

Each folder also gets a README, made from the templates in [`docs/pages-readmes/`](pages-readmes). Change the templates, not the published files.

`--data-repos` needs a site that reads each layer's `base` from the manifest (`readCodes` in `frontend/src/browser/data.js`). Without that, maps fail in the next step.

Try the result, exactly as it will be laid out online:

```powershell
cd frontend
npx vite preview -c vite.browser.config.js --outDir "$work\staging" --port 4180
```

Open <http://localhost:4180/khola/>, make a map of a district, and try the validation and shelter steps.

## 3. Publish

Do this once, after everyone has agreed. Replace `OWNER` with the GitHub account. In your GitHub e-mail settings, copy your `users.noreply.github.com` address: the address in a commit is public for good.

Create three empty public repositories on GitHub (no README): `khola`, `khola-data-1` and `khola-data-2`. Then send the data first, one layer at a time, which keeps every push small:

```powershell
$owner = "OWNER"
$mail  = "NUMBER+OWNER@users.noreply.github.com"

foreach ($repo in "khola-data-1", "khola-data-2", "khola") {
    robocopy "$work\staging\$repo" "$work\publish\$repo" /MIR /XD .git /NFL /NDL
    cd "$work\publish\$repo"
    git init -b main
    git config user.name $owner
    git config user.email $mail
    git config core.autocrlf false
    git remote add origin "https://github.com/$owner/$repo.git"
    if (Test-Path layers) {
        foreach ($layer in Get-ChildItem layers -Directory) {
            git add "layers/$($layer.Name)"
            git commit -q -m "Add $($layer.Name)"
            git push -u origin main
            if ($LASTEXITCODE -ne 0) { throw "The push of $($layer.Name) failed" }
        }
    }
    git add -A
    git commit -q -m "Publish Khola"
    git push -u origin main
    if ($LASTEXITCODE -ne 0) { throw "The push of $repo failed" }
}
```

If a push fails, run `git push` again in that folder, then carry on with the layers that are left.

When all three are complete, turn on Pages in each, the data repositories first: **Settings > Pages > Deploy from a branch > main, / (root) > Save**. Turning it on last means one deployment instead of one per push. Watch it in the **Actions** tab. If it stops after 10 minutes, choose **Re-run jobs**; if it stops again, share the layers over more repositories.

A data repository has no front page, so a 404 at its own address is normal.

## 4. Check the live site

```powershell
$site = "https://OWNER.github.io"
curl.exe -sI "$site/khola/"                                    # 200
curl.exe -s  "$site/khola/browser-data/nepal/manifest.json"    # shows each layer's "base"
curl.exe -s -o NUL -D - -H "Range: bytes=0-999" "$site/khola-data-1/layers/LAYER/r0.tif"
```

The last one must say `206 Partial Content` and `Content-Length: 1000`, without `Content-Encoding`. Then open the site in a private window, on a phone too, and make a map in the west and one in the east. Check that the older demo still opens.

## Update

**The site only.** Build and stage again (steps 1 and 2), then:

```powershell
robocopy "$work\staging\khola" "$work\publish\khola" /MIR /XD .git /NFL /NDL
cd "$work\publish\khola"
git add -A; git commit -m "Say what changed"; git push
```

Keep the same `--data-repos` names and the same data. Layers are shared out by size, so changed data can move a layer to the other repository.

**The map data.** Use new repository names, such as `khola-data-3` and `khola-data-4`. Publish them as in step 3, wait until they work, and update `khola` last. Visitors never get half of each, the old data stays ready for a rollback, and no repository collects old copies. Delete the old ones after a few weeks.

GitHub tells browsers to keep files for 10 minutes, so a change can take that long to show.

## Roll back

```powershell
cd "$work\publish\khola"
git revert --no-edit HEAD
git push
```

This also returns to the earlier map data, as long as its repositories still exist. To take the site offline, use **Settings > Pages > Unpublish site**.

Something private that was pushed stays in the history after a rollback. Delete the repository, change any leaked key, and publish again from a clean folder.
