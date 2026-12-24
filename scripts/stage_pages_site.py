"""Make the clean folders that are published on GitHub Pages. Nothing is sent anywhere.

  python stage_pages_site.py --site BUILD --data PACK --out STAGING [--data-repos NAME ...]

--site is a finished `vite build -c vite.browser.config.js`; --data is a folder made by
backend/scripts/pack_browser_site.py. STAGING gets one folder per repository:

  khola/           the site, the manifest, places, recorded floods and buildings
  khola-data-1/    map layers, shared out by size over the names in --data-repos
  khola-data-2/

Each also gets its credits and a README, made from docs/pages-readmes/.

Without --data-repos the layers stay in the site's own folder. With it, the manifest says
where each layer is ("base"), which src/browser/data.js has to read.

Every file is checked before anything is written. If one is too large, missing, or should
not be public, the reasons are printed, nothing is staged and the exit code is 1.
"""

from __future__ import annotations

import argparse
import getpass
import json
import re
import shutil
import subprocess
import sys
from collections import Counter
from pathlib import Path

DATA_PATH = "browser-data/nepal"
MARKER = ".made-by-stage-pages-site"
MAX_FILE_BYTES = 95e6  # GitHub refuses files over 100 MiB
MAX_REPO_BYTES = 950e6  # a Pages site may be 1 GB
MAX_FOLDER_ENTRIES = 3000  # GitHub's recommendation

# The same names as LAYERS in backend/scripts/build_national_layers.py.
REQUIRED_LAYERS = {
    "dem_elevation", "dem_slope", "twi", "hand", "drainage_density", "dist_to_river", "dist_to_road",
    "building_density", "population_density", "worldcover_land_cover", "soil_infiltration",
    "precipitation_chirps", "flood_hazard_meteor"}
UNCLEARED_EVENTS = {"nepal_bipad_flood_points", "nepal_2024_west_eosrs", "nepal_2024_west_mbrsc"}

TEXT_TYPES = {".html", ".js", ".css", ".json", ".geojson", ".svg", ".txt"}
PUBLIC_TYPES = TEXT_TYPES | {".tif", ".png", ".jpg", ".jpeg", ".webp", ".ico", ".woff", ".woff2", ".wasm",
                             ".bin"}  # building points, see pack_browser_site.py
REPO_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*")

EMAIL = re.compile(rb"[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}")
WINDOWS_PATH = re.compile(
    rb"(?<![A-Za-z0-9])[A-Za-z]:(?:\\{1,2}|/)(?:Users|Windows|Program Files|important documents|New folder)"
    rb"|(?<![A-Za-z0-9])[A-Z]:\\{1,2}[A-Za-z0-9_][A-Za-z0-9_ .-]+\\"
    rb"|/(?:mnt/)?[a-z]/Users/", re.IGNORECASE)
TEXT_RULES = {
    "a source map link": re.compile(rb"sourceMappingURL="),
    "something like a secret key": re.compile(
        rb"(?<![A-Za-z0-9+/])(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}"
        rb"|AKIA[0-9A-Z]{16}(?![A-Za-z0-9+/])|AIza[0-9A-Za-z_-]{35})"
        rb"|(?<![A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|sk\.eyJ[A-Za-z0-9_-]{10,}"
        rb"|eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY"
        rb"|(?i:api_?key|secret|access_?token|password)[\"']?\s*[:=]\s*[\"'][A-Za-z0-9_/+=-]{16,}[\"']"),
}

