"""Verify release contents and version contracts before publishing assets."""

import hashlib
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import zipfile
from pathlib import Path

import pytest

from aerotizen import releases, root_package, root_state

ROOT = Path(__file__).resolve().parents[1]
SPEC = importlib.util.spec_from_file_location("build_release", ROOT / "tools/build_release.py")
build = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(build)
CLI_ROOT = ROOT / "cli"
CLI_SPEC = importlib.util.spec_from_file_location("build_cli_release", CLI_ROOT / "tools/build_release.py")
cli_build = importlib.util.module_from_spec(CLI_SPEC)
CLI_SPEC.loader.exec_module(cli_build)


@pytest.fixture
def launcher(tmp_path):
    root = tmp_path / "repo"
    app = root / "launcher"
    for folder in ("css", "js", "service"):
        (app / folder).mkdir(parents=True)
    (app / "config.xml").write_text(
        '<widget xmlns="http://www.w3.org/ns/widgets" '
        'xmlns:tizen="http://tizen.org/ns/widgets" version="2.3.0">'
        '<tizen:application id="DclHome001.Home" package="DclHome001"/></widget>'
    )
    for filename in (
        "index.html",
        "icon.png",
        "css/style.css",
        "js/main.js",
        "service/index.js",
        "service/artmode.js",
        "service/home-mode.js",
        "service/home-store.js",
    ):
        (app / filename).write_bytes(f"contents: {filename}".encode())
    (app / "release.json").write_text('{"min_cli_version": "2.2.0"}')
    (app / "version.txt").write_text("2.3.0\n")
    for filename in (
        "CHANGELOG.md",
        "author-signature.xml",
        "signature1.xml",
        "js/main.js.map",
        "service/README.md",
        "css/.DS_Store",
    ):
        (app / filename).write_text("must not ship")
    runtime = root / "dist/launcher"
    shutil.copytree(app, runtime)
    (runtime / "index.html").write_text(
        '<link rel="stylesheet" href="js/launcher-ui.css">'
        '<div id="home-root"></div><div id="settings-root"></div><script src="js/launcher-ui.js"></script>'
    )
    (runtime / "js/launcher-ui.css").write_text(".home { display: grid; }")
    (runtime / "js/launcher-ui.js").write_text("compiled Home and Settings")
    (runtime / "js/launcher-handover.js").write_text("open the updated launcher")
    (runtime / "licenses").mkdir()
    (runtime / "licenses/i18next.txt").write_text("MIT License")
    (runtime / "licenses/preact.txt").write_text("MIT License")
    (runtime / "licenses/lucide-preact.txt").write_text("ISC License; inherited Feather MIT notice")
    (runtime / "src/settings").mkdir(parents=True)
    (runtime / "src/settings/index.tsx").write_text("must not ship")
    return root


def test_launcher_is_unsigned_deterministic_and_has_verified_manifest(launcher, tmp_path):
    first = build.build_launcher(launcher, tmp_path / "first")
    for source in (launcher / "dist/launcher").rglob("*"):
        os.utime(source, (1_800_000_000, 1_800_000_000))
    second = build.build_launcher(launcher, tmp_path / "second")
    assert first.read_bytes() == second.read_bytes()
    with zipfile.ZipFile(first) as archive:
        assert archive.namelist() == [
            "config.xml",
            "css/style.css",
            "icon.png",
            "index.html",
            "js/launcher-handover.js",
            "js/launcher-ui.css",
            "js/launcher-ui.js",
            "js/main.js",
            "licenses/i18next.txt",
            "licenses/lucide-preact.txt",
            "licenses/preact.txt",
            "service/artmode.js",
            "service/home-mode.js",
            "service/home-store.js",
            "service/index.js",
        ]
        for name in archive.namelist():
            assert archive.read(name) == (launcher / "dist/launcher" / name).read_bytes()
    manifest = json.loads((first.parent / "launcher-release.json").read_text())
    assert manifest == {
        "schema_version": 1,
        "version": "2.3.0",
        "min_cli_version": "2.2.0",
        "min_installed_version": "2.3.0",
        "min_installed": {"permissions": "2.3.0", "service": "2.3.0", "app": "2.3.0"},
        "permissions": {},
        "app_id": "DclHome001.Home",
        "package_id": "DclHome001",
        "asset": "aerotizen-launcher-2.3.0.wgt",
        "service_files": {
            f"service/{p.name}": hashlib.sha256(p.read_bytes()).hexdigest()
            for p in (launcher / "dist/launcher/service").glob("*.js")
        },
        "sha256": hashlib.sha256(first.read_bytes()).hexdigest(),
    }
    for line in (first.parent / "SHA256SUMS").read_text().splitlines():
        digest, name = line.split("  ")
        assert hashlib.sha256((first.parent / name).read_bytes()).hexdigest() == digest


