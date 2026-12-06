import type { Pool } from "pg";

export type WorkerCore = {
  tick(): Promise<{ jobs: number; executions: number }>;
  closeTransports(): Promise<void>;
  safeError(error: unknown): { code: string; responseCode: number | null; command: string | null; detail: string };
};

export function createWorkerCore(options: { pool: Pool; workerId: string; concurrency: number }): WorkerCore;
