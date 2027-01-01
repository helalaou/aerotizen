"""Build unsigned launcher packages or native CLI archives for GitHub releases."""

import argparse
import hashlib
import json
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = re.compile(r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)")
TIZEN = "{http://tizen.org/ns/widgets}"


def check_version(value):
    if not isinstance(value, str) or not VERSION.fullmatch(value):
        raise ValueError(f"Expected a stable three-part version, got {value!r}")
    return value


def check_tag(component, version, tag):
    if tag is not None and tag != f"{component}-v{version}":
        raise ValueError(f"Tag {tag!r} does not match {component}-v{version}")


def checksum(path):
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def write_checksums(path, assets):
    path.write_text("".join(f"{checksum(asset)}  {asset.name}\n" for asset in assets), encoding="utf-8")


# The installed package runs this file to open an updated launcher.
STARTUP_SCRIPT = "js/launcher-handover.js"


def version_key(value):
    return tuple(int(part) for part in check_version(value).split("."))


SERVICE_BOOTSTRAP = "service/bootstrap.js"


def installed_parts(read, names):
    """Return what a TV only replaces when the launcher is installed from a computer."""
    config = ET.fromstring(read("config.xml"))
    config.attrib.pop("version", None)
    permissions = set()
    services = []
    settings = []
    for element in config:
        element.tail = None
        if element.tag == f"{TIZEN}privilege":
            permissions.add(element.get("name"))
        else:
            target = services if element.tag == f"{TIZEN}service" else settings
            target.append(ET.canonicalize(ET.tostring(element, encoding="unicode"), strip_text=True))
    # Older packages execute the Watcher directly. They cannot replace any of its files.
    service_files = {
        name: read(name)
        for name in names
        if name.startswith("service/") and (SERVICE_BOOTSTRAP not in names or name == SERVICE_BOOTSTRAP)
    }
    return {
        "permissions": permissions,
        "service": (services, service_files),
        "app": (
            sorted(config.attrib.items()),
            sorted(settings),
            read("icon.png"),
            # Releases before 4.0.0 don't have it.
            read(STARTUP_SCRIPT) if STARTUP_SCRIPT in names else None,
        ),
    }


def minimum_installed_versions(version, parts, previous):
    """Return the oldest computer-installed version that already has each part, and each permission.

    Only the previous release is compared: its own minimums already cover everything before it.
    """
    if previous is None:
        # Nothing to compare with, so assume that everything changed.
        return dict.fromkeys(parts, version), dict.fromkeys(sorted(parts["permissions"]), version)
    manifest = json.loads((previous / "launcher-release.json").read_text(encoding="utf-8"))
    previous_version = check_version(manifest["version"])
    if version_key(previous_version) >= version_key(version):
        raise ValueError(f"Previous release {previous_version} is not older than {version}")
    package = previous / f"aerotizen-launcher-{previous_version}.wgt"
    if checksum(package) != manifest["sha256"]:
        raise ValueError(f"Previous release {previous_version} does not match its checksum")
    with zipfile.ZipFile(package) as archive:
        before = installed_parts(archive.read, archive.namelist())
    # Releases before 4.0.0 have no minimums. Those TVs can't update themselves anyway.
    known = manifest.get("min_installed", {})
    known_permissions = manifest.get("permissions", {})
    # Each permission keeps its own version, so one that was removed again no longer counts.
    permissions = {
        name: check_version(known_permissions.get(name, previous_version))
        if name in before["permissions"]
        else version
        for name in sorted(parts["permissions"])
    }
    minimums = {"permissions": max(permissions.values(), key=version_key, default="0.0.0")}
    for part in ("service", "app"):
        same = parts[part] == before[part]
        minimums[part] = check_version(known.get(part, previous_version)) if same else version
    return minimums, permissions