LICENCES = """\
DATA SOURCES AND LICENCES

The map data in this site come from the sources below. They have been changed: cut to Nepal,
resampled to a 30 m grid (EPSG:32645), stored as rounded codes, and, for outlines, simplified.
The providers do not endorse this site. Each source keeps its own licence; the MIT licence of
the Khola code does not cover the data.

Licence texts
  CC BY 4.0        https://creativecommons.org/licenses/by/4.0/
  CC BY-SA 4.0     https://creativecommons.org/licenses/by-sa/4.0/
  CC BY-NC 4.0     https://creativecommons.org/licenses/by-nc/4.0/
  CC BY 3.0 IGO    https://creativecommons.org/licenses/by/3.0/igo/
  ODbL 1.0         https://opendatacommons.org/licenses/odbl/1-0/

A map that combines ODbL layers with the CC BY-SA soil layer falls under two share-alike licences
that may conflict. Check both before you pass such a map on.

Terrain (dem_elevation, dem_slope, twi, hand, drainage_density)
  Google GEM-15 v1.1, CC BY 4.0, with gaps filled from Copernicus GLO-30.
Roads, rivers, buildings (dist_to_river, dist_to_road, building_density, building_count, buildings/)
  OpenStreetMap, Open Database License (ODbL) 1.0, https://www.openstreetmap.org/copyright
  These layers are offered under the ODbL as well.
Population (population_density)
  Meta and CIESIN HRSL, CC BY 4.0, scaled to UNFPA district projections (COD-PS), CC BY 3.0 IGO.
Land cover (worldcover_land_cover)
  ESA WorldCover 2021 v200, CC BY 4.0.
Soil (soil_infiltration)
  OpenLandMap, CC BY-SA 4.0. This layer is offered under CC BY-SA 4.0 as well.
Rainfall (precipitation_chirps)
  CHIRPS 2.0, public domain.
Flood hazard (flood_hazard_meteor, meteor/)
  METEOR Project, ODbL 1.0. Both are offered under the ODbL as well.
Districts (places/districts)
  OCHA/HDX "Nepal - Subnational Administrative Boundaries" (COD-AB), Survey Department of Nepal
  and the UN Resident Coordinator's Office, CC BY-IGO, https://data.humdata.org/dataset/cod-ab-npl
River basins (places/basins)
  BasinATLAS v1.0, part of HydroATLAS, levels 8 and 9, CC BY 4.0
  (https://creativecommons.org/licenses/by/4.0/), https://www.hydrosheds.org/hydroatlas. Only the
  outlines and their IDs are used, for basins around Nepal, and the outlines are simplified.
  Linke, S., Lehner, B., Ouellet Dallaire, C., et al. (2019). Global hydro-environmental sub-basin
  and river reach characteristics at high spatial resolution. Scientific Data 6: 283.
  https://doi.org/10.1038/s41597-019-0300-6

CREDITS FOR EACH LAYER
"""

# For the table in each data repository's README: contents, unit, licence.
OSM = "ODbL 1.0"
TERRAIN = "CC BY 4.0, with Copernicus terms for filled gaps"
ABOUT_LAYERS = {
    "dem_elevation": ("Elevation", "m", TERRAIN),
    "dem_slope": ("Slope", "degrees", TERRAIN),
    "twi": ("Topographic wetness index", "none", TERRAIN),
    "hand": ("Height above nearest drainage", "m", TERRAIN),
    "drainage_density": ("Drainage density", "km/km²", TERRAIN),
    "dist_to_river": ("Distance to river", "m", OSM),
    "dist_to_road": ("Distance to road", "m", OSM),
    "building_density": ("Share of nearby ground covered by buildings", "0 to 1", OSM),
    "building_count": ("Number of buildings", "per cell", OSM),
    "population_density": ("Population density", "people/km²", "CC BY 4.0; CC BY 3.0 IGO"),
    "worldcover_land_cover": ("Land cover", "WorldCover class", "CC BY 4.0"),
    "soil_infiltration": ("Sand content of the soil", "%", "CC BY-SA 4.0"),
    "precipitation_chirps": ("Annual rainfall", "mm/yr", "Public domain"),
    "flood_hazard_meteor": ("Modelled flood depth", "m", OSM),
    "observed_nepal_2024_terai": ("Recorded flood, eastern Terai, September 2024", "1 = flooded", "CC BY-SA"),
    "observed_rasuwa_2026": ("Recorded flood, Rasuwa, 2026", "1 = flooded", "CC BY-NC 4.0, non-commercial"),
    "observed_nepal_2026_emsr927": ("Recorded flood, Copernicus EMSR927, 2026", "1 = flooded", "Copernicus terms"),
}
README_FOLDER = Path(__file__).resolve().parents[1] / "docs" / "pages-readmes"
OWNER = "bisheshkhanal036-afk"
SOURCE = "FloodHUBnepal"

