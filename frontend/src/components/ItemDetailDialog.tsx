import {
  IconAlertTriangle,
  IconCheck,
  IconClock,
  IconExternalLink,
  IconGitBranch,
  IconLink,
  IconMessageCircle,
  IconRefresh,
  IconRobot,
  IconX,
} from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import { fetchItemDetail } from "../api";
import type {
  ItemDetailResponse,
  JiraDetail,
  Lane,
  PrDetail,
  TodoDetail,
  WorkItem,
} from "../types";
import { ItemIcon } from "./ItemIcon";

interface ItemDetailDialogProps {
  itemId: string | null;
  onClose: () => void;
  onNavigateItem: (id: string) => void;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
}

function formatDate(iso: string | null): string {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function isFailingCheck(conclusion: string | null, status: string | null): boolean {
  const c = (conclusion || status || "").toUpperCase();
  return ["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE"].includes(c);
}

function isPendingCheck(conclusion: string | null, status: string | null): boolean {
  const s = (status || "").toUpperCase();
  const c = (conclusion || "").toUpperCase();
  return s === "IN_PROGRESS" || s === "QUEUED" || c === "PENDING" || c === "EXPECTED";
}

function isCopilot(login: string): boolean {
  return login.toLowerCase().includes("copilot");
}

function JiraDetailBody({ detail }: { detail: JiraDetail }) {
  return (
    <div className="detail-sections">
      <div className="detail-meta-grid">
        <div className="meta-kv">
          <span className="meta-k">Status</span>
          <span className="meta-v">{detail.status}</span>
        </div>
        <div className="meta-kv">
          <span className="meta-k">Type</span>
          <span className="meta-v">{detail.issue_type}</span>
        </div>
        {detail.story_points != null && (
          <div className="meta-kv">
            <span className="meta-k">Story Points</span>
            <span className="meta-v">{detail.story_points} sp</span>
          </div>
        )}
        {detail.sprint && (
          <div className="meta-kv">
            <span className="meta-k">Sprint</span>
            <span className="meta-v">{detail.sprint}</span>
          </div>
        )}
        {detail.priority && (
          <div className="meta-kv">
            <span className="meta-k">Priority</span>
            <span className="meta-v">{detail.priority}</span>
          </div>
        )}
        {detail.reporter && (
          <div className="meta-kv">
            <span className="meta-k">Reporter</span>
            <span className="meta-v">{detail.reporter}</span>
          </div>
        )}
        {detail.parent && (
          <div className="meta-kv meta-kv-wide">
            <span className="meta-k">Parent Epic</span>
            {detail.parent.url ? (
              <a
                className="meta-v detail-link"
                href={detail.parent.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {detail.parent.key}
                {detail.parent.summary ? ` — ${detail.parent.summary}` : ""}
              </a>
            ) : (
              <span className="meta-v">{detail.parent.key}</span>
            )}
          </div>
        )}
      </div>

      {detail.labels.length > 0 && (
        <div className="detail-tags">
          {detail.labels.map((lbl) => (
            <span key={lbl} className="meta-tag">
              {lbl}
            </span>
          ))}
        </div>
      )}

      <div className="detail-block">
        <h3>Description</h3>
        {detail.description.trim() ? (
          <pre className="detail-pre">{detail.description}</pre>
        ) : (
          <p className="detail-muted">No description provided.</p>
        )}
      </div>

      <div className="detail-block">
        <h3>Recent Comments ({detail.comments.length})</h3>
        {detail.comments.length === 0 ? (
          <p className="detail-muted">No comments yet.</p>
        ) : (
          <div className="comment-list">
            {detail.comments.map((c, idx) => (
              <div key={idx} className="comment-card">
                <div className="comment-header">
                  <strong>{c.author}</strong>
                  <span>{formatDate(c.created_at)}</span>
                </div>
                <pre className="detail-pre">{c.body}</pre>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function PrDetailBody({ detail }: { detail: PrDetail }) {
  const failingChecks = detail.checks.filter((c) => isFailingCheck(c.conclusion, c.status));
  const pendingChecks = detail.checks.filter((c) => isPendingCheck(c.conclusion, c.status));
  const passingCount = detail.checks.length - failingChecks.length - pendingChecks.length;

  return (
    <div className="detail-sections">
      <div className="detail-meta-grid">
        <div className="meta-kv">
          <span className="meta-k">Author</span>
          <span className="meta-v">{detail.author}</span>
        </div>
        <div className="meta-kv">
          <span className="meta-k">Diff Size</span>
          <span className="meta-v">
            <span className="diff-add">+{detail.additions}</span>{" "}
            <span className="diff-del">-{detail.deletions}</span> · {detail.changed_files} files
          </span>
        </div>
        <div className="meta-kv">
          <span className="meta-k">Mergeable</span>
          <span className={`meta-v ${detail.mergeable === "CONFLICTING" ? "text-red" : ""}`}>
            {detail.mergeable || "Unknown"}
          </span>
        </div>
        <div className="meta-kv meta-kv-wide">
          <span className="meta-k">Branch</span>
          <span className="meta-v mono">
            <IconGitBranch size={13} /> {detail.head_ref} → {detail.base_ref}
          </span>
        </div>
        {detail.assignees.length > 0 && (
          <div className="meta-kv">
            <span className="meta-k">Assignees</span>
            <span className="meta-v">{detail.assignees.join(", ")}</span>
          </div>
        )}
        {detail.review_requests.length > 0 && (
          <div className="meta-kv">
            <span className="meta-k">Review Requested</span>
            <span className="meta-v">{detail.review_requests.join(", ")}</span>
          </div>
        )}
      </div>

      {detail.risk_assessment && (
        <div className="risk-box">
          <div className="risk-header">
            <IconAlertTriangle size={16} />
            <strong>{detail.risk_assessment.heading}</strong>
          </div>
          {detail.risk_assessment.rules.length > 0 && (
            <ul className="risk-list">
              {detail.risk_assessment.rules.map((r, idx) => (
                <li key={idx}>
                  <strong>{r.id}:</strong> {r.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* CI Checks */}
      <div className="detail-block">
        <h3>
          CI Checks ({passingCount} passing
          {failingChecks.length > 0 ? `, ${failingChecks.length} failing` : ""}
          {pendingChecks.length > 0 ? `, ${pendingChecks.length} pending` : ""})
        </h3>
        {failingChecks.length === 0 && pendingChecks.length === 0 ? (
          <p className="detail-ok">
            <IconCheck size={14} />{" "}
            {detail.checks.length > 0 ? "All checks passing." : "No checks reported."}
          </p>
        ) : (
          <div className="check-list">
            {failingChecks.map((c, idx) => (
              <div key={`f-${idx}`} className="check-row check-fail">
                <IconX size={14} />
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noopener noreferrer">
                    {c.name}
                  </a>
                ) : (
                  <span>{c.name}</span>
                )}
                <span className="check-state">{c.conclusion || c.status}</span>
              </div>
            ))}
            {pendingChecks.map((c, idx) => (
              <div key={`p-${idx}`} className="check-row check-pending">
                <IconClock size={14} />
                {c.url ? (
                  <a href={c.url} target="_blank" rel="noopener noreferrer">
                    {c.name}
                  </a>
                ) : (
                  <span>{c.name}</span>
                )}
                <span className="check-state">{c.status || c.conclusion}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Unresolved Review Threads */}
      {detail.unresolved_threads.length > 0 && (
        <div className="detail-block">
          <h3>Unresolved Review Threads ({detail.unresolved_threads.length})</h3>
          <div className="comment-list">
            {detail.unresolved_threads.map((th, idx) => (
              <div key={idx} className="thread-card">
                <div className="thread-header">
                  <span className="mono">
                    {th.path || "General"}
                    {th.line != null ? `:${th.line}` : ""}
                  </span>
                  {th.is_outdated && <span className="meta-tag">outdated</span>}
                </div>
                {th.comments.map((c, cidx) => (
                  <div key={cidx} className="thread-comment">
                    <div className="comment-header">
                      <strong className="author-with-icon">
                        {isCopilot(c.author) ? (
                          <IconRobot size={13} />
                        ) : (
                          <IconMessageCircle size={13} />
                        )}
                        {c.author}
                      </strong>
                      <span>{formatDate(c.created_at)}</span>
                    </div>
                    <pre className="detail-pre">{c.body}</pre>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Reviews */}
      {detail.reviews.length > 0 && (
        <div className="detail-block">
          <h3>Recent Reviews</h3>
          <div className="review-list">
            {detail.reviews.map((r, idx) => (
              <div key={idx} className="review-row">
                <div className="comment-header">
                  <strong>{r.author}</strong>
                  <span className={`review-state state-${r.state.toLowerCase()}`}>
                    {r.state.replace("_", " ")}
                  </span>
                  <span>{formatDate(r.submitted_at)}</span>
                </div>
                {r.body.trim() && <pre className="detail-pre">{r.body}</pre>}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* PR Body */}
      <div className="detail-block">
        <h3>PR Description</h3>
        {detail.body.trim() ? (
          <pre className="detail-pre">{detail.body}</pre>
        ) : (
          <p className="detail-muted">No description provided.</p>
        )}
      </div>

      {/* Recent Comments */}
      {detail.comments.length > 0 && (
        <div className="detail-block">
          <h3>Recent Discussion ({detail.comments.length})</h3>
          <div className="comment-list">
            {detail.comments.map((c, idx) => (
              <div key={idx} className="comment-card">
                <div className="comment-header">
                  <strong>{c.author}</strong>
                  <span>{formatDate(c.created_at)}</span>
                </div>
                <pre className="detail-pre">{c.body}</pre>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function TodoDetailBody({
  item,
  detail,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
  onClose,
}: {
  item: WorkItem;
  detail: TodoDetail;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
  onClose: () => void;
}) {
  return (
    <div className="detail-sections">
      <div className="detail-block">
        <h3>Notes</h3>
        {detail.notes.trim() ? (
          <pre className="detail-pre">{detail.notes}</pre>
        ) : (
          <p className="detail-muted">No notes added.</p>
        )}
      </div>

      <div className="detail-todo-actions">
        <div className="lane-switcher">
          {(["not_started", "in_progress", "waiting"] as Lane[]).map((lane) => (
            <button
              key={lane}
              type="button"
              className={`btn btn-secondary ${item.lane === lane ? "mini-btn-active" : ""}`}
              onClick={() => onMoveTodo(item.id, lane)}
            >
              {lane === "not_started"
                ? "Not Started"
                : lane === "in_progress"
                  ? "In Progress"
                  : "Waiting / Blocked"}
            </button>
          ))}
        </div>
        <div className="todo-ops">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => {
              onClose();
              onEditTodo(item);
            }}
          >
            Edit Todo
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              onArchiveTodo(item.id);
              onClose();
            }}
          >
            Finish & Archive ✓
          </button>
        </div>
      </div>
    </div>
  );
}

export function ItemDetailDialog({
  itemId,
  onClose,
  onNavigateItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: ItemDetailDialogProps) {
  const [data, setData] = useState<ItemDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (id: string, fresh = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchItemDetail(id, fresh);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load details");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!itemId) {
      setData(null);
      return;
    }
    load(itemId, false);
  }, [itemId, load]);

  useEffect(() => {
    if (!itemId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [itemId, onClose]);

  if (!itemId) return null;

  const item = data?.item;
  const externalLabel =
    item?.source === "jira"
      ? "Open in Jira"
      : item?.source === "my_prs" || item?.source === "prs_to_review"
        ? "Open in GitHub"
        : "Open Link";

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="detail-modal"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="detail-header">
          <div className="detail-title-wrap">
            {item && <ItemIcon item={item} size={20} />}
            <div>
              <div className="detail-eyebrow">
                {item?.key && <span className="card-key">{item.key}</span>}
                {item && <span className="status-badge tone-blue">{item.native_status}</span>}
              </div>
              <h2>{item?.title || "Loading…"}</h2>
            </div>
          </div>

          <div className="detail-header-actions">
            {item && item.source !== "manual_todos" && (
              <button
                type="button"
                className="btn btn-secondary btn-icon"
                onClick={() => load(itemId, true)}
                disabled={loading}
                title="Refresh live details"
              >
                <IconRefresh size={14} className={loading ? "spin" : ""} />
                Reload
              </button>
            )}
            {item?.url && (
              <a
                className="btn btn-primary btn-icon"
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
              >
                <IconExternalLink size={14} />
                {externalLabel}
              </a>
            )}
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
              ✕
            </button>
          </div>
        </div>

        {/* Cross-referenced related items in WODASH */}
        {data && data.linked_items.length > 0 && (
          <div className="related-bar">
            <span className="related-label">
              <IconLink size={13} /> Related in WODASH:
            </span>
            <div className="related-chips">
              {data.linked_items.map((rel) => (
                <button
                  key={rel.id}
                  type="button"
                  className="related-chip"
                  onClick={() => onNavigateItem(rel.id)}
                >
                  <ItemIcon item={rel} size={14} />
                  <span className="mono">{rel.key || rel.title}</span>
                  <span className="related-status">{rel.native_status}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="detail-body">
          {loading && !data && <p className="detail-muted">Loading live details…</p>}
          {error && (
            <div className="detail-error">
              <IconAlertTriangle size={16} />
              <span>{error}</span>
            </div>
          )}
          {data && data.detail.kind === "jira" && <JiraDetailBody detail={data.detail} />}
          {data && data.detail.kind === "pr" && <PrDetailBody detail={data.detail} />}
          {data && data.detail.kind === "todo" && (
            <TodoDetailBody
              item={data.item}
              detail={data.detail}
              onMoveTodo={onMoveTodo}
              onArchiveTodo={onArchiveTodo}
              onEditTodo={onEditTodo}
              onClose={onClose}
            />
          )}
        </div>
      </div>
    </div>
  );
}