def test_built_launcher_passes_download_verification(launcher, tmp_path, monkeypatch):
    package = build.build_launcher(launcher, tmp_path / "assets")
    base = "https://github.com/helalaou/aerotizen/releases/download/launcher-v2.3.0/"
    metadata = {
        "tag_name": "launcher-v2.3.0",
        "assets": [
            {"name": name, "browser_download_url": base + name}
            for name in ("launcher-release.json", package.name)
        ],
    }
    monkeypatch.setattr(releases, "__version__", "2.2.0")
    monkeypatch.setattr(releases, "_release", lambda *args: (metadata, "2.3.0"))

    def read_asset(url, limit):
        assert url.startswith(base)
        data = (package.parent / url.removeprefix(base)).read_bytes()
        assert len(data) <= limit
        return data

    monkeypatch.setattr(releases, "_read_url", read_asset)
    destination = tmp_path / "download"
    destination.mkdir()
    downloaded = releases.download_launcher(destination)
    assert downloaded.version == "2.3.0"
    assert downloaded.path.read_bytes() == package.read_bytes()


def set_config(launcher, version, content=""):
    config = (
        '<widget xmlns="http://www.w3.org/ns/widgets" '
        f'xmlns:tizen="http://tizen.org/ns/widgets" version="{version}">'
        f'<tizen:application id="DclHome001.Home" package="DclHome001"/>{content}</widget>'
    )
    for folder in ("launcher", "dist/launcher"):
        (launcher / folder / "config.xml").write_text(config)
    (launcher / "launcher/version.txt").write_text(version)


def privilege(name):
    return f'<tizen:privilege name="http://tizen.org/privilege/{name}"/>'


def release_minimums(launcher, output, version, previous):
    build.build_launcher(launcher, output, f"launcher-v{version}", previous)
    manifest = json.loads((output / "launcher-release.json").read_text())
    minimums = manifest["min_installed"]
    assert manifest["min_installed_version"] == max(minimums.values(), key=build.version_key)
    return minimums["permissions"], minimums["service"], minimums["app"]


def test_each_release_asks_for_a_computer_only_after_a_change_the_tv_cannot_install(launcher, tmp_path):
    runtime = launcher / "dist/launcher"
    internet, bluetooth = privilege("internet"), privilege("bluetooth")
    folders = [tmp_path / str(number) for number in range(10)]
    set_config(launcher, "3.9.0", internet)
    build.build_launcher(launcher, folders[0])
    # Releases before 4.0.0 have no minimums.
    manifest_path = folders[0] / "launcher-release.json"
    manifest = json.loads(manifest_path.read_text())
    del manifest["min_installed"], manifest["permissions"]
    manifest_path.write_text(json.dumps(manifest))

    def release(number, version):
        return release_minimums(launcher, folders[number], version, folders[number - 1])

    (runtime / "js/main.js").write_text("new interface")
    set_config(launcher, "4.0.0", internet)
    assert release(1, "4.0.0") == ("3.9.0", "3.9.0", "3.9.0")

    set_config(launcher, "4.1.0", internet + bluetooth)
    assert release(2, "4.1.0") == ("4.1.0", "3.9.0", "3.9.0")

    # A TV that skipped 4.1.0 still misses its permission.
    set_config(launcher, "4.2.0", "<!-- comment -->\n  " + bluetooth + "\n  " + internet)
    assert release(3, "4.2.0") == ("4.1.0", "3.9.0", "3.9.0")

    (runtime / "service/home-mode.js").write_text("new service")
    set_config(launcher, "4.9.0", internet + bluetooth)
    assert release(4, "4.9.0") == ("4.1.0", "4.9.0", "3.9.0")

    # Version numbers are not compared as text.
    (runtime / "service/new-file.js").write_text("one more file")
    set_config(launcher, "4.10.0", internet + bluetooth)
    assert release(5, "4.10.0") == ("4.1.0", "4.10.0", "3.9.0")

    # A TV on 4.0.0 never had the permission that is removed here, and no longer needs it.
    set_config(launcher, "4.10.1", internet)
    assert release(6, "4.10.1") == ("3.9.0", "4.10.0", "3.9.0")

    service = '<tizen:service id="DclHome001.Watcher" on-boot="true"/>'
    set_config(launcher, "4.11.0", internet + service)
    assert release(7, "4.11.0") == ("3.9.0", "4.11.0", "3.9.0")

    set_config(launcher, "4.12.0", internet + service + '<tizen:metadata key="prelaunch" value="true"/>')
    assert release(8, "4.12.0") == ("3.9.0", "4.11.0", "4.12.0")

    # A permission that comes back counts from then on: 4.10.1 to 4.12.0 don't have it.
    set_config(launcher, "4.13.0", internet + bluetooth + service)
    assert release(9, "4.13.0") == ("4.13.0", "4.11.0", "4.13.0")


