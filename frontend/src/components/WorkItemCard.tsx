import {
  IconAlertTriangle,
  IconArrowRight,
  IconCheck,
  IconClock,
  IconExternalLink,
  IconLink,
  IconMessageCircle,
  IconRobot,
  IconX,
} from "@tabler/icons-react";
import type { Lane, WorkItem } from "../types";
import { ItemIcon } from "./ItemIcon";

interface WorkItemCardProps {
  item: WorkItem;
  highlighted: boolean;
  showSourceTag?: boolean;
  onHoverLinks: (ids: string[]) => void;
  onSelectItem: (id: string) => void;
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
  if (s.includes("conflict") || s.includes("ci failing")) return "tone-red";
  if (s.includes("approved") || s.includes("qa complete")) return "tone-green";
  if (s.includes("changes requested") || s.includes("unresolved")) return "tone-amber";
  if (s.includes("on hold")) return "tone-purple";
  if (s.includes("draft")) return "tone-muted";
  if (s.includes("re-review ready") || s.includes("reviewing") || s === "in progress")
    return "tone-blue";
  return "tone-neutral";
}

export function WorkItemCard({
  item,
  highlighted,
  showSourceTag = false,
  onHoverLinks,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: WorkItemCardProps) {
  const isTodo = item.source === "manual_todos";
  const isPr = item.source === "my_prs" || item.source === "prs_to_review";
  const hasLinks = item.linked_ids.length > 0;
  const points = item.metadata.story_points as number | null | undefined;
  const issueType = item.metadata.issue_type as string | undefined;
  const inActiveSprint = item.metadata.in_active_sprint as boolean | undefined;

  const checksState = String(item.metadata.checks_state || "").toUpperCase();
  const mergeable = String(item.metadata.mergeable || "").toUpperCase();
  const sizeBadge = item.metadata.size_badge as string | undefined;
  const sizedAdd = (item.metadata.sized_additions as number | undefined) ?? 0;
  const sizedDel = (item.metadata.sized_deletions as number | undefined) ?? 0;
  const humanThreads = (item.metadata.unresolved_human_threads as number | undefined) ?? 0;
  const copilotThreads = (item.metadata.unresolved_copilot_threads as number | undefined) ?? 0;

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
      className={`card card-clickable ${highlighted ? "card-highlighted" : ""} ${
        isTodo ? "card-todo" : ""
      }`}
      onClick={() => onSelectItem(item.id)}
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
            <button
              type="button"
              className={`link-chip ${hasLinks ? "link-chip-active" : ""}`}
              title={
                hasLinks
                  ? `Open linked ${item.jira_key} in WODASH`
                  : `References ${item.jira_key}`
              }
              onClick={(e) => {
                if (hasLinks) {
                  e.stopPropagation();
                  onSelectItem(item.linked_ids[0]);
                }
              }}
            >
              {hasLinks && <IconLink size={11} stroke={2} />}
              {item.jira_key}
            </button>
          )}
          {item.source === "jira" && hasLinks && (
            <button
              type="button"
              className="link-chip link-chip-active"
              title="Open linked PR in WODASH"
              onClick={(e) => {
                e.stopPropagation();
                onSelectItem(item.linked_ids[0]);
              }}
            >
              <IconLink size={11} stroke={2} />
              {item.linked_ids.length > 1 ? `${item.linked_ids.length} PRs` : "PR"}
            </button>
          )}
        </div>

        <div className="card-top-right">
          <span className={`status-badge ${badgeTone(item)}`}>{item.native_status}</span>
          {item.url && (
            <a
              className="card-ext-link"
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              title="Open in new tab"
              onClick={(e) => e.stopPropagation()}
            >
              <IconExternalLink size={13} stroke={1.9} />
            </a>
          )}
        </div>
      </div>

      <div className="card-title">{item.title}</div>

      {item.next_action &&
        (item.lane === "in_progress" || (item.source === "my_prs" && item.lane === "done")) && (
          <div className={`card-next-action ${badgeTone(item)}`}>
            <IconArrowRight size={12} stroke={2.4} />
            <span>{item.next_action}</span>
          </div>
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

          {isPr && (
            <>
              {sizeBadge && (
                <span
                  className={`meta-tag size-badge size-${sizeBadge.toLowerCase()}`}
                  title={`+${sizedAdd} / -${sizedDel} (excluding tests & lockfiles)`}
                >
                  {sizeBadge}
                </span>
              )}
              {mergeable === "CONFLICTING" && (
                <span className="meta-tag danger-tag" title="Merge conflict">
                  <IconAlertTriangle size={11} /> Conflict
                </span>
              )}
              {checksState === "SUCCESS" && (
                <span className="meta-tag ok-tag" title="CI checks passing">
                  <IconCheck size={11} /> CI
                </span>
              )}
              {(checksState === "FAILURE" || checksState === "ERROR") && (
                <span className="meta-tag danger-tag" title="CI checks failing">
                  <IconX size={11} /> CI
                </span>
              )}
              {(checksState === "PENDING" || checksState === "EXPECTED") && (
                <span className="meta-tag warn-tag" title="CI checks running">
                  <IconClock size={11} /> CI
                </span>
              )}
              {humanThreads > 0 && (
                <span className="meta-tag warn-tag" title={`${humanThreads} unresolved human thread(s)`}>
                  <IconMessageCircle size={11} /> {humanThreads}
                </span>
              )}
              {copilotThreads > 0 && (
                <span className="meta-tag copilot-tag" title={`${copilotThreads} unresolved Copilot thread(s)`}>
                  <IconRobot size={11} /> {copilotThreads}
                </span>
              )}
              {item.source === "prs_to_review" && typeof item.metadata.author === "string" && (
                <span className="meta-tag">by {item.metadata.author}</span>
              )}
            </>
          )}

          {isTodo && item.subtitle && <span className="todo-notes">{item.subtitle}</span>}
        </div>

        {isTodo && (
          <div className="todo-actions" onClick={(e) => e.stopPropagation()}>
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
