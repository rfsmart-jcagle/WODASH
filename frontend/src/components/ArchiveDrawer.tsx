import { IconExternalLink } from "@tabler/icons-react";
import type { ManualTodo } from "../types";
import { PlatformBrandIcon } from "./ItemIcon";

interface ArchiveDrawerProps {
  open: boolean;
  todos: ManualTodo[];
  onClose: () => void;
  onRestore: (id: string) => void;
  onDelete: (id: string) => void;
}

export function ArchiveDrawer({
  open,
  todos,
  onClose,
  onRestore,
  onDelete,
}: ArchiveDrawerProps) {
  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={onClose}>
      <aside className="drawer" onClick={(e) => e.stopPropagation()}>
        <div className="drawer-header">
          <h2>Finished Manual Todos ({todos.length})</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="drawer-body">
          {todos.length === 0 ? (
            <p className="drawer-empty">No archived manual todos yet.</p>
          ) : (
            todos.map((todo) => (
              <div key={todo.id} className="archive-item">
                <div className="archive-main">
                  {todo.url ? (
                    <a
                      className="archive-title inline-ext-link"
                      href={todo.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <PlatformBrandIcon url={todo.url} size={13} />
                      {todo.title}
                      <IconExternalLink size={12} />
                    </a>
                  ) : (
                    <span className="archive-title">{todo.title}</span>
                  )}
                  {todo.notes && <p className="archive-notes">{todo.notes}</p>}
                  {todo.archived_at && (
                    <span className="archive-date">
                      Finished {new Date(todo.archived_at).toLocaleDateString()}
                    </span>
                  )}
                </div>

                <div className="archive-actions">
                  <button
                    type="button"
                    className="mini-btn"
                    onClick={() => onRestore(todo.id)}
                  >
                    Restore
                  </button>
                  <button
                    type="button"
                    className="mini-btn mini-btn-danger"
                    onClick={() => onDelete(todo.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  );
}
