import { LANES, SOURCES, type Lane, type Source, type WorkItem } from "../types";
import { SourceIcon } from "./ItemIcon";
import { WorkItemCard } from "./WorkItemCard";

interface ColumnViewProps {
  items: WorkItem[];
  startedOnly: boolean;
  sourceFilter: Source | "all";
  onChangeSourceFilter: (source: Source | "all") => void;
  highlightedIds: Set<string>;
  onHoverLinks: (ids: string[]) => void;
  onSelectItem: (id: string) => void;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
}

const SOURCE_ORDER: Record<Source, number> = {
  my_prs: 0,
  prs_to_review: 1,
  jira: 2,
  manual_todos: 3,
};

function urgencyScore(item: WorkItem): number {
  const s = item.native_status.toLowerCase();
  if (s.includes("conflict") || s.includes("ci failing")) return 0;
  if (s.includes("changes requested") || s.includes("unresolved")) return 1;
  if (s.includes("re-review ready") || s.includes("approved")) return 2;
  return 3;
}

export function ColumnView({
  items,
  startedOnly,
  sourceFilter,
  onChangeSourceFilter,
  highlightedIds,
  onHoverLinks,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: ColumnViewProps) {
  const visibleLanes = startedOnly
    ? LANES.filter((lane) => lane.id !== "not_started")
    : LANES;

  const filteredItems =
    sourceFilter === "all"
      ? items
      : items.filter((item) => item.source === sourceFilter);

  const visibleCount = filteredItems.filter(
    (item) => !startedOnly || item.lane !== "not_started"
  ).length;

  return (
    <section className="column-view">
      <div className="filter-bar">
        <div className="filter-chips" role="group" aria-label="Filter by source">
          <button
            type="button"
            className={`filter-chip ${sourceFilter === "all" ? "active" : ""}`}
            onClick={() => onChangeSourceFilter("all")}
          >
            All
            <span className="chip-count">
              {items.filter((i) => !startedOnly || i.lane !== "not_started").length}
            </span>
          </button>
          {SOURCES.map((src) => {
            const count = items.filter(
              (i) => i.source === src.id && (!startedOnly || i.lane !== "not_started")
            ).length;
            return (
              <button
                key={src.id}
                type="button"
                className={`filter-chip ${sourceFilter === src.id ? "active" : ""}`}
                onClick={() => onChangeSourceFilter(src.id)}
              >
                <SourceIcon source={src.id} size={14} />
                {src.shortLabel}
                <span className="chip-count">{count}</span>
              </button>
            );
          })}
        </div>
        <span className="filter-summary">
          Showing {visibleCount} {visibleCount === 1 ? "item" : "items"} · Click any card for details
        </span>
      </div>

      <div
        className="columns-grid"
        style={{
          gridTemplateColumns: `repeat(${visibleLanes.length}, minmax(260px, 1fr))`,
        }}
      >
        {visibleLanes.map((lane) => {
          const colItems = filteredItems
            .filter((item) => item.lane === lane.id)
            .sort((a, b) => {
              const sourceDiff = SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source];
              if (sourceDiff !== 0) return sourceDiff;
              return urgencyScore(a) - urgencyScore(b);
            });

          return (
            <div key={lane.id} className="board-column">
              <div className={`grid-col-header lane-${lane.id}`}>
                <span>{lane.label}</span>
                <span className="col-count">{colItems.length}</span>
              </div>

              <div className="column-cards">
                {colItems.length === 0 ? (
                  <div className="cell-empty">—</div>
                ) : (
                  colItems.map((item) => (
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
                  ))
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
