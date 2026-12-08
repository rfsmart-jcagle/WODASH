"""Async batched GitHub GraphQL client for WODASH."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

import httpx

from backend.config import GitHubConfig, get_github_token
from backend.rules import RawPullRequest, RawReview, RawReviewThread, is_size_excluded_file

GITHUB_GRAPHQL_URL = "https://api.github.com/graphql"

RISK_MARKER = "<!-- pr-risk-rules -->"
RISK_RULE_LINE = re.compile(r"^- \*\*([^*\n]+)\*\*:\s*(.+)$", re.MULTILINE)

_REPO_PR_FRAGMENT = """
    nameWithOwner
    pullRequests(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number
        title
        url
        isDraft
        headRefName
        updatedAt
        mergeable
        additions
        deletions
        changedFiles
        author { login }
        assignees(first: 10) { nodes { login } }
        files(first: 100) {
          nodes {
            path
            additions
            deletions
          }
        }
        reviewRequests(first: 15) {
          nodes {
            requestedReviewer {
              __typename
              ... on User { login }
              ... on Team { slug }
            }
          }
        }
        reviews(last: 50) {
          nodes {
            author { login }
            state
            submittedAt
          }
        }
        reviewThreads(first: 100) {
          nodes {
            isResolved
            isOutdated
            comments(first: 1) {
              nodes {
                author { login }
              }
            }
          }
        }
        commits(last: 1) {
          nodes {
            commit {
              committedDate
              pushedDate
              statusCheckRollup {
                state
              }
            }
          }
        }
      }
    }
