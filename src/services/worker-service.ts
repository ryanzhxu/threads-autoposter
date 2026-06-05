import { env } from "../config/env.js";
import { QueueService } from "./queue-service.js";

export class WorkerService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(private readonly queue = new QueueService()) {}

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
      this.queue.enqueueDueSchedules();
      await this.queue.processQueue();
    } finally {
      this.running = false;
    }
  }
}
