"""Async Jira REST API client for WODASH."""

from __future__ import annotations

import base64
from datetime import datetime
from typing import Any

import httpx

from backend.config import JiraConfig, get_jira_credentials
from backend.rules import RawJiraIssue


def _parse_jira_dt(value: str | None) -> datetime | None:
    if not value:
        return None
    normalized = value.replace("Z", "+00:00")
    if len(normalized) >= 5 and normalized[-5] in {"+", "-"} and normalized[-3] != ":":
        normalized = normalized[:-2] + ":" + normalized[-2:]
    try:
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


def _auth_headers() -> dict[str, str]:
    email, token = get_jira_credentials()
    encoded = base64.b64encode(f"{email}:{token}".encode()).decode()
    return {
        "Authorization": f"Basic {encoded}",
        "Accept": "application/json",
    }


def build_active_jql(project: str) -> str:
    return (
        f"project = {project} AND assignee = currentUser() "
        f'AND (sprint in openSprints() OR status in ("Selected for Development", '
        f'"In Progress", "On Hold", "QA In Progress", "QA Complete")) '
        f'AND status not in ("Released", "Closed") '
        f"ORDER BY updated DESC"
    )


def parse_jira_response(data: dict[str, Any], cfg: JiraConfig) -> list[RawJiraIssue]:
    issues: list[RawJiraIssue] = []
    for raw in data.get("issues") or []:
        key = raw.get("key")
        fields = raw.get("fields") or {}
        if not key:
            continue
        status_name = (fields.get("status") or {}).get("name") or "Unknown"
        issue_type = (fields.get("issuetype") or {}).get("name") or "Task"
        story_points = fields.get(cfg.story_points_field)
        sprints = fields.get(cfg.sprint_field) or []
        in_active_sprint = any(
            isinstance(s, dict) and s.get("state") == "active" for s in sprints
        )
        issues.append(
            RawJiraIssue(
                key=key,
                summary=fields.get("summary") or key,
                status=status_name,
                url=f"{cfg.site}/browse/{key}",
                description=fields.get("description") if isinstance(fields.get("description"), str) else "",
                issue_type=issue_type,
                story_points=float(story_points) if story_points is not None else None,
                in_active_sprint=in_active_sprint,
                updated_at=_parse_jira_dt(fields.get("updated")),
            )
        )
    return issues


async def fetch_jira_issues(
    cfg: JiraConfig,
    client: httpx.AsyncClient,
) -> list[RawJiraIssue]:
    url = f"https://api.atlassian.com/ex/jira/{cfg.cloud_id}/rest/api/2/search/jql"
    fields = f"summary,description,status,issuetype,updated,{cfg.story_points_field},{cfg.sprint_field}"
    response = await client.get(
        url,
        params={
            "jql": build_active_jql(cfg.project),
            "maxResults": 100,
            "fields": fields,
        },
        headers=_auth_headers(),
        timeout=20.0,
    )
    response.raise_for_status()
    return parse_jira_response(response.json(), cfg)


async def fetch_jira_detail(
    key: str,
    cfg: JiraConfig,
    client: httpx.AsyncClient,
) -> dict[str, Any]:
    """Fetch full Jira issue details on demand for the Item Detail Dialog."""
    url = f"https://api.atlassian.com/ex/jira/{cfg.cloud_id}/rest/api/2/issue/{key}"
    fields = (
        f"summary,status,issuetype,priority,assignee,reporter,labels,description,"
        f"comment,parent,created,updated,{cfg.story_points_field},{cfg.sprint_field}"
    )
    response = await client.get(
        url,
        params={"fields": fields},
        headers=_auth_headers(),
        timeout=20.0,
    )
    response.raise_for_status()
    raw = response.json()
    f = raw.get("fields") or {}

    sprints = f.get(cfg.sprint_field) or []
    active_sprint = next(
        (s.get("name") for s in sprints if isinstance(s, dict) and s.get("state") == "active"),
        None,
    )
    if not active_sprint and sprints and isinstance(sprints[-1], dict):
        active_sprint = sprints[-1].get("name")

    parent = f.get("parent") or {}
    parent_fields = parent.get("fields") or {}

    raw_comments = (f.get("comment") or {}).get("comments") or []
    comments = [
        {
            "author": (c.get("author") or {}).get("displayName") or "Unknown",
            "body": c.get("body") or "",
            "created_at": c.get("created"),
        }
        for c in raw_comments[-8:]
    ]
    comments.reverse()

    return {
        "kind": "jira",
        "key": raw.get("key") or key,
        "summary": f.get("summary") or key,
        "status": (f.get("status") or {}).get("name") or "Unknown",
        "issue_type": (f.get("issuetype") or {}).get("name") or "Task",
        "priority": (f.get("priority") or {}).get("name"),
        "story_points": f.get(cfg.story_points_field),
        "assignee": (f.get("assignee") or {}).get("displayName"),
        "reporter": (f.get("reporter") or {}).get("displayName"),
        "labels": f.get("labels") or [],
        "sprint": active_sprint,
        "parent": (
            {
                "key": parent.get("key"),
                "summary": parent_fields.get("summary"),
                "url": f"{cfg.site}/browse/{parent.get('key')}" if parent.get("key") else None,
            }
            if parent.get("key")
            else None
        ),
        "description": f.get("description") or "",
        "comments": comments,
        "created_at": f.get("created"),
        "updated_at": f.get("updated"),
        "url": f"{cfg.site}/browse/{key}",
    }
