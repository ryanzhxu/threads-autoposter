import { WorkerApp } from "./app.js";
import type { Env, ExecutionContext, MessageBatch, ScheduledController } from "./types.js";

export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    return new WorkerApp(env).fetch(request);
  },
  async scheduled(controller: ScheduledController, env: Env, _ctx: ExecutionContext): Promise<void> {
    const app = new WorkerApp(env);
    const nowIso = new Date(controller.scheduledTime).toISOString();
    if (controller.cron === "0 17 * * *") {
      await app.scheduledEngagement(nowIso);
      return;
    }
    await app.scheduled(nowIso);
  },
  async queue(batch: MessageBatch<{ jobId: string }>, env: Env, _ctx: ExecutionContext): Promise<void> {
    await new WorkerApp(env).queue(batch);
  }
};
