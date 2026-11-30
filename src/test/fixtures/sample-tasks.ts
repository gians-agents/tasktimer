/** Fixtures used by tests (and historically shown on a first desktop run).
 * The app no longer seeds these into missing or existing user data.
 * IDs `sample-1`…`sample-6` mark the original demo tasks.
 */
import type { Task } from "@/types/task";

export function createSampleTasks(): Task[] {
  return [
    {
      id: "sample-1",
      name: "Refinar layout do painel principal",
      estimatedMinutes: 60,
      elapsedSeconds: 720,
      status: "active",
      isRunning: false,
      lastStartedAt: null,
      overtimeNotified: false,
      createdAt: "2026-11-26T09:00:00.000Z",
      finishedAt: null,
    },
    {
      id: "sample-2",
      name: "Integrar comandos de bandeja do Tauri",
      estimatedMinutes: 120,
      elapsedSeconds: 5940,
      status: "active",
      isRunning: false,
      lastStartedAt: null,
      overtimeNotified: false,
      createdAt: "2026-11-26T10:15:00.000Z",
      finishedAt: null,
    },
    {
      id: "sample-3",
      name: "Revisar validação de exportação JSON",
      estimatedMinutes: 45,
      elapsedSeconds: 3240,
      status: "active",
      isRunning: false,
      lastStartedAt: null,
      overtimeNotified: true,
      createdAt: "2026-11-26T11:30:00.000Z",
      finishedAt: null,
    },
    {
      id: "sample-4",
      name: "Configurar variáveis de tema escuro",
      estimatedMinutes: 90,
      elapsedSeconds: 5400,
      status: "completed",
      isRunning: false,
      lastStartedAt: null,
      overtimeNotified: true,
      createdAt: "2026-11-25T14:00:00.000Z",
      finishedAt: "2026-11-25T15:35:00.000Z",
    },
    {
      id: "sample-5",
      name: "Documentar atalhos de teclado",
      estimatedMinutes: 180,
      elapsedSeconds: 10800,
      status: "completed",
      isRunning: false,
      lastStartedAt: null,
      overtimeNotified: true,
      createdAt: "2026-11-24T13:00:00.000Z",
      finishedAt: "2026-11-24T16:12:00.000Z",
    },
    {
      id: "sample-6",
      name: "Testar sincronização legada via CSV",
      estimatedMinutes: 30,
      elapsedSeconds: 780,
      status: "canceled",
      isRunning: false,
      lastStartedAt: null,
      overtimeNotified: false,
      createdAt: "2026-11-24T17:00:00.000Z",
      finishedAt: "2026-11-24T17:18:00.000Z",
    },
  ];
}
