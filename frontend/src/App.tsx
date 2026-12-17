import { useCallback, useEffect, useMemo, useState } from "react";
import { Tooltip } from "react-tooltip";
import {
  createTodo,
  deleteTodo,
  fetchSnapshot,
  setItemIcebox,
  setItemUrgent,
  triggerRefresh,
  updateTodo,
} from "./api";
import { ArchiveDrawer } from "./components/ArchiveDrawer";
import { ColumnView } from "./components/ColumnView";
import { FocusView } from "./components/FocusView";
import { GridView } from "./components/GridView";
import { Header } from "./components/Header";
import { ItemDetailDialog } from "./components/ItemDetailDialog";
import { SearchModal } from "./components/SearchModal";
import { TodoModal } from "./components/TodoModal";
import {
  loadJumplist,
  pushJumplistEntry,
  saveJumplist,
  type JumplistState,
} from "./jumplist";
import {
  isFocusItem,
  isSubtask,
  type ColumnFilter,
  type DashboardSnapshot,
  type Lane,
  type ViewMode,
  type WorkItem,
} from "./types";

const TODO_LANE_LABELS: Record<Lane, string> = {
  not_started: "Not Started",
  in_progress: "In Progress",
  waiting: "Waiting / Blocked",
  done: "Done",
};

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

const STORAGE_KEY_SHOW_NOT_STARTED = "wodash_show_not_started";
const STORAGE_KEY_SHOW_DONE = "wodash_show_done";
const STORAGE_KEY_SHOW_SUBTASKS = "wodash_show_subtasks";

function readStoredBoolean(key: string, defaultValue: boolean): boolean {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null) return defaultValue;
    return raw === "true";
  } catch {
    return defaultValue;
  }
}

