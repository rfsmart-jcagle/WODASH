import {
  IconBolt,
  IconBookmark,
  IconBrandGithub,
  IconBrandJira,
  IconBug,
  IconChecklist,
  IconEye,
  IconGitMerge,
  IconGitPullRequest,
  IconGitPullRequestDraft,
  IconSquareCheck,
} from "@tabler/icons-react";
import type { Source, WorkItem } from "../types";

interface PlatformBrandIconProps {
  source?: Source;
  url?: string | null;
  size?: number;
  className?: string;
}

export function PlatformBrandIcon({
  source,
  url,
  size = 14,
  className = "",
}: PlatformBrandIconProps) {
  const lowerUrl = (url || "").toLowerCase();
  const isJira =
    source === "jira" ||
    lowerUrl.includes("atlassian.net") ||
    lowerUrl.includes("/browse/");
  const isGithub =
    source === "my_prs" ||
    source === "prs_to_review" ||
    lowerUrl.includes("github.com");

  if (isJira) {
    return (
      <IconBrandJira
        size={size}
        stroke={1.9}
        className={`item-icon ${className}`.trim()}
      />
    );
  }
  if (isGithub) {
    return (
      <IconBrandGithub
        size={size}
        stroke={1.9}
        className={`item-icon ${className}`.trim()}
      />
    );
  }
  return null;
}

interface SourceIconProps {
  source: Source;
  size?: number;
}

export function SourceIcon({ source, size = 16 }: SourceIconProps) {
  switch (source) {
    case "jira":
      return <IconSquareCheck size={size} stroke={1.9} className="item-icon icon-jira" />;
    case "my_prs":
      return <IconGitPullRequest size={size} stroke={1.9} className="item-icon icon-my-pr" />;
    case "prs_to_review":
      return <IconEye size={size} stroke={1.9} className="item-icon icon-review" />;
    case "manual_todos":
      return <IconChecklist size={size} stroke={1.9} className="item-icon icon-todo" />;
  }
}

interface ItemIconProps {
  item: WorkItem;
  size?: number;
}

export function ItemIcon({ item, size = 15 }: ItemIconProps) {
  if (item.source === "jira") {
    const issueType = String(item.metadata.issue_type || "").toLowerCase();
    if (issueType === "bug") {
      return (
        <span
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content="Jira Bug"
          className="icon-wrap"
        >
          <IconBug size={size} stroke={1.9} className="item-icon icon-bug" />
        </span>
      );
    }
    if (issueType === "epic") {
      return (
        <span
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content="Jira Epic"
          className="icon-wrap"
        >
          <IconBolt size={size} stroke={1.9} className="item-icon icon-epic" />
        </span>
      );
    }
    if (issueType === "story") {
      return (
        <span
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content="Jira Story"
          className="icon-wrap"
        >
          <IconBookmark size={size} stroke={1.9} className="item-icon icon-story" />
        </span>
      );
    }
    return (
      <span
        data-tooltip-id="wodash-tooltip"
        data-tooltip-content={`Jira ${item.metadata.issue_type || "Task"}`}
        className="icon-wrap"
      >
        <IconSquareCheck size={size} stroke={1.9} className="item-icon icon-jira" />
      </span>
    );
  }

  if (item.source === "my_prs") {
    if (item.metadata.is_draft) {
      return (
        <span
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content="Draft PR"
          className="icon-wrap"
        >
          <IconGitPullRequestDraft size={size} stroke={1.9} className="item-icon icon-draft" />
        </span>
      );
    }
    if (item.lane === "done" || item.native_status.toLowerCase() === "approved") {
      return (
        <span
          data-tooltip-id="wodash-tooltip"
          data-tooltip-content="Approved PR — Ready to Merge"
          className="icon-wrap"
        >
          <IconGitMerge size={size} stroke={1.9} className="item-icon icon-approved" />
        </span>
      );
    }
    return (
      <span
        data-tooltip-id="wodash-tooltip"
        data-tooltip-content="My PR"
        className="icon-wrap"
      >
        <IconGitPullRequest size={size} stroke={1.9} className="item-icon icon-my-pr" />
      </span>
    );
  }

  if (item.source === "prs_to_review") {
    return (
      <span
        data-tooltip-id="wodash-tooltip"
        data-tooltip-content="PR to Review"
        className="icon-wrap"
      >
        <IconEye size={size} stroke={1.9} className="item-icon icon-review" />
      </span>
    );
  }

  return (
    <span
      data-tooltip-id="wodash-tooltip"
      data-tooltip-content="Manual Todo"
      className="icon-wrap"
    >
      <IconChecklist size={size} stroke={1.9} className="item-icon icon-todo" />
    </span>
  );
}