"""

_PR_DETAIL_QUERY = """
query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number
      title
      body
      url
      isDraft
      mergeable
      baseRefName
      headRefName
      createdAt
      updatedAt
      additions
      deletions
      changedFiles
      author { login }
      assignees(first: 10) { nodes { login } }
      reviewRequests(first: 15) {
        nodes {
          requestedReviewer {
            __typename
            ... on User { login }
            ... on Team { slug }
          }
        }
      }
      reviews(last: 30) {
        nodes {
          author { login }
          state
          body
          submittedAt
        }
      }
      reviewThreads(first: 50) {
        nodes {
          isResolved
          isOutdated
          path
          line
          comments(first: 10) {
            nodes {
              author { login }
              body
              createdAt
            }
          }
        }
      }
      comments(last: 25) {
        nodes {
          author { login }
          body
          createdAt
        }
      }
      commits(last: 1) {
        nodes {
          commit {
            statusCheckRollup {
              state
              contexts(first: 50) {
                nodes {
                  __typename
                  ... on CheckRun {
                    name
                    status
                    conclusion
                    detailsUrl
                  }
                  ... on StatusContext {
                    context
                    state
                    targetUrl
                  }
                }
              }
            }
          }
        }
      }
    }
  }
}
"""


def _parse_iso(value: str | None) -> datetime | None:
    if not value:
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def build_batched_pr_query(repos: list[str]) -> str:
    blocks: list[str] = []
    for idx, full_name in enumerate(repos):
        if "/" not in full_name:
            continue
        owner, name = full_name.split("/", 1)
        safe_owner = owner.replace('"', "")
        safe_name = name.replace('"', "")
        blocks.append(
            f'r{idx}: repository(owner: "{safe_owner}", name: "{safe_name}") {{\n'
            f"{_REPO_PR_FRAGMENT}\n"
            f"  }}"
        )
    return "query {\n  " + "\n  ".join(blocks) + "\n}"


def parse_github_graphql_response(payload: dict[str, Any]) -> list[RawPullRequest]:
    data = payload.get("data") or {}
    prs: list[RawPullRequest] = []
    for repo_obj in data.values():
        if not isinstance(repo_obj, dict):
            continue
        repo_name = repo_obj.get("nameWithOwner")
        if not repo_name:
            continue
        nodes = (repo_obj.get("pullRequests") or {}).get("nodes") or []
        for node in nodes:
            if not isinstance(node, dict):
                continue
            author = (node.get("author") or {}).get("login") or "unknown"
            updated_at = _parse_iso(node.get("updatedAt"))
            if updated_at is None:
                continue

            assignees = [
                a["login"]
                for a in ((node.get("assignees") or {}).get("nodes") or [])
                if isinstance(a, dict) and a.get("login")
            ]

            review_requests: list[str] = []
            for req in (node.get("reviewRequests") or {}).get("nodes") or []:
                reviewer = (req or {}).get("requestedReviewer") or {}
                if login := reviewer.get("login") or reviewer.get("slug"):
                    review_requests.append(login)

            reviews: list[RawReview] = []
            for rev in (node.get("reviews") or {}).get("nodes") or []:
                if not isinstance(rev, dict):
                    continue
                rev_author = (rev.get("author") or {}).get("login")
                submitted_at = _parse_iso(rev.get("submittedAt"))
                state = rev.get("state")
                if rev_author and submitted_at and state:
                    reviews.append(
                        RawReview(author=rev_author, state=state, submitted_at=submitted_at)
                    )

            threads: list[RawReviewThread] = []
            for th in (node.get("reviewThreads") or {}).get("nodes") or []:
                if not isinstance(th, dict):
                    continue
                comment_nodes = (th.get("comments") or {}).get("nodes") or []
                first_author = None
                if comment_nodes and isinstance(comment_nodes[0], dict):
                    first_author = (comment_nodes[0].get("author") or {}).get("login")
                threads.append(
                    RawReviewThread(
                        is_resolved=bool(th.get("isResolved")),
                        is_outdated=bool(th.get("isOutdated")),
                        author=first_author,
                    )
                )

            last_commit_at = None
            checks_state = None
            commit_nodes = (node.get("commits") or {}).get("nodes") or []
            if commit_nodes and isinstance(commit_nodes[-1], dict):
                commit_obj = commit_nodes[-1].get("commit") or {}
                last_commit_at = _parse_iso(
                    commit_obj.get("pushedDate") or commit_obj.get("committedDate")
                )
                rollup = commit_obj.get("statusCheckRollup") or {}
                checks_state = rollup.get("state")

            additions = int(node.get("additions") or 0)
            deletions = int(node.get("deletions") or 0)
            changed_files = int(node.get("changedFiles") or 0)

            file_nodes = (node.get("files") or {}).get("nodes") or []
            if file_nodes:
                kept = [
                    f
                    for f in file_nodes
                    if isinstance(f, dict) and not is_size_excluded_file(f.get("path") or "")
                ]
                sized_add = sum(int(f.get("additions") or 0) for f in kept)
                sized_del = sum(int(f.get("deletions") or 0) for f in kept)
            else:
                sized_add = additions
                sized_del = deletions

            prs.append(
                RawPullRequest(
                    repo=repo_name,
                    number=int(node["number"]),
                    title=node.get("title") or f"PR #{node['number']}",
                    url=node.get("url") or "",
                    author=author,
                    head_ref_name=node.get("headRefName") or "",
                    is_draft=bool(node.get("isDraft")),
                    updated_at=updated_at,
                    last_commit_at=last_commit_at,
                    mergeable=node.get("mergeable"),
                    checks_state=checks_state,
                    additions=additions,
                    deletions=deletions,
                    changed_files=changed_files,
                    sized_additions=sized_add,
                    sized_deletions=sized_del,
                    assignees=assignees,
                    review_requests=review_requests,
                    reviews=reviews,
                    review_threads=threads,
                )
            )
    return prs


async def fetch_open_pull_requests(
    cfg: GitHubConfig,
    client: httpx.AsyncClient,
) -> list[RawPullRequest]:
    if not cfg.repos:
        return []
    token = get_github_token()
    query = build_batched_pr_query(cfg.repos)
    response = await client.post(
        GITHUB_GRAPHQL_URL,
        json={"query": query},
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
        },
        timeout=20.0,
    )
    response.raise_for_status()
    payload = response.json()
    if (errors := payload.get("errors")) and not payload.get("data"):
        messages = "; ".join(e.get("message", str(e)) for e in errors)
        raise RuntimeError(f"GitHub GraphQL error: {messages}")
    return parse_github_graphql_response(payload)


def _extract_risk_assessment(comments: list[dict[str, Any]]) -> dict[str, Any] | None:
    for comment in reversed(comments):
        body = comment.get("body") or ""
        author = (comment.get("author") or {}).get("login") or ""
        if not body.startswith(RISK_MARKER) or author != "github-actions":
            continue
        lines = body.split("\n", 2)
        heading = lines[1].strip("# ").strip() if len(lines) > 1 else "Risk Assessment"
        rules = [
            {"id": m.group(1), "message": m.group(2)}
            for m in RISK_RULE_LINE.finditer(body)
        ]
        return {"heading": heading, "rules": rules}
    return None


async def fetch_pr_detail(
    repo: str,
    number: int,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Fetch rich PR details on demand for the Item Detail Dialog."""
    owner, name = repo.split("/", 1)
    token = get_github_token()
    response = await client.post(
        GITHUB_GRAPHQL_URL,
        json={
            "query": _PR_DETAIL_QUERY,
            "variables": {"owner": owner, "name": name, "number": number},
        },
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
        },
        timeout=20.0,
    )
    response.raise_for_status()
    payload = response.json()
    if (errors := payload.get("errors")) and not payload.get("data"):
        messages = "; ".join(e.get("message", str(e)) for e in errors)
        raise RuntimeError(f"GitHub GraphQL error: {messages}")

    pr = ((payload.get("data") or {}).get("repository") or {}).get("pullRequest")
    if not pr:
        raise RuntimeError(f"PR {repo}#{number} not found")

    # Checks
    checks: list[dict[str, Any]] = []
    commit_nodes = (pr.get("commits") or {}).get("nodes") or []
    checks_state = None
    if commit_nodes:
        rollup = (commit_nodes[-1].get("commit") or {}).get("statusCheckRollup") or {}
        checks_state = rollup.get("state")
        for ctx in (rollup.get("contexts") or {}).get("nodes") or []:
            if not isinstance(ctx, dict):
                continue
            if ctx.get("__typename") == "CheckRun":
                checks.append(
                    {
                        "name": ctx.get("name") or "Check",
                        "status": ctx.get("status"),
                        "conclusion": ctx.get("conclusion"),
                        "url": ctx.get("detailsUrl"),
                    }
                )
            elif ctx.get("__typename") == "StatusContext":
                checks.append(
                    {
                        "name": ctx.get("context") or "Status",
                        "status": "COMPLETED",
                        "conclusion": ctx.get("state"),
                        "url": ctx.get("targetUrl"),
                    }
                )

    # Unresolved review threads
    unresolved_threads: list[dict[str, Any]] = []
    for th in (pr.get("reviewThreads") or {}).get("nodes") or []:
        if not isinstance(th, dict) or th.get("isResolved"):
            continue
        th_comments = [
            {
                "author": (c.get("author") or {}).get("login") or "unknown",
                "body": c.get("body") or "",
                "created_at": c.get("createdAt"),
            }
            for c in ((th.get("comments") or {}).get("nodes") or [])
            if isinstance(c, dict)
        ]
        unresolved_threads.append(
            {
                "path": th.get("path"),
                "line": th.get("line"),
                "is_outdated": bool(th.get("isOutdated")),
                "comments": th_comments,
            }
        )

    # Reviews (non-empty or decisive)
    reviews = [
        {
            "author": (r.get("author") or {}).get("login") or "unknown",
            "state": r.get("state"),
            "body": r.get("body") or "",
            "submitted_at": r.get("submittedAt"),
        }
        for r in ((pr.get("reviews") or {}).get("nodes") or [])
        if isinstance(r, dict) and r.get("submittedAt")
    ]
    reviews.reverse()

    raw_comments = [
        c for c in ((pr.get("comments") or {}).get("nodes") or []) if isinstance(c, dict)
    ]
    risk = _extract_risk_assessment(raw_comments)
    recent_comments = [
        {
            "author": (c.get("author") or {}).get("login") or "unknown",
            "body": c.get("body") or "",
            "created_at": c.get("createdAt"),
        }
        for c in raw_comments
        if not (c.get("body") or "").startswith(RISK_MARKER)
    ][-6:]
    recent_comments.reverse()

    return {
        "kind": "pr",
        "repo": repo,
        "number": pr["number"],
        "title": pr.get("title") or "",
        "body": pr.get("body") or "",
        "url": pr.get("url") or "",
        "is_draft": bool(pr.get("isDraft")),
        "mergeable": pr.get("mergeable"),
        "base_ref": pr.get("baseRefName"),
        "head_ref": pr.get("headRefName"),
        "author": (pr.get("author") or {}).get("login") or "unknown",
        "assignees": [
            a["login"]
            for a in ((pr.get("assignees") or {}).get("nodes") or [])
            if isinstance(a, dict) and a.get("login")
        ],
        "review_requests": [
            (r.get("requestedReviewer") or {}).get("login")
            or (r.get("requestedReviewer") or {}).get("slug")
            for r in ((pr.get("reviewRequests") or {}).get("nodes") or [])
            if isinstance(r, dict)
            and (
                (r.get("requestedReviewer") or {}).get("login")
                or (r.get("requestedReviewer") or {}).get("slug")
            )
        ],
        "additions": int(pr.get("additions") or 0),
        "deletions": int(pr.get("deletions") or 0),
        "changed_files": int(pr.get("changedFiles") or 0),
        "checks_state": checks_state,
        "checks": checks,
        "unresolved_threads": unresolved_threads,
        "reviews": reviews[:10],
        "risk_assessment": risk,
        "comments": recent_comments,
        "created_at": pr.get("createdAt"),
        "updated_at": pr.get("updatedAt"),
    }