export default function App() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot>(EMPTY_SNAPSHOT);
  const [view, setView] = useState<ViewMode>("column");
  const [showNotStarted, setShowNotStarted] = useState<boolean>(() =>
    readStoredBoolean(STORAGE_KEY_SHOW_NOT_STARTED, true)
  );
  const [showDone, setShowDone] = useState<boolean>(() =>
    readStoredBoolean(STORAGE_KEY_SHOW_DONE, true)
  );
  const [showSubtasks, setShowSubtasks] = useState<boolean>(() =>
    readStoredBoolean(STORAGE_KEY_SHOW_SUBTASKS, true)
  );
  const [sourceFilter, setSourceFilter] = useState<ColumnFilter>("all");
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [selectedFallbackItem, setSelectedFallbackItem] = useState<WorkItem | null>(null);
  const [jumplist, setJumplist] = useState<JumplistState>(() => loadJumplist());
  const [searchOpen, setSearchOpen] = useState(false);
  const [todoModalOpen, setTodoModalOpen] = useState(false);
  const [editingTodo, setEditingTodo] = useState<WorkItem | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_SHOW_NOT_STARTED, String(showNotStarted));
    } catch {
      // ignore storage errors
    }
  }, [showNotStarted]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_SHOW_DONE, String(showDone));
    } catch {
      // ignore storage errors
    }
  }, [showDone]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY_SHOW_SUBTASKS, String(showSubtasks));
    } catch {
      // ignore storage errors
    }
  }, [showSubtasks]);

  useEffect(() => {
    saveJumplist(jumplist);
  }, [jumplist]);

  useEffect(() => {
    fetchSnapshot().then(setSnapshot).catch(() => {});
    // return subscribeSnapshots(setSnapshot, setConnected);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const focusCount = useMemo(
    () =>
      snapshot.items.filter(
        (item) => isFocusItem(item) && (showSubtasks || !isSubtask(item))
      ).length,
    [snapshot.items, showSubtasks]
  );

  const selectedItem = useMemo(() => {
    if (!selectedItemId) return null;
    return snapshot.items.find((item) => item.id === selectedItemId) ?? selectedFallbackItem;
  }, [selectedItemId, snapshot.items, selectedFallbackItem]);

  const handleSelectItem = useCallback(
    (id: string, fallbackItem?: WorkItem) => {
      const resolvedFallback =
        fallbackItem ?? snapshot.items.find((item) => item.id === id);
      setSelectedItemId(id);
      setSelectedFallbackItem(resolvedFallback ?? null);
      setJumplist((prev) => pushJumplistEntry(prev, id, resolvedFallback));
    },
    [snapshot.items]
  );

  const canGoBack = jumplist.index > 0;
  const canGoForward =
    jumplist.index >= 0 && jumplist.index < jumplist.entries.length - 1;

  const handleJumpBack = useCallback(() => {
    if (jumplist.index <= 0) return;
    const nextIndex = jumplist.index - 1;
    const entry = jumplist.entries[nextIndex];
    if (!entry) return;
    setJumplist({ ...jumplist, index: nextIndex });
    setSelectedItemId(entry.id);
    setSelectedFallbackItem(entry.fallbackItem ?? null);
  }, [jumplist]);

  const handleJumpForward = useCallback(() => {
    if (jumplist.index < 0 || jumplist.index >= jumplist.entries.length - 1) return;
    const nextIndex = jumplist.index + 1;
    const entry = jumplist.entries[nextIndex];
    if (!entry) return;
    setJumplist({ ...jumplist, index: nextIndex });
    setSelectedItemId(entry.id);
    setSelectedFallbackItem(entry.fallbackItem ?? null);
  }, [jumplist]);

  const handleCloseDetail = useCallback(() => {
    setSelectedItemId(null);
    setSelectedFallbackItem(null);
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    try {
      const next = await triggerRefresh();
      setSnapshot(next);
    } catch {
      // error state is surfaced through sync_status
    } finally {
      setRefreshing(false);
    }
  }, []);

  const syncSnapshot = useCallback(async () => {
    try {
      const next = await fetchSnapshot();
      setSnapshot(next);
    } catch {
      // ignore transient fetch errors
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
      await syncSnapshot();
    },
    [syncSnapshot]
  );

  const handleMoveTodo = useCallback(
    async (id: string, lane: Lane) => {
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.map((item) =>
          item.id === id
            ? {
                ...item,
                lane,
                native_status: TODO_LANE_LABELS[lane],
                updated_at: nowIso,
              }
            : item
        ),
      }));
      try {
        await updateTodo(id, { lane });
      } finally {
        await syncSnapshot();
      }
    },
    [syncSnapshot]
  );

  const handleArchiveTodo = useCallback(
    async (id: string) => {
      setSnapshot((prev) => ({
        ...prev,
        items: prev.items.filter((item) => item.id !== id),
      }));
      try {
        await updateTodo(id, { archived: true });
      } finally {
        await syncSnapshot();
      }
    },
    [syncSnapshot]
  );

  const handleRestoreTodo = useCallback(
    async (id: string) => {
      try {
        await updateTodo(id, { archived: false });
      } finally {
        await syncSnapshot();
      }
    },
    [syncSnapshot]
  );

  const handleDeleteTodo = useCallback(
    async (id: string) => {
      try {
        await deleteTodo(id);
      } finally {
        await syncSnapshot();
      }
    },
    [syncSnapshot]
  );

  const handleToggleUrgent = useCallback(async (id: string, urgent: boolean) => {
    setSnapshot((prev) => ({
      ...prev,
      items: prev.items.map((item) =>
        item.id === id
          ? { ...item, urgent, icebox: urgent ? false : item.icebox }
          : item
      ),
    }));
    await setItemUrgent(id, urgent);
  }, []);

  const handleToggleIcebox = useCallback(async (id: string, icebox: boolean) => {
    setSnapshot((prev) => ({
      ...prev,
      items: prev.items.map((item) =>
        item.id === id
          ? { ...item, icebox, urgent: icebox ? false : item.urgent }
          : item
      ),
    }));
    await setItemIcebox(id, icebox);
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
        showNotStarted={showNotStarted}
        onToggleShowNotStarted={() => setShowNotStarted((prev) => !prev)}
        showDone={showDone}
        onToggleShowDone={() => setShowDone((prev) => !prev)}
        showSubtasks={showSubtasks}
        onToggleShowSubtasks={() => setShowSubtasks((prev) => !prev)}
        focusCount={focusCount}
        archivedCount={snapshot.archived_todos.length}
        onOpenSearch={() => setSearchOpen(true)}
        onOpenArchive={() => setArchiveOpen(true)}
        onOpenNewTodo={() => {
          setEditingTodo(null);
          setTodoModalOpen(true);
        }}
        syncStatus={snapshot.sync_status}
        refreshing={refreshing}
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
            showNotStarted={showNotStarted}
            showDone={showDone}
            showSubtasks={showSubtasks}
            sourceFilter={sourceFilter}
            onChangeSourceFilter={setSourceFilter}
            onSelectItem={handleSelectItem}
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
            showNotStarted={showNotStarted}
            showDone={showDone}
            showSubtasks={showSubtasks}
            onSelectItem={handleSelectItem}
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
            showSubtasks={showSubtasks}
            onSelectItem={handleSelectItem}
            onMoveTodo={handleMoveTodo}
            onArchiveTodo={handleArchiveTodo}
            onEditTodo={(item) => {
              setEditingTodo(item);
              setTodoModalOpen(true);
            }}
          />
        )}
      </main>

      <SearchModal
        open={searchOpen}
        items={snapshot.items}
        onClose={() => setSearchOpen(false)}
        onSelectItem={(id) => {
          setSearchOpen(false);
          handleSelectItem(id);
        }}
      />

      <ItemDetailDialog
        itemId={selectedItemId}
        initialItem={selectedItem}
        onClose={handleCloseDetail}
        onNavigateItem={handleSelectItem}
        canGoBack={canGoBack}
        canGoForward={canGoForward}
        onGoBack={handleJumpBack}
        onGoForward={handleJumpForward}
        onMoveTodo={handleMoveTodo}
        onArchiveTodo={handleArchiveTodo}
        onEditTodo={(item) => {
          setEditingTodo(item);
          setTodoModalOpen(true);
        }}
        onToggleUrgent={handleToggleUrgent}
        onToggleIcebox={handleToggleIcebox}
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

      <Tooltip id="wodash-tooltip" className="wodash-tooltip" delayShow={150} />
    </div>
  );
}