NOT_FOUND = """\
<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found - Khola</title>
<body style="font-family: system-ui, sans-serif; max-width: 32rem; margin: 20vh auto; padding: 0 1rem">
<h1>Page not found</h1>
<p>There is nothing at this address. <a href="/{name}/">Open Khola</a></p>
</body>
</html>
"""


def private_words() -> dict[str, re.Pattern]:
    """This computer's and git's user names, read here so that they are not written in this file."""
    def git(key: str) -> str:
        try:
            return subprocess.run(["git", "config", "--global", key], capture_output=True, text=True).stdout.strip()
        except OSError:
            return ""
    names = {Path.home().name, getpass.getuser(), git("user.name"), git("user.email")}
    # Short or everyday words would be found all over the code; a name with a space is a credit.
    names = {n for n in names if len(n) >= 5 and " " not in n and n.lower() not in {"admin", "runner", "users"}}
    # Repository addresses of the owner are public anyway.
    return {n: re.compile(rb"(?<![A-Za-z0-9])(?<!github\.com/)(?<!raw\.githubusercontent\.com/)" + re.escape(n).encode()
                          + rb"(?![A-Za-z0-9]|\.github\.io)",
                          re.IGNORECASE) for n in names}


def name_problem(path: Path) -> str | None:
    """Why a file of this name must not be published."""
    lowered = [part.lower() for part in path.parts]
    if any(part.startswith(".") for part in lowered):
        return "a hidden file or folder (.git, .env and similar)"
    if "compose" in lowered[-1] and lowered[-1].endswith((".yml", ".yaml")):
        return "a compose file"
    if path.suffix.lower() == ".map":
        return "a source map"
    if path.suffix.lower() not in PUBLIC_TYPES:
        return f"'{path.suffix}' files are not part of the site"
    return None


def content_problems(content: bytes, suffix: str, words: dict, allowed_emails: set[str]) -> list[str]:
    found = []
    if match := WINDOWS_PATH.search(content):
        found.append(f"a path on this computer: {match[0].decode(errors='replace')}...")
    if suffix in TEXT_TYPES:
        emails = {m.decode().lower() for m in EMAIL.findall(content)} - allowed_emails
        found += [f"the e-mail address {e} (--allow-email if it is meant to be public)" for e in sorted(emails)]
        found += [f"{what}: {m[0][:12].decode(errors='replace')}..." for what, rule in TEXT_RULES.items()
                  if (m := rule.search(content))]
    found += [f"the private name {word}" for word, rule in words.items() if rule.search(content)
              and word.lower() not in allowed_emails]
    return found


def files_in(folder: Path) -> list[Path]:
    return sorted(p for p in folder.rglob("*") if p.is_symlink() or not p.is_dir())


