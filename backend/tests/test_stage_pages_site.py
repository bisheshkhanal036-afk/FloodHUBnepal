"""The folders published on GitHub Pages, and what must never be in them."""
import importlib.util
import json
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).parents[2]
_spec = importlib.util.spec_from_file_location("stage_pages_site", ROOT / "scripts" / "stage_pages_site.py")
stage = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(stage)


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(content if isinstance(content, bytes) else content.encode())


def write_event_list(data, *keys):
    write(data / "floods" / "events.json", json.dumps([{"key": k, "label": k, "attribution": "A"} for k in keys]))


@pytest.fixture
def made(tmp_path, monkeypatch):
    """A small site and a complete small data folder with one region."""
    monkeypatch.setattr(stage, "private_words", lambda: {"localuser": re.compile(rb"\blocaluser\b")})
    site, data = tmp_path / "site", tmp_path / "data"
    write(site / "index.html", "<!doctype html>")
    write(site / "assets" / "index.js", "console.log(1)")
    layers = [*sorted(stage.REQUIRED_LAYERS), "observed_flood"]
    write(data / "manifest.json", json.dumps({
        "version": 1, "regions": [{"id": "r0"}], "grid": {"crs": "EPSG:32645", "resolution": 30},
        "layers": [{"id": name, "attribution": f"Credit for {name}", "dtype": "uint8", "nodata": 255, "offset": 0.0,
                    "kind": "sqrt" if name == "hand" else "linear", "scale": 8.0} for name in layers]}))
    for i, name in enumerate(layers):
        write(data / "layers" / name / "r0.tif", b"\0" * (100 + i))
    write(data / "places" / "districts.json", json.dumps({"features": [{"properties": {"pcode": "NP01"}}]}))
    write(data / "places" / "districts" / "NP01.json", "{}")
    for level in (8, 9):
        write(data / "places" / f"basins_{level}.json", json.dumps({"features": [{"properties": {"hybas_id": 5}}]}))
        write(data / "places" / "basins" / str(level) / "5.json", "{}")
    write_event_list(data, "flood")
    write(data / "floods" / "flood.geojson", "{}")
    write(data / "buildings" / "r0.json", "{}")
    write(data / "buildings" / "points.json", json.dumps({"block_cells": 256, "blocks": ["0_0"]}))
    write(data / "buildings" / "points" / "0_0.bin", b"x")
    write(data / "meteor" / "4" / "11" / "6.png", b"x")
    return site, data, tmp_path / "out"


def run(made, *extra):
    site, data, out = made
    return stage.main(["--site", str(site), "--data", str(data), "--out", str(out), *extra])


def test_one_repository(made):
    assert run(made) == 0
    khola = made[2] / "khola"
    assert (khola / ".nojekyll").exists() and 'href="/khola/"' in (khola / "404.html").read_text()
    licences = (khola / "DATA-LICENCES.txt").read_text(encoding="utf-8")
    assert "BasinATLAS" in licences and "Credit for twi" in licences
    assert (khola / "browser-data/nepal/layers/twi/r0.tif").exists()
    assert run(made) == 0  # a folder made by the script may be made again


def test_layers_in_other_repositories(made):
    assert run(made, "--data-repos", "khola-data-1", "khola-data-2") == 0
    out = made[2]
    manifest_folder = out / "khola" / "browser-data" / "nepal"
    assert not (manifest_folder / "layers").exists()
    layers = json.loads((manifest_folder / "manifest.json").read_text())["layers"]
    for layer in layers:
        assert (manifest_folder / layer["base"] / "layers" / layer["id"] / "r0.tif").is_file()
    assert {layer["base"] for layer in layers} == {"../../../khola-data-1/", "../../../khola-data-2/"}
    readmes = {repo: (out / repo / "README.md").read_text(encoding="utf-8")
               for repo in ("khola", "khola-data-1", "khola-data-2")}
    assert "not a flood warning service" in readmes["khola"]
    for layer in layers:  # each layer is described in the repository that holds it, and only there
        holder = layer["base"].split("/")[-2]
        assert [repo for repo, text in readmes.items() if f"| `{layer['id']}` |" in text] == [holder]
    hand = next(line for text in readmes.values() for line in text.splitlines() if line.startswith("| `hand` |"))
    assert "`(c / 8) ** 2`" in hand and "| 255 |" in hand


