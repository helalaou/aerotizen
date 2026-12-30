import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "count_downloads", Path(__file__).resolve().parent.parent / "tools" / "count_downloads.py"
)
cd = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cd)


def release(**downloads):
    return {"assets": [{"name": name, "download_count": count} for name, count in downloads.items()]}


def test_only_launcher_and_cli_packages_count():
    launcher = {"aerotizen-launcher-3.9.0.wgt": 5, "launcher-release.json": 100, "SHA256SUMS": 100}
    cli = {
        "aerotizen-3.3.0-windows-x86_64.zip": 20,
        "aerotizen-3.3.0-windows-x86_64.zip.sha256": 100,
        "aerotizen-3.3.0-macos-arm64.tar.gz": 300,
    }
    assert cd.count([release(**launcher), release(**cli), release()]) == 325


@pytest.mark.parametrize(
    "total, text",
    [
        (0, "0"),
        (999, "999"),
        (1_000, "1k"),
        (19_999, "19k"),
        (999_999, "999k"),
        (1_000_000, "1M"),
        (1_290_000, "1.2M"),
    ],
)
def test_the_badge_rounds_down(total, text):
    assert cd.badge(total)["message"] == text