def test_only_the_installed_loader_raises_the_service_minimum(launcher, tmp_path):
    runtime = launcher / "dist/launcher/service"
    build.build_launcher(launcher, tmp_path / "old")
    loader = runtime / "bootstrap.js"
    loader.write_text("installed loader")
    set_config(launcher, "4.1.0")
    assert release_minimums(launcher, tmp_path / "first", "4.1.0", tmp_path / "old")[1] == "4.1.0"
    (runtime / "index.js").write_text("new watcher")
    set_config(launcher, "4.2.0")
    assert release_minimums(launcher, tmp_path / "next", "4.2.0", tmp_path / "first")[1] == "4.1.0"
    loader.write_text("new loader")
    set_config(launcher, "4.3.0")
    assert release_minimums(launcher, tmp_path / "last", "4.3.0", tmp_path / "next")[1] == "4.3.0"


def test_a_change_to_the_startup_script_needs_a_computer(launcher, tmp_path):
    script = launcher / "dist/launcher/js/launcher-handover.js"
    current = script.read_text()
    script.unlink()
    with pytest.raises(ValueError, match="missing required runtime file js/launcher-handover"):
        build.build_launcher(launcher, tmp_path / "missing")

    # The installed package runs this file, also when the update brings a newer one.
    script.write_text(current)
    build.build_launcher(launcher, tmp_path / "2.3.0")
    previous = tmp_path / "2.3.0"
    for version, content, minimum in (
        ("4.0.0", current, "2.3.0"),
        ("4.1.0", "open the updated launcher in another way", "4.1.0"),
        ("4.2.0", "open the updated launcher in another way", "4.1.0"),
    ):
        script.write_text(content)
        set_config(launcher, version)
        output = tmp_path / version
        assert release_minimums(launcher, output, version, previous) == ("0.0.0", "2.3.0", minimum)
        previous = output


def test_a_launcher_release_is_not_built_without_a_valid_previous_release(launcher, tmp_path):
    output = tmp_path / "output"
    with pytest.raises(ValueError, match="needs the previous release"):
        build.build_launcher(launcher, output, "launcher-v2.3.0")
    with pytest.raises(FileNotFoundError):
        build.build_launcher(launcher, output, "launcher-v2.3.0", tmp_path / "missing")

    previous = tmp_path / "previous"
    package = build.build_launcher(launcher, previous)
    with pytest.raises(ValueError, match="not older"):
        build.build_launcher(launcher, output, "launcher-v2.3.0", previous)
    set_config(launcher, "2.4.0")
    package.write_bytes(package.read_bytes() + b"damaged")
    with pytest.raises(ValueError, match="checksum"):
        build.build_launcher(launcher, output, "launcher-v2.4.0", previous)
    assert not output.exists()


@pytest.mark.parametrize("tag", ["cli-v2.3.0", "launcher-v2.4.0", "launcher-v2.3.0-rc.1"])
def test_launcher_rejects_wrong_release_tag(launcher, tmp_path, tag):
    with pytest.raises(ValueError, match="does not match"):
        build.build_launcher(launcher, tmp_path / "dist", tag)
    assert not (tmp_path / "dist").exists()


