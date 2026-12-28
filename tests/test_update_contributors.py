import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location(
    "update_contributors", Path(__file__).resolve().parent.parent / "tools" / "update_contributors.py"
)
uc = importlib.util.module_from_spec(spec)
spec.loader.exec_module(uc)


def test_contributors_are_ordered_by_lines_changed_without_maintainers(monkeypatch):
    pulls = [("small", 5), ("helalaou", 900), ("Even", 30), ("big", 20), ("big", 25), ("also", 30)]
    monkeypatch.setattr(uc, "merged_pull_lines", lambda repo: pulls)
    assert uc.contributors("helalaou/aerotizen") == ["big", "also", "Even", "small"]


def authors(*people):
    nodes = [{"email": email, "user": login and {"login": login}} for login, email in people]
    return {"authors": {"nodes": nodes}}


def test_co_authors_count_with_the_lines_of_their_own_commits(monkeypatch):
    helper = ("helper", "1+helper@users.noreply.github.com")
    owner = ("helalaou", "owner@example.com")
    pull = {
        "number": 7,
        "additions": 90,
        "deletions": 10,
        "author": {"login": "helalaou", "__typename": "User"},
        "mergeCommit": authors(
            owner,
            helper,
            ("thanked", "thanked@example.com"),
            ("some-app[bot]", "2+some-app[bot]@users.noreply.github.com"),
            ("tool", "noreply@example.com"),
            (None, "unknown@example.com"),
        ),
    }
    release = {
        "number": 8,
        "additions": 5,
        "deletions": 0,
        "author": {"login": "some-app", "__typename": "Bot"},
        "mergeCommit": None,
    }
    commits = [
        {"additions": 60, "deletions": 0, "parents": {"totalCount": 1}, **authors(owner)},
        {"additions": 20, "deletions": 5, "parents": {"totalCount": 1}, **authors(owner, helper)},
        {"additions": 500, "deletions": 0, "parents": {"totalCount": 2}, **authors(helper)},
    ]

    def query(repo, text, **variables):
        if text == uc.PULLS:
            page = {"hasNextPage": False, "endCursor": None}
            return {"pullRequests": {"pageInfo": page, "nodes": [pull, release]}}
        assert variables == {"number": 7}
        return {"pullRequest": {"commits": {"nodes": [{"commit": commit} for commit in commits]}}}

    monkeypatch.setattr(uc, "query", query)
    assert uc.merged_pull_lines("helalaou/aerotizen") == [("helalaou", 100), ("helper", 25), ("thanked", 0)]


def test_readme_changes_only_when_the_people_do(monkeypatch, tmp_path):
    readme = tmp_path / "README.md"
    readme.write_text(uc.update(f"{uc.START}{uc.END}", ["first", "second"]))
    before = readme.read_text()
    monkeypatch.setattr(uc, "README", readme)
    monkeypatch.setattr(uc.sys, "argv", ["update_contributors.py"])
    monkeypatch.setattr(uc, "contributors", lambda repo: ["second", "first"])
    uc.main()
    assert readme.read_text() == before
    monkeypatch.setattr(uc, "contributors", lambda repo: ["second", "new", "first"])
    uc.main()
    assert readme.read_text() == uc.update(before, ["second", "new", "first"])


def test_update_replaces_only_the_marked_block_and_wraps_rows():
    text = f"intro\n{uc.START}\nold\n{uc.END}\nrest\n"
    logins = [f"user{i}" for i in range(9)]
    new = uc.update(text, logins)
    assert new.startswith("intro\n") and new.endswith("\nrest\n")
    assert "old" not in new
    maintainers, contributors = new.split("### Contributors")
    assert maintainers.count("<tr>") == 1
    assert [maintainers.index(f'alt="{login}"') for login in uc.MAINTAINERS] == sorted(
        maintainers.index(f'alt="{login}"') for login in uc.MAINTAINERS
    )
    assert contributors.count("<tr>") == 2
    assert 'alt="user8"' in new


def test_badge_counts_everyone_listed():
    badge = "https://img.shields.io/badge/contributors-{}-brightgreen"
    new = uc.update(f"{badge.format(1)}\n{uc.START}{uc.END}", ["first", "second"])
    assert new.startswith(badge.format(len(uc.MAINTAINERS) + 2) + "\n")
    assert len(uc.listed(new)) == len(uc.MAINTAINERS) + 2


def test_update_requires_markers():
    with pytest.raises(SystemExit):
        uc.update("no markers here", ["helalaou"])


def test_readme_has_markers():
    readme = (Path(__file__).resolve().parent.parent / "README.md").read_text()
    assert uc.START in readme and uc.END in readme
    assert f"/badge/contributors-{len(uc.listed(readme))}-" in readme
