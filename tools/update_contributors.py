"""Regenerate the maintainer and contributor avatars, and their count badge, in README.md.

  python3 tools/update_contributors.py [OWNER/REPO]

Maintainers come from MAINTAINERS below, in that order. Contributors are everyone else who has
opened or co-authored a merged pull request (bots excluded), by lines changed.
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
BADGE = re.compile(r"(img\.shields\.io/badge/contributors-)\d+")
START, END = "<!-- contributors:start -->", "<!-- contributors:end -->"
MAINTAINERS = ("helalaou", "metacurb", "DmzTheo", "motorgrid-ita")
MAINTAINERS_TEXT = "They manage issues, work on branches in this repo, and review and merge pull requests."
CONTRIBUTORS_TEXT = "They've had at least one pull request merged. Anyone can become one."


PULLS = """
query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: MERGED, first: 100, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number additions deletions
        author { login __typename }
        mergeCommit { authors(first: 50) { nodes { email user { login } } } }
      }
    }
  }
}
"""
COMMITS = """
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      commits(first: 100) {
        nodes {
          commit {
            additions deletions
            parents { totalCount }
            authors(first: 50) { nodes { email user { login } } }
          }
        }
      }
    }
  }
}
"""


def query(repo, text, **variables):
    owner, name = repo.split("/")
    body = json.dumps({"query": text, "variables": {"owner": owner, "name": name, **variables}})
    headers = {"Authorization": f"Bearer {os.environ['GITHUB_TOKEN']}"}
    req = urllib.request.Request("https://api.github.com/graphql", body.encode(), headers)
    with urllib.request.urlopen(req, timeout=30) as r:
        reply = json.load(r)
    if reply.get("errors"):
        raise SystemExit(f"GitHub API error: {reply['errors']}")
    return reply["data"]["repository"]


def merged_pulls(repo):
    after = None
    while True:
        pulls = query(repo, PULLS, after=after)["pullRequests"]
        yield from pulls["nodes"]
        if not pulls["pageInfo"]["hasNextPage"]:
            return
        after = pulls["pageInfo"]["endCursor"]


def people(commit):
    """Return the logins of a commit's authors, without bots and shared noreply@ addresses."""
    found = set()
    for author in commit["authors"]["nodes"] if commit else ():
        login = (author["user"] or {}).get("login")
        if login and not login.endswith("[bot]") and not (author["email"] or "").startswith("noreply@"):
            found.add(login)
    return found


def lines_by_author(repo, number):
    """Return {login: lines changed in the commits they worked on} for one pull request."""
    lines = {}
    for node in query(repo, COMMITS, number=number)["pullRequest"]["commits"]["nodes"]:
        commit = node["commit"]
        if commit["parents"]["totalCount"] < 2:  # Merges bring in other people's work.
            for login in people(commit):
                lines[login] = lines.get(login, 0) + commit["additions"] + commit["deletions"]
    return lines


def merged_pull_lines(repo):
    """Return [(login, lines changed)] for everyone who opened or co-authored a merged pull request."""
    found = []
    for pr in merged_pulls(repo):
        author = pr["author"] or {}
        if author.get("__typename") == "User":
            found.append((author["login"], pr["additions"] + pr["deletions"]))
        helpers = people(pr["mergeCommit"]) - {author.get("login"), *MAINTAINERS}
        if helpers:
            lines = lines_by_author(repo, pr["number"])
            found += [(login, lines.get(login, 0)) for login in sorted(helpers)]
    return found


def contributors(repo):
    lines = {}
    for login, changed in merged_pull_lines(repo):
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
    text = pattern.sub(lambda _: render(logins), text)
    # The stock shields.io counter leaves out co-authors, so the badge holds this list's own count.
    return BADGE.sub(rf"\g<1>{len(MAINTAINERS) + len(logins)}", text)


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
