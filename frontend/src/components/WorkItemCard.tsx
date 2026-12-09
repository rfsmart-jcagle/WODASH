import {
  IconAlertHexagon,
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconExternalLink,
  IconLink,
  IconMessageCircle,
  IconRobot,
  IconX,
} from "@tabler/icons-react";
import type { Lane, WorkItem } from "../types";
import { ItemIcon, PlatformBrandIcon } from "./ItemIcon";

interface WorkItemCardProps {
  item: WorkItem;
  showSourceTag?: boolean;
  showLinkedJira?: boolean;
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
  if (s.includes("changes requested") || s.includes("open comment")) return "tone-amber";
  if (s.includes("on hold")) return "tone-purple";
  if (s.includes("draft")) return "tone-muted";
  if (s.includes("changes made") || s.includes("currently reviewing") || s === "in progress")
    return "tone-blue";
  return "tone-neutral";
}

export function WorkItemCard({
  item,
  showSourceTag = false,
  showLinkedJira = true,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: WorkItemCardProps) {
  const isTodo = item.source === "manual_todos";
  const hasLinks = item.linked_ids.length > 0;
  const points = item.metadata.story_points as number | null | undefined;
  const issueType = item.metadata.issue_type as string | undefined;
  const inActiveSprint = item.metadata.in_active_sprint as boolean | undefined;

  const checksState = String(item.metadata.checks_state || "").toUpperCase();
  const mergeable = String(item.metadata.mergeable || "").toUpperCase();
  const sizeBadge = item.metadata.size_badge as string | undefined;
  const totalAdd = (item.metadata.additions as number | undefined) ?? 0;
  const totalDel = (item.metadata.deletions as number | undefined) ?? 0;
  const sizedAdd = (item.metadata.sized_additions as number | undefined) ?? totalAdd;
  const sizedDel = (item.metadata.sized_deletions as number | undefined) ?? totalDel;
  const hasExcludedDiff = sizedAdd !== totalAdd || sizedDel !== totalDel;
  const humanThreads = (item.metadata.unresolved_human_threads as number | undefined) ?? 0;
  const copilotThreads = (item.metadata.unresolved_copilot_threads as number | undefined) ?? 0;

  return (
    <article
      className={`card card-clickable ${isTodo ? "card-todo" : ""}`}
      onClick={() => onSelectItem(item.id)}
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
          {showLinkedJira && item.jira_key && item.source !== "jira" && (
            <button
              type="button"
              className={`link-chip ${hasLinks ? "link-chip-active" : ""}`}
              data-tooltip-id="wodash-tooltip"
              data-tooltip-content={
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
              data-tooltip-id="wodash-tooltip"
              data-tooltip-content="Open linked PR in WODASH"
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
              data-tooltip-id="wodash-tooltip"
              data-tooltip-content="Open in new tab"
              onClick={(e) => e.stopPropagation()}
            >
              <PlatformBrandIcon source={item.source} url={item.url} size={13} />
              <IconExternalLink size={12} stroke={1.9} />
            </a>
          )}
        </div>
      </div>

      <div className="card-title">{item.title}</div>

      <div className="card-footer">
        <div className="card-submeta">
          {item.urgent && (
            <span
              className="meta-tag urgent-tag"
              data-tooltip-id="wodash-tooltip"
              data-tooltip-content="Urgent"
            >
              <IconAlertHexagon size={11} stroke={2.2} /> Urgent
            </span>
          )}
          {item.source === "jira" && (
            <>
              {issueType && issueType !== "Task" && issueType !== "Story" && (
                <span className="meta-tag">{issueType}</span>
              )}
              {points != null && (
                <span className="meta-tag">
                  {points} {points === 1 ? "story point" : "story points"}
                </span>
              )}
              {inActiveSprint && <span className="meta-tag sprint-tag">Current sprint</span>}
            </>
          )}

          {item.source === "prs_to_review" && (
            <>
              {item.lane === "not_started" && (
                <>
                  {sizeBadge && (
                    <span
                      className={`meta-tag size-badge size-${sizeBadge.toLowerCase()}`}
                      data-tooltip-id="wodash-tooltip"
                      data-tooltip-content={
                        hasExcludedDiff
                          ? `+${totalAdd} / -${totalDel} total (+${sizedAdd} / -${sizedDel} excluding tests & lockfiles)`
                          : `+${totalAdd} / -${totalDel}`
                      }
                    >
                      {sizeBadge}
                    </span>
                  )}
                  {checksState === "SUCCESS" && (
                    <span
                      className="meta-tag ok-tag"
                      data-tooltip-id="wodash-tooltip"
                      data-tooltip-content="CI checks passing"
                    >
                      <IconCheck size={11} /> CI
                    </span>
                  )}
                  {(checksState === "FAILURE" || checksState === "ERROR") && (
                    <span
                      className="meta-tag danger-tag"
                      data-tooltip-id="wodash-tooltip"
                      data-tooltip-content="CI checks failing"
                    >
                      <IconX size={11} /> CI
                    </span>
                  )}
                  {(checksState === "PENDING" || checksState === "EXPECTED") && (
                    <span
                      className="meta-tag warn-tag"
                      data-tooltip-id="wodash-tooltip"
                      data-tooltip-content="CI checks running"
                    >
                      <IconClock size={11} /> CI
                    </span>
                  )}
                  {humanThreads > 0 && (
                    <span
                      className="meta-tag warn-tag"
                      data-tooltip-id="wodash-tooltip"
                      data-tooltip-content={`${humanThreads} unresolved human thread(s)`}
                    >
                      <IconMessageCircle size={11} /> {humanThreads}
                    </span>
                  )}
                  {copilotThreads > 0 && (
                    <span
                      className="meta-tag copilot-tag"
                      data-tooltip-id="wodash-tooltip"
                      data-tooltip-content={`${copilotThreads} unresolved Copilot thread(s)`}
                    >
                      <IconRobot size={11} /> {copilotThreads}
                    </span>
                  )}
                </>
              )}
              {mergeable === "CONFLICTING" && (
                <span
                  className="meta-tag danger-tag"
                  data-tooltip-id="wodash-tooltip"
                  data-tooltip-content="Merge conflict"
                >
                  <IconAlertTriangle size={11} /> Conflict
                </span>
              )}
              {typeof item.metadata.author === "string" && (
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
                  data-tooltip-id="wodash-tooltip"
                  data-tooltip-content={`Move to ${target.short}`}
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
                data-tooltip-id="wodash-tooltip"
                data-tooltip-content="Finish and move to Archive"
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