def build_launcher(root, output, tag=None, previous=None):
    source = root / "launcher"
    launcher = root / "dist/launcher"
    widget = ET.parse(source / "config.xml").getroot()
    version = check_version(widget.get("version"))
    if (source / "version.txt").read_text(encoding="utf-8").strip() != version:
        raise ValueError("Launcher version.txt does not match config.xml")
    check_tag("launcher", version, tag)
    if tag is not None and previous is None:
        raise ValueError("A launcher release needs the previous release to compare with; use --previous")
    application = widget.find(f"{TIZEN}application")
    if application is None or not application.get("id") or not application.get("package"):
        raise ValueError("Launcher config.xml must contain a Tizen application id and package")
    settings = json.loads((source / "release.json").read_text(encoding="utf-8"))
    minimum = check_version(settings["min_cli_version"])
    if not (launcher / "config.xml").is_file():
        raise ValueError("Compiled launcher is missing; run npm ci and npm run build first")
    if (launcher / "config.xml").read_bytes() != (source / "config.xml").read_bytes():
        raise ValueError("Compiled launcher config.xml is stale; run npm run build again")
    for name in (
        "clock-layouts.js",
        "continue-row.js",
        "home-screen.js",
        "settings-ui.js",
        "inputs-view.js",
        "status-view.js",
        "brands-view.js",
        "wave-background.js",
        "photo-weather.js",
        "fireplace.js",
    ):
        if (launcher / "js" / name).exists():
            raise ValueError(f"Compiled launcher contains legacy renderer {name}; run npm run build again")
    files = [
        launcher / name
        for name in (
            "config.xml",
            "index.html",
            "icon.png",
            "js/launcher-ui.css",
            "licenses/i18next.txt",
            "licenses/preact.txt",
            "licenses/lucide-preact.txt",
        )
    ]
    for directory, suffix in (("css", ".css"), ("js", ".js"), ("service", ".js")):
        files.extend((launcher / directory).rglob(f"*{suffix}"))
    files.extend(path for path in (launcher / "fonts").rglob("*") if path.is_file())
    html = (launcher / "index.html").read_text(encoding="utf-8")
    if 'id="weather-photo-root"' in html:
        # The bundled wallpaper view loads these local scenes. Keep their provenance
        # with them, and fail packaging rather than silently publishing a broken WGT.
        scenes = ("sun", "partly", "cloud", "rain", "storm", "snow", "fog", "night", "sunset")
        weather = launcher / "assets/weather"
        files.extend(weather / f"{scene}.jpg" for scene in scenes)
        files.extend(weather / name for name in ("CREDITS.md", "MANIFEST.json"))
    for name in (
        "js/launcher-ui.js",
        STARTUP_SCRIPT,
        "service/index.js",
        "service/artmode.js",
        "service/home-mode.js",
        "service/home-store.js",
    ):
        if launcher / name not in files:
            raise ValueError(f"Launcher is missing required runtime file {name}")
    for source in files:
        if not source.is_file() or source.resolve() != source.absolute():
            raise ValueError(f"Runtime file must be a regular file without symlinks: {source}")
    for view, host in (("Home", "home-root"), ("Settings", "settings-root")):
        if f'id="{host}"' not in html:
            raise ValueError(f"Compiled launcher is missing the Preact {view} mount")
    if 'src="js/launcher-ui.js"' not in html:
        raise ValueError("Compiled launcher is missing the shared UI script")
    if 'href="js/launcher-ui.css"' not in html:
        raise ValueError("Compiled launcher is missing the shared UI stylesheet link")

    names = [path.relative_to(launcher).as_posix() for path in files]
    if b"service/bootstrap.js" in (launcher / "config.xml").read_bytes() and SERVICE_BOOTSTRAP not in names:
        raise ValueError("Launcher is missing the installed service bootstrap")
    parts = installed_parts(lambda name: (launcher / name).read_bytes(), names)
    minimum_installed, permissions = minimum_installed_versions(version, parts, previous)
    output.mkdir(parents=True, exist_ok=True)
    package = output / f"aerotizen-launcher-{version}.wgt"
    with zipfile.ZipFile(package, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
        for source in sorted(files):
            # Fixed timestamps, permissions and ordering make the unsigned WGT reproducible.
            info = zipfile.ZipInfo(source.relative_to(launcher).as_posix(), date_time=(1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            info.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(info, source.read_bytes())
    manifest = output / "launcher-release.json"
    metadata = {
        "schema_version": 1,
        "service_files": {
            name: checksum(launcher / name)
            for name in sorted(names)
            if name.startswith("service/") or name == "js/build-info.js"
        },
        "version": version,
        "min_cli_version": minimum,
        "min_installed_version": max(minimum_installed.values(), key=version_key),
        "min_installed": minimum_installed,
        "permissions": permissions,
        "app_id": application.get("id"),
        "package_id": application.get("package"),
        "asset": package.name,
        "sha256": checksum(package),
    }
    manifest.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")
    write_checksums(output / "SHA256SUMS", [package, manifest])
    return package


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("component", choices=("launcher", "cli"))
    parser.add_argument("--output", type=Path, default=ROOT / "dist")
    parser.add_argument("--tag", help="Check that the release tag matches the component version")
    parser.add_argument(
        "--previous",
        type=Path,
        help="Folder with the previous launcher release, to find out which TVs need a computer to update",
    )
    args = parser.parse_args()
    try:
        if args.component == "cli":
            command = [
                sys.executable,
                str(ROOT / "cli/tools/build_release.py"),
                "--output",
                str(args.output.resolve()),
            ]
            if args.tag is not None:
                command.extend(["--tag", args.tag])
            subprocess.run(command, check=True)
            return
        package = build_launcher(ROOT, args.output.resolve(), args.tag, args.previous)
    except (
        KeyError,
        ValueError,
        OSError,
        ET.ParseError,
        zipfile.BadZipFile,
        subprocess.SubprocessError,
    ) as error:
        parser.exit(1, f"Release build failed: {error}\n")
    print(package)


if __name__ == "__main__":
    main()