def missing_data(data: Path, manifest: dict) -> list[str]:
    """Every file the manifest and the lists next to it promise, but that is absent or empty."""
    regions = [r["id"] for r in manifest["regions"]]
    names = [f"layers/{layer['id']}/{r}.tif" for layer in manifest["layers"] for r in regions]
    names += [f"buildings/{r}.json" for r in regions]
    lists = ["places/districts.json", "places/basins_8.json", "places/basins_9.json", "floods/events.json",
             "buildings/points.json"]
    names += lists
    if all((data / name).is_file() for name in lists):
        districts, *basins, events, points = (json.loads((data / name).read_text(encoding="utf-8")) for name in lists)
        names += [f"places/districts/{f['properties']['pcode']}.json" for f in districts["features"]]
        names += [f"places/basins/{level}/{f['properties']['hybas_id']}.json"
                  for level, basin in zip((8, 9), basins) for f in basin["features"]]
        names += [f"buildings/points/{block}.bin" for block in points["blocks"]]
        for event in events:
            names += [f"floods/{event['key']}.geojson"]
            names += [f"layers/observed_{event['key']}/{r}.tif" for r in regions]
    if not any((data / "meteor").rglob("*.png")):
        names += ["meteor/ (run backend/scripts/make_meteor_tiles.py)"]
    return [n for n in dict.fromkeys(names) if not (data / n).is_file() or not (data / n).stat().st_size]


def share_out(sizes: dict[str, int], repos: list[str]) -> dict[str, str]:
    """Which repository each layer goes to, largest first, so that they end up about equal."""
    totals = dict.fromkeys(repos, 0)
    place = {}
    for layer in sorted(sizes, key=sizes.get, reverse=True):
        repo = min(totals, key=totals.get)
        place[layer] = repo
        totals[repo] += sizes[layer]
    return place


def make_plan(site: Path, data: Path, name: str, data_repos: list[str]) -> tuple[dict, dict]:
    """{ repository: { path in it: a file, or the bytes to write } }, and the new manifest."""
    manifest = json.loads((data / "manifest.json").read_text(encoding="utf-8"))
    plan = {repo: {} for repo in [name, *data_repos]}
    for path in files_in(site):
        plan[name][path.relative_to(site).as_posix()] = path
    listed = {layer["id"] for layer in manifest["layers"]}
    sizes = {i: sum(p.stat().st_size for p in files_in(data / "layers" / i)) for i in listed}
    place = share_out(sizes, data_repos) if data_repos else {}
    for path in files_in(data):
        inside = path.relative_to(data)
        if inside.parts[0] != "layers":
            plan[name][f"{DATA_PATH}/{inside.as_posix()}"] = path
        elif inside.parts[1] in listed:  # an unfinished layer is not in the manifest and stays out
            repo = place.get(inside.parts[1])
            if repo:
                plan[repo][inside.as_posix()] = path
            else:
                plan[name][f"{DATA_PATH}/{inside.as_posix()}"] = path
    for layer in manifest["layers"]:
        if repo := place.get(layer["id"]):
            layer["base"] = "../" * (len(DATA_PATH.split("/")) + 1) + repo + "/"  # from the manifest's folder
    plan[name][f"{DATA_PATH}/manifest.json"] = json.dumps(
        manifest, ensure_ascii=False, separators=(",", ":")).encode()

    credits = "".join(f"\n{layer['id']}\n  {layer['attribution']}\n" for layer in manifest["layers"])
    for repo, files in plan.items():
        files[".nojekyll"] = b""
        files["DATA-LICENCES.txt"] = (LICENCES + credits).encode()
        folders = {f.split("/")[1] for f in files if f.startswith("layers/")}
        if repo == name or folders:
            files["README.md"] = readme(repo, name, data_repos, manifest, folders)
    plan[name]["404.html"] = NOT_FOUND.format(name=name).encode()
    code_licence = Path(__file__).resolve().parents[1] / "LICENSE"
    if code_licence.is_file():
        plan[name]["LICENSE.txt"] = code_licence.read_bytes()
    return plan, manifest


def formula(layer: dict) -> str:
    """How a stored code becomes a value; the same as decodeTable in src/browser/engine.js."""
    if layer["kind"] == "sqrt":
        return f"(c / {layer['scale']:g}) ** 2"
    text = "c" if layer["scale"] == 1 else f"c * {layer['scale']:g}"
    return text + (f" + {layer['offset']:g}" if layer["offset"] else "")


