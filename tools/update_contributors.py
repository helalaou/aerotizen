"""Regenerate the maintainer and contributor avatars in README.md.

  python3 tools/update_contributors.py [OWNER/REPO]

Maintainers come from MAINTAINERS below, in that order. Contributors are everyone else who has
had a pull request merged (bots excluded), by lines changed. People whose work was merged
through someone else's pull request are listed in CREDITED.
Set GITHUB_TOKEN: the GraphQL API needs one.
CI runs this after each merge and opens a pull request when someone new appears.
"""

import json
import os
import re
import sys
import urllib.request
from pathlib import Path

README = Path(__file__).resolve().parent.parent / "README.md"
START, END = "<!-- contributors:start -->", "<!-- contributors:end -->"
MAINTAINERS = ("helalaou", "metacurb", "DmzTheo", "motorgrid-ita")
# (login, lines changed) for work merged through a pull request someone else opened.
CREDITED = (
    ("saelyne", 419),  # Korean translation, #542
    ("atiehtaheri", 420),  # Farsi translation, #568
)
MAINTAINERS_TEXT = "They manage issues, work on branches in this repo, and review and merge pull requests."
CONTRIBUTORS_TEXT = "They've had at least one pull request merged. Anyone can become one."


QUERY = """
query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes { additions deletions author { login __typename } }
    }
  }
}
"""


def merged_pull_lines(repo):
    """Return [(login, lines changed)] for every merged, non-bot pull request."""
    owner, name = repo.split("/")
    headers = {"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}"}
    found, after = [], None
    while True:
        body = json.dumps({"query": QUERY, "variables": {"owner": owner, "name": name, "after": after}})
        req = urllib.request.Request("https://api.github.com/graphql", body.encode(), headers)
        with urllib.request.urlopen(req, timeout=30) as r:
            reply = json.load(r)
        if reply.get("errors"):
            raise SystemExit(f"GitHub API error: {reply['errors']}")
        pulls = reply["data"]["repository"]["pullRequests"]
        for pr in pulls["nodes"]:
            author = pr["author"] or {}
            if author.get("__typename") == "User":
                found.append((author["login"], pr["additions"] + pr["deletions"]))
        if not pulls["pageInfo"]["hasNextPage"]:
            return found
        after = pulls["pageInfo"]["endCursor"]


def contributors(repo):
    lines = {}
    for login, changed in [*merged_pull_lines(repo), *CREDITED]:
        if login not in MAINTAINERS:
            lines[login] = lines.get(login, 0) + changed
    return sorted(lines, key=lambda login: (-lines[login], login.lower()))


PER_ROW = 7


def table(logins, size):
    rows = []
    for i in range(0, len(logins), PER_ROW):
        cells = "\n".join(
            f'    <td align="center"><a href="https://github.com/{login}">'
            f'<img src="https://github.com/{login}.png?size=100" '
            f'width="{size}" height="{size}" alt="{login}">'
            f"<br><sub>{login}</sub></a></td>"
            for login in logins[i : i + PER_ROW]
        )
        rows.append(f"  <tr>\n{cells}\n  </tr>")
    return "<table>\n" + "\n".join(rows) + "\n</table>"


def render(logins):
    return "\n\n".join(
        [
            START,
            "### Maintainers",
            MAINTAINERS_TEXT,
            table(MAINTAINERS, 80),
            "### Contributors",
            CONTRIBUTORS_TEXT,
            table(logins, 64),
            END,
        ]
    )


def update(text, logins):
    pattern = re.compile(re.escape(START) + ".*?" + re.escape(END), re.S)
    if not pattern.search(text):
        raise SystemExit(f"README.md has no {START} … {END} block")
    return pattern.sub(lambda _: render(logins), text)


def listed(text):
    return set(re.findall(r'<img [^>]*alt="([^"]+)"', text.partition(START)[2].partition(END)[0]))


def main():
    repo = sys.argv[1] if len(sys.argv) > 1 else "helalaou/aerotizen"
    text = README.read_text()
    logins = contributors(repo)
    # The order shifts with most merges, so only a change of people is worth a pull request.
    if listed(text) != {*MAINTAINERS, *logins}:
        README.write_text(update(text, logins))
        print("README.md updated")
    else:
        print("README.md already up to date")


if __name__ == "__main__":
    main()
