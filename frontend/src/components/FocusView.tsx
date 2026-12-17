import { sortLaneItems } from "../sorting";
import { isFocusItem, isSubtask, type Lane, type WorkItem } from "../types";
import { WorkItemCard } from "./WorkItemCard";

interface FocusViewProps {
  items: WorkItem[];
  showSubtasks: boolean;
  onSelectItem: (id: string) => void;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
}

export function FocusView({
  items,
  showSubtasks,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: FocusViewProps) {
  const focusItems = items.filter(
    (item) => isFocusItem(item) && (showSubtasks || !isSubtask(item))
  );
  const isReadyToMerge = (item: WorkItem) =>
    item.source === "my_prs" &&
    (item.lane === "done" || item.native_status.toLowerCase() === "approved");
  const readyToMerge = sortLaneItems(
    focusItems.filter(isReadyToMerge),
    "in_progress"
  );
  const inProgress = sortLaneItems(
    focusItems.filter((item) => item.lane === "in_progress" && !isReadyToMerge(item)),
    "in_progress"
  );
  const notStarted = sortLaneItems(
    focusItems.filter((item) => item.lane === "not_started"),
    "not_started"
  );

  if (focusItems.length === 0) {
    return (
      <section className="focus-empty">
        <h2>All clear right now</h2>
        <p>
          Nothing is currently In Progress, Not Started in the current sprint, or approved
          and waiting to merge. Switch to Grid View to pick up your next item.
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
                showLinkedJira={false}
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
                showLinkedJira={false}
                onSelectItem={onSelectItem}
                onMoveTodo={onMoveTodo}
                onArchiveTodo={onArchiveTodo}
                onEditTodo={onEditTodo}
              />
            ))}
          </div>
        </div>
      )}

      {notStarted.length > 0 && (
        <div className="focus-group">
          <div className="focus-group-header">
            <h2>Not Started</h2>
            <span className="col-count">{notStarted.length}</span>
          </div>
          <div className="focus-list">
            {notStarted.map((item) => (
              <WorkItemCard
                key={item.id}
                item={item}
                showLinkedJira={false}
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
