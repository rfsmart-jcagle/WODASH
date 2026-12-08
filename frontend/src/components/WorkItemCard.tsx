import { IconLink } from "@tabler/icons-react";
import type { Lane, WorkItem } from "../types";
import { ItemIcon } from "./ItemIcon";

interface WorkItemCardProps {
  item: WorkItem;
  highlighted: boolean;
  showSourceTag?: boolean;
  onHoverLinks: (ids: string[]) => void;
  onMoveTodo?: (id: string, lane: Lane) => void;
  onArchiveTodo?: (id: string) => void;
  onEditTodo?: (item: WorkItem) => void;
}

const TODO_LANES: { id: Lane; short: string }[] = [
  { id: "not_started", short: "Not Started" },
  { id: "in_progress", short: "In Progress" },
  { id: "waiting", short: "Waiting" },
];

const SOURCE_LABELS: Record<WorkItem["source"], string> = {
  jira: "Jira",
  my_prs: "My PR",
  prs_to_review: "Review",
  manual_todos: "Todo",
};

function badgeTone(item: WorkItem): string {
  const s = item.native_status.toLowerCase();
  if (s.includes("approved") || s.includes("qa complete")) return "tone-green";
  if (s.includes("changes requested") || s.includes("unresolved")) return "tone-amber";
  if (s.includes("on hold")) return "tone-purple";
  if (s.includes("draft")) return "tone-muted";
  if (s.includes("re-review ready") || s.includes("reviewing") || s === "in progress") return "tone-blue";
  return "tone-neutral";
}

export function WorkItemCard({
  item,
  highlighted,
  showSourceTag = false,
  onHoverLinks,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: WorkItemCardProps) {
  const isTodo = item.source === "manual_todos";
  const hasLinks = item.linked_ids.length > 0;
  const points = item.metadata.story_points as number | null | undefined;
  const issueType = item.metadata.issue_type as string | undefined;
  const inActiveSprint = item.metadata.in_active_sprint as boolean | undefined;

  const handleMouseEnter = () => {
    if (hasLinks) {
      onHoverLinks([item.id, ...item.linked_ids]);
    }
  };

  const handleMouseLeave = () => {
    if (hasLinks) {
      onHoverLinks([]);
    }
  };

  return (
    <article
      className={`card ${highlighted ? "card-highlighted" : ""} ${
        isTodo ? "card-todo" : ""
      }`}
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <div className="card-top">
        <div className="card-meta">
          <ItemIcon item={item} size={15} />
          {showSourceTag && (
            <span className={`source-chip source-${item.source}`}>
              {SOURCE_LABELS[item.source]}
            </span>
          )}
          {item.key && <span className="card-key">{item.key}</span>}
          {item.jira_key && item.source !== "jira" && (
            <span
              className={`link-chip ${hasLinks ? "link-chip-active" : ""}`}
              title={
                hasLinks
                  ? `Linked to ${item.jira_key} on the dashboard`
                  : `References ${item.jira_key}`
              }
            >
              {hasLinks && <IconLink size={11} stroke={2} />}
              {item.jira_key}
            </span>
          )}
          {item.source === "jira" && hasLinks && (
            <span className="link-chip link-chip-active" title="Linked to an open PR">
              <IconLink size={11} stroke={2} />
              PR
            </span>
          )}
        </div>

        <span className={`status-badge ${badgeTone(item)}`}>{item.native_status}</span>
      </div>

      {item.url ? (
        <a
          className="card-title"
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {item.title}
        </a>
      ) : (
        <div className="card-title">{item.title}</div>
      )}

      <div className="card-footer">
        <div className="card-submeta">
          {item.source === "jira" && (
            <>
              {issueType && issueType !== "Task" && (
                <span className="meta-tag">{issueType}</span>
              )}
              {points != null && <span className="meta-tag">{points}sp</span>}
              {inActiveSprint && <span className="meta-tag sprint-tag">Sprint</span>}
            </>
          )}
          {item.source === "prs_to_review" && typeof item.metadata.author === "string" && (
            <span className="meta-tag">by {item.metadata.author}</span>
          )}
          {item.source === "my_prs" &&
            typeof item.metadata.unresolved_threads === "number" &&
            item.metadata.unresolved_threads > 0 && (
              <span className="meta-tag warn-tag">
                {item.metadata.unresolved_threads} unresolved
              </span>
            )}
          {isTodo && item.subtitle && <span className="todo-notes">{item.subtitle}</span>}
        </div>

        {isTodo && (
          <div className="todo-actions">
            <div className="lane-switcher">
              {TODO_LANES.map((target) => (
                <button
                  key={target.id}
                  type="button"
                  className={`mini-btn ${item.lane === target.id ? "mini-btn-active" : ""}`}
                  onClick={() => onMoveTodo?.(item.id, target.id)}
                  title={`Move to ${target.short}`}
                >
                  {target.short}
                </button>
              ))}
            </div>
            <div className="todo-ops">
              <button
                type="button"
                className="mini-btn"
                onClick={() => onEditTodo?.(item)}
              >
                Edit
              </button>
              <button
                type="button"
                className="mini-btn mini-btn-done"
                onClick={() => onArchiveTodo?.(item.id)}
                title="Finish and move to Archive"
              >
                Finish ✓
              </button>
            </div>
          </div>
        )}
      </div>
    </article>
  );
}
