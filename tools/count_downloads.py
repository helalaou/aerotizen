"""Write the data for the README's downloads badge.

  python3 tools/count_downloads.py OUTPUT [OWNER/REPO]

Counts the launcher and CLI packages of every release. The stock shields.io counter also
adds checksum and manifest files, which installs and updates fetch on their own.
Set GITHUB_TOKEN to avoid the API's low anonymous rate limit.
"""

import json
import os
import sys
import urllib.request
from pathlib import Path

PACKAGES = (".wgt", ".zip", ".tar.gz")
PER_PAGE = 100


def releases(repo):
    headers = {"Accept": "application/vnd.github+json"}
    if token := os.environ.get("GITHUB_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    page = 1
    while True:
        url = f"https://api.github.com/repos/{repo}/releases?per_page={PER_PAGE}&page={page}"
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
            found = json.load(r)
        yield from found
        if len(found) < PER_PAGE:
            return
        page += 1


def count(found):
    return sum(
        asset["download_count"]
        for release in found
        for asset in release["assets"]
        if asset["name"].endswith(PACKAGES)
    )


def short(total):
    """Round down, so the badge never shows more than the real number."""
    if total < 1_000:
        return str(total)
    if total < 1_000_000:
        return f"{total // 1_000}k"
    return f"{total // 100_000 / 10:g}M"


def badge(total):
    return {"schemaVersion": 1, "label": "downloads", "message": short(total), "color": "brightgreen"}


def main():
    repo = sys.argv[2] if len(sys.argv) > 2 else "helalaou/aerotizen"
    total = count(releases(repo))
    Path(sys.argv[1]).write_text(json.dumps(badge(total)) + "\n")
    print(f"{total} downloads")


if __name__ == "__main__":
    main()