def readme(repo: str, name: str, data_repos: list[str], manifest: dict, folders: set[str]) -> bytes:
    links = " and ".join(f"[{r}](https://github.com/{OWNER}/{r})" for r in data_repos) or "in this repository"
    values = {"owner": OWNER, "source": SOURCE, "name": name, "repo": repo, "data_links": links,
              "figures": f"https://raw.githubusercontent.com/{OWNER}/{SOURCE}/launch/app/docs/figures"}
    if repo != name:
        layers = [layer for layer in manifest["layers"] if layer["id"] in folders]
        rows = []
        for layer in layers:
            contents, unit, licence = ABOUT_LAYERS.get(layer["id"], (layer["id"], "", "See DATA-LICENCES.txt"))
            rows.append(f"| `{layer['id']}` | {contents} | {unit} | {layer['dtype']} | `{formula(layer)}` "
                        f"| {layer['nodata']:g} | {licence} |")
        example = next((x for x in layers if x["kind"] == "sqrt"), layers[0])
        grid, regions = manifest["grid"], len(manifest["regions"])
        values |= {"layers": "\n".join(rows), "regions": regions, "last_region": regions - 1,
                   "resolution": grid["resolution"], "crs": grid["crs"], "example": example["id"],
                   "example_nodata": f"{example['nodata']:g}", "example_code": formula(example)}
    text = (README_FOLDER / ("site.md" if repo == name else "data.md")).read_text(encoding="utf-8")
    return text.format(**values).encode()


def size_of(source: Path | bytes) -> int:
    return len(source) if isinstance(source, bytes) else source.stat().st_size


def check_plan(plan: dict, words: dict, allowed_emails: set[str]) -> list[str]:
    problems = []
    for repo, files in plan.items():
        total = sum(map(size_of, files.values()))
        if total > MAX_REPO_BYTES:
            problems.append(f"{repo}: {total / 1e6:.0f} MB, more than {MAX_REPO_BYTES / 1e6:.0f} MB")
        for folder, count in Counter(str(Path(f).parent) for f in files).items():
            if count > MAX_FOLDER_ENTRIES:
                problems.append(f"{repo}/{folder}: {count} files in one folder, more than {MAX_FOLDER_ENTRIES}")
        for inside, source in files.items():
            where = f"{repo}/{inside}"
            if isinstance(source, Path):
                if source.is_symlink():
                    problems.append(f"{where}: a link, not a file")
                    continue
                if why := name_problem(Path(inside)):
                    problems.append(f"{where}: {why}")
                    continue
                if source.stat().st_size > MAX_FILE_BYTES:
                    problems.append(f"{where}: {source.stat().st_size / 1e6:.0f} MB, more than "
                                    f"{MAX_FILE_BYTES / 1e6:.0f} MB")
                    continue
            content = source if isinstance(source, bytes) else source.read_bytes()
            problems += [f"{where}: {p}" for p in content_problems(
                content, Path(inside).suffix.lower(), words, allowed_emails)]
    return problems


