import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createTodo,
  deleteTodo,
  fetchSnapshot,
  subscribeSnapshots,
  triggerRefresh,
  updateTodo,
} from "./api";
import { ArchiveDrawer } from "./components/ArchiveDrawer";
import { ColumnView } from "./components/ColumnView";
import { FocusView } from "./components/FocusView";
import { GridView } from "./components/GridView";
import { Header } from "./components/Header";
import { ItemDetailDialog } from "./components/ItemDetailDialog";
import { TodoModal } from "./components/TodoModal";
import {
  isFocusItem,
  type DashboardSnapshot,
  type Lane,
  type Source,
  type ViewMode,
  type WorkItem,
} from "./types";

const EMPTY_SNAPSHOT: DashboardSnapshot = {
  items: [],
  archived_todos: [],
  sync_status: {
    syncing: false,
    last_synced_at: null,
    total_duration_ms: null,
    jira: { ok: true, last_synced_at: null, duration_ms: null, error: null, item_count: 0 },
    github: { ok: true, last_synced_at: null, duration_ms: null, error: null, item_count: 0 },
  },
};

export default function App() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot>(EMPTY_SNAPSHOT);
  const [connected, setConnected] = useState(false);
  const [view, setView] = useState<ViewMode>("column");
  const [startedOnly, setStartedOnly] = useState(false);
  const [sourceFilter, setSourceFilter] = useState<Source | "all">("all");
  const [highlightedIds, setHighlightedIds] = useState<Set<string>>(() => new Set());
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [todoModalOpen, setTodoModalOpen] = useState(false);
  const [editingTodo, setEditingTodo] = useState<WorkItem | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);

  useEffect(() => {
    fetchSnapshot().then(setSnapshot).catch(() => {});
    return subscribeSnapshots(setSnapshot, setConnected);
  }, []);

  const focusCount = useMemo(
    () => snapshot.items.filter(isFocusItem).length,
    [snapshot.items]
  );

  const handleHoverLinks = useCallback((ids: string[]) => {
    setHighlightedIds(new Set(ids));
  }, []);

  const handleRefresh = useCallback(async () => {
    try {
      const next = await triggerRefresh();
      setSnapshot(next);
    } catch {
      // error state is surfaced through sync_status
    }
  }, []);

  const handleSaveTodo = useCallback(
    async (data: {
      id?: string;
      title: string;
      notes: string;
      url: string | null;
      lane: Lane;
    }) => {
      if (data.id) {
        await updateTodo(data.id, {
          title: data.title,
          notes: data.notes,
          url: data.url,
          lane: data.lane,
        });
      } else {
        await createTodo({
          title: data.title,
          notes: data.notes,
          url: data.url,
          lane: data.lane,
        });
      }
    },
    []
  );

  const handleMoveTodo = useCallback(async (id: string, lane: Lane) => {
    await updateTodo(id, { lane });
  }, []);

  const handleArchiveTodo = useCallback(async (id: string) => {
    await updateTodo(id, { archived: true });
  }, []);

  const handleRestoreTodo = useCallback(async (id: string) => {
    await updateTodo(id, { archived: false });
  }, []);

  const handleDeleteTodo = useCallback(async (id: string) => {
    await deleteTodo(id);
  }, []);

  const syncErrors: string[] = [];
  if (!snapshot.sync_status.jira.ok && snapshot.sync_status.jira.error) {
    syncErrors.push(`Jira: ${snapshot.sync_status.jira.error}`);
  }
  if (!snapshot.sync_status.github.ok && snapshot.sync_status.github.error) {
    syncErrors.push(`GitHub: ${snapshot.sync_status.github.error}`);
  }

  return (
    <div className="app">
      <Header
        view={view}
        onChangeView={setView}
        startedOnly={startedOnly}
        onToggleStartedOnly={() => setStartedOnly((prev) => !prev)}
        focusCount={focusCount}
        archivedCount={snapshot.archived_todos.length}
        onOpenArchive={() => setArchiveOpen(true)}
        onOpenNewTodo={() => {
          setEditingTodo(null);
          setTodoModalOpen(true);
        }}
        syncStatus={snapshot.sync_status}
        connected={connected}
        onRefresh={handleRefresh}
      />

      {syncErrors.length > 0 && (
        <div className="error-banner" role="alert">
          <strong>Sync warning:</strong> {syncErrors.join(" · ")}
        </div>
      )}

      <main className="main">
        {view === "column" && (
          <ColumnView
            items={snapshot.items}
            startedOnly={startedOnly}
            sourceFilter={sourceFilter}
            onChangeSourceFilter={setSourceFilter}
            highlightedIds={highlightedIds}
            onHoverLinks={handleHoverLinks}
            onSelectItem={setSelectedItemId}
            onMoveTodo={handleMoveTodo}
            onArchiveTodo={handleArchiveTodo}
            onEditTodo={(item) => {
              setEditingTodo(item);
              setTodoModalOpen(true);
            }}
          />
        )}

        {view === "grid" && (
          <GridView
            items={snapshot.items}
            startedOnly={startedOnly}
            highlightedIds={highlightedIds}
            onHoverLinks={handleHoverLinks}
            onSelectItem={setSelectedItemId}
            onMoveTodo={handleMoveTodo}
            onArchiveTodo={handleArchiveTodo}
            onEditTodo={(item) => {
              setEditingTodo(item);
              setTodoModalOpen(true);
            }}
          />
        )}

        {view === "focus" && (
          <FocusView
            items={snapshot.items}
            highlightedIds={highlightedIds}
            onHoverLinks={handleHoverLinks}
            onSelectItem={setSelectedItemId}
            onMoveTodo={handleMoveTodo}
            onArchiveTodo={handleArchiveTodo}
            onEditTodo={(item) => {
              setEditingTodo(item);
              setTodoModalOpen(true);
            }}
          />
        )}
      </main>

      <ItemDetailDialog
        itemId={selectedItemId}
        onClose={() => setSelectedItemId(null)}
        onNavigateItem={setSelectedItemId}
        onMoveTodo={handleMoveTodo}
        onArchiveTodo={handleArchiveTodo}
        onEditTodo={(item) => {
          setEditingTodo(item);
          setTodoModalOpen(true);
        }}
      />

      <TodoModal
        open={todoModalOpen}
        editingItem={editingTodo}
        onClose={() => setTodoModalOpen(false)}
        onSubmit={handleSaveTodo}
      />

      <ArchiveDrawer
        open={archiveOpen}
        todos={snapshot.archived_todos}
        onClose={() => setArchiveOpen(false)}
        onRestore={handleRestoreTodo}
        onDelete={handleDeleteTodo}
      />
    </div>
  );
}
