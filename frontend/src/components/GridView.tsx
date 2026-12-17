import { IconBox } from "@tabler/icons-react";
import { partitionIcebox, sortLaneItems } from "../sorting";
import { isSubtask, LANES, SOURCES, type Lane, type WorkItem } from "../types";
import { SourceIcon } from "./ItemIcon";
import { WorkItemCard } from "./WorkItemCard";

interface GridViewProps {
  items: WorkItem[];
  showNotStarted: boolean;
  showDone: boolean;
  showSubtasks: boolean;
  onSelectItem: (id: string) => void;
  onMoveTodo: (id: string, lane: Lane) => void;
  onArchiveTodo: (id: string) => void;
  onEditTodo: (item: WorkItem) => void;
}

export function GridView({
  items,
  showNotStarted,
  showDone,
  showSubtasks,
  onSelectItem,
  onMoveTodo,
  onArchiveTodo,
  onEditTodo,
}: GridViewProps) {
  const isLaneVisible = (lane: Lane) =>
    (showNotStarted || lane !== "not_started") && (showDone || lane !== "done");

  const visibleLanes = LANES.filter((lane) => isLaneVisible(lane.id));
  const visibleItems = showSubtasks
    ? items
    : items.filter((item) => !isSubtask(item));

  const gridStyle = {
    gridTemplateColumns: `160px repeat(${visibleLanes.length}, minmax(0, 1fr))`,
  };

  return (
    <section className="grid-wrapper" data-visible-cols={visibleLanes.length}>
      <div className="grid-header" style={gridStyle}>
        <div className="grid-corner">Source</div>
        {visibleLanes.map((lane) => {
          const laneCount = visibleItems.filter((item) => item.lane === lane.id).length;
          return (
            <div key={lane.id} className={`grid-col-header lane-${lane.id}`}>
              <span>{lane.label}</span>
              <span className="col-count">{laneCount}</span>
            </div>
          );
        })}
      </div>

      <div className="grid-body">
        {SOURCES.map((source) => {
          const sourceItems = visibleItems.filter(
            (item) => item.source === source.id && isLaneVisible(item.lane)
          );
          return (
            <div key={source.id} className="grid-row" style={gridStyle}>
              <div className={`grid-row-header source-row-${source.id}`}>
                <div className="row-title-group">
                  <SourceIcon source={source.id} size={16} />
                  <span className="row-title">{source.label}</span>
                </div>
                <span className="row-count">{sourceItems.length}</span>
              </div>

              {visibleLanes.map((lane) => {
                const cellItems = sortLaneItems(
                  sourceItems.filter((item) => item.lane === lane.id),
                  lane.id
                );
                const { regularItems, iceboxItems } = partitionIcebox(cellItems);
                return (
                  <div key={lane.id} className="grid-cell">
                    {cellItems.length === 0 ? (
                      <div className="cell-empty">—</div>
                    ) : (
                      <>
                        {regularItems.map((item) => (
                          <WorkItemCard
                            key={item.id}
                            item={item}
                            onSelectItem={onSelectItem}
                            onMoveTodo={onMoveTodo}
                            onArchiveTodo={onArchiveTodo}
                            onEditTodo={onEditTodo}
                          />
                        ))}
                        {iceboxItems.length > 0 && (
                          <div className="icebox-section">
                            <div className="icebox-divider">
                              <span className="icebox-divider-label">
                                <IconBox size={12} stroke={2} /> Icebox
                              </span>
                            </div>
                            {iceboxItems.map((item) => (
                              <WorkItemCard
                                key={item.id}
                                item={item}
                                onSelectItem={onSelectItem}
                                onMoveTodo={onMoveTodo}
                                onArchiveTodo={onArchiveTodo}
                                onEditTodo={onEditTodo}
                              />
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}