def clear_old_staging(out: Path) -> str | None:
    """Empties a folder this script made earlier. Anything else is left alone, with the reason."""
    if not out.exists() or not any(out.iterdir()):
        return None
    if not (out / MARKER).is_file():
        return f"{out} is not empty and was not made by this script; choose another --out"
    if any(out.glob("*/.git")) or (out / ".git").exists():
        return f"{out} holds a git repository; choose another --out"
    for path in out.iterdir():
        shutil.rmtree(path) if path.is_dir() else path.unlink()
    return None


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--site", type=Path, required=True)
    p.add_argument("--data", type=Path, required=True)
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--name", default="khola", help="the site's repository (default: khola)")
    p.add_argument("--data-repos", nargs="+", default=[], metavar="NAME", help="repositories for the map layers")
    p.add_argument("--allow-email", nargs="+", default=[], metavar="ADDRESS", help="addresses meant to be public")
    p.add_argument("--include-uncleared-events", action="store_true",
                   help="publish recorded floods whose licence is not cleared")
    p.add_argument("--partial", action="store_true", help="for a trial: allow missing criteria layers")
    args = p.parse_args(argv)
    site, data, out = args.site.resolve(), args.data.resolve(), args.out.resolve()
    repos = [args.name, *args.data_repos]
    if len(set(repos)) < len(repos) or not all(REPO_NAME.fullmatch(r) for r in repos):
        p.error("repository names must be different, and use only letters, digits, '.', '-' and '_'")
    if any(out == f or out in f.parents or f in out.parents for f in (site, data)):
        p.error("--out must be apart from --site and --data")
    for path in (site / "index.html", data / "manifest.json"):
        if not path.is_file():
            p.error(f"{path} does not exist")
    if (site / "browser-data").exists():
        p.error("--site already holds browser-data; use a fresh build")

    problems = [f"{args.name}/{DATA_PATH}/{n}: missing or empty" for n in missing_data(data, json.loads(
        (data / "manifest.json").read_text(encoding="utf-8")))]
    plan, manifest = make_plan(site, data, args.name, args.data_repos)
    layers = {layer["id"] for layer in manifest["layers"]}
    absent = sorted(REQUIRED_LAYERS - layers)
    if absent and not args.partial:
        problems.append(f"the manifest has no {', '.join(absent)} (--partial for a trial)")
    events = data / "floods" / "events.json"
    listed = events.read_text(encoding="utf-8") if events.is_file() else ""
    uncleared = sorted(e for e in UNCLEARED_EVENTS if f"observed_{e}" in layers or f'"{e}"' in listed
                       or (data / "floods" / f"{e}.geojson").exists())
    if uncleared and not args.include_uncleared_events:
        problems.append(f"recorded floods without a cleared licence: {', '.join(uncleared)}. Pack the data with "
                        "--skip-events, or use --include-uncleared-events")
    problems += check_plan(plan, private_words(), {e.lower() for e in args.allow_email})
    if not problems and (why := clear_old_staging(out)):
        problems.append(why)
    if problems:
        print(f"NOT STAGED, {len(problems)} problems:")
        print("\n".join(f"  {problem}" for problem in problems[:50]))
        if len(problems) > 50:
            print(f"  and {len(problems) - 50} more")
        return 1

    out.mkdir(parents=True, exist_ok=True)
    (out / MARKER).touch()
    for repo, files in plan.items():
        for inside, source in files.items():
            target = out / repo / inside
            target.parent.mkdir(parents=True, exist_ok=True)
            if isinstance(source, bytes):
                target.write_bytes(source)
            else:
                shutil.copyfile(source, target)

    for repo, files in plan.items():
        sizes = {f: size_of(s) for f, s in files.items()}
        largest = max(sizes, key=sizes.get)
        print(f"{repo}: {sum(sizes.values()) / 1e6:.1f} MB in {len(sizes)} files, "
              f"largest {largest} ({sizes[largest] / 1e6:.1f} MB)")
    print(f"map layers: {len(layers)}; recorded floods: {sum(i.startswith('observed_') for i in layers)}")
    if left_out := sorted(d.name for d in (data / "layers").iterdir() if d.name not in layers):
        print(f"left out, unfinished: {', '.join(left_out)}")
    if uncleared:
        print(f"WARNING, licence not cleared: {', '.join(uncleared)}")
    if any(b"Flood at " in f.read_bytes() for f in site.rglob("*.js")):
        print("NOTE: the program itself holds Citizen Mode's list of BIPAD flood reports, whose licence is not cleared")
    if args.allow_email:
        print(f"allowed e-mail addresses: {', '.join(args.allow_email)}")
    print(f"TRIAL ONLY, do not publish. Missing: {', '.join(absent)}" if absent else f"Ready in {out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
