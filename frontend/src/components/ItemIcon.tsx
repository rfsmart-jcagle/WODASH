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
import type { ReactNode } from "react";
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

interface JiraIssueTypeIconProps {
  issueType?: string | null;
  size?: number;
  showTooltip?: boolean;
}

export function JiraIssueTypeIcon({
  issueType,
  size = 15,
  showTooltip = true,
}: JiraIssueTypeIconProps) {
  const normalized = String(issueType || "").toLowerCase();
  let icon: ReactNode;
  let tooltip: string;

  if (normalized === "bug") {
    icon = <IconBug size={size} stroke={1.9} className="item-icon icon-bug" />;
    tooltip = "Jira Bug";
  } else if (normalized === "epic") {
    icon = <IconBolt size={size} stroke={1.9} className="item-icon icon-epic" />;
    tooltip = "Jira Epic";
  } else if (normalized === "story") {
    icon = <IconBookmark size={size} stroke={1.9} className="item-icon icon-story" />;
    tooltip = "Jira Story";
  } else {
    icon = <IconSquareCheck size={size} stroke={1.9} className="item-icon icon-jira" />;
    tooltip = `Jira ${issueType || "Task"}`;
  }

  if (!showTooltip) {
    return <span className="icon-wrap">{icon}</span>;
  }

  return (
    <span
      data-tooltip-id="wodash-tooltip"
      data-tooltip-content={tooltip}
      className="icon-wrap"
    >
      {icon}
    </span>
  );
}

interface ItemIconProps {
  item: WorkItem;
  size?: number;
}

export function ItemIcon({ item, size = 15 }: ItemIconProps) {
  if (item.source === "jira") {
    return (
      <JiraIssueTypeIcon
        issueType={item.metadata.issue_type as string | undefined}
        size={size}
      />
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
