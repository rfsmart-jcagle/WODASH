import {
  IconAlertTriangle,
  IconArrowRight,
  IconCheck,
  IconClock,
  IconExternalLink,
  IconGitBranch,
  IconGitCommit,
  IconLink,
  IconMessageCircle,
  IconRefresh,
  IconRobot,
  IconTicket,
  IconX,
} from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import { fetchItemDetail } from "../api";
import type {
  ItemDetailResponse,
  JiraDetail,
  Lane,
  PrActivityItem,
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

function ActivityFeed({
  items,
  emptyText,
}: {
  items: PrActivityItem[];
  emptyText: string;
}) {
  if (items.length === 0) {
    return <p className="detail-muted">{emptyText}</p>;
  }

  return (
    <div className="comment-list">
      {items.map((a, idx) => (
        <div key={idx} className="comment-card">
          <div className="comment-header">
            <strong className="author-with-icon">
              {isCopilot(a.author) ? <IconRobot size={13} /> : <IconMessageCircle size={13} />}
              {a.author}
            </strong>
            {a.path && (
              <span className="mono activity-loc">
                {a.path}
                {a.line != null ? `:${a.line}` : ""}
              </span>
            )}
            {a.state && (
              <span className={`review-state state-${a.state.toLowerCase()}`}>
                {a.state.replace("_", " ")}
              </span>
            )}
            <span className="activity-time">{formatDate(a.created_at)}</span>
          </div>
          <pre className="detail-pre">{a.body}</pre>
        </div>
      ))}
    </div>
  );
}

function JiraDetailBody({ detail }: { detail: JiraDetail }) {
  return (
    <div className="detail-sections">
      <div className="detail-block">
        <h3>Description</h3>
        {detail.description.trim() ? (
          <pre className="detail-pre">{detail.description}</pre>
        ) : (
          <p className="detail-muted">No description provided.</p>
        )}
      </div>

      <details className="secondary-details">
        <summary>
          More details
          <span className="summary-hint">
            {detail.issue_type}
            {detail.story_points != null ? ` · ${detail.story_points}sp` : ""}
            {detail.sprint ? ` · ${detail.sprint}` : ""}
            {detail.comments.length > 0 ? ` · ${detail.comments.length} comment(s)` : ""}
          </span>
        </summary>
        <div className="secondary-content">
          <div className="detail-meta-grid">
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

          {detail.comments.length > 0 && (
            <div className="detail-block">
              <h3>Recent Comments ({detail.comments.length})</h3>
              <div className="comment-list">
                {detail.comments.map((c, idx) => (
                  <div key={idx} className="comment-card">
                    <div className="comment-header">
                      <strong>{c.author}</strong>
                      <span className="activity-time">{formatDate(c.created_at)}</span>
                    </div>
                    <pre className="detail-pre">{c.body}</pre>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

function PrDetailBody({ item, detail }: { item: WorkItem; detail: PrDetail }) {
  const isMyPr = item.source === "my_prs";
  const failingChecks = detail.checks.filter((c) => isFailingCheck(c.conclusion, c.status));
  const pendingChecks = detail.checks.filter((c) => isPendingCheck(c.conclusion, c.status));
  const passingCount = detail.checks.length - failingChecks.length - pendingChecks.length;

  return (
    <div className="detail-sections">
      {/* Surface failing CI immediately if present */}
      {failingChecks.length > 0 && (
        <div className="detail-block">
          <h3>Failing CI Checks ({failingChecks.length})</h3>
          <div className="check-list">
            {failingChecks.map((c, idx) => (
              <div key={idx} className="check-row check-fail">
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
          </div>
        </div>
      )}

      {/* Primary time-filtered activity section */}
      {isMyPr ? (
        <div className="detail-block">
          <h3>
            Comments Since Your Last Push ({detail.comments_since_last_push.length})
            {detail.last_push_at && (
              <span className="heading-sub"> · pushed {formatDate(detail.last_push_at)}</span>
            )}
          </h3>
          <ActivityFeed
            items={detail.comments_since_last_push}
            emptyText={
              detail.unresolved_threads.length > 0
                ? `No new comments since your last push (${detail.unresolved_threads.length} older unresolved thread(s) in More details below).`
                : "No new comments since your last push."
            }
          />
        </div>
      ) : (
        <div className="detail-block">
          <h3>
            Changes & Comments Since Your Last Comment
            {detail.my_last_comment_at && (
              <span className="heading-sub">
                {" "}
                · last commented {formatDate(detail.my_last_comment_at)}
              </span>
            )}
          </h3>

          {!detail.my_last_comment_at ? (
            <p className="detail-muted">
              You haven&apos;t commented on this PR yet — review the description below or open the
              PR to start your review.
            </p>
          ) : (
            <div className="since-block">
              {detail.commits_since_my_comment.length > 0 && (
                <div className="commit-list">
                  {detail.commits_since_my_comment.map((c) => (
                    <div key={c.sha} className="commit-row">
                      <IconGitCommit size={14} className="icon-jira" />
                      {c.url ? (
                        <a
                          className="mono detail-link"
                          href={c.url}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          {c.sha}
                        </a>
                      ) : (
                        <span className="mono">{c.sha}</span>
                      )}
                      <span className="commit-msg">{c.message}</span>
                      <span className="activity-time">{formatDate(c.timestamp)}</span>
                    </div>
                  ))}
                </div>
              )}

              <ActivityFeed
                items={detail.comments_since_my_comment}
                emptyText={
                  detail.commits_since_my_comment.length > 0
                    ? "No new comments since your last comment."
                    : "No new commits or comments since your last comment."
                }
              />
            </div>
          )}
        </div>
      )}

      {/* Primary PR Description */}
      <div className="detail-block">
        <h3>Description</h3>
        {detail.body.trim() ? (
          <pre className="detail-pre">{detail.body}</pre>
        ) : (
          <p className="detail-muted">No description provided.</p>
        )}
      </div>

      {/* Less conspicuous secondary details */}
      <details className="secondary-details">
        <summary>
          More details
          <span className="summary-hint">
            +{detail.additions}/-{detail.deletions} · {detail.changed_files} files · {passingCount}{" "}
            CI passing
            {detail.unresolved_threads.length > 0
              ? ` · ${detail.unresolved_threads.length} unresolved thread(s)`
              : ""}
          </span>
        </summary>

        <div className="secondary-content">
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
                <IconAlertTriangle size={15} />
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

          {pendingChecks.length > 0 && (
            <div className="detail-block">
              <h3>Pending CI Checks ({pendingChecks.length})</h3>
              <div className="check-list">
                {pendingChecks.map((c, idx) => (
                  <div key={idx} className="check-row check-pending">
                    <IconClock size={14} />
                    <span>{c.name}</span>
                    <span className="check-state">{c.status || c.conclusion}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {failingChecks.length === 0 && pendingChecks.length === 0 && (
            <p className="detail-ok">
              <IconCheck size={14} />{" "}
              {detail.checks.length > 0 ? "All CI checks passing." : "No CI checks reported."}
            </p>
          )}

          {detail.unresolved_threads.length > 0 && (
            <div className="detail-block">
              <h3>All Unresolved Threads ({detail.unresolved_threads.length})</h3>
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
                          <span className="activity-time">{formatDate(c.created_at)}</span>
                        </div>
                        <pre className="detail-pre">{c.body}</pre>
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          )}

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
                      <span className="activity-time">{formatDate(r.submitted_at)}</span>
                    </div>
                    {r.body.trim() && <pre className="detail-pre">{r.body}</pre>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </details>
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
  const prDetail = data?.detail.kind === "pr" ? data.detail : null;
  const linkedJira = data?.linked_items.find((li) => li.source === "jira");
  const linkedPrs = data?.linked_items.filter(
    (li) => li.source === "my_prs" || li.source === "prs_to_review"
  );

  const externalLabel =
    item?.source === "jira"
      ? `Open ${item.key || "Jira"}`
      : item?.source === "my_prs" || item?.source === "prs_to_review"
        ? `Open PR #${prDetail?.number ?? ""}`
        : "Open Link";

  const isActionable =
    item && (item.lane === "in_progress" || (item.source === "my_prs" && item.lane === "done"));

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

        {/* Prominent Next Step / Required Action banner */}
        {item?.next_action && (
          <div className={`next-step-banner ${isActionable ? "next-step-active" : ""}`}>
            <IconArrowRight size={16} stroke={2.4} />
            <span className="next-step-label">Next step:</span>
            <strong>{item.next_action}</strong>
          </div>
        )}

        {/* Quick Navigation Bar: Jira link + Related PRs on same ticket */}
        {(prDetail?.jira_key || (linkedPrs && linkedPrs.length > 0)) && (
          <div className="related-bar">
            <span className="related-label">
              <IconLink size={13} /> Links:
            </span>
            <div className="related-chips">
              {/* Jira link from PR (jump in-app if on dashboard, plus direct Jira tab link) */}
              {prDetail?.jira_key && (
                <>
                  {linkedJira ? (
                    <button
                      type="button"
                      className="related-chip"
                      onClick={() => onNavigateItem(linkedJira.id)}
                      title="View Jira ticket in WODASH"
                    >
                      <ItemIcon item={linkedJira} size={14} />
                      <span className="mono">{linkedJira.key}</span>
                      <span className="related-status">{linkedJira.native_status}</span>
                    </button>
                  ) : null}
                  {prDetail.jira_url && (
                    <a
                      className="related-chip related-chip-ext"
                      href={prDetail.jira_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Open ${prDetail.jira_key} in Jira`}
                    >
                      <IconTicket size={14} className="icon-jira" />
                      <span className="mono">{prDetail.jira_key}</span>
                      <IconExternalLink size={12} />
                    </a>
                  )}
                </>
              )}

              {/* Linked PRs (other PRs on same Jira ticket, or PRs linked from a Jira ticket) */}
              {linkedPrs?.map((rel) => (
                <div key={rel.id} className="related-chip-group">
                  <button
                    type="button"
                    className="related-chip"
                    onClick={() => onNavigateItem(rel.id)}
                    title="View PR in WODASH"
                  >
                    <ItemIcon item={rel} size={14} />
                    <span className="mono">{rel.key || rel.title}</span>
                    <span className="related-status">{rel.native_status}</span>
                  </button>
                  {rel.url && (
                    <a
                      className="related-chip-open"
                      href={rel.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`Open ${rel.key} on GitHub`}
                    >
                      <IconExternalLink size={12} />
                    </a>
                  )}
                </div>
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
          {data && data.detail.kind === "pr" && (
            <PrDetailBody item={data.item} detail={data.detail} />
          )}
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