def test_launcher_rejects_mismatched_versions(launcher, tmp_path):
    (launcher / "launcher/version.txt").write_text("2.2.0")
    with pytest.raises(ValueError, match=r"version\.txt"):
        build.build_launcher(launcher, tmp_path / "dist")


def test_launcher_requires_background_service(launcher, tmp_path):
    (launcher / "dist/launcher/service/index.js").unlink()
    with pytest.raises(ValueError, match="missing required runtime file"):
        build.build_launcher(launcher, tmp_path / "dist")


def test_launcher_ships_its_fonts_folder_with_each_family_license(launcher, tmp_path):
    fonts = launcher / "dist/launcher/fonts"
    (fonts / "sample/latin").mkdir(parents=True)
    (fonts / "sample/OFL.txt").write_text("SIL Open Font License")
    (fonts / "sample/latin/sample.woff2").write_bytes(b"font")
    package = build.build_launcher(launcher, tmp_path / "dist")
    with zipfile.ZipFile(package) as archive:
        shipped = {name for name in archive.namelist() if name.startswith("fonts/")}
    assert shipped == {"fonts/sample/OFL.txt", "fonts/sample/latin/sample.woff2"}


@pytest.mark.skipif(sys.platform == "win32", reason="Creating symlinks requires elevated Windows privileges")
def test_launcher_rejects_symlink_runtime_file(launcher, tmp_path):
    source = launcher / "dist/launcher/js/main.js"
    source.unlink()
    source.symlink_to(launcher / "launcher/release.json")
    with pytest.raises(ValueError, match="without symlinks"):
        build.build_launcher(launcher, tmp_path / "dist")


