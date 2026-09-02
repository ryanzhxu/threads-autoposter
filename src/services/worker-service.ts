import { env } from "../config/env.js";
import { QueueService } from "./queue-service.js";

export interface QueuePort {
  enqueueDueSchedules(nowIso?: string): number;
  processQueue(): Promise<number>;
}

export async function runWorkerTick(queue: QueuePort, nowIso = new Date().toISOString()): Promise<number> {
  queue.enqueueDueSchedules(nowIso);
  return queue.processQueue();
}

export class WorkerService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly queue: QueuePort = new QueueService()) {}

  start(): void {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick();
    }, env.POLL_INTERVAL_MS);

    void this.tick();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async tick(): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;
    try {
      await runWorkerTick(this.queue);
    } finally {
      this.running = false;
    }
  }
}
