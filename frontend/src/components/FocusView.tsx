import { isFocusItem, type Lane, type Source, type WorkItem } from "../types";
import { WorkItemCard } from "./WorkItemCard";

interface FocusViewProps {
  items: WorkItem[];
  highlightedIds: Set<string>;
  onHoverLinks: (ids: string[]) => void;
  onSelectItem: (id: string) => void;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
}

const SOURCE_PRIORITY: Record<Source, number> = {
  my_prs: 0,
  prs_to_review: 1,
  jira: 2,
  manual_todos: 3,
};

export function FocusView({
  items,
  highlightedIds,
  onHoverLinks,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: FocusViewProps) {
  const focusItems = items.filter(isFocusItem);
  const readyToMerge = focusItems.filter(
    (item) => item.source === "my_prs" && item.lane === "done"
  );
  const inProgress = focusItems
    .filter((item) => item.lane === "in_progress")
    .sort((a, b) => SOURCE_PRIORITY[a.source] - SOURCE_PRIORITY[b.source]);

  if (focusItems.length === 0) {
    return (
      <section className="focus-empty">
        <h2>All clear right now</h2>
        <p>
          Nothing is currently In Progress or approved and waiting to merge. Switch to
          Grid View to pick up your next item.
        </p>
      </section>
    );
  }

  return (
    <section className="focus-view">
      {readyToMerge.length > 0 && (
        <div className="focus-group">
          <div className="focus-group-header">
            <h2>Ready to Merge</h2>
            <span className="col-count">{readyToMerge.length}</span>
          </div>
          <div className="focus-list">
            {readyToMerge.map((item) => (
              <WorkItemCard
                key={item.id}
                item={item}
                highlighted={highlightedIds.has(item.id)}
                showSourceTag
                onHoverLinks={onHoverLinks}
                onSelectItem={onSelectItem}
              />
            ))}
          </div>
        </div>
      )}

      {inProgress.length > 0 && (
        <div className="focus-group">
          <div className="focus-group-header">
            <h2>In Progress — Needs Your Action</h2>
            <span className="col-count">{inProgress.length}</span>
          </div>
          <div className="focus-list">
            {inProgress.map((item) => (
              <WorkItemCard
                key={item.id}
                item={item}
                highlighted={highlightedIds.has(item.id)}
                showSourceTag
                onHoverLinks={onHoverLinks}
                onSelectItem={onSelectItem}
                onMoveTodo={onMoveTodo}
                onArchiveTodo={onArchiveTodo}
                onEditTodo={onEditTodo}
              />
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