def test_launcher_requires_compiled_runtime(launcher, tmp_path):
    shutil.rmtree(launcher / "dist/launcher")
    with pytest.raises(ValueError, match="run npm ci and npm run build"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


def test_launcher_rejects_stale_compiled_manifest(launcher, tmp_path):
    manifest = launcher / "dist/launcher/config.xml"
    manifest.write_text(manifest.read_text().replace('version="2.3.0"', 'version="2.2.0"'))
    with pytest.raises(ValueError, match="stale"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


@pytest.mark.parametrize(
    "name",
    [
        "js/launcher-ui.css",
        "js/launcher-ui.js",
        "licenses/i18next.txt",
        "licenses/preact.txt",
        "licenses/lucide-preact.txt",
    ],
)
def test_launcher_requires_ui_runtime_and_licenses(launcher, tmp_path, name):
    (launcher / "dist/launcher" / name).unlink()
    with pytest.raises(ValueError, match=r"(?i)runtime file"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


def test_launcher_rejects_legacy_settings_markup(launcher, tmp_path):
    (launcher / "dist/launcher/index.html").write_text('<div id="editor"></div>')
    with pytest.raises(ValueError, match="Preact Home mount"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


@pytest.mark.parametrize(
    "name",
    [
        "clock-layouts.js",
        "continue-row.js",
        "home-screen.js",
        "settings-ui.js",
        "inputs-view.js",
        "status-view.js",
        "brands-view.js",
        "wave-background.js",
    ],
)
def test_launcher_rejects_legacy_renderer_assets(launcher, tmp_path, name):
    (launcher / "dist/launcher/js" / name).write_text("obsolete renderer")
    with pytest.raises(ValueError, match="contains legacy renderer"):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


@pytest.mark.parametrize(
    ("html", "error"),
    [
        ('<div id="home-root"></div>', "Preact Settings mount"),
        ('<div id="home-root"></div><div id="settings-root"></div>', "shared UI script"),
        (
            '<div id="home-root"></div><div id="settings-root"></div>'
            '<script src="js/launcher-ui.js"></script>',
            "shared UI stylesheet",
        ),
    ],
)
def test_launcher_requires_both_views_and_the_shared_bundle(launcher, tmp_path, html, error):
    (launcher / "dist/launcher/index.html").write_text(html)
    with pytest.raises(ValueError, match=error):
        build.build_launcher(launcher, tmp_path / "assets")
    assert not (tmp_path / "assets").exists()


def test_cli_tag_must_match_before_build_starts(tmp_path):
    with pytest.raises(ValueError, match="does not match"):
        cli_build.build_cli(CLI_ROOT, tmp_path / "dist", "launcher-v0.0.0")
    assert not (tmp_path / "dist").exists()


def test_legacy_cli_build_command_delegates_and_checks_the_tag(tmp_path):
    output = tmp_path / "dist"
    result = subprocess.run(
        [
            sys.executable,
            str(ROOT / "tools/build_release.py"),
            "cli",
            "--tag",
            "launcher-v0.0.0",
            "--output",
            str(output),
        ],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        timeout=5,
    )
    assert result.returncode == 1
    assert "does not match cli-v" in result.stderr
    assert "Traceback" not in result.stderr
    assert not output.exists()


@pytest.mark.parametrize(
    "arguments",
    [
        ("--help",),
        ("--version",),
        ("update", "--help"),
        ("inspect", "--help"),
        ("home", "status", "--help"),
        ("home", "backup", "--help"),
        ("home", "apply", "--help"),
        ("home", "restore", "--help"),
    ],
)
def test_cli_options_do_not_contact_tv(arguments, tmp_path):
    result = subprocess.run(
        [sys.executable, "-m", "aerotizen.cli", *arguments],
        cwd=tmp_path,
        capture_output=True,
        text=True,
        check=True,
        timeout=5,
    )
    assert "aerotizen" in result.stdout


def test_cli_release_requires_the_home_helper_before_freezing(tmp_path):
    source = tmp_path / "src/aerotizen"
    source.mkdir(parents=True)
    (source / "__init__.py").write_text('__version__ = "2.2.0"\n')
    with pytest.raises(ValueError, match="Home helper"):
        cli_build.build_cli(tmp_path, tmp_path / "output")
    assert not (tmp_path / "output").exists()


def test_cli_release_rejects_root_runtime_from_a_different_version(tmp_path):
    helpers = tmp_path / "src/aerotizen/helpers"
    helpers.mkdir(parents=True)
    (helpers.parent / "__init__.py").write_text(f'__version__ = "{root_state.RUNTIME_VERSION}"\n')
    for name in ("home-query.json", "home-control.json"):
        (helpers / name).touch()
    (helpers / "root-runtime.json").write_text(
        json.dumps(
            {
                "schema_version": 1,
                "version": root_state.VERSION,
                "files": dict.fromkeys(root_package.MANAGED),
                "manifest": '<manifest version="0.0.0"/>',
            }
        )
    )
    with pytest.raises(ValueError, match="Root helper version does not match this CLI"):
        cli_build.build_cli(tmp_path, tmp_path / "output")
    assert not (tmp_path / "output").exists()


def add_weather_runtime(launcher):
    runtime = launcher / "dist/launcher"
    html = runtime / "index.html"
    html.write_text('<div id="weather-photo-root" aria-hidden="true"></div>' + html.read_text())
    weather = runtime / "assets/weather"
    weather.mkdir(parents=True)
    names = [
        f"{scene}.jpg"
        for scene in ("sun", "partly", "cloud", "rain", "storm", "snow", "fog", "night", "sunset")
    ]
    for name in [*names, "CREDITS.md", "MANIFEST.json"]:
        (weather / name).write_bytes(f"original asset: {name}".encode())
    return weather


def test_weather_release_includes_all_scenes_and_provenance_without_changing_bytes(launcher, tmp_path):
    weather = add_weather_runtime(launcher)
    first = build.build_launcher(launcher, tmp_path / "first")
    second = build.build_launcher(launcher, tmp_path / "second")
    assert first.read_bytes() == second.read_bytes()
    with zipfile.ZipFile(first) as archive:
        names = [name for name in archive.namelist() if name.startswith("assets/weather/")]
        assert len(names) == 11
        for path in weather.iterdir():
            assert archive.read("assets/weather/" + path.name) == path.read_bytes()


@pytest.mark.parametrize("missing", ["night.jpg", "CREDITS.md", "MANIFEST.json"])
def test_weather_release_refuses_missing_runtime_asset_or_provenance(launcher, tmp_path, missing):
    weather = add_weather_runtime(launcher)
    (weather / missing).unlink()
    with pytest.raises(ValueError, match="Runtime file"):
        build.build_launcher(launcher, tmp_path / "output")
    assert not (tmp_path / "output").exists()