def test_every_criterion_is_described():
    assert stage.REQUIRED_LAYERS <= set(stage.ABOUT_LAYERS)


@pytest.mark.parametrize("name, content, reason", [
    ("assets/index.js", "x='someone@example.com'", "e-mail address someone@example.com"),
    ("assets/index.js", r'x="D:\\important documents\\a"', "path on this computer"),
    ("assets/index.js", "/home/localuser/a", "private name localuser"),
    ("assets/index.js", "x='ghp_" + "a1" * 18 + "'", "secret key"),
    ("assets/index.js", "//# sourceMappingURL=index.js.map", "source map link"),
    ("assets/index.js.map", "{}", "a source map"),
    ("compose.local.yml", "a: 1", "a compose file"),
    (".git/config", "a", "hidden"),
    ("paper.pdf", "a", "not part of the site"),
    ("paper.docx", "a", "not part of the site"),
    ("tile.npz", "a", "not part of the site"),
])
def test_refuses_what_is_not_public(made, capsys, name, content, reason):
    write(made[0] / name, content)
    assert run(made) == 1
    assert reason in capsys.readouterr().out
    assert not made[2].exists()


def test_a_public_address_must_be_named(made):
    write(made[0] / "assets" / "index.js", "x='team@example.com'")
    assert run(made) == 1
    assert run(made, "--allow-email", "Team@example.com") == 0


def test_refuses_missing_files_and_layers(made, capsys):
    (made[1] / "layers" / "twi" / "r0.tif").unlink()
    (made[1] / "places" / "basins" / "9" / "5.json").unlink()
    assert run(made, "--partial") == 1
    printed = capsys.readouterr().out
    assert "layers/twi/r0.tif: missing" in printed and "basins/9/5.json: missing" in printed


def test_an_unfinished_set_is_only_a_trial(made, capsys):
    manifest = json.loads((made[1] / "manifest.json").read_text())
    manifest["layers"] = [layer for layer in manifest["layers"] if layer["id"] != "twi"]
    write(made[1] / "manifest.json", json.dumps(manifest))
    assert run(made) == 1
    assert run(made, "--partial") == 0
    assert "TRIAL ONLY" in capsys.readouterr().out
    assert not (made[2] / "khola/browser-data/nepal/layers/twi").exists()


def test_uncleared_floods_need_the_flag(made, capsys):
    key = "nepal_2024_west_eosrs"
    write(made[1] / "floods" / f"{key}.geojson", "{}")
    assert run(made) == 1
    assert key in capsys.readouterr().out
    assert run(made, "--include-uncleared-events") == 0


def test_refuses_what_is_over_the_limits(made, monkeypatch, capsys):
    monkeypatch.setattr(stage, "MAX_FILE_BYTES", 105)
    monkeypatch.setattr(stage, "MAX_REPO_BYTES", 1000)
    assert run(made) == 1
    printed = capsys.readouterr().out
    assert "r0.tif: 0 MB, more than" in printed and "khola: 0 MB, more than" in printed


def test_never_empties_a_folder_it_did_not_make(made):
    write(made[2] / "thesis.txt", "a")
    assert run(made) == 1
    assert (made[2] / "thesis.txt").exists()
    (made[2] / "thesis.txt").unlink()
    assert run(made) == 0
    write(made[2] / "khola" / ".git" / "HEAD", "a")
    assert run(made) == 1
    assert (made[2] / "khola" / ".git" / "HEAD").exists()


def test_the_required_layers_are_the_ones_the_builder_makes():
    text = (ROOT / "backend" / "scripts" / "export_browser_layers.py").read_text(encoding="utf-8")
    names = re.findall(r'^    "(\w+)": \("uint', text, re.MULTILINE)
    assert set(names) - {"ndvi"} == stage.REQUIRED_LAYERS
