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
    # Jira timestamps look like "2026-12-08T14:22:10.123-0500" or "...Z"
    normalized = value.replace("Z", "+00:00")
    if len(normalized) >= 5 and normalized[-5] in {"+", "-"} and normalized[-3] != ":":
        normalized = normalized[:-2] + ":" + normalized[-2:]
    try:
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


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
    email, token = get_jira_credentials()
    encoded = base64.b64encode(f"{email}:{token}".encode()).decode()
    url = f"https://api.atlassian.com/ex/jira/{cfg.cloud_id}/rest/api/2/search/jql"
    fields = f"summary,status,issuetype,updated,{cfg.story_points_field},{cfg.sprint_field}"
    response = await client.get(
        url,
        params={
            "jql": build_active_jql(cfg.project),
            "maxResults": 100,
            "fields": fields,
        },
        headers={
            "Authorization": f"Basic {encoded}",
            "Accept": "application/json",
        },
        timeout=20.0,
    )
    response.raise_for_status()
    return parse_jira_response(response.json(), cfg)
