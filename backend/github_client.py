"""Async batched GitHub GraphQL client for WODASH."""

from __future__ import annotations

import re
from datetime import datetime
from typing import Any

import httpx

from backend.config import GitHubConfig, get_github_token
from backend.rules import (
    RawPullRequest,
    RawReview,
    RawReviewThread,
    compute_pr_size_badge,
    extract_jira_key,
    is_size_excluded_file,
)

GITHUB_GRAPHQL_URL = "https://api.github.com/graphql"

RISK_MARKER = "<!-- pr-risk-rules -->"
RISK_RULE_LINE = re.compile(r"^- \*\*([^*\n]+)\*\*:\s*(.+)$", re.MULTILINE)

_FAILING_CHECK_CONCLUSIONS = frozenset(
    {"FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"}
)
_PENDING_CHECK_STATUSES = frozenset(
    {"QUEUED", "IN_PROGRESS", "WAITING", "PENDING", "REQUESTED"}
)
_PENDING_CHECK_CONCLUSIONS = frozenset({"PENDING", "EXPECTED"})


def _derive_checks_state(
    checks: list[dict[str, Any]],
    rollup_state: str | None,
    *,
    has_next_page: bool = False,
) -> str | None:
    """Derive CI rollup state from individual check contexts when available.

    GitHub's GraphQL `statusCheckRollup.state` returns `FAILURE` when `contexts`
    is selected alongside it and any CheckRun has `conclusion: CANCELLED` (for
    example from workflow concurrency cancellation), even though querying
    `statusCheckRollup { state }` alone returns `SUCCESS` and no check failed.
    """
    if not checks:
        return rollup_state

    has_failure = False
    has_pending = False
    for check in checks:
        status = str(check.get("status") or "").upper()
        conclusion = str(check.get("conclusion") or "").upper()
        if conclusion in _FAILING_CHECK_CONCLUSIONS or (
            not conclusion and status in _FAILING_CHECK_CONCLUSIONS
        ):
            has_failure = True
            break
        if (
            status in _PENDING_CHECK_STATUSES
            or conclusion in _PENDING_CHECK_CONCLUSIONS
            or (status != "COMPLETED" and not conclusion)
        ):
            has_pending = True

    if has_failure:
        return "FAILURE"
    if has_next_page:
        return rollup_state
    if has_pending:
        return "PENDING"
    return "SUCCESS"

