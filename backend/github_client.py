"""Async batched GitHub GraphQL client for WODASH."""

from __future__ import annotations

from datetime import datetime
from typing import Any

import httpx

from backend.config import GitHubConfig, get_github_token
from backend.rules import RawPullRequest, RawReview, RawReviewThread

GITHUB_GRAPHQL_URL = "https://api.github.com/graphql"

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
            commit_nodes = (node.get("commits") or {}).get("nodes") or []
            if commit_nodes and isinstance(commit_nodes[-1], dict):
                commit_obj = commit_nodes[-1].get("commit") or {}
                last_commit_at = _parse_iso(
                    commit_obj.get("pushedDate") or commit_obj.get("committedDate")
                )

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
