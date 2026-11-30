import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";

import {
  ensureSingleInstance,
  getAppInfo,
  isTauri,
  loadPersistedData,
  defaultExportFileName,
  minimizeToTray,
  pickImportedJson,
  requestNotificationPermission,
  saveExportedJson,
  savePersistedData,
  sendOvertimeNotification,
  setStartMinimizedPreference,
  type AppInfo,
} from "@/lib/tauri-bridge";
import {
  assertImportPayloadSize,
  findNewlyOvertimeTasks,
  getLiveElapsedSeconds,
  parseImportedJson,
  serializeExportData,
} from "@/lib/time-utils";
import type { AppSettings, PersistedAppData, Task, TaskDraft } from "@/types/task";

const DEFAULT_SETTINGS: AppSettings = { startMinimized: false };

export function useTaskTimer() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const tasksRef = useRef<Task[]>([]);
  const settingsRef = useRef<AppSettings>(DEFAULT_SETTINGS);
  const persistBlockedRef = useRef(false);
  const overtimeToastedRef = useRef(new Set<string>());

  const pruneOvertimeToasts = (nextTasks: Task[]) => {
    const flagged = new Set(
      nextTasks.filter((task) => task.overtimeNotified).map((task) => task.id),
    );
    for (const id of overtimeToastedRef.current) {
      if (!flagged.has(id)) overtimeToastedRef.current.delete(id);
    }
  };

  const toastOvertimeOnce = (taskId: string, taskName: string, estimatedMinutes: number) => {
    if (overtimeToastedRef.current.has(taskId)) return;
    overtimeToastedRef.current.add(taskId);
    toast.warning("Tempo estimado ultrapassado", {
      description: `"${taskName}" passou de ${estimatedMinutes} min.`,
    });
  };

  tasksRef.current = tasks;
  settingsRef.current = settings;

  const persist = useCallback((nextTasks: Task[], nextSettings: AppSettings) => {
    if (persistBlockedRef.current) {
      return;
    }
    const payload: PersistedAppData = {
      version: 1,
      tasks: nextTasks,
      settings: nextSettings,
    };
    void savePersistedData(payload);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await ensureSingleInstance();
      const [loaded, info] = await Promise.all([loadPersistedData(), getAppInfo()]);
      if (cancelled) return;
      // "empty" keeps the initial empty list and default settings. Missing
      // data must not be seeded with samples, and nothing is written until
      // the user actually changes something.
      if (loaded.status === "ready") {
        setTasks(loaded.data.tasks);
        setSettings(loaded.data.settings ?? DEFAULT_SETTINGS);
      } else if (loaded.status === "error") {
        persistBlockedRef.current = true;
        setStorageError(loaded.message);
        toast.error("Não foi possível carregar as tarefas salvas", {
          description:
            "O arquivo local não foi alterado. Feche o app e tente novamente, ou restaure um backup.",
        });
      }
      if (info) setAppInfo(info);
      setNowMs(Date.now());
      setHydrated(true);
      if (isTauri()) {
        void requestNotificationPermission();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const hasRunningTask = useMemo(() => tasks.some((t) => t.isRunning), [tasks]);

  const markOvertimeAndToast = useCallback(
    (taskId: string, taskName: string, estimatedMinutes: number) => {
      const current = tasksRef.current;
      if (!current.some((task) => task.id === taskId && task.overtimeNotified)) {
        const updated = current.map((task) =>
          task.id === taskId ? { ...task, overtimeNotified: true } : task,
        );
        setTasks(updated);
        persist(updated, settingsRef.current);
      }
      toastOvertimeOnce(taskId, taskName, estimatedMinutes);
    },
    [persist],
  );

  const checkOvertime = useCallback(
    (now: number) => {
      setNowMs(now);
      const { tasks: updated, newlyOvertime } = findNewlyOvertimeTasks(tasksRef.current, now);
      if (newlyOvertime.length === 0) return;
      setTasks(updated);
      persist(updated, settingsRef.current);
      for (const task of newlyOvertime) {
        void (async () => {
          // The command is idempotent; "already" means the Rust watchdog sent the OS notification.
          await sendOvertimeNotification(task.name, task.estimatedMinutes, task.id);
          toastOvertimeOnce(task.id, task.name, task.estimatedMinutes);
        })();
      }
    },
    [persist],
  );

  useEffect(() => {
    if (!hasRunningTask) return;
    const tick = () => checkOvertime(Date.now());
    const interval = window.setInterval(tick, 1000);
    // If the webview was throttled while hidden, run the wall-clock check as soon as
    // the window is shown again (notifications may still have been delayed until then).
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("focus", tick);
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    if (isTauri()) {
      void import("@tauri-apps/api/window")
        .then(({ getCurrentWindow }) =>
          getCurrentWindow().onFocusChanged(({ payload: focused }) => {
            if (focused) tick();
          }),
        )
        .then((fn) => {
          if (cancelled) fn();
          else unlisten = fn;
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("focus", tick);
      unlisten?.();
    };
  }, [hasRunningTask, checkOvertime]);

  // When the Rust watchdog fires while the webview is throttled, it emits this
  // event so we can persist overtimeNotified and show a toast once JS wakes up.
  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(({ listen }) =>
        listen<{ id: string; name: string; estimatedMinutes: number }>(
          "overtime-detected",
          (event) => {
            markOvertimeAndToast(
              event.payload.id,
              event.payload.name,
              event.payload.estimatedMinutes,
            );
          },
        ),
      )
      .then((fn) => {
        if (cancelled) fn();
        else unlisten = fn;
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [markOvertimeAndToast]);

  const updateTasks = useCallback(
    (updater: (current: Task[]) => Task[]) => {
      setTasks((prev) => {
        const next = updater(prev);
        pruneOvertimeToasts(next);
        persist(next, settingsRef.current);
        return next;
      });
    },
    [persist],
  );

  const addTask = useCallback(
    (draft: TaskDraft) => {
      const newTask: Task = {
        id: crypto.randomUUID(),
        name: draft.name.trim(),
        estimatedMinutes: Math.round(draft.estimatedMinutes),
        elapsedSeconds: 0,
        status: "active",
        isRunning: false,
        lastStartedAt: null,
        overtimeNotified: false,
        createdAt: new Date().toISOString(),
        finishedAt: null,
      };
      updateTasks((prev) => [newTask, ...prev]);
      toast.success("Tarefa adicionada");
    },
    [updateTasks],
  );

  const editTask = useCallback(
    (taskId: string, draft: TaskDraft) => {
      const now = Date.now();
      updateTasks((prev) =>
        prev.map((task) => {
          if (task.id !== taskId) return task;
          const currentElapsed = getLiveElapsedSeconds(task, now);
          const estimatedMinutes = Math.round(draft.estimatedMinutes);
          return {
            ...task,
            name: draft.name.trim(),
            estimatedMinutes,
            elapsedSeconds: currentElapsed,
            lastStartedAt: task.isRunning ? now : null,
            overtimeNotified: currentElapsed >= estimatedMinutes * 60,
          };
        }),
      );
      toast.success("Tarefa atualizada");
    },
    [updateTasks],
  );

  const togglePlayPause = useCallback(
    (taskId: string) => {
      const now = Date.now();
      setNowMs(now);
      void requestNotificationPermission();
      updateTasks((prev) =>
        prev.map((task) => {
          if (task.id !== taskId || task.status !== "active") return task;
          if (task.isRunning) {
            return {
              ...task,
              elapsedSeconds: getLiveElapsedSeconds(task, now),
              isRunning: false,
              lastStartedAt: null,
            };
          }
          return { ...task, isRunning: true, lastStartedAt: now };
        }),
      );
    },
    [updateTasks],
  );

  const finishTask = useCallback(
    (taskId: string, status: "completed" | "canceled") => {
      const now = Date.now();
      updateTasks((prev) =>
        prev.map((task) => {
          if (task.id !== taskId) return task;
          return {
            ...task,
            elapsedSeconds: getLiveElapsedSeconds(task, now),
            status,
            isRunning: false,
            lastStartedAt: null,
            finishedAt: new Date(now).toISOString(),
          };
        }),
      );
      toast.success(status === "completed" ? "Tarefa concluída" : "Tarefa cancelada");
    },
    [updateTasks],
  );

  const deleteTask = useCallback(
    (taskId: string) => {
      updateTasks((prev) => prev.filter((task) => task.id !== taskId));
      toast("Tarefa excluída");
    },
    [updateTasks],
  );

  const toggleStartMinimized = useCallback(
    async (enabled: boolean) => {
      const nextSettings: AppSettings = { ...settingsRef.current, startMinimized: enabled };
      setSettings(nextSettings);
      persist(tasksRef.current, nextSettings);
      const handledByTauri = await setStartMinimizedPreference(enabled);
      toast(
        handledByTauri
          ? enabled
            ? "Iniciar minimizado ativado"
            : "Iniciar minimizado desativado"
          : "Preferência salva (ativa no app desktop Tauri)",
      );
    },
    [persist],
  );

  const handleMinimizeToTray = useCallback(async () => {
    const handled = await minimizeToTray();
    if (!handled) {
      toast.info("Bandeja do sistema disponível ao executar no Tauri");
    }
  }, []);

  const exportJson = useCallback(async () => {
    if (persistBlockedRef.current) {
      toast.error("Não foi possível exportar", {
        description: "O arquivo de dados do app não pôde ser carregado.",
      });
      return;
    }
    const now = Date.now();
    const snapshotTasks = tasksRef.current.map((task) => ({
      ...task,
      elapsedSeconds: getLiveElapsedSeconds(task, now),
    }));
    const json = serializeExportData({
      version: 1,
      tasks: snapshotTasks,
      settings: settingsRef.current,
    });
    const fileName = defaultExportFileName();
    try {
      const result = await saveExportedJson(json, fileName);
      if (result.status === "cancelled") return;
      if (result.status === "saved") {
        toast.success("Tarefas exportadas em JSON", { description: result.path });
        return;
      }
      toast.success("Tarefas exportadas em JSON");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Erro ao exportar JSON.";
      toast.error(message);
    }
  }, []);

  const importJson = useCallback(
    async (file?: File) => {
      try {
        if (persistBlockedRef.current) {
          toast.error("Não foi possível importar", {
            description:
              "O arquivo de dados do app não pôde ser carregado. A importação não foi gravada.",
          });
          return;
        }
        let text: string;
        if (isTauri() && !file) {
          const picked = await pickImportedJson();
          if (picked === null) return;
          text = picked;
        } else if (file) {
          assertImportPayloadSize(file.size);
          text = await file.text();
        } else {
          return;
        }
        assertImportPayloadSize(new TextEncoder().encode(text).length);
        const imported = parseImportedJson(text);
        const nextSettings: AppSettings =
          imported.startMinimized !== undefined
            ? { ...settingsRef.current, startMinimized: imported.startMinimized }
            : settingsRef.current;
        setTasks(imported.tasks);
        setSettings(nextSettings);
        persist(imported.tasks, nextSettings);
        toast.success(`${imported.tasks.length} tarefa(s) importada(s)`);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Erro ao importar JSON.";
        toast.error(message);
      }
    },
    [persist],
  );

  const activeTasks = useMemo(() => tasks.filter((t) => t.status === "active"), [tasks]);
  const historyTasks = useMemo(
    () =>
      tasks
        .filter((t) => t.status !== "active")
        .sort((a, b) => (b.finishedAt ?? b.createdAt).localeCompare(a.finishedAt ?? a.createdAt)),
    [tasks],
  );

  return {
    activeTasks,
    historyTasks,
    settings,
    appInfo,
    storageError,
    hydrated,
    nowMs,
    addTask,
    editTask,
    togglePlayPause,
    finishTask,
    deleteTask,
    toggleStartMinimized,
    handleMinimizeToTray,
    exportJson,
    importJson,
  };
}
