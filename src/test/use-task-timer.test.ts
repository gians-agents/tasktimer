import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const isTauri = vi.fn(() => false);
const loadPersistedData = vi.fn<(...args: never[]) => Promise<unknown>>();
const savePersistedData = vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined);
const getAppInfo = vi.fn<(...args: never[]) => Promise<null>>(async () => null);
const ensureSingleInstance = vi.fn<(...args: never[]) => Promise<boolean>>(async () => true);
const requestNotificationPermission = vi.fn<(...args: never[]) => Promise<boolean>>(
  async () => false,
);
const setStartMinimizedPreference = vi.fn<(enabled: boolean) => Promise<boolean>>(
  async () => false,
);
const minimizeToTray = vi.fn<(...args: never[]) => Promise<boolean>>(async () => false);
const pickImportedJson = vi.fn<(...args: never[]) => Promise<string | null>>(async () => null);
const saveExportedJson = vi.fn<(contents: string, fileName: string) => Promise<unknown>>();
const sendOvertimeNotification = vi.fn<
  (name: string, minutes: number, id?: string) => Promise<"toast-only">
>(async () => "toast-only");
const defaultExportFileName = vi.fn<(now?: Date) => string>(() => "tasktimer-2026-11-30.json");

vi.mock("@/lib/tauri-bridge", () => ({
  isTauri: () => isTauri(),
  loadPersistedData: () => loadPersistedData(),
  savePersistedData: (data: unknown) => savePersistedData(data),
  getAppInfo: () => getAppInfo(),
  ensureSingleInstance: () => ensureSingleInstance(),
  requestNotificationPermission: () => requestNotificationPermission(),
  setStartMinimizedPreference: (enabled: boolean) => setStartMinimizedPreference(enabled),
  minimizeToTray: () => minimizeToTray(),
  pickImportedJson: () => pickImportedJson(),
  saveExportedJson: (contents: string, fileName: string) => saveExportedJson(contents, fileName),
  sendOvertimeNotification: (name: string, minutes: number, id?: string) =>
    sendOvertimeNotification(name, minutes, id),
  defaultExportFileName: (now?: Date) => defaultExportFileName(now),
}));

vi.mock("sonner", () => {
  const toast = Object.assign(vi.fn(), {
    success: vi.fn(),
    error: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  });
  return { toast };
});

import { useTaskTimer } from "@/hooks/use-task-timer";
import { createSampleTasks } from "@/test/fixtures/sample-tasks";
import type { PersistedAppData, Task } from "@/types/task";

const userTask: Task = {
  id: "user-1",
  name: "Escrever relatório",
  estimatedMinutes: 30,
  elapsedSeconds: 120,
  status: "active",
  isRunning: false,
  lastStartedAt: null,
  overtimeNotified: false,
  createdAt: "2026-11-28T10:00:00.000Z",
  finishedAt: null,
};

const existingData: PersistedAppData = {
  version: 1,
  tasks: [userTask],
  settings: { startMinimized: true },
};

describe("useTaskTimer hydration", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isTauri.mockReturnValue(false);
    savePersistedData.mockResolvedValue(undefined);
    getAppInfo.mockResolvedValue(null);
    ensureSingleInstance.mockResolvedValue(true);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("starts with an empty list when there is no saved data", async () => {
    loadPersistedData.mockResolvedValue({ status: "empty" });

    const { result } = renderHook(() => useTaskTimer());
    await waitFor(() => expect(result.current.hydrated).toBe(true));

    expect(result.current.activeTasks).toEqual([]);
    expect(result.current.historyTasks).toEqual([]);
    expect(result.current.settings).toEqual({ startMinimized: false });
    expect(result.current.storageError).toBeNull();
    expect(savePersistedData).not.toHaveBeenCalled();
  });

  it("loads existing data unchanged and does not overwrite it on startup", async () => {
    const snapshot = structuredClone(existingData);
    loadPersistedData.mockResolvedValue({ status: "ready", data: snapshot });

    const { result } = renderHook(() => useTaskTimer());
    await waitFor(() => expect(result.current.hydrated).toBe(true));

    expect(result.current.activeTasks).toEqual([userTask]);
    expect(result.current.historyTasks).toEqual([]);
    expect(result.current.settings).toEqual({ startMinimized: true });
    expect(result.current.storageError).toBeNull();
    expect(savePersistedData).not.toHaveBeenCalled();
  });

  it("keeps an already-empty saved list empty (distinct from missing data)", async () => {
    loadPersistedData.mockResolvedValue({
      status: "ready",
      data: { version: 1, tasks: [], settings: { startMinimized: false } },
    });

    const { result } = renderHook(() => useTaskTimer());
    await waitFor(() => expect(result.current.hydrated).toBe(true));

    expect(result.current.activeTasks).toEqual([]);
    expect(result.current.historyTasks).toEqual([]);
    expect(savePersistedData).not.toHaveBeenCalled();
  });

  it("does not strip previously saved sample tasks from existing data", async () => {
    const samples = createSampleTasks();
    loadPersistedData.mockResolvedValue({
      status: "ready",
      data: { version: 1, tasks: samples, settings: { startMinimized: false } },
    });

    const { result } = renderHook(() => useTaskTimer());
    await waitFor(() => expect(result.current.hydrated).toBe(true));

    expect(result.current.activeTasks.map((task) => task.id)).toEqual([
      "sample-1",
      "sample-2",
      "sample-3",
    ]);
    expect(result.current.historyTasks.map((task) => task.id)).toEqual([
      "sample-4",
      "sample-6",
      "sample-5",
    ]);
    expect(savePersistedData).not.toHaveBeenCalled();
  });
});