_REPO_PR_FRAGMENT = """
    nameWithOwner
    pullRequests(states: OPEN, first: 50, orderBy: {field: UPDATED_AT, direction: DESC}) {
      nodes {
        number
        title
        body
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
      files(first: 100) {
        nodes {
          path
          additions
          deletions
        }
      }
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
              diffHunk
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
      commits(last: 30) {
        nodes {
          commit {
            oid
            abbreviatedOid
            messageHeadline
            committedDate
            pushedDate
            commitUrl
            author {
              name
              user { login }
            }
            statusCheckRollup {
              state
              contexts(first: 100) {
                pageInfo {
                  hasNextPage
                }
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


def _compute_sized_diff(
    additions: int,
    deletions: int,
    file_nodes: list[Any],
) -> tuple[int, int]:
    """Compute non-test/non-lockfile diff counts by subtracting excluded files from PR totals.

    Subtracting excluded files from total additions/deletions (instead of summing kept files)
    matches the exact kept sum when all files are present and avoids dropping files beyond
    GraphQL's 100-file page limit on very large PRs.
    """
    if not file_nodes:
        return additions, deletions
    excluded_add = 0
    excluded_del = 0
    for f in file_nodes:
        if isinstance(f, dict) and is_size_excluded_file(f.get("path") or ""):
            excluded_add += int(f.get("additions") or 0)
            excluded_del += int(f.get("deletions") or 0)
    return max(0, additions - excluded_add), max(0, deletions - excluded_del)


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
            sized_add, sized_del = _compute_sized_diff(additions, deletions, file_nodes)

            prs.append(
                RawPullRequest(
                    repo=repo_name,
                    number=int(node["number"]),
                    title=node.get("title") or f"PR #{node['number']}",
                    body=node.get("body") or "",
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
    *,
    github_user: str = "",
    jira_site: str = "https://rfsmart-products.atlassian.net",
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

    me_low = github_user.lower()

    # Commits & Checks (rollup from latest commit)
    checks: list[dict[str, Any]] = []
    commit_nodes = [
        n for n in ((pr.get("commits") or {}).get("nodes") or []) if isinstance(n, dict)
    ]
    checks_state = None
    parsed_commits: list[dict[str, Any]] = []
    for node in commit_nodes:
        c = node.get("commit") or {}
        ts_str = c.get("pushedDate") or c.get("committedDate")
        ts = _parse_iso(ts_str)
        author_obj = c.get("author") or {}
        author_name = (author_obj.get("user") or {}).get("login") or author_obj.get("name") or ""
        parsed_commits.append(
            {
                "sha": c.get("abbreviatedOid") or (c.get("oid") or "")[:7],
                "message": c.get("messageHeadline") or "",
                "author": author_name,
                "timestamp": ts_str,
                "url": c.get("commitUrl"),
                "_dt": ts,
            }
        )

    last_push_dt: datetime | None = None
    last_push_at: str | None = None
    if parsed_commits:
        last_push_dt = parsed_commits[-1]["_dt"]
        last_push_at = parsed_commits[-1]["timestamp"]

    if commit_nodes:
        rollup = (commit_nodes[-1].get("commit") or {}).get("statusCheckRollup") or {}
        contexts_obj = rollup.get("contexts") or {}
        has_next_page = bool((contexts_obj.get("pageInfo") or {}).get("hasNextPage"))
        for ctx in contexts_obj.get("nodes") or []:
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
        checks_state = _derive_checks_state(
            checks,
            rollup.get("state"),
            has_next_page=has_next_page,
        )

    # Unresolved review threads + collect all thread comments for timeline filtering
    unresolved_threads: list[dict[str, Any]] = []
    all_activity: list[dict[str, Any]] = []
    my_timestamps: list[datetime] = []

    for th in (pr.get("reviewThreads") or {}).get("nodes") or []:
        if not isinstance(th, dict):
            continue
        is_resolved = bool(th.get("isResolved"))
        path = th.get("path")
        line = th.get("line")
        th_comments = []
        for c in (th.get("comments") or {}).get("nodes") or []:
            if not isinstance(c, dict):
                continue
            author = (c.get("author") or {}).get("login") or "unknown"
            body = c.get("body") or ""
            diff_hunk = c.get("diffHunk") or ""
            created_at = c.get("createdAt")
            dt = _parse_iso(created_at)
            th_comments.append(
                {
                    "author": author,
                    "body": body,
                    "diff_hunk": diff_hunk,
                    "created_at": created_at,
                }
            )
            if dt and author.lower() == me_low:
                my_timestamps.append(dt)
            elif dt and body.strip():
                all_activity.append(
                    {
                        "kind": "thread",
                        "author": author,
                        "body": body,
                        "diff_hunk": diff_hunk,
                        "created_at": created_at,
                        "path": path,
                        "line": line,
                        "is_resolved": is_resolved,
                        "_dt": dt,
                    }
                )
        if not is_resolved:
            unresolved_threads.append(
                {
                    "path": path,
                    "line": line,
                    "is_outdated": bool(th.get("isOutdated")),
                    "comments": th_comments,
                }
            )

    # Reviews
    reviews = []
    for r in (pr.get("reviews") or {}).get("nodes") or []:
        if not isinstance(r, dict) or not r.get("submittedAt"):
            continue
        author = (r.get("author") or {}).get("login") or "unknown"
        body = r.get("body") or ""
        submitted_at = r.get("submittedAt")
        dt = _parse_iso(submitted_at)
        reviews.append(
            {
                "author": author,
                "state": r.get("state"),
                "body": body,
                "submitted_at": submitted_at,
            }
        )
        if dt and author.lower() == me_low:
            my_timestamps.append(dt)
        elif dt and body.strip():
            all_activity.append(
                {
                    "kind": "review",
                    "author": author,
                    "state": r.get("state"),
                    "body": body,
                    "created_at": submitted_at,
                    "_dt": dt,
                }
            )
    reviews.reverse()

    # PR discussion comments
    raw_comments = [
        c for c in ((pr.get("comments") or {}).get("nodes") or []) if isinstance(c, dict)
    ]
    risk = _extract_risk_assessment(raw_comments)
    recent_comments = []
    for c in raw_comments:
        body = c.get("body") or ""
        if body.startswith(RISK_MARKER):
            continue
        author = (c.get("author") or {}).get("login") or "unknown"
        created_at = c.get("createdAt")
        dt = _parse_iso(created_at)
        recent_comments.append({"author": author, "body": body, "created_at": created_at})
        if dt and author.lower() == me_low:
            my_timestamps.append(dt)
        elif dt and body.strip() and author.lower() != "github-actions":
            all_activity.append(
                {
                    "kind": "comment",
                    "author": author,
                    "body": body,
                    "created_at": created_at,
                    "_dt": dt,
                }
            )
    recent_comments = recent_comments[-6:]
    recent_comments.reverse()

    # Sort activity newest first for time-window slices
    all_activity.sort(key=lambda a: a["_dt"], reverse=True)

    def _strip_dt(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
        return [{k: v for k, v in item.items() if k != "_dt"} for item in items]

    comments_since_last_push = (
        _strip_dt([a for a in all_activity if a["_dt"] > last_push_dt])
        if last_push_dt
        else []
    )

    my_last_comment_dt = max(my_timestamps) if my_timestamps else None
    my_last_comment_at = my_last_comment_dt.isoformat() if my_last_comment_dt else None

    commits_since_my_comment = (
        _strip_dt(
            [c for c in parsed_commits if c["_dt"] and c["_dt"] > my_last_comment_dt]
        )
        if my_last_comment_dt
        else []
    )
    comments_since_my_comment = (
        _strip_dt([a for a in all_activity if a["_dt"] > my_last_comment_dt])
        if my_last_comment_dt
        else []
    )

    additions = int(pr.get("additions") or 0)
    deletions = int(pr.get("deletions") or 0)
    file_nodes = (pr.get("files") or {}).get("nodes") or []
    sized_add, sized_del = _compute_sized_diff(additions, deletions, file_nodes)

    jira_key = extract_jira_key(pr.get("headRefName"), pr.get("title"))
    jira_url = f"{jira_site}/browse/{jira_key}" if jira_key else None

    return {
        "kind": "pr",
        "repo": repo,
        "number": pr["number"],
        "title": pr.get("title") or "",
        "body": pr.get("body") or "",
        "url": pr.get("url") or "",
        "jira_key": jira_key,
        "jira_url": jira_url,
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
        "additions": additions,
        "deletions": deletions,
        "sized_additions": sized_add,
        "sized_deletions": sized_del,
        "size_badge": compute_pr_size_badge(sized_add, sized_del),
        "changed_files": int(pr.get("changedFiles") or 0),
        "checks_state": checks_state,
        "checks": checks,
        "commits": _strip_dt(parsed_commits),
        "last_push_at": last_push_at,
        "comments_since_last_push": comments_since_last_push,
        "my_last_comment_at": my_last_comment_at,
        "commits_since_my_comment": commits_since_my_comment,
        "comments_since_my_comment": comments_since_my_comment,
        "unresolved_threads": unresolved_threads,
        "reviews": reviews[:10],
        "risk_assessment": risk,
        "comments": recent_comments,
        "created_at": pr.get("createdAt"),
        "updated_at": pr.get("updatedAt"),
    }
